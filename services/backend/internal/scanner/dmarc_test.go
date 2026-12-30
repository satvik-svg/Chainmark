package scanner

import (
	"context"
	"errors"
	"testing"
)

func fakeTXT(records map[string][]string) (txtLookupFunc, *[]string) {
	var queried []string
	return func(_ context.Context, name string) ([]string, error) {
		queried = append(queried, name)
		if txts, ok := records[name]; ok {
			return txts, nil
		}
		return nil, errors.New("no such host")
	}, &queried
}

func TestDiscoverDMARC(t *testing.T) {
	cases := []struct {
		name          string
		host          string
		records       map[string][]string
		wantPolicy    string
		wantSource    string
		wantInherited bool
	}{
		{
			name:       "record on the host itself",
			host:       "example.com",
			records:    map[string][]string{"_dmarc.example.com": {"v=DMARC1; p=reject"}},
			wantPolicy: "reject",
			wantSource: "example.com",
		},
		{
			name:          "subdomain inherits parent p= when sp= is absent",
			host:          "app.example.com",
			records:       map[string][]string{"_dmarc.example.com": {"v=DMARC1; p=quarantine; adkim=r; aspf=r; rua=mailto:dmarc@example.com"}},
			wantPolicy:    "quarantine",
			wantSource:    "example.com",
			wantInherited: true,
		},
		{
			name:          "subdomain uses parent sp= over p=",
			host:          "app.example.com",
			records:       map[string][]string{"_dmarc.example.com": {"v=DMARC1; p=reject; sp=none"}},
			wantPolicy:    "none",
			wantSource:    "example.com",
			wantInherited: true,
		},
		{
			name:       "host's own record ignores sp=",
			host:       "example.com",
			records:    map[string][]string{"_dmarc.example.com": {"v=DMARC1; sp=reject; p=none"}},
			wantPolicy: "none",
			wantSource: "example.com",
		},
		{
			name: "subdomain's own record wins over the parent",
			host: "app.example.com",
			records: map[string][]string{
				"_dmarc.app.example.com": {"v=DMARC1; p=none"},
				"_dmarc.example.com":     {"v=DMARC1; p=reject"},
			},
			wantPolicy: "none",
			wantSource: "app.example.com",
		},
		{
			name:          "deep subdomain finds the nearest parent",
			host:          "a.b.example.com",
			records:       map[string][]string{"_dmarc.b.example.com": {"v=DMARC1; p=quarantine"}},
			wantPolicy:    "quarantine",
			wantSource:    "b.example.com",
			wantInherited: true,
		},
		{
			name:       "no record anywhere",
			host:       "app.example.com",
			records:    map[string][]string{},
			wantPolicy: "missing",
		},
		{
			name:       "non-DMARC TXT records are ignored",
			host:       "example.com",
			records:    map[string][]string{"_dmarc.example.com": {"google-site-verification=abc", "p=reject"}},
			wantPolicy: "missing",
		},
		{
			name:       "record without a valid p= tag",
			host:       "example.com",
			records:    map[string][]string{"_dmarc.example.com": {"v=DMARC1; rua=mailto:x@example.com"}},
			wantPolicy: "missing",
			wantSource: "example.com",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			lookup, _ := fakeTXT(tc.records)
			got := discoverDMARC(context.Background(), tc.host, lookup)
			if got.Policy != tc.wantPolicy || got.SourceDomain != tc.wantSource || got.Inherited != tc.wantInherited {
				t.Fatalf("got policy=%q source=%q inherited=%v, want policy=%q source=%q inherited=%v",
					got.Policy, got.SourceDomain, got.Inherited, tc.wantPolicy, tc.wantSource, tc.wantInherited)
			}
		})
	}
}

func TestDiscoverDMARCNeverQueriesBareTLD(t *testing.T) {
	lookup, queried := fakeTXT(map[string][]string{})
	discoverDMARC(context.Background(), "app.example.com.", lookup)
	want := []string{"_dmarc.app.example.com", "_dmarc.example.com"}
	if len(*queried) != len(want) {
		t.Fatalf("queried %v, want %v", *queried, want)
	}
	for i := range want {
		if (*queried)[i] != want[i] {
			t.Fatalf("queried %v, want %v", *queried, want)
		}
	}
}

func TestDiscoverDMARCBoundsLookupsAndStillReachesParent(t *testing.T) {
	lookup, queried := fakeTXT(map[string][]string{"_dmarc.example.com": {"v=DMARC1; p=reject"}})
	got := discoverDMARC(context.Background(), "a.b.c.d.e.f.g.h.i.j.k.example.com", lookup)
	if len(*queried) > 8 {
		t.Fatalf("made %d lookups (%v), want at most 8", len(*queried), *queried)
	}
	if got.Policy != "reject" || got.SourceDomain != "example.com" || !got.Inherited {
		t.Fatalf("got %+v, want reject inherited from example.com", got)
	}
}

func TestDiscoverDMARCSingleLabel(t *testing.T) {
	lookup, queried := fakeTXT(map[string][]string{})
	if got := discoverDMARC(context.Background(), "localhost", lookup); got.Policy != "missing" || len(*queried) != 0 {
		t.Fatalf("got %+v after %v, want missing with no lookups", got, *queried)
	}
}

func TestParseDMARCRecordRequiresVersionFirst(t *testing.T) {
	if _, ok := parseDMARCRecord("p=reject; v=DMARC1"); ok {
		t.Fatal("accepted a record whose first tag is not v=DMARC1")
	}
	if _, ok := parseDMARCRecord("v=spf1 -all"); ok {
		t.Fatal("accepted an SPF record")
	}
	tags, ok := parseDMARCRecord(" V = dmarc1 ; P = Reject ")
	if !ok || tags["p"] != "reject" {
		t.Fatalf("got tags=%v ok=%v, want p=reject", tags, ok)
	}
}
