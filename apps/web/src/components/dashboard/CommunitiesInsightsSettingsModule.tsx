"use client";

import { useEffect, useRef, useState } from "react";
import { Search, Download, ShieldCheck, Cable, Webhook, KeyRound, MessageSquareText, GitMerge, Users } from "lucide-react";
import { apiFetch, formatLabel } from "@/lib/api";
import { StatusIndicator } from "@/components/ui/BrandMark";
import { CardsGridSkeleton, SettingsSkeleton, Skeleton } from "@/components/ui/Skeleton";

const INPUT_CLS =
  "h-9 rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] px-3 text-[13px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/50 focus:outline-none";

const BTN_PRIMARY =
  "inline-flex min-h-9 items-center whitespace-nowrap justify-center gap-1.5 rounded-[8px] bg-[#172235] px-4 text-[13px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#304663] active:scale-[0.98]";

const BTN_SECONDARY =
  "inline-flex min-h-9 items-center whitespace-nowrap justify-center gap-1.5 rounded-[8px] border border-[#172235]/12 bg-[#E1E9F7] px-3.5 text-[13px] font-medium text-[#172235] transition-[background-color,transform] duration-150 hover:bg-[#CCD7E8] active:scale-[0.98]";

export function CommunitiesFederatedModule({ onNotify }: { onNotify: (m: string) => void }) {
  const [communities, setCommunities] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeComm, setActiveComm] = useState<string | null>(null);
  const [posts, setPosts] = useState<any[]>([]);
  const [postsLoading, setPostsLoading] = useState(false);
  const [postForm, setPostForm] = useState({ title: "", body: "" });
  const [fed, setFed] = useState<any>(null);
  const [subForm, setSubForm] = useState({ name: "", domain: "" });
  const [commForm, setCommForm] = useState({ title: "", body: "" });
  const signalsRef = useRef<HTMLDivElement | null>(null);

  async function load() {
    try {
      const [cRes, fRes] = await Promise.all([apiFetch("/api/v1/communities"), apiFetch("/api/v1/federated/overview")]);
      const list = cRes.communities || [];
      setCommunities(list);
      setFed(fRes);
      // Automatically keep the first joined community open across page reloads so posts stay visible
      if (!activeComm) {
        const joined = list.find((c: any) => c.is_member);
        if (joined) {
          setActiveComm(joined.id);
          setPostsLoading(true);
          apiFetch(`/api/v1/communities/${joined.id}/posts`)
            .then((r) => setPosts(r.posts || []))
            .catch(() => {})
            .finally(() => setPostsLoading(false));
        }
      }
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { load().catch(() => {}); }, []);

  async function openComm(id: string, scroll = false) {
    setActiveComm(id);
    setPostsLoading(true);
    if (scroll) {
      setTimeout(() => signalsRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 40);
    }
    try {
      const res = await apiFetch(`/api/v1/communities/${id}/posts`);
      setPosts(res.posts || []);
    } catch (err: any) {
      onNotify(err?.message || "Failed to load community signals");
    } finally {
      setPostsLoading(false);
    }
  }

  const activeCommunityObj = communities.find((c) => c.id === activeComm);

  return (
    <div className="space-y-8">
      <div className="space-y-5">
        <div>
          <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#172235]">Communities</h1>
          <p className="mt-1 text-[14px] text-[#546174]">
            Join industry peer groups to share and read security warnings from other organisations in your sector.
          </p>
        </div>

        {loading ? (
          <CardsGridSkeleton count={5} />
        ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {communities.map((c) => {
            const isSelected = activeComm === c.id;
            return (
            <div
              key={c.id}
              className={`flex flex-col justify-between rounded-[14px] border p-5 transition-colors ${
                isSelected
                  ? "border-[#2456A2] bg-[#F1F4F8] ring-1 ring-[#2456A2]/25"
                  : "border-[#172235]/8 bg-[#F1F4F8]"
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-medium text-[#2456A2]">{c.sector}</span>
                  <div className="flex items-center gap-2">
                    {c.is_member && (
                      <span className="rounded-full bg-[#15604D]/12 px-2 py-0.5 text-[10px] font-medium text-[#15604D]">
                        Joined
                      </span>
                    )}
                    <span className="font-mono text-[11px] text-[#546174]">{c.member_count} {c.member_count === 1 ? "org" : "orgs"}</span>
                  </div>
                </div>
                <div className="mt-2.5 text-[15px] font-semibold text-[#172235]">{c.name}</div>
                <p className="mt-1 text-[13px] leading-[1.5] text-[#39475C]">{c.description}</p>
              </div>
              <div className="mt-5">
                {!c.is_member ? (
                  <button
                    onClick={async () => {
                      try {
                        await apiFetch(`/api/v1/communities/${c.id}/join`, { method: "POST" });
                        onNotify(`Joined ${c.name}`);
                        await load();
                        await openComm(c.id, true);
                      } catch (err: any) {
                        onNotify(err?.message || "Could not join group");
                      }
                    }}
                    className={BTN_PRIMARY}
                  >
                    Join group
                  </button>
                ) : (
                  <button
                    onClick={() => openComm(c.id, true)}
                    className={isSelected ? BTN_PRIMARY : BTN_SECONDARY}
                  >
                    {isSelected ? "Viewing feed" : "Open feed"}
                  </button>
                )}
              </div>
            </div>
            );
          })}
        </div>
        )}

        {activeComm && (
          <div ref={signalsRef} className="rounded-[14px] border border-[#2456A2]/25 bg-[#F1F4F8] p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#172235]/8 pb-4">
              <div>
                <div className="text-[16px] font-semibold text-[#172235]">
                  {activeCommunityObj ? `${activeCommunityObj.name} — Security feed` : "Community feed"}
                </div>
                {activeCommunityObj && (
                  <div className="mt-0.5 text-[12px] text-[#546174]">
                    {activeCommunityObj.sector} · {activeCommunityObj.member_count} member organisations
                  </div>
                )}
              </div>
              <span className="rounded-full border border-[#172235]/10 bg-[#FFFFFF] px-2.5 py-0.5 font-mono text-[12px] text-[#546174]">
                {posts.length} {posts.length === 1 ? "post" : "posts"}
              </span>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await apiFetch(`/api/v1/communities/${activeComm}/posts`, { method: "POST", body: JSON.stringify(postForm) });
                  setPostForm({ title: "", body: "" });
                  onNotify("Posted to community feed");
                  await openComm(activeComm);
                } catch (err: any) {
                  onNotify(err?.message || "Could not post message");
                }
              }}
              className="grid gap-3 md:grid-cols-12"
            >
              <input
                required
                value={postForm.title}
                onChange={(e) => setPostForm({ ...postForm, title: e.target.value })}
                placeholder="Headline (e.g. Phishing wave targeting HR portals)"
                className={`md:col-span-4 ${INPUT_CLS}`}
              />
              <input
                required
                value={postForm.body}
                onChange={(e) => setPostForm({ ...postForm, body: e.target.value })}
                placeholder="Details or warning for peers in this group"
                className={`md:col-span-6 ${INPUT_CLS}`}
              />
              <button type="submit" className={`md:col-span-2 ${BTN_PRIMARY}`}>Post to group</button>
            </form>
            {postsLoading ? (
              <div className="space-y-3 pt-1">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : posts.length === 0 ? (
              <div className="rounded-[10px] border border-dashed border-[#172235]/12 bg-[#FFFFFF] px-4 py-6 text-center text-[13px] text-[#546174]">
                No posts in <span className="font-medium text-[#172235]">{activeCommunityObj?.name || "this group"}</span> yet. Share the first security warning or note above.
              </div>
            ) : (
              <div className="space-y-2.5">
                {posts.map((p) => (
                  <div key={p.id} className="rounded-[10px] border border-[#172235]/8 bg-[#FFFFFF] p-4 text-[13px]">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="font-medium text-[#172235]">{p.title}</div>
                      <div className="font-mono text-[11px] text-[#546174]">
                        {p.author_name} · {p.org_name}
                      </div>
                    </div>
                    <p className="mt-1.5 leading-[1.5] text-[#39475C]">{p.body}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Parent & Subsidiary Companies */}
      <div className="space-y-5 border-t border-[#172235]/8 pt-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-[#172235]">Parent & subsidiary groups</h2>
            <p className="mt-1 text-[13px] text-[#546174]">
              Link branch or child companies under your organisation to see combined vendor totals, open risks, and send group-wide notices.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[12px]">
            <span className="rounded-[8px] border border-[#172235]/10 bg-[#F1F4F8] px-3 py-1.5 text-[#39475C]">
              {(fed?.sub_entities || []).length} subsidiaries
            </span>
            <span className="rounded-[8px] border border-[#172235]/10 bg-[#F1F4F8] px-3 py-1.5 text-[#39475C]">
              {fed?.rolled_up_vendors || 0} vendors
            </span>
            <span className="rounded-[8px] border border-[#172235]/10 bg-[#F1F4F8] px-3 py-1.5 text-[#39475C]">
              {fed?.rolled_up_risks || 0} open risks
            </span>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-4">
            <div>
              <div className="text-[15px] font-semibold text-[#172235]">Linked subsidiaries</div>
              <p className="mt-0.5 text-[12px] text-[#546174]">Add a child company or regional branch owned by your group.</p>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await apiFetch("/api/v1/federated/sub-entities", { method: "POST", body: JSON.stringify(subForm) });
                  setSubForm({ name: "", domain: "" });
                  onNotify("Subsidiary linked");
                  await load();
                } catch (err: any) {
                  onNotify(err?.message || "Could not link subsidiary");
                }
              }}
              className="space-y-3"
            >
              <div className="grid gap-2.5 sm:grid-cols-2">
                <input
                  required
                  value={subForm.name}
                  onChange={(e) => setSubForm({ ...subForm, name: e.target.value })}
                  placeholder="Subsidiary name (e.g. Acme Europe)"
                  className={INPUT_CLS}
                />
                <input
                  value={subForm.domain}
                  onChange={(e) => setSubForm({ ...subForm, domain: e.target.value })}
                  placeholder="Domain (e.g. acme.eu)"
                  className={INPUT_CLS}
                />
              </div>
              <button type="submit" className={BTN_PRIMARY}>Link subsidiary</button>
            </form>
            {(fed?.sub_entities || []).length === 0 ? (
              <div className="rounded-[10px] border border-dashed border-[#172235]/12 bg-[#FFFFFF] px-4 py-5 text-center text-[13px] text-[#546174]">
                No subsidiaries linked yet. Standalone companies can skip this section.
              </div>
            ) : (
              <div className="space-y-2">
                {(fed?.sub_entities || []).map((se: any) => (
                  <div key={se.id} className="flex items-center justify-between rounded-[10px] border border-[#172235]/8 bg-[#FFFFFF] px-4 py-3 text-[13px]">
                    <span className="font-medium text-[#172235]">{se.name}</span>
                    <span className="font-mono text-[12px] text-[#546174]">{se.vendor_count} vendors · {se.open_risks} risks</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-4">
            <div>
              <div className="text-[15px] font-semibold text-[#172235]">Group announcements</div>
              <p className="mt-0.5 text-[12px] text-[#546174]">Send one security notice from headquarters to all linked subsidiaries.</p>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await apiFetch("/api/v1/federated/communications", { method: "POST", body: JSON.stringify(commForm) });
                  setCommForm({ title: "", body: "" });
                  onNotify("Announcement sent to all subsidiaries");
                  await load();
                } catch (err: any) {
                  onNotify(err?.message || "Could not send announcement");
                }
              }}
              className="space-y-3"
            >
              <input
                required
                value={commForm.title}
                onChange={(e) => setCommForm({ ...commForm, title: e.target.value })}
                placeholder="Notice title (e.g. Enable MFA by Friday)"
                className={`w-full ${INPUT_CLS}`}
              />
              <textarea
                required
                rows={2}
                value={commForm.body}
                onChange={(e) => setCommForm({ ...commForm, body: e.target.value })}
                placeholder="Write instructions for all linked subsidiaries"
                className="w-full rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] p-3 text-[13px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/50 focus:outline-none"
              />
              <button type="submit" className={BTN_PRIMARY}>Send to all subsidiaries</button>
            </form>
            {(fed?.communications || []).length === 0 ? (
              <div className="rounded-[10px] border border-dashed border-[#172235]/12 bg-[#FFFFFF] px-4 py-5 text-center text-[13px] text-[#546174]">
                No group announcements sent yet.
              </div>
            ) : (
              <div className="space-y-2">
                {(fed?.communications || []).map((c: any) => (
                  <div key={c.id} className="rounded-[10px] border border-[#172235]/8 bg-[#FFFFFF] px-4 py-3 text-[13px]">
                    <div className="font-medium text-[#172235]">{c.title}</div>
                    <p className="mt-1 text-[#39475C]">{c.body}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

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

export function InsightsAuditModule({ onNotify }: { onNotify: (m: string) => void }) {
  const [controlCode, setControlCode] = useState("D.1");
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
  }, []);

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <div>
          <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#172235]">Insights & audit</h1>
          <p className="mt-1 text-[14px] text-[#546174]">
            Search vendor controls and export audit history.
          </p>
        </div>

        <div className="space-y-4 rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-4">
          <div className="flex flex-wrap gap-2">
            <input value={controlCode} onChange={(e) => setControlCode(e.target.value)} placeholder="Control code (e.g. D.1, K.1)" className={`w-48 font-mono ${INPUT_CLS}`} />
            <select value={criticality} onChange={(e) => setCriticality(e.target.value)} className={INPUT_CLS}>
              <option value="">All criticalities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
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

        <div className="overflow-hidden rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8]">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-[#172235]/8 text-[12px] text-[#546174]">
                <th className="px-5 py-3 font-normal">Supplier</th>
                <th className="px-5 py-3 font-normal">Control</th>
                <th className="px-5 py-3 font-normal">Recorded value</th>
                <th className="px-5 py-3 font-normal">Source layer</th>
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
                  <td className="px-5 py-3 font-mono text-[12px] text-[#546174]">{r.source_layer}</td>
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
          <a href="/api/v1/audit-logs/export.csv" className={BTN_SECONDARY}>
            <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
            Export CSV
          </a>
        </div>

        <div className="overflow-hidden rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8]">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-[#172235]/8 text-[12px] text-[#546174]">
                <th className="px-5 py-3 font-normal">Timestamp (UTC)</th>
                <th className="px-5 py-3 font-normal">Actor</th>
                <th className="px-5 py-3 font-normal">Action</th>
                <th className="px-5 py-3 font-normal">Resource</th>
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
                  <td className="px-5 py-2.5 font-mono text-[12px] tabular-nums text-[#546174]">{new Date(al.created_at).toISOString()}</td>
                  <td className="px-5 py-2.5 text-[#172235]">{al.actor_label}</td>
                  <td className="px-5 py-2.5 font-mono text-[12px] text-[#2456A2]">{al.action}</td>
                  <td className="px-5 py-2.5 font-mono text-[12px] text-[#546174]">{al.resource_type} · {al.resource_id?.slice(0, 8)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function SettingsIntegrationsModule({ viewer = false, onNotify }: { viewer?: boolean; onNotify: (m: string) => void }) {
  const [org, setOrg] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [mfaSetup, setMfaSetup] = useState<any>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [mfaCurrentCode, setMfaCurrentCode] = useState("");
  const [me, setMe] = useState<any>(null);
  const [integrations, setIntegrations] = useState<any[]>([]);
  const [jiraInbound, setJiraInbound] = useState<any>(null);
  const [sso, setSso] = useState({ provider: "oidc", enforced: false, default_role: "analyst", issuer_or_metadata: "", client_id: "", client_secret: "" });
  const [slackURL, setSlackURL] = useState("");
  const [jira, setJira] = useState({ base_url: "", project_key: "", email: "", api_token: "" });
  const [webhooks, setWebhooks] = useState<any[]>([]);
  const [whForm, setWhForm] = useState({ name: "Procurement ERP", target_url: "" });
  const [createdSecret, setCreatedSecret] = useState("");
  const [apiKeys, setApiKeys] = useState<any[]>([]);
  const [newKeyName, setNewKeyName] = useState("");
  const [newKeyRole, setNewKeyRole] = useState("analyst");
  const [createdApiKey, setCreatedApiKey] = useState("");
  const [customQs, setCustomQs] = useState<any[]>([]);
  const [cqForm, setCqForm] = useState({ title: "", question_text: "" });
  const [merges, setMerges] = useState<any[]>([]);
  const [teamUsers, setTeamUsers] = useState<any[]>([]);
  const [inviteUserForm, setInviteUserForm] = useState({ email: "", role: "analyst" });

  async function load() {
    // One unavailable panel should not blank the whole settings page.
    const safe = (path: string) => apiFetch(path).catch(() => null);
    const [oRes, wRes, kRes, cqRes, mRes, ssoRes, uRes, sRes, iRes] = await Promise.all([
      safe("/api/v1/org"),
      safe("/api/v1/webhooks"),
      safe("/api/v1/auth/api-keys"),
      safe("/api/v1/custom-questions"),
      safe("/api/v1/merge-requests"),
      safe("/api/v1/sso/config"),
      safe("/api/v1/org/users"),
      safe("/api/v1/auth/session"),
      safe("/api/v1/integrations"),
    ]);
    setOrg(oRes);
    setWebhooks(wRes?.webhooks || []);
    setApiKeys(kRes?.api_keys || []);
    setCustomQs(cqRes?.custom_questions || []);
    setMerges(mRes?.merge_requests || []);
    setTeamUsers(uRes?.users || []);
    setMe(sRes);
    setIntegrations(iRes?.integrations || []);
    if (ssoRes?.configured) {
      setSso((prev) => ({ ...prev, ...ssoRes, client_secret: "" }));
    }
    setLoading(false);
  }
  useEffect(() => { load().catch(() => setLoading(false)); }, []);

  /** Runs a settings action, reporting failures (403s for non-admins included) instead of throwing. */
  async function run(action: () => Promise<void>) {
    try {
      await action();
    } catch (err: any) {
      onNotify(err?.message || "Request failed");
    }
  }

  const myRole: string = me?.active_org?.role || "";
  const isAdmin = myRole === "owner" || myRole === "admin";
  const isViewer = viewer || myRole === "viewer";
  const mfaEnabled = !!me?.user?.mfa_enabled;
  const slackIntegration = integrations.find((i) => i.provider === "slack");
  const jiraIntegration = integrations.find((i) => i.provider === "jira");
  const keyRoles = ["viewer", "analyst", "admin"].filter((r) => ({ viewer: 0, analyst: 1, admin: 2 } as any)[r] <= ({ viewer: 0, analyst: 1, admin: 2, owner: 2 } as any)[myRole || "viewer"]);

  if (loading) return <SettingsSkeleton />;

  return (
    <div className="settings-panel space-y-6">
      <div className="overview-banner">
        <div>
        <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#172235]">Settings & integrations</h1>
        <p className="mt-1 text-[14px] text-[#546174]">
          Manage account security, connected services and team access.
        </p>
        </div>
        <i aria-hidden="true" className="etch step-03" />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* AI Toggle + TOTP MFA */}
        <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2><ShieldCheck aria-hidden="true" />AI controls & TOTP MFA</h2>
            {org && (
              <button
                disabled={!isAdmin}
                title={isAdmin ? undefined : "Only owners and admins can change this"}
                onClick={() => run(async () => {
                  await apiFetch("/api/v1/org", { method: "PATCH", body: JSON.stringify({ ai_enabled: !org.ai_enabled }) });
                  onNotify(`AI features ${!org.ai_enabled ? "enabled" : "disabled"}`);
                  await load();
                })}
                className={`h-8 rounded-[6px] px-3 font-mono text-[12px] font-medium ${org.ai_enabled ? "bg-[#2456A2] text-white" : "border border-[#172235]/12 bg-[#E1E9F7] text-[#39475C]"}`}
              >
                AI: {org.ai_enabled ? "On" : "Off"}
              </button>
            )}
          </div>
          <div className="border-t border-[#172235]/6 pt-4 space-y-3">
            <div className="text-[13px] text-[#39475C]">
              Two-factor authentication (authenticator app){" "}
              <span className={`font-mono text-[12px] ${mfaEnabled ? "text-[#15604D]" : "text-[#546174]"}`}>{mfaEnabled ? "· on" : "· off"}</span>
            </div>
            {!mfaSetup ? (
              <div className="flex flex-wrap gap-2">
                {mfaEnabled && (
                  <input value={mfaCurrentCode} onChange={(e) => setMfaCurrentCode(e.target.value.replace(/\D/g, ""))} inputMode="numeric" maxLength={6} placeholder="Current 6-digit code" className={`flex-1 font-mono ${INPUT_CLS}`} />
                )}
                <button
                  onClick={() => run(async () => {
                    const res = await apiFetch("/api/v1/auth/mfa/totp/setup", { method: "POST", body: JSON.stringify(mfaEnabled ? { current_code: mfaCurrentCode } : {}) });
                    setMfaCurrentCode("");
                    setMfaSetup(res);
                  })}
                  className={BTN_SECONDARY}
                >
                  {mfaEnabled ? "Replace authenticator" : "Generate TOTP secret"}
                </button>
              </div>
            ) : (
              <div className="space-y-3 rounded-[10px] border border-[#172235]/8 bg-[#FFFFFF] p-4 text-[13px]">
                <div className="text-[#39475C]">Secret: <code className="font-mono text-[#2456A2]">{mfaSetup.secret}</code></div>
                <div className="flex gap-2">
                  <input value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} placeholder="6-digit code" className={`flex-1 font-mono ${INPUT_CLS}`} />
                  <button
                    onClick={async () => {
                      try {
                        await apiFetch("/api/v1/auth/mfa/totp/verify", { method: "POST", body: JSON.stringify({ code: mfaCode }) });
                        onNotify("TOTP MFA enabled. Your other sessions were signed out.");
                        setMfaSetup(null);
                        setMfaCode("");
                        await load();
                      } catch (e: any) {
                        onNotify(e.message);
                      }
                    }}
                    className={BTN_PRIMARY}
                  >
                    Verify
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Slack & Jira */}
        <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-4">
          <h2><Cable aria-hidden="true" />Slack & Jira two-way sync</h2>
          <div className="flex gap-2">
            <input value={slackURL} onChange={(e) => setSlackURL(e.target.value)} placeholder={slackIntegration?.config?.webhook_url_set ? "Webhook saved (hidden) · paste to replace" : "Slack or Teams webhook URL"} className={`flex-1 ${INPUT_CLS}`} />
            <button
              disabled={!isAdmin}
              onClick={() => run(async () => {
                await apiFetch("/api/v1/integrations/slack", { method: "PUT", body: JSON.stringify({ config: { webhook_url: slackURL }, enabled: true }) });
                setSlackURL("");
                onNotify("Slack alerts connected");
                await load();
              })}
              className={BTN_SECONDARY}
            >
              Save
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2.5 border-t border-[#172235]/6 pt-4">
            <input value={jira.base_url} onChange={(e) => setJira({ ...jira, base_url: e.target.value })} placeholder="https://org.atlassian.net" className={INPUT_CLS} />
            <input value={jira.project_key} onChange={(e) => setJira({ ...jira, project_key: e.target.value })} placeholder="Project key (SEC)" className={INPUT_CLS} />
            <input value={jira.email} onChange={(e) => setJira({ ...jira, email: e.target.value })} placeholder="Jira email" className={INPUT_CLS} />
            <input type="password" value={jira.api_token} onChange={(e) => setJira({ ...jira, api_token: e.target.value })} placeholder="Jira API token" className={INPUT_CLS} />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              disabled={!isAdmin}
              onClick={() => run(async () => {
                await apiFetch("/api/v1/integrations/jira", {
                  method: "PUT",
                  body: JSON.stringify({ config: { base_url: jira.base_url, project_key: jira.project_key, email: jira.email }, credentials: jira.api_token, enabled: true }),
                });
                setJira({ ...jira, api_token: "" });
                onNotify("Jira sync configured");
                await load();
              })}
              className={BTN_PRIMARY}
            >
              Save Jira connection
            </button>
            {jiraIntegration && (
              <button
                disabled={!isAdmin}
                onClick={() => run(async () => {
                  const res = await apiFetch("/api/v1/integrations/jira/inbound-secret", { method: "POST" });
                  setJiraInbound(res);
                  await load();
                })}
                className={BTN_SECONDARY}
              >
                {jiraIntegration.inbound_secret_set ? "Rotate inbound webhook secret" : "Create inbound webhook secret"}
              </button>
            )}
          </div>
          {jiraInbound && (
            <div className="space-y-1 rounded-[8px] border border-[#8B5100]/30 bg-[#FFFFFF] p-2.5 text-[11px] text-[#39475C]">
              <div>Point a Jira webhook at <code className="font-mono text-[#2456A2] break-all">{jiraInbound.webhook_url}</code></div>
              <div>and send header <code className="font-mono">{jiraInbound.header}</code> (or <code className="font-mono">?secret=</code>) with:</div>
              <div className="font-mono text-[#875007] break-all">{jiraInbound.secret}</div>
              <div className="text-[#546174]">Shown once. Rotating it invalidates the old secret.</div>
            </div>
          )}
        </div>

        {/* Procurement Webhooks */}
        <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-3">
          <h2><Webhook aria-hidden="true" />Signed procurement webhooks</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                const res = await apiFetch("/api/v1/webhooks", { method: "POST", body: JSON.stringify(whForm) });
                setCreatedSecret(res.signing_secret);
                setWhForm({ name: "Procurement ERP", target_url: "" });
                onNotify("Webhook created");
                await load();
              });
            }}
            className="flex gap-2"
          >
            <input required value={whForm.target_url} onChange={(e) => setWhForm({ ...whForm, target_url: e.target.value })} placeholder="https://erp.company.com/hooks/chainmark" className={`flex-1 ${INPUT_CLS}`} />
            <button type="submit" disabled={!isAdmin} title={isAdmin ? undefined : "Only owners and admins can manage webhooks"} className={BTN_PRIMARY}>Add</button>
          </form>
          {createdSecret && <div className="rounded-[8px] border border-[#8B5100]/30 bg-[#FFFFFF] p-2.5 font-mono text-[11px] text-[#875007]">Signing secret: {createdSecret}</div>}
          <div className="divide-y divide-[#172235]/6">
            {webhooks.map((w) => (
              <div key={w.id} className="flex items-center justify-between py-2.5 text-[12px]">
                <span className="truncate font-mono text-[#39475C]">{w.target_url}</span>
                {isAdmin && <button onClick={() => run(async () => { await apiFetch(`/api/v1/webhooks/${w.id}`, { method: "DELETE" }); await load(); })} className="text-[#B32837]">Delete</button>}
              </div>
            ))}
          </div>
        </div>

        {/* API Keys & SSO */}
        <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-4">
          <h2><KeyRound aria-hidden="true" />API keys & enterprise SSO</h2>
          <div className="flex gap-2">
            <input value={newKeyName} onChange={(e) => setNewKeyName(e.target.value)} placeholder="Key label" className={`flex-1 ${INPUT_CLS}`} />
            <select value={newKeyRole} onChange={(e) => setNewKeyRole(e.target.value)} aria-label="Key access level" className={INPUT_CLS}>
              {keyRoles.map((r) => (
                <option key={r} value={r}>{r === "viewer" ? "Read-only" : r === "analyst" ? "Analyst" : "Admin"}</option>
              ))}
            </select>
            <button
              disabled={isViewer}
              title={isViewer ? "Viewers have read-only access" : undefined}
              onClick={() => run(async () => {
                const res = await apiFetch("/api/v1/auth/api-keys", { method: "POST", body: JSON.stringify({ name: newKeyName, role: newKeyRole }) });
                setCreatedApiKey(res.api_key);
                setNewKeyName("");
                await load();
              })}
              className={BTN_PRIMARY}
            >
              Mint key
            </button>
          </div>
          {createdApiKey && <div className="rounded-[8px] border border-[#2456A2]/30 bg-[#FFFFFF] p-2.5 font-mono text-[11px] text-[#2456A2] break-all">{createdApiKey}</div>}
          <div className="divide-y divide-[#172235]/6">
            {apiKeys.map((k) => (
              <div key={k.id} className="flex items-center justify-between py-2 text-[12px]">
                <span className="text-[#172235]">
                  {k.name} <code className="font-mono text-[#546174]">{k.key_prefix}…</code>{" "}
                  <span className="font-mono text-[11px] text-[#546174]">{k.role}{k.created_by_name ? ` · ${k.created_by_name}` : ""}</span>
                </span>
                {k.can_revoke && <button onClick={() => run(async () => { await apiFetch(`/api/v1/auth/api-keys/${k.id}`, { method: "DELETE" }); await load(); })} className="text-[#B32837]">Revoke</button>}
              </div>
            ))}
          </div>

          <div className="border-t border-[#172235]/6 pt-4 space-y-2.5">
            <div className="text-[13px] text-[#39475C]">SAML / OIDC single sign-on</div>
            <div className="grid grid-cols-2 gap-2">
              <select value={sso.provider} onChange={(e) => setSso({ ...sso, provider: e.target.value })} className={INPUT_CLS}>
                <option value="oidc">OIDC</option>
                <option value="saml">SAML 2.0</option>
              </select>
              <input value={sso.issuer_or_metadata} onChange={(e) => setSso({ ...sso, issuer_or_metadata: e.target.value })} placeholder="Issuer URL / Metadata" className={INPUT_CLS} />
            </div>
            <button
              disabled={!isAdmin}
              title={isAdmin ? undefined : "Only owners and admins can configure SSO"}
              onClick={async () => {
                try {
                  await apiFetch("/api/v1/sso/config", { method: "PUT", body: JSON.stringify({ ...sso, allowed_domains: [] }) });
                  onNotify("SSO configuration saved");
                } catch (e: any) {
                  onNotify(e.message || "Failed to save SSO config");
                }
              }}
              className={BTN_SECONDARY}
            >
              Save SSO config
            </button>
          </div>
        </div>

        {/* Custom Private Questions */}
        <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-3">
          <h2><MessageSquareText aria-hidden="true" />Custom private questions</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                await apiFetch("/api/v1/custom-questions", { method: "POST", body: JSON.stringify({ ...cqForm, control_type: "yes_compliant", required: true }) });
                setCqForm({ title: "", question_text: "" });
                onNotify("Custom question added");
                await load();
              });
            }}
            className="space-y-2.5"
          >
            <input required value={cqForm.title} onChange={(e) => setCqForm({ ...cqForm, title: e.target.value })} placeholder="Short title" className={`w-full ${INPUT_CLS}`} />
            <input required value={cqForm.question_text} onChange={(e) => setCqForm({ ...cqForm, question_text: e.target.value })} placeholder="Question prompt" className={`w-full ${INPUT_CLS}`} />
            <button type="submit" disabled={isViewer} title={isViewer ? "Viewers have read-only access" : undefined} className={BTN_PRIMARY}>Add question</button>
          </form>
          <div className="divide-y divide-[#172235]/6">
            {customQs.map((q) => (
              <div key={q.id} className="py-2.5 text-[13px]">
                <div className="font-medium text-[#172235]">{q.title}</div>
                <div className="text-[#546174]">{q.question_text}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Duplicate Merge Requests */}
        <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-3">
          <h2><GitMerge aria-hidden="true" />Duplicate vendor merge requests</h2>
          {merges.length === 0 ? (
            <p className="text-[13px] text-[#546174]">No pending merge requests. Human confirmation is required before merging two vendor identities.</p>
          ) : (
            <div className="divide-y divide-[#172235]/6">
              {merges.map((m) => (
                <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[13px]">
                  <div>
                    <div className="font-medium text-[#172235]">{m.source_org_name} → {m.target_org_name}</div>
                    <div className="text-[12px] text-[#546174]">
                      {m.detection_reason}
                      {m.requesting_org_name ? ` · requested by ${m.requesting_org_name}` : ""}
                      {m.status === "approved" ? ` · ${m.moved_connections} connection(s) moved` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {m.can_approve && (
                      <button
                        onClick={() => run(async () => {
                          const res = await apiFetch(`/api/v1/merge-requests/${m.id}/resolve`, { method: "POST", body: JSON.stringify({ decision: "approved" }) });
                          onNotify(`Merge approved · ${res.moved_connections} connection(s) moved`);
                          await load();
                        })}
                        className={BTN_PRIMARY}
                      >
                        Approve
                      </button>
                    )}
                    {m.can_reject && (
                      <button
                        onClick={() => run(async () => {
                          await apiFetch(`/api/v1/merge-requests/${m.id}/resolve`, { method: "POST", body: JSON.stringify({ decision: "rejected" }) });
                          onNotify("Merge request rejected");
                          await load();
                        })}
                        className={BTN_SECONDARY}
                      >
                        {m.requesting_org_id === me?.active_org?.id ? "Withdraw" : "Reject"}
                      </button>
                    )}
                    <StatusIndicator status={m.status} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        {/* Team Members & Roles */}
        <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-3 lg:col-span-2">
          <h2><Users aria-hidden="true" />Team members & roles</h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiFetch("/api/v1/org/users/invite", { method: "POST", body: JSON.stringify(inviteUserForm) });
                setInviteUserForm({ email: "", role: "analyst" });
                onNotify("Teammate added to organisation");
                await load();
              } catch (err: any) {
                onNotify(err.message);
              }
            }}
            className="flex flex-wrap gap-2"
          >
            <input required type="email" value={inviteUserForm.email} onChange={(e) => setInviteUserForm({ ...inviteUserForm, email: e.target.value })} placeholder="Teammate registered email" className={`flex-1 ${INPUT_CLS}`} />
            <select value={inviteUserForm.role} onChange={(e) => setInviteUserForm({ ...inviteUserForm, role: e.target.value })} className={INPUT_CLS}>
              <option value="admin">Admin</option>
              <option value="analyst">Analyst</option>
              <option value="viewer">Viewer</option>
            </select>
            <button type="submit" disabled={!isAdmin} title={isAdmin ? undefined : "Only owners and admins can invite teammates"} className={BTN_PRIMARY}>Add teammate</button>
          </form>
          <div className="divide-y divide-[#172235]/6">
            {teamUsers.map((u) => (
              <div key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[13px]">
                <div>
                  <span className="font-medium text-[#172235]">{u.full_name}</span>{" "}
                  <span className="font-mono text-[12px] text-[#546174]">({u.email})</span>
                </div>
                {u.role === "owner" || !isAdmin ? (
                  <span className="font-mono text-[12px] text-[#2456A2]">{u.role}</span>
                ) : (
                  <select
                    value={u.role}
                    onChange={async (e) => {
                      try {
                        await apiFetch(`/api/v1/org/users/${u.id}/role`, { method: "PATCH", body: JSON.stringify({ role: e.target.value }) });
                        onNotify("Role updated");
                        await load();
                      } catch (err: any) {
                        onNotify(err.message);
                      }
                    }}
                    className="h-8 rounded-[6px] border border-[#172235]/12 bg-[#FFFFFF] px-2 text-[12px] text-[#172235]"
                  >
                    <option value="admin">admin</option>
                    <option value="analyst">analyst</option>
                    <option value="viewer">viewer</option>
                  </select>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
