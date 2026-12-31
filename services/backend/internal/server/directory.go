package server

import (
	"chainmark/backend/internal/scoring"
	"encoding/json"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"net/http"
	"strings"
)

// $1 is the buyer, $2 the supplier ID (empty for a directory search).
const visibleListing = `
 FROM directory_listings l JOIN organisations o ON o.id=l.supplier_id
 WHERE o.id<>$1 AND NOT o.is_private_record AND o.org_type IN ('supplier','both')
 AND EXISTS(SELECT 1 FROM organisations WHERE id=$1 AND org_type<>'supplier')
 AND (l.visibility IN ('listed','limited') OR (l.visibility='unlisted' AND o.id::text=$2))
 AND ($2='' OR o.id::text=$2)
 AND NOT EXISTS(SELECT 1 FROM directory_enquiries e WHERE e.buyer_id=$1 AND e.supplier_id=o.id AND e.status='blocked')
 AND NOT EXISTS(SELECT 1 FROM connections c WHERE c.client_org_id=$1 AND c.supplier_org_id=o.id AND c.mode='blocked')`

func (s *Server) directory(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	org := getAuth(r).ActiveOrgID
	q := r.URL.Query()
	var listing, enquiries json.RawMessage
	err := s.pool.QueryRow(ctx, `SELECT
 (SELECT to_jsonb(l) || jsonb_build_object('views',(SELECT count(*) FROM directory_views WHERE supplier_id=$1),
 'clients',(SELECT count(distinct client_org_id) FROM connections WHERE supplier_org_id=$1 AND mode='network_connected'))
 FROM directory_listings l WHERE l.supplier_id=$1),
 coalesce((SELECT jsonb_agg(to_jsonb(e)||jsonb_build_object('company',o.name) ORDER BY e.created_at DESC)
 FROM directory_enquiries e JOIN organisations o ON o.id=CASE WHEN e.buyer_id=$1 THEN e.supplier_id ELSE e.buyer_id END
 WHERE e.supplier_id=$1 OR e.buyer_id=$1),'[]')`, org).Scan(&listing, &enquiries)
	if err != nil {
		writeServerError(w, err, "cannot load directory")
		return
	}
	result := map[string]any{"listing": listing, "enquiries": enquiries}
	if q.Get("workspace") == "supplier" {
		writeJSON(w, 200, result)
		return
	}
	type entry struct {
		ID, Name, Domain, Industry, Mode, Collection string
		Details, Products                            json.RawMessage
		Shared                                       bool
	}
	rows, err := s.pool.Query(ctx, `SELECT o.id,o.name,coalesce(o.primary_domain,''),coalesce(o.industry,''),
 coalesce((SELECT mode FROM connections WHERE supplier_org_id=o.id AND client_org_id=$1 AND product_id IS NULL),''),
 coalesce((SELECT collection FROM directory_shortlist WHERE supplier_id=o.id AND buyer_id=$1),''),
 to_jsonb(l),coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'mode',(SELECT mode FROM connections WHERE product_id=products.id AND client_org_id=$1),'name',name,'category',category,'description',description,'regions',hosting_regions) ORDER BY name) FROM products WHERE supplier_org_id=o.id),'[]'),
 l.visibility='listed' OR EXISTS(SELECT 1 FROM directory_enquiries WHERE buyer_id=$1 AND supplier_id=o.id AND kind='access' AND status='accepted')
 `+visibleListing+` ORDER BY o.name`, org, q.Get("id"))
	if err != nil {
		writeServerError(w, err, "cannot search directory")
		return
	}
	defer rows.Close()
	entries := []entry{}
	ids := []string{}
	for rows.Next() {
		var v entry
		if err = rows.Scan(&v.ID, &v.Name, &v.Domain, &v.Industry, &v.Mode, &v.Collection, &v.Details, &v.Products, &v.Shared); err != nil {
			writeServerError(w, err, "cannot read listing")
			return
		}
		entries = append(entries, v)
		if v.Shared {
			ids = append(ids, v.ID)
		}
	}
	if rows.Err() != nil {
		writeServerError(w, rows.Err(), "cannot read directory")
		return
	}
	result["vendors"] = entries
	if len(ids) > 0 {
		matches, err := scoring.DirectoryMatches(ctx, s.pool, ids, q.Get("policy"), org)
		if err != nil {
			writeServerError(w, err, "cannot calculate policy matches")
			return
		}
		result["matches"] = matches
	}
	writeJSON(w, 200, result)
}

func (s *Server) updateDirectory(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	ctx, org := r.Context(), ac.ActiveOrgID
	action := chi.URLParam(r, "action")
	var d struct{ ID, Visibility, Category, Description, Country, Regions, Size, Collection, Message, Kind, Status string }
	r.Body = http.MaxBytesReader(w, r.Body, 16384)
	if decodeJSON(r, &d) != nil || len(d.Message) > 2000 || len(d.Collection) > 80 || len(d.Description) > 2000 {
		writeError(w, 400, "invalid directory details")
		return
	}
	var tag pgconn.CommandTag
	var err error
	switch action {
	case "listing":
		if ac.OrgRole != "owner" && ac.OrgRole != "admin" {
			writeError(w, 403, "only an administrator can publish")
			return
		}
		if d.Visibility != "private" && d.Visibility != "limited" && d.Visibility != "listed" && d.Visibility != "unlisted" {
			writeError(w, 400, "visibility must be private, limited, listed, or unlisted")
			return
		}
		if d.Visibility != "private" && (strings.TrimSpace(d.Description) == "" || strings.TrimSpace(d.Category) == "") {
			writeError(w, 400, "enter a description and category")
			return
		}
		d.ID = org
		tag, err = s.pool.Exec(ctx, `INSERT INTO directory_listings(supplier_id,visibility,description,country,category,size_band,regions)
 SELECT id,$2,$3,$4,$5,$6,$7 FROM organisations WHERE id=$1 AND NOT is_private_record AND org_type IN ('both','supplier')
 ON CONFLICT(supplier_id) DO UPDATE SET visibility=$2,description=$3,country=$4,category=$5,size_band=$6,regions=$7,updated_at=now()`, org, d.Visibility, d.Description, d.Country, d.Category, d.Size, d.Regions)
	case "shortlist":
		if strings.TrimSpace(d.Collection) == "" {
			tag, err = s.pool.Exec(ctx, `DELETE FROM directory_shortlist WHERE buyer_id=$1 AND supplier_id=$2`, org, d.ID)
		} else {
			tag, err = s.pool.Exec(ctx, `INSERT INTO directory_shortlist SELECT $1,o.id,$3 `+visibleListing+` ON CONFLICT(buyer_id,supplier_id) DO UPDATE SET collection=$3`, org, d.ID, d.Collection)
		}
	case "view":
		tag, err = s.pool.Exec(ctx, `INSERT INTO directory_views SELECT o.id,$1 `+visibleListing+` ON CONFLICT DO NOTHING`, org, d.ID)
		if err == nil {
			writeJSON(w, 200, true)
			return
		}
	case "enquire":
		if d.Kind != "contact" && d.Kind != "access" {
			writeError(w, 400, "kind must be contact or access")
			return
		}
		if strings.TrimSpace(d.Message) == "" {
			writeError(w, 400, "include a message")
			return
		}
		tag, err = s.pool.Exec(ctx, `INSERT INTO directory_enquiries(buyer_id,supplier_id,kind,message) SELECT $1,o.id,$3,$4 `+visibleListing+` ON CONFLICT DO NOTHING`, org, d.ID, d.Kind, d.Message)
	case "reply":
		if d.Status != "accepted" && d.Status != "declined" && d.Status != "blocked" {
			writeError(w, 400, "invalid decision")
			return
		}
		tag, err = s.pool.Exec(ctx, `UPDATE directory_enquiries SET status=$3,reply=$4 WHERE id=$2 AND supplier_id=$1 AND (status='pending' OR (kind='access' AND status='accepted' AND $3='declined'))`, org, d.ID, d.Status, d.Message)
	default:
		writeError(w, 404, "unknown action")
		return
	}
	if err != nil {
		writeServerError(w, err, "cannot save directory change")
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, 409, "request already pending or listing unavailable")
		return
	}
	if action != "shortlist" {
		s.auditLog(r, "directory."+action, "directory", d.ID, map[string]string{"visibility": d.Visibility, "decision": d.Status, "kind": d.Kind})
	}
	writeJSON(w, 200, true)
}
