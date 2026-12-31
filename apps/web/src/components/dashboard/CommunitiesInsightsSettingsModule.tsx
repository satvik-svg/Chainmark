"use client";

import { useEffect, useRef, useState } from "react";
import { Search, Download } from "lucide-react";
import { apiFetch, formatLabel } from "@/lib/api";
import { InfoTip } from "@/components/ui/InfoTip";
import { Skeleton } from "@/components/ui/Skeleton";

const INPUT_CLS =
  "h-9 rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] px-3 text-[13px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/50 focus:outline-none";

const BTN_PRIMARY =
  "inline-flex min-h-9 items-center whitespace-nowrap justify-center gap-1.5 rounded-[8px] bg-[#172235] px-4 text-[13px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#304663] active:scale-[0.98]";

const BTN_SECONDARY =
  "inline-flex min-h-9 items-center whitespace-nowrap justify-center gap-1.5 rounded-[8px] border border-[#172235]/12 bg-[#E1E9F7] px-3.5 text-[13px] font-medium text-[#172235] transition-[background-color,transform] duration-150 hover:bg-[#CCD7E8] active:scale-[0.98]";

type InsightFilter = { control_code: string; criticality: string };

function toInsightFilter(query: any): InsightFilter {
  return { control_code: String(query?.control_code ?? "").trim(), criticality: String(query?.criticality ?? "") };
}

function sameFilter(a: InsightFilter, b: InsightFilter): boolean {
  return a.control_code === b.control_code && a.criticality === b.criticality;
}

function describeFilter(f: InsightFilter): string {
  return `${f.control_code || "All controls"} · ${f.criticality ? formatLabel(f.criticality) : "All criticalities"}`;
}

function formatAuditAction(action: string): string {
  const map: Record<string, string> = {
    "vendor.private_created": "Created private vendor",
    "connection.updated": "Updated vendor settings",
    "connection.upgraded_to_network": "Invited vendor to take over profile",
    "document.uploaded": "Uploaded document",
    "evidence.linked": "Linked evidence to control",
    "evidence.unlinked": "Unlinked evidence from control",
    "assessment.answers_saved": "Saved security profile answers",
    "assessment.scoping_updated": "Updated scoping answers",
    "risk.created": "Logged risk",
    "risk.updated": "Updated risk",
    "remediation.created": "Assigned fix task",
    "remediation.status_changed": "Updated fix status",
    "remediation.pushed_to_jira": "Pushed fix to Jira",
    "threat.published": "Published threat alert",
    "threat.responded": "Responded to threat alert",
    "invite_link.created": "Created invite link",
    "invite_link.accepted": "Accepted invite link",
    "invite_link.revoked": "Revoked invite link",
    "org.updated": "Updated organisation",
    "federated.sub_entity_added": "Added subsidiary",
    "federated.sub_entity_removed": "Removed subsidiary",
    "community.left": "Left an industry group",
    "integration.updated": "Updated integration",
    "integration.jira_inbound_synced": "Synced status from Jira",
    "auth.password_changed": "Changed password",
    "review.in_review": "Started vendor review",
    "review.reviewed": "Completed vendor review",
    "review.reviewed_approved": "Approved vendor",
    "review.reviewed_rejected": "Rejected vendor",
    "review.rejection_undone": "Undid vendor rejection",
    "review.not_started": "Reset vendor review",
  };
  return map[action] || formatLabel(action.replace(/\./g, " "));
}

function formatResourceType(resourceType?: string): string {
  const map: Record<string, string> = {
    critical_supplier_edge: "4th-party vendor",
    emerging_threat: "Threat alert",
    invite_link: "Invite link",
    remediation_request: "Fix task",
    connection: "Vendor connection",
    organisation: "Organisation",
    community: "Industry group",
    policy: "Policy",
    risk: "Risk",
    document: "Document",
  };
  const key = String(resourceType || "").toLowerCase();
  if (map[key]) return map[key];
  return key ? formatLabel(key.replace(/supplier/g, "vendor").replace(/_/g, " ")) : "Workspace";
}

function formatSourceLayer(layer?: string): string {
  if (!layer || layer === "unanswered") return "Not answered";
  if (layer === "vendor_official") return "Vendor profile";
  if (layer === "client_ai_private") return "Client private record";
  return formatLabel(layer);
}

export function InsightsAuditModule({ onNotify }: { onNotify: (m: string) => void }) {
  const [controlCode, setControlCode] = useState("D.1");
  const [controls, setControls] = useState<any[]>([]);
  const [controlMenuOpen, setControlMenuOpen] = useState(false);
  const [criticality, setCriticality] = useState("");
  const [results, setResults] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [queryLoading, setQueryLoading] = useState(true);
  const [auditLoading, setAuditLoading] = useState(true);
  const [savedFilters, setSavedFilters] = useState<InsightFilter[]>([]);
  const [savedState, setSavedState] = useState<"loading" | "ready" | "failed">("loading");
  const [saving, setSaving] = useState(false);
  const latestRun = useRef(0);

  const currentFilter = toInsightFilter({ control_code: controlCode, criticality });

  async function runQuery(filter: InsightFilter) {
    // Only the newest run may fill the table, whichever answer arrives last.
    const run = ++latestRun.current;
    setQueryLoading(true);
    try {
      const res = await apiFetch("/api/v1/insights/query", {
        method: "POST",
        body: JSON.stringify(filter),
      });
      if (run === latestRun.current) setResults(res.results || []);
    } catch (e: any) {
      if (run === latestRun.current) {
        setResults([]);
        onNotify(e?.message || "Could not run the query");
      }
    } finally {
      if (run === latestRun.current) setQueryLoading(false);
    }
  }

  async function loadSaved() {
    try {
      const res = await apiFetch("/api/v1/insights/saved-queries");
      // The same filter may have been saved more than once; list it once.
      const unique: InsightFilter[] = [];
      for (const sq of res.saved_queries || []) {
        const filter = toInsightFilter(sq.query);
        if (!unique.some((u) => sameFilter(u, filter))) unique.push(filter);
      }
      setSavedFilters(unique);
      setSavedState("ready");
    } catch {
      setSavedState("failed");
    }
  }

  async function saveQuery() {
    if (savedFilters.some((f) => sameFilter(f, currentFilter))) {
      onNotify("This query is already saved");
      return;
    }
    setSaving(true);
    try {
      await apiFetch("/api/v1/insights/saved-queries", {
        method: "POST",
        body: JSON.stringify({ name: `Check ${currentFilter.control_code || "all controls"}`, query: currentFilter }),
      });
      onNotify("Query saved");
      await loadSaved();
    } catch (e: any) {
      onNotify(e?.message || "Could not save the query");
    } finally {
      setSaving(false);
    }
  }

  function openSaved(filter: InsightFilter) {
    setControlCode(filter.control_code);
    setCriticality(filter.criticality);
    runQuery(filter);
  }

  async function loadAudit() {
    try {
      const res = await apiFetch("/api/v1/audit-logs");
      setAuditLogs(res.audit_logs || []);
    } finally {
      setAuditLoading(false);
    }
  }

  useEffect(() => {
    runQuery(currentFilter);
    loadSaved();
    loadAudit().catch(() => {});
    apiFetch("/api/v1/framework/active").then((f) => setControls(f.controls || [])).catch(() => {});
  }, []);

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <div>
          <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#172235]">Reports and history</h1>
          <p className="mt-1 text-[14px] text-[#546174]">
            Compare one security answer across all your vendors, and download a record of everything done here.
          </p>
        </div>

        <div className="space-y-4 rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-4 print:hidden">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex w-full items-center gap-1.5 sm:w-auto">
              <div className="relative min-w-0 flex-1 sm:flex-none">
                <input
                  value={controlCode}
                  onFocus={() => setControlMenuOpen(true)}
                  onBlur={() => setTimeout(() => setControlMenuOpen(false), 150)}
                  onChange={(e) => {
                    setControlCode(e.target.value);
                    setControlMenuOpen(true);
                  }}
                  placeholder="Search control (e.g. D.1)"
                  aria-label="Search control code or name"
                  className={`w-full sm:w-64 ${INPUT_CLS}`}
                />
                {controlMenuOpen && controls.length > 0 && (() => {
                  const q = controlCode.trim().toLowerCase();
                  const filtered = controls
                    .filter((c) => !q || String(c.code || "").toLowerCase().includes(q) || String(c.title || "").toLowerCase().includes(q))
                    .slice(0, 10);
                  if (filtered.length === 0) return null;
                  return (
                    <ul
                      role="listbox"
                      className="absolute left-0 top-full z-30 mt-1 max-h-60 w-[min(320px,calc(100vw-48px))] overflow-y-auto rounded-[10px] border border-[#172235]/12 bg-[#FFFFFF] py-1 shadow-[0_12px_32px_rgba(23,34,53,0.14)]"
                    >
                      {filtered.map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setControlCode(c.code);
                              setControlMenuOpen(false);
                              runQuery(toInsightFilter({ control_code: c.code, criticality }));
                            }}
                            className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12.5px] text-[#172235] hover:bg-[#EDF3FC]"
                          >
                            <span className="shrink-0 font-mono font-medium text-[#2456A2]">{c.code}</span>
                            <span className="truncate text-[#39475C]">{c.title}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  );
                })()}
              </div>
              <InfoTip align="left" text="Look up one security control across all vendors (e.g. D.1 = MFA, B.2 = SOC 2, K.1 = AI data use)." />
            </div>
            <select value={criticality} onChange={(e) => setCriticality(e.target.value)} className={INPUT_CLS}>
              <option value="">All criticalities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
            <button onClick={() => runQuery(currentFilter)} className={BTN_PRIMARY}>
              <Search className="h-3.5 w-3.5" strokeWidth={1.5} />
              Run query
            </button>
            <button onClick={saveQuery} disabled={saving || savedState === "loading"} className={`${BTN_SECONDARY} disabled:opacity-60`}>
              {saving ? "Saving…" : "Save query"}
            </button>
          </div>

          <div className="border-t border-[#172235]/8 pt-3">
            <h2 className="text-[13px] font-medium text-[#172235]">Saved queries</h2>
            {savedState === "loading" && <Skeleton className="mt-2 h-8 w-40" />}
            {savedState === "failed" && (
              <p className="mt-1 text-[13px] text-[#546174]">Saved queries could not be loaded. Refresh the page to try again.</p>
            )}
            {savedState === "ready" && savedFilters.length === 0 && (
              <p className="mt-1 text-[13px] text-[#546174]">None yet. Choose a filter above and select Save query.</p>
            )}
            {savedState === "ready" && savedFilters.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-2">
                {savedFilters.map((f) => {
                  const active = sameFilter(f, currentFilter);
                  return (
                    <li key={`${f.control_code}|${f.criticality}`}>
                      <button
                        onClick={() => openSaved(f)}
                        aria-pressed={active}
                        className={`inline-flex min-h-8 items-center rounded-[8px] border px-3 text-[13px] transition-colors duration-150 ${
                          active
                            ? "border-[#2456A2]/50 bg-[#DFE8F6] font-medium text-[#2456A2]"
                            : "border-[#172235]/10 bg-[#FFFFFF] text-[#39475C] hover:bg-[#DFE8F6]"
                        }`}
                      >
                        {describeFilter(f)}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        <div className="w-full overflow-x-auto rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8]">
          <table className="w-full min-w-[540px] text-left">
            <thead>
              <tr className="border-b border-[#172235]/8 text-[12px] text-[#546174]">
                <th className="px-5 py-3 font-normal">Vendor</th>
                <th className="px-5 py-3 font-normal">Control</th>
                <th className="px-5 py-3 font-normal">Recorded value</th>
                <th className="px-5 py-3 font-normal">Source</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#172235]/6 text-[13px]">
              {queryLoading && (
                <>
                  {Array.from({ length: 3 }).map((_, i) => (
                    <tr key={i}>
                      <td className="px-5 py-3"><Skeleton className="h-4 w-36" /></td>
                      <td className="px-5 py-3"><Skeleton className="h-4 w-48" /></td>
                      <td className="px-5 py-3"><Skeleton className="h-4 w-20" /></td>
                      <td className="px-5 py-3"><Skeleton className="h-4 w-24" /></td>
                    </tr>
                  ))}
                </>
              )}
              {!queryLoading && results.length === 0 && (
                <tr><td colSpan={4} className="px-5 py-8 text-center text-[#546174]">No matching records for this filter</td></tr>
              )}
              {!queryLoading && results.map((r, i) => (
                <tr key={i}>
                  <td className="px-5 py-3 font-medium text-[#172235]">{r.supplier_name}</td>
                  <td className="px-5 py-3"><span className="font-mono text-[#2456A2]">{r.control_code}</span> · {r.control_title}</td>
                  <td className="px-5 py-3 font-mono text-[12px] text-[#39475C]">
                    {r.value?.bool === true
                      ? "Yes"
                      : r.value?.bool === false
                      ? "No"
                      : r.value?.number !== undefined
                      ? String(r.value.number)
                      : Array.isArray(r.value?.selected)
                      ? r.value.selected.join(", ")
                      : Object.keys(r.value || {}).length === 0
                      ? "Unanswered"
                      : JSON.stringify(r.value)}
                  </td>
                  <td className="px-5 py-3 text-[12px] text-[#546174]">{formatSourceLayer(r.source_layer)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Immutable Audit Log */}
      <div className="space-y-4 border-t border-[#172235]/8 pt-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-[20px] font-medium text-[#172235]">Audit log</h2>
            <p className="mt-0.5 text-[13px] text-[#546174]">Timestamped history of workspace activity.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <button
              type="button"
              onClick={() => window.print()}
              className={BTN_SECONDARY}
            >
              <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
              Print / Save as PDF
            </button>
            <a href="/api/v1/audit-logs/export.csv" className={BTN_SECONDARY}>
              <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
              Export CSV
            </a>
          </div>
        </div>

        <div className="w-full overflow-x-auto rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8]">
          <table className="w-full min-w-[540px] text-left">
            <thead>
              <tr className="border-b border-[#172235]/8 text-[12px] text-[#546174]">
                <th className="px-5 py-3 font-normal">Time</th>
                <th className="px-5 py-3 font-normal">Actor</th>
                <th className="px-5 py-3 font-normal">Action</th>
                <th className="px-5 py-3 font-normal">Item</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#172235]/6 text-[13px]">
              {auditLoading && (
                <>
                  {Array.from({ length: 5 }).map((_, i) => (
                    <tr key={i}>
                      <td className="px-5 py-2.5"><Skeleton className="h-4 w-40" /></td>
                      <td className="px-5 py-2.5"><Skeleton className="h-4 w-32" /></td>
                      <td className="px-5 py-2.5"><Skeleton className="h-4 w-28" /></td>
                      <td className="px-5 py-2.5"><Skeleton className="h-4 w-24" /></td>
                    </tr>
                  ))}
                </>
              )}
              {!auditLoading && auditLogs.slice(0, 25).map((al) => (
                <tr key={al.id}>
                  <td className="px-5 py-2.5 text-[12px] tabular-nums text-[#546174]">
                    {new Date(al.created_at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                  </td>
                  <td className="px-5 py-2.5 text-[#172235]">{al.actor_label}</td>
                  <td className="px-5 py-2.5 font-medium text-[#2456A2]">{formatAuditAction(al.action)}</td>
                  <td className="px-5 py-2.5 text-[12px] text-[#546174]">{formatResourceType(al.resource_type)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
