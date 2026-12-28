package scoring

import (
	"testing"
	"time"
)

func TestDateBoundaryPastDateControl(t *testing.T) {
	midnight := time.Date(2026, 12, 28, 0, 0, 0, 0, time.UTC)
	noon := time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)
	ist := time.FixedZone("IST", 5*3600+30*60)

	cases := []struct {
		name      string
		performed time.Time
		now       time.Time
		want      string
	}{
		{"364 days at midnight UTC", time.Date(2025, 12, 29, 0, 0, 0, 0, time.UTC), midnight, "Compliant"},
		{"364 days at noon UTC", time.Date(2025, 12, 29, 0, 0, 0, 0, time.UTC), noon, "Compliant"},
		{"365 days at midnight UTC", time.Date(2025, 12, 28, 0, 0, 0, 0, time.UTC), midnight, "Compliant"},
		{"365 days at noon UTC", time.Date(2025, 12, 28, 0, 0, 0, 0, time.UTC), noon, "Compliant"},
		{"365 days with non-UTC date location", time.Date(2025, 12, 28, 0, 0, 0, 0, ist), noon, "Compliant"},
		{"366 days at midnight UTC", time.Date(2025, 12, 27, 0, 0, 0, 0, time.UTC), midnight, "NotCompliant"},
		{"366 days at noon UTC", time.Date(2025, 12, 27, 0, 0, 0, 0, time.UTC), noon, "NotCompliant"},
		{"future date", time.Date(2026, 12, 29, 0, 0, 0, 0, time.UTC), noon, "NotCompliant"},
	}

	threshold := map[string]any{"max_days": 365.0}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			perf := tc.performed
			ans := rawAnswer{
				Value:         map[string]any{"bool": true},
				PerformedDate: &perf,
			}
			got, reason := evaluateTypedControlAt("yes_with_past_date", ans, threshold, tc.now)
			if got != tc.want {
				t.Fatalf("got %q (%s), want %q", got, reason, tc.want)
			}
		})
	}
}

func TestDateBoundaryExpiryDateControl(t *testing.T) {
	noon := time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)

	cases := []struct {
		name   string
		expiry time.Time
		want   string
	}{
		{"expired yesterday", time.Date(2026, 12, 27, 0, 0, 0, 0, time.UTC), "NotCompliant"},
		{"expires today inclusive at noon UTC", time.Date(2026, 12, 28, 0, 0, 0, 0, time.UTC), "Compliant"},
		{"expires tomorrow", time.Date(2026, 12, 29, 0, 0, 0, 0, time.UTC), "Compliant"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			exp := tc.expiry
			ans := rawAnswer{
				Value:      map[string]any{"bool": true},
				ExpiryDate: &exp,
			}
			got, reason := evaluateTypedControlAt("yes_with_expiry_date", ans, map[string]any{}, noon)
			if got != tc.want {
				t.Fatalf("got %q (%s), want %q", got, reason, tc.want)
			}
		})
	}
}
