package server

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
)

// ============================================================================
// PEER REVIEW SHARING
//
// An organisation asks its communities how they rated a vendor it works with.
// Every other member gets a request row, but only members that finished a review
// are told. The asker learns who has a review only from those that agree:
// anything else would reveal which organisations use which vendor.
//
// What is shared is the owner's own judgement (outcome, notes, open risks) and
// never the vendor's answers or documents.
// ============================================================================

// ownerHasReview is true for a grant g whose owner finished a review of the vendor.
const ownerHasReview = `EXISTS (
	SELECT 1 FROM connection_reviews cr JOIN connections c ON c.id = cr.connection_id
	WHERE c.client_org_id = g.owner_client_org_id AND c.supplier_org_id = g.supplier_org_id AND cr.status <> 'in_review')`

// inSameCommunity is true for a grant g while its two organisations still share
// a community. A request nobody answered waits only that long.
const inSameCommunity = `EXISTS (
	SELECT 1 FROM community_members a JOIN community_members b ON b.community_id = a.community_id
	WHERE a.org_id = g.owner_client_org_id AND b.org_id = g.recipient_client_org_id)`

// latestReview is the newest finished review of vendor $2 by organisation $1.
const latestReview = `
	SELECT cr.id, cr.status, cr.compliance_score, cr.non_compliant_count, cr.created_at, cr.expires_at,
	       cr.summary_notes, COALESCE(p.name, '')
	FROM connection_reviews cr
	JOIN connections c ON c.id = cr.connection_id
	LEFT JOIN products p ON p.id = c.product_id
	WHERE c.client_org_id = $1 AND c.supplier_org_id = $2 AND cr.status <> 'in_review'
	ORDER BY cr.created_at DESC LIMIT 1`

// writtenNotes drops the text the app itself stores with a review. It says
// nothing new, and an executive's decision includes their email address.
func writtenNotes(notes string) string {
	for _, generated := range []string{"Review stage: ", "Initial baseline cleared", "Executive Boss Approval ("} {
		if strings.HasPrefix(notes, generated) {
			return ""
		}
	}
	return notes
}

// knownScore is nil for a review saved without an assessment, such as an
// executive's decision: its stored zero is not a result.
func knownScore(score float64, failed int) *float64 {
	if score == 0 && failed == 0 {
		return nil
	}
	return &score
}

func (s *Server) handleListReviewSharingGrants(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	ctx := r.Context()

	batch := &pgx.Batch{}
	// Requests this organisation can answer, and reviews that others agreed to share with it.
	batch.Queue(`
		SELECT g.id, cm.name, g.supplier_org_id, so.name, oo.name, ro.name, g.owner_client_org_id = $1,
		       g.status, g.share_risks, g.share_notes, g.created_at,
		       COALESCE(rv.status, ''), COALESCE(rv.compliance_score, 0), COALESCE(rv.non_compliant_count, 0)
		FROM review_sharing_grants g
		JOIN communities cm ON cm.id = g.community_id
		JOIN organisations so ON so.id = g.supplier_org_id
		JOIN organisations oo ON oo.id = g.owner_client_org_id
		JOIN organisations ro ON ro.id = g.recipient_client_org_id
		LEFT JOIN LATERAL (
			SELECT cr.status, cr.compliance_score, cr.non_compliant_count
			FROM connection_reviews cr JOIN connections c ON c.id = cr.connection_id
			WHERE c.client_org_id = g.owner_client_org_id AND c.supplier_org_id = g.supplier_org_id AND cr.status <> 'in_review'
			ORDER BY cr.created_at DESC LIMIT 1
		) rv ON TRUE
		WHERE (g.owner_client_org_id = $1 AND (g.status <> 'requested' OR (rv.status IS NOT NULL AND `+inSameCommunity+`)))
		   OR (g.recipient_client_org_id = $1 AND g.status = 'approved')
		ORDER BY g.created_at DESC, so.name, oo.name
	`, ac.ActiveOrgID)
	// Vendors it asked about. Who was asked, and who said no, stays hidden.
	batch.Queue(`
		SELECT o.id, o.name, min(g.created_at)
		FROM review_sharing_grants g JOIN organisations o ON o.id = g.supplier_org_id
		WHERE g.recipient_client_org_id = $1
		GROUP BY o.id, o.name ORDER BY min(g.created_at) DESC, o.name
	`, ac.ActiveOrgID)
	// Vendors it can ask about.
	batch.Queue(`
		SELECT DISTINCT o.id, o.name
		FROM connections c JOIN organisations o ON o.id = c.supplier_org_id
		WHERE c.client_org_id = $1 AND c.mode = 'network_connected' AND NOT o.is_private_record
		ORDER BY o.name
	`, ac.ActiveOrgID)
	results := s.pool.SendBatch(ctx, batch)
	defer results.Close()

	var failed error
	read := func(scan func(rows pgx.CollectableRow) (map[string]any, error)) []map[string]any {
		if failed != nil {
			return nil
		}
		rows, err := results.Query()
		if err != nil {
			failed = err
			return nil
		}
		out, err := pgx.CollectRows(rows, scan)
		if err != nil {
			failed = err
		}
		return out
	}
	grants := read(func(row pgx.CollectableRow) (map[string]any, error) {
		var id, community, vendorID, vendor, owner, recipient, status, outcome string
		var isOwner, risks, notes bool
		var created time.Time
		var score float64
		var notMet int
		if err := row.Scan(&id, &community, &vendorID, &vendor, &owner, &recipient, &isOwner, &status, &risks, &notes, &created, &outcome, &score, &notMet); err != nil {
			return nil, err
		}
		return map[string]any{
			"id": id, "community_name": community, "supplier_org_id": vendorID, "supplier_name": vendor,
			"owner_org_name": owner, "recipient_org_name": recipient, "is_owner": isOwner, "status": status,
			"share_risks": risks, "share_notes": notes, "created_at": created,
			"outcome": outcome, "score": knownScore(score, notMet),
		}, nil
	})
	asked := read(func(row pgx.CollectableRow) (map[string]any, error) {
		var id, name string
		var at time.Time
		err := row.Scan(&id, &name, &at)
		return map[string]any{"supplier_org_id": id, "supplier_name": name, "asked_at": at}, err
	})
	vendors := read(func(row pgx.CollectableRow) (map[string]any, error) {
		var id, name string
		err := row.Scan(&id, &name)
		return map[string]any{"id": id, "name": name}, err
	})
	if failed != nil {
		writeServerError(w, failed, "shared reviews could not be loaded; please try again")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"grants": grants, "asked": asked, "vendors": vendors})
}

func (s *Server) handleRequestReviewSharing(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		SupplierOrgID string `json:"supplier_org_id"`
	}
	if err := decodeJSON(r, &req); err != nil || !isValidUUID(req.SupplierOrgID) {
		writeError(w, http.StatusBadRequest, "choose a vendor")
		return
	}
	var vendor, asker string
	var connected, hasPeers bool
	err := s.pool.QueryRow(r.Context(), `
		SELECT v.name, me.name,
		       EXISTS (SELECT 1 FROM connections WHERE client_org_id = $1 AND supplier_org_id = $2 AND mode = 'network_connected'),
		       EXISTS (SELECT 1 FROM community_members mine JOIN community_members m ON m.community_id = mine.community_id
		               WHERE mine.org_id = $1 AND m.org_id NOT IN ($1, $2))
		FROM organisations v, organisations me
		WHERE v.id = $2 AND me.id = $1 AND NOT v.is_private_record
	`, ac.ActiveOrgID, req.SupplierOrgID).Scan(&vendor, &asker, &connected, &hasPeers)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	if !connected {
		writeError(w, http.StatusForbidden, "you can only ask about a vendor that is connected to you")
		return
	}
	if !hasPeers {
		writeError(w, http.StatusConflict, "there is no other company in your groups yet")
		return
	}

	// One request per member, also when two groups are shared, and never a second
	// one: a member that said no is not asked again. Members without a review are
	// not told, so the answer here must not say how many there are.
	_, err = s.pool.Exec(r.Context(), `
		WITH g AS (
			INSERT INTO review_sharing_grants (community_id, supplier_org_id, owner_client_org_id, recipient_client_org_id)
			SELECT DISTINCT ON (m.org_id) m.community_id, $2::uuid, m.org_id, $1::uuid
			FROM community_members mine
			JOIN community_members m ON m.community_id = mine.community_id
			WHERE mine.org_id = $1 AND m.org_id NOT IN ($1, $2)
			  AND NOT EXISTS (SELECT 1 FROM review_sharing_grants old
			                  WHERE old.owner_client_org_id = m.org_id AND old.recipient_client_org_id = $1 AND old.supplier_org_id = $2)
			ORDER BY m.org_id, m.joined_at
			ON CONFLICT DO NOTHING
			RETURNING owner_client_org_id, supplier_org_id
		)
		SELECT cm_notify(g.owner_client_org_id, FALSE, 'reviews', $3::text) FROM g WHERE `+ownerHasReview,
		ac.ActiveOrgID, req.SupplierOrgID, asker+" asks for your review of "+vendor)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.auditLog(r, "review_sharing.requested", "organisation", req.SupplierOrgID, nil)
	writeJSON(w, http.StatusCreated, map[string]any{"status": "requested"})
}

type savedReview struct {
	id, outcome, notes, product string
	score                       float64
	notMet                      int
	reviewedAt                  time.Time
	expiresAt                   *time.Time
}

func readLatestReview(ctx context.Context, q interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}, ownerID, vendorID string) (*savedReview, error) {
	var v savedReview
	err := q.QueryRow(ctx, latestReview, ownerID, vendorID).
		Scan(&v.id, &v.outcome, &v.score, &v.notMet, &v.reviewedAt, &v.expiresAt, &v.notes, &v.product)
	if err != nil {
		return nil, err
	}
	v.notes = writtenNotes(v.notes)
	return &v, nil
}

// handleGetSharedReview returns what a grant shares. Its owner gets everything
// that could be shared, to choose from.
func (s *Server) handleGetSharedReview(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	if !isValidUUID(id) {
		writeError(w, http.StatusBadRequest, "invalid grant id")
		return
	}
	var ownerID, vendorID string
	var shareRisks, shareNotes bool
	err := s.pool.QueryRow(r.Context(), `
		SELECT owner_client_org_id, supplier_org_id, share_risks, share_notes FROM review_sharing_grants
		WHERE id = $1 AND (owner_client_org_id = $2 OR (recipient_client_org_id = $2 AND status = 'approved'))
	`, id, ac.ActiveOrgID).Scan(&ownerID, &vendorID, &shareRisks, &shareNotes)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "this review is not shared with you")
		return
	}
	if err != nil {
		writeServerError(w, err, "the review could not be loaded; please try again")
		return
	}
	review, err := readLatestReview(r.Context(), s.pool, ownerID, vendorID)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "there is no finished review of this vendor any more")
		return
	}
	if err != nil {
		writeServerError(w, err, "the review could not be loaded; please try again")
		return
	}

	isOwner := ownerID == ac.ActiveOrgID
	out := map[string]any{
		"outcome": review.outcome, "score": knownScore(review.score, review.notMet), "not_met_count": review.notMet,
		"product_name": review.product, "reviewed_at": review.reviewedAt, "share_risks": shareRisks, "share_notes": shareNotes,
	}
	if review.expiresAt != nil {
		out["expires_at"] = review.expiresAt.Format("2006-01-02")
	}
	if isOwner || shareNotes {
		out["notes"] = review.notes
	}
	if isOwner || shareRisks {
		rows, err := s.pool.Query(r.Context(), `
			SELECT rk.name, rk.risk_score FROM risks rk JOIN connections c ON c.id = rk.connection_id
			WHERE rk.client_org_id = $1 AND c.client_org_id = $1 AND c.supplier_org_id = $2 AND rk.status = 'open'
			ORDER BY rk.risk_score DESC, rk.name
		`, ownerID, vendorID)
		if err != nil {
			writeServerError(w, err, "the review could not be loaded; please try again")
			return
		}
		risks, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (map[string]any, error) {
			var name string
			var score int
			err := row.Scan(&name, &score)
			return map[string]any{"name": name, "score": score}, err
		})
		if err != nil {
			writeServerError(w, err, "the review could not be loaded; please try again")
			return
		}
		out["risks"] = risks
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleUpdateReviewSharingGrant(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	var req struct {
		Status     string  `json:"status"` // approved or revoked
		ShareRisks *bool   `json:"share_risks"`
		ShareNotes *bool   `json:"share_notes"`
		Notes      *string `json:"notes"` // replaces the notes of the owner's latest review
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if req.Status != "approved" && req.Status != "revoked" {
		writeError(w, http.StatusBadRequest, "status must be approved or revoked")
		return
	}
	if !isValidUUID(id) {
		writeError(w, http.StatusBadRequest, "invalid grant id")
		return
	}
	if req.Notes != nil && len(*req.Notes) > 5000 {
		writeError(w, http.StatusBadRequest, "notes can have up to 5,000 characters")
		return
	}

	ctx := r.Context()
	errNoReview := errors.New("no finished review")
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		var before, vendorID, recipientID, vendor, owner string
		if err := tx.QueryRow(ctx, `
			SELECT g.status, g.supplier_org_id, g.recipient_client_org_id, so.name, oo.name
			FROM review_sharing_grants g
			JOIN organisations so ON so.id = g.supplier_org_id
			JOIN organisations oo ON oo.id = g.owner_client_org_id
			WHERE g.id = $1 AND g.owner_client_org_id = $2 FOR UPDATE OF g
		`, id, ac.ActiveOrgID).Scan(&before, &vendorID, &recipientID, &vendor, &owner); err != nil {
			return err
		}
		if req.Status == "approved" {
			review, err := readLatestReview(ctx, tx, ac.ActiveOrgID, vendorID)
			if errors.Is(err, pgx.ErrNoRows) {
				return errNoReview
			}
			if err != nil {
				return err
			}
			if req.Notes != nil && strings.TrimSpace(*req.Notes) != review.notes {
				if _, err := tx.Exec(ctx, `UPDATE connection_reviews SET summary_notes = $1 WHERE id = $2`, strings.TrimSpace(*req.Notes), review.id); err != nil {
					return err
				}
			}
			if before != "approved" {
				if _, err := tx.Exec(ctx, `SELECT cm_notify($1::uuid, FALSE, 'reviews', $2::text)`, recipientID, owner+" shared its review of "+vendor); err != nil {
					return err
				}
			}
		}
		_, err := tx.Exec(ctx, `
			UPDATE review_sharing_grants
			SET status = $1, share_risks = COALESCE($2::boolean, share_risks), share_notes = COALESCE($3::boolean, share_notes)
			WHERE id = $4
		`, req.Status, req.ShareRisks, req.ShareNotes, id)
		return err
	})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		writeError(w, http.StatusNotFound, "grant not found")
		return
	case errors.Is(err, errNoReview):
		writeError(w, http.StatusConflict, "finish a review of this vendor before you share it")
		return
	case err != nil:
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.auditLog(r, "review_sharing."+req.Status, "review_sharing_grant", id, map[string]any{"share_risks": req.ShareRisks, "share_notes": req.ShareNotes})
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": req.Status})
}
