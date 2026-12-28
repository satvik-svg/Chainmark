"use client";

import { useEffect, useState } from "react";
import { Search, Download } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { StatusIndicator } from "@/components/ui/BrandMark";

const INPUT_CLS =
  "h-9 rounded-[8px] border border-[#F1F3F7]/10 bg-[#10131A] px-3 text-[13px] text-[#F1F3F7] placeholder-[#858E9F] focus:border-[#2DD4BF]/50 focus:outline-none";

const BTN_PRIMARY =
  "inline-flex min-h-9 items-center whitespace-nowrap justify-center gap-1.5 rounded-[8px] bg-[#F1F3F7] px-4 text-[13px] font-medium text-[#0B0D12] transition-[background-color,transform] duration-150 hover:bg-white active:scale-[0.98]";

const BTN_SECONDARY =
  "inline-flex min-h-9 items-center whitespace-nowrap justify-center gap-1.5 rounded-[8px] border border-[#F1F3F7]/12 bg-[#1C212D] px-3.5 text-[13px] font-medium text-[#F1F3F7] transition-[background-color,transform] duration-150 hover:bg-[#242A38] active:scale-[0.98]";

export function CommunitiesFederatedModule({ onNotify }: { onNotify: (m: string) => void }) {
  const [communities, setCommunities] = useState<any[]>([]);
  const [activeComm, setActiveComm] = useState<string | null>(null);
  const [posts, setPosts] = useState<any[]>([]);
  const [postForm, setPostForm] = useState({ title: "", body: "" });
  const [fed, setFed] = useState<any>(null);
  const [subForm, setSubForm] = useState({ name: "", domain: "" });
  const [commForm, setCommForm] = useState({ title: "", body: "" });

  async function load() {
    const [cRes, fRes] = await Promise.all([apiFetch("/api/v1/communities"), apiFetch("/api/v1/federated/overview")]);
    const list = cRes.communities || [];
    setCommunities(list);
    setFed(fRes);
    // Automatically keep the first joined community open across page reloads so posts stay visible
    if (!activeComm) {
      const joined = list.find((c: any) => c.is_member);
      if (joined) {
        setActiveComm(joined.id);
        apiFetch(`/api/v1/communities/${joined.id}/posts`).then((r) => setPosts(r.posts || [])).catch(() => {});
      }
    }
  }
  useEffect(() => { load().catch(() => {}); }, []);

  async function openComm(id: string) {
    setActiveComm(id);
    const res = await apiFetch(`/api/v1/communities/${id}/posts`);
    setPosts(res.posts || []);
  }

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <div>
          <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#F1F3F7]">Communities & federation</h1>
          <p className="mt-1 text-[14px] text-[#858E9F]">
            Sector cohorts for sharing peer risk signals and parent/sub-entity supplier rollups
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {communities.map((c) => (
            <div key={c.id} className="flex flex-col justify-between rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] p-5">
              <div>
                <div className="flex items-center justify-between font-mono text-[12px] text-[#858E9F]">
                  <span className="text-[#2DD4BF]">{c.sector}</span>
                  <span>{c.member_count} orgs</span>
                </div>
                <div className="mt-2.5 text-[15px] font-medium text-[#F1F3F7]">{c.name}</div>
                <p className="mt-1 text-[13px] leading-[1.5] text-[#B2BAC9]">{c.description}</p>
              </div>
              <div className="mt-5">
                {!c.is_member ? (
                  <button
                    onClick={async () => {
                      await apiFetch(`/api/v1/communities/${c.id}/join`, { method: "POST" });
                      onNotify(`Joined ${c.name}`);
                      await load();
                    }}
                    className={BTN_PRIMARY}
                  >
                    Join cohort
                  </button>
                ) : (
                  <button onClick={() => openComm(c.id)} className={BTN_SECONDARY}>
                    Open signals
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {activeComm && (
          <div className="rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] p-6 space-y-4">
            <div className="text-[15px] font-medium text-[#F1F3F7]">Community signals</div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch(`/api/v1/communities/${activeComm}/posts`, { method: "POST", body: JSON.stringify(postForm) });
                setPostForm({ title: "", body: "" });
                onNotify("Signal posted");
                await openComm(activeComm);
              }}
              className="flex flex-wrap gap-2"
            >
              <input required value={postForm.title} onChange={(e) => setPostForm({ ...postForm, title: e.target.value })} placeholder="Signal title" className={`w-64 ${INPUT_CLS}`} />
              <input required value={postForm.body} onChange={(e) => setPostForm({ ...postForm, body: e.target.value })} placeholder="Share analyst observation" className={`flex-1 ${INPUT_CLS}`} />
              <button type="submit" className={BTN_PRIMARY}>Post</button>
            </form>
            <div className="divide-y divide-[#F1F3F7]/6">
              {posts.map((p) => (
                <div key={p.id} className="py-3 text-[13px]">
                  <div className="font-medium text-[#F1F3F7]">{p.title}</div>
                  <div className="font-mono text-[11px] text-[#858E9F]">{p.author_name} · {p.org_name}</div>
                  <p className="mt-1 text-[#B2BAC9]">{p.body}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Federated Rollup */}
      <div className="space-y-4 border-t border-[#F1F3F7]/8 pt-8">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-[20px] font-medium text-[#F1F3F7]">Federated sub-entities</h2>
            <p className="mt-0.5 text-[13px] text-[#858E9F]">Roll up vendor counts and risks across subsidiaries or regional trusts</p>
          </div>
          <span className="font-mono text-[12px] text-[#B2BAC9]">
            {fed?.rolled_up_vendors || 0} vendors · {fed?.rolled_up_risks || 0} open risks
          </span>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] p-6 space-y-4">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch("/api/v1/federated/sub-entities", { method: "POST", body: JSON.stringify(subForm) });
                setSubForm({ name: "", domain: "" });
                onNotify("Sub-entity added");
                await load();
              }}
              className="flex flex-wrap gap-2"
            >
              <input required value={subForm.name} onChange={(e) => setSubForm({ ...subForm, name: e.target.value })} placeholder="Subsidiary name" className={`flex-1 ${INPUT_CLS}`} />
              <input value={subForm.domain} onChange={(e) => setSubForm({ ...subForm, domain: e.target.value })} placeholder="Domain" className={`w-36 ${INPUT_CLS}`} />
              <button type="submit" className={BTN_PRIMARY}>Add</button>
            </form>
            <div className="divide-y divide-[#F1F3F7]/6">
              {(fed?.sub_entities || []).map((se: any) => (
                <div key={se.id} className="flex items-center justify-between py-2.5 text-[13px]">
                  <span className="font-medium text-[#F1F3F7]">{se.name}</span>
                  <span className="font-mono text-[12px] text-[#858E9F]">{se.vendor_count} vendors · {se.open_risks} risks</span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] p-6 space-y-3">
            <div className="text-[14px] font-medium text-[#F1F3F7]">Group announcements</div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch("/api/v1/federated/communications", { method: "POST", body: JSON.stringify(commForm) });
                setCommForm({ title: "", body: "" });
                onNotify("Announcement broadcasted");
                await load();
              }}
              className="space-y-2.5"
            >
              <input required value={commForm.title} onChange={(e) => setCommForm({ ...commForm, title: e.target.value })} placeholder="Title" className={`w-full ${INPUT_CLS}`} />
              <input required value={commForm.body} onChange={(e) => setCommForm({ ...commForm, body: e.target.value })} placeholder="Message to sub-entities" className={`w-full ${INPUT_CLS}`} />
              <button type="submit" className={BTN_SECONDARY}>Broadcast</button>
            </form>
            <div className="divide-y divide-[#F1F3F7]/6">
              {(fed?.communications || []).map((c: any) => (
                <div key={c.id} className="py-2.5 text-[13px]">
                  <div className="font-medium text-[#F1F3F7]">{c.title}</div>
                  <p className="text-[#B2BAC9]">{c.body}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function InsightsAuditModule({ onNotify }: { onNotify: (m: string) => void }) {
  const [controlCode, setControlCode] = useState("D.1");
  const [criticality, setCriticality] = useState("");
  const [results, setResults] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  async function runQuery() {
    const res = await apiFetch("/api/v1/insights/query", {
      method: "POST",
      body: JSON.stringify({ control_code: controlCode, criticality }),
    });
    setResults(res.results || []);
  }

  async function loadAudit() {
    const res = await apiFetch("/api/v1/audit-logs");
    setAuditLogs(res.audit_logs || []);
  }

  useEffect(() => {
    runQuery().catch(() => {});
    loadAudit().catch(() => {});
  }, []);

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <div>
