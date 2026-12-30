"use client";

export type MetricIconKind =
  | "vendors"
  | "shield"
  | "risk"
  | "fixes"
  | "globe"
  | "lock"
  | "bookmark"
  | "inbox"
  | "clients";

export function MetricIcon({ kind }: { kind: MetricIconKind }) {
  return (
    <span aria-hidden="true" className={`cm-kpi-icon cm-kpi-icon-${kind}`}>
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
        {kind === "vendors" && (
          <>
            <rect x="3.5" y="4.5" width="10" height="15" rx="1.8" />
            <path d="M13.5 9.5h5a1.8 1.8 0 0 1 1.8 1.8v8.2h-6.8" />
            <path d="M7 8.5h3M7 12h3M7 15.5h3M16.5 13.5h1M16.5 16.5h1" />
          </>
        )}
        {kind === "shield" && (
          <>
            <path d="M12 3.2 5 6.2v5.4c0 4.5 3 8.1 7 9.4 4-1.3 7-4.9 7-9.4V6.2L12 3.2Z" />
            <path className="cm-kpi-check" d="m9.2 12.1 1.9 1.9 3.9-4.1" />
          </>
        )}
        {kind === "risk" && (
          <>
            <path d="M10.4 4.4 3.3 16.7a1.8 1.8 0 0 0 1.6 2.7h14.2a1.8 1.8 0 0 0 1.6-2.7L13.6 4.4a1.8 1.8 0 0 0-3.2 0Z" />
            <path d="M12 9.5v4" />
            <circle cx="12" cy="16.2" r="0.85" fill="currentColor" stroke="none" />
          </>
        )}
        {kind === "fixes" && (
          <>
            <rect x="4" y="4" width="16" height="16" rx="3" />
            <path d="m8.2 10 1.4 1.4 2.6-2.8M14.2 10h2M8.2 15l1.4 1.4 2.6-2.8M14.2 15h2" />
          </>
        )}
        {kind === "globe" && (
          <>
            <circle cx="12" cy="12" r="8.5" />
            <ellipse cx="12" cy="12" rx="3.8" ry="8.5" />
            <path d="M3.8 9.2h16.4M3.8 14.8h16.4" />
          </>
        )}
        {kind === "lock" && (
          <>
            <rect x="5" y="10.5" width="14" height="9.5" rx="2.2" />
            <path d="M8.5 10.5V7.8a3.5 3.5 0 1 1 7 0v2.7" />
            <circle cx="12" cy="15.2" r="1.15" fill="currentColor" stroke="none" />
          </>
        )}
        {kind === "bookmark" && (
          <>
            <path d="M6.5 4.5h11a1.5 1.5 0 0 1 1.5 1.5v14l-7-4-7 4V6a1.5 1.5 0 0 1 1.5-1.5Z" />
            <path d="M9.5 9.5h5" />
          </>
        )}
        {kind === "inbox" && (
          <>
            <rect x="3.5" y="5.5" width="17" height="13" rx="2.2" />
            <path d="m4.5 7.2 7.5 5.3 7.5-5.3" />
          </>
        )}
        {kind === "clients" && (
          <>
            <circle cx="8.5" cy="9" r="2.8" />
            <circle cx="16" cy="10" r="2.2" />
            <path d="M3.8 18.8c.5-2.8 2.4-4.3 4.7-4.3s4.2 1.5 4.7 4.3" />
            <path d="M14.2 15.2c2.1.2 3.7 1.4 4.1 3.6" />
          </>
        )}
      </svg>
    </span>
  );
}
