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
          <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#F1F3F7]">Insights & audit trail</h1>
          <p className="mt-1 text-[14px] text-[#858E9F]">
            Query any standardized control across every supplier and export the append-only compliance log
          </p>
        </div>

        <div className="flex flex-wrap gap-2 rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] p-4">
          <input value={controlCode} onChange={(e) => setControlCode(e.target.value)} placeholder="Control code (e.g. D.1, K.1)" className={`w-48 font-mono ${INPUT_CLS}`} />
          <select value={criticality} onChange={(e) => setCriticality(e.target.value)} className={INPUT_CLS}>
            <option value="">All criticalities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
          </select>
          <button onClick={runQuery} className={BTN_PRIMARY}>
            <Search className="h-3.5 w-3.5" strokeWidth={1.5} />
            Run query
          </button>
          <button
            onClick={async () => {
              await apiFetch("/api/v1/insights/saved-queries", { method: "POST", body: JSON.stringify({ name: `Check ${controlCode}`, query: { control_code: controlCode, criticality } }) });
              onNotify("Query saved");
            }}
            className={BTN_SECONDARY}
          >
            Save query
          </button>
        </div>

        <div className="overflow-hidden rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922]">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-[#F1F3F7]/8 text-[12px] text-[#858E9F]">
                <th className="px-5 py-3 font-normal">Supplier</th>
                <th className="px-5 py-3 font-normal">Control</th>
                <th className="px-5 py-3 font-normal">Recorded value</th>
                <th className="px-5 py-3 font-normal">Source layer</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F3F7]/6 text-[13px]">
              {results.length === 0 && (
                <tr><td colSpan={4} className="px-5 py-8 text-center text-[#858E9F]">No matching records for this filter</td></tr>
              )}
              {results.map((r, i) => (
                <tr key={i}>
                  <td className="px-5 py-3 font-medium text-[#F1F3F7]">{r.supplier_name}</td>
                  <td className="px-5 py-3"><span className="font-mono text-[#2DD4BF]">{r.control_code}</span> · {r.control_title}</td>
                  <td className="px-5 py-3 font-mono text-[12px] text-[#B2BAC9]">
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
                  <td className="px-5 py-3 font-mono text-[12px] text-[#858E9F]">{r.source_layer}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Immutable Audit Log */}
      <div className="space-y-4 border-t border-[#F1F3F7]/8 pt-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-[20px] font-medium text-[#F1F3F7]">Append-only audit trail</h2>
            <p className="mt-0.5 text-[13px] text-[#858E9F]">Protected by a PostgreSQL database trigger rejecting updates and deletes</p>
          </div>
          <a href="/api/v1/audit-logs/export.csv" className={BTN_SECONDARY}>
            <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
            Export CSV
          </a>
        </div>

        <div className="overflow-hidden rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922]">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-[#F1F3F7]/8 text-[12px] text-[#858E9F]">
                <th className="px-5 py-3 font-normal">Timestamp (UTC)</th>
                <th className="px-5 py-3 font-normal">Actor</th>
                <th className="px-5 py-3 font-normal">Action</th>
                <th className="px-5 py-3 font-normal">Resource</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F3F7]/6 text-[13px]">
              {auditLogs.slice(0, 25).map((al) => (
                <tr key={al.id}>
                  <td className="px-5 py-2.5 font-mono text-[12px] tabular-nums text-[#858E9F]">{new Date(al.created_at).toISOString()}</td>
                  <td className="px-5 py-2.5 text-[#F1F3F7]">{al.actor_label}</td>
                  <td className="px-5 py-2.5 font-mono text-[12px] text-[#2DD4BF]">{al.action}</td>
                  <td className="px-5 py-2.5 font-mono text-[12px] text-[#858E9F]">{al.resource_type} · {al.resource_id?.slice(0, 8)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function SettingsIntegrationsModule({ onNotify }: { onNotify: (m: string) => void }) {
  const [org, setOrg] = useState<any>(null);
  const [mfaSetup, setMfaSetup] = useState<any>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [sso, setSso] = useState({ provider: "oidc", enforced: false, default_role: "analyst", issuer_or_metadata: "", client_id: "", client_secret: "" });
  const [slackURL, setSlackURL] = useState("");
  const [jira, setJira] = useState({ base_url: "", project_key: "", email: "", api_token: "" });
  const [webhooks, setWebhooks] = useState<any[]>([]);
  const [whForm, setWhForm] = useState({ name: "Procurement ERP", target_url: "" });
  const [createdSecret, setCreatedSecret] = useState("");
  const [apiKeys, setApiKeys] = useState<any[]>([]);
  const [newKeyName, setNewKeyName] = useState("");
  const [createdApiKey, setCreatedApiKey] = useState("");
  const [customQs, setCustomQs] = useState<any[]>([]);
  const [cqForm, setCqForm] = useState({ title: "", question_text: "" });
  const [merges, setMerges] = useState<any[]>([]);
  const [teamUsers, setTeamUsers] = useState<any[]>([]);
  const [inviteUserForm, setInviteUserForm] = useState({ email: "", role: "analyst" });

  async function load() {
    const [oRes, wRes, kRes, cqRes, mRes, ssoRes, uRes] = await Promise.all([
      apiFetch("/api/v1/org"),
      apiFetch("/api/v1/webhooks"),
      apiFetch("/api/v1/auth/api-keys"),
      apiFetch("/api/v1/custom-questions"),
      apiFetch("/api/v1/merge-requests"),
      apiFetch("/api/v1/sso/config"),
      apiFetch("/api/v1/org/users"),
    ]);
    setOrg(oRes);
    setWebhooks(wRes.webhooks || []);
    setApiKeys(kRes.api_keys || []);
    setCustomQs(cqRes.custom_questions || []);
    setMerges(mRes.merge_requests || []);
    setTeamUsers(uRes.users || []);
    if (ssoRes.configured) {
      setSso((prev) => ({ ...prev, ...ssoRes, client_secret: "" }));
    }
  }
  useEffect(() => { load().catch(() => {}); }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#F1F3F7]">Settings & integrations</h1>
        <p className="mt-1 text-[14px] text-[#858E9F]">
          Credentials, MFA secrets, and webhook signing keys are encrypted at rest with AES-256-GCM
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* AI Toggle + TOTP MFA */}
        <div className="rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-[15px] font-medium text-[#F1F3F7]">AI controls & TOTP MFA</span>
            {org && (
              <button
                onClick={async () => {
                  await apiFetch("/api/v1/org", { method: "PATCH", body: JSON.stringify({ ai_enabled: !org.ai_enabled }) });
                  onNotify(`AI features ${!org.ai_enabled ? "enabled" : "disabled"}`);
                  await load();
                }}
                className={`h-8 rounded-[6px] px-3 font-mono text-[12px] font-medium ${org.ai_enabled ? "bg-[#2DD4BF] text-[#071A17]" : "border border-[#F1F3F7]/12 bg-[#1C212D] text-[#B2BAC9]"}`}
              >
                AI: {org.ai_enabled ? "On" : "Off"}
              </button>
            )}
          </div>
          <div className="border-t border-[#F1F3F7]/6 pt-4 space-y-3">
            <div className="text-[13px] text-[#B2BAC9]">Two-factor authentication (authenticator app)</div>
            {!mfaSetup ? (
              <button
                onClick={async () => {
                  const res = await apiFetch("/api/v1/auth/mfa/totp/setup", { method: "POST" });
                  setMfaSetup(res);
                }}
                className={BTN_SECONDARY}
              >
                Generate TOTP secret
              </button>
            ) : (
              <div className="space-y-3 rounded-[10px] border border-[#F1F3F7]/8 bg-[#10131A] p-4 text-[13px]">
                <div className="text-[#B2BAC9]">Secret: <code className="font-mono text-[#2DD4BF]">{mfaSetup.secret}</code></div>
                <div className="flex gap-2">
                  <input value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} placeholder="6-digit code" className={`flex-1 font-mono ${INPUT_CLS}`} />
                  <button
                    onClick={async () => {
                      try {
                        await apiFetch("/api/v1/auth/mfa/totp/verify", { method: "POST", body: JSON.stringify({ code: mfaCode }) });
                        onNotify("TOTP MFA enabled");
                        setMfaSetup(null);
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
        <div className="rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] p-6 space-y-4">
          <div className="text-[15px] font-medium text-[#F1F3F7]">Slack & Jira two-way sync</div>
          <div className="flex gap-2">
            <input value={slackURL} onChange={(e) => setSlackURL(e.target.value)} placeholder="Slack or Teams webhook URL" className={`flex-1 ${INPUT_CLS}`} />
            <button
              onClick={async () => {
                await apiFetch("/api/v1/integrations/slack", { method: "PUT", body: JSON.stringify({ config: { webhook_url: slackURL }, enabled: true }) });
                onNotify("Slack alerts connected");
              }}
              className={BTN_SECONDARY}
            >
              Save
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2.5 border-t border-[#F1F3F7]/6 pt-4">
            <input value={jira.base_url} onChange={(e) => setJira({ ...jira, base_url: e.target.value })} placeholder="https://org.atlassian.net" className={INPUT_CLS} />
            <input value={jira.project_key} onChange={(e) => setJira({ ...jira, project_key: e.target.value })} placeholder="Project key (SEC)" className={INPUT_CLS} />
            <input value={jira.email} onChange={(e) => setJira({ ...jira, email: e.target.value })} placeholder="Jira email" className={INPUT_CLS} />
            <input type="password" value={jira.api_token} onChange={(e) => setJira({ ...jira, api_token: e.target.value })} placeholder="Jira API token" className={INPUT_CLS} />
          </div>
          <button
            onClick={async () => {
              await apiFetch("/api/v1/integrations/jira", {
                method: "PUT",
                body: JSON.stringify({ config: { base_url: jira.base_url, project_key: jira.project_key, email: jira.email }, credentials: jira.api_token, enabled: true }),
              });
              onNotify("Jira sync configured");
            }}
            className={BTN_PRIMARY}
          >
            Save Jira connection
          </button>
        </div>

        {/* Procurement Webhooks */}
        <div className="rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] p-6 space-y-3">
          <div className="text-[15px] font-medium text-[#F1F3F7]">Signed procurement webhooks</div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await apiFetch("/api/v1/webhooks", { method: "POST", body: JSON.stringify(whForm) });
              setCreatedSecret(res.signing_secret);
              setWhForm({ name: "Procurement ERP", target_url: "" });
              onNotify("Webhook created");
              await load();
            }}
            className="flex gap-2"
          >
            <input required value={whForm.target_url} onChange={(e) => setWhForm({ ...whForm, target_url: e.target.value })} placeholder="https://erp.company.com/hooks/chainmark" className={`flex-1 ${INPUT_CLS}`} />
            <button type="submit" className={BTN_PRIMARY}>Add</button>
          </form>
          {createdSecret && <div className="rounded-[8px] border border-[#D99B26]/30 bg-[#10131A] p-2.5 font-mono text-[11px] text-[#E5B85C]">Signing secret: {createdSecret}</div>}
          <div className="divide-y divide-[#F1F3F7]/6">
            {webhooks.map((w) => (
              <div key={w.id} className="flex items-center justify-between py-2.5 text-[12px]">
                <span className="truncate font-mono text-[#B2BAC9]">{w.target_url}</span>
                <button onClick={async () => { await apiFetch(`/api/v1/webhooks/${w.id}`, { method: "DELETE" }); await load(); }} className="text-[#E5484D]">Delete</button>
              </div>
            ))}
          </div>
        </div>

        {/* API Keys & SSO */}
        <div className="rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] p-6 space-y-4">
          <div className="text-[15px] font-medium text-[#F1F3F7]">API keys & enterprise SSO</div>
          <div className="flex gap-2">
            <input value={newKeyName} onChange={(e) => setNewKeyName(e.target.value)} placeholder="Key label" className={`flex-1 ${INPUT_CLS}`} />
            <button
              onClick={async () => {
                const res = await apiFetch("/api/v1/auth/api-keys", { method: "POST", body: JSON.stringify({ name: newKeyName }) });
                setCreatedApiKey(res.api_key);
                setNewKeyName("");
                await load();
              }}
              className={BTN_PRIMARY}
            >
              Mint key
            </button>
          </div>
          {createdApiKey && <div className="rounded-[8px] border border-[#2DD4BF]/30 bg-[#10131A] p-2.5 font-mono text-[11px] text-[#2DD4BF] break-all">{createdApiKey}</div>}
          <div className="divide-y divide-[#F1F3F7]/6">
            {apiKeys.map((k) => (
              <div key={k.id} className="flex items-center justify-between py-2 text-[12px]">
                <span className="text-[#F1F3F7]">{k.name} <code className="font-mono text-[#858E9F]">{k.key_prefix}…</code></span>
                <button onClick={async () => { await apiFetch(`/api/v1/auth/api-keys/${k.id}`, { method: "DELETE" }); await load(); }} className="text-[#E5484D]">Revoke</button>
              </div>
            ))}
          </div>

          <div className="border-t border-[#F1F3F7]/6 pt-4 space-y-2.5">
            <div className="text-[13px] text-[#B2BAC9]">SAML / OIDC single sign-on</div>
            <div className="grid grid-cols-2 gap-2">
              <select value={sso.provider} onChange={(e) => setSso({ ...sso, provider: e.target.value })} className={INPUT_CLS}>
                <option value="oidc">OIDC</option>
                <option value="saml">SAML 2.0</option>
              </select>
              <input value={sso.issuer_or_metadata} onChange={(e) => setSso({ ...sso, issuer_or_metadata: e.target.value })} placeholder="Issuer URL / Metadata" className={INPUT_CLS} />
            </div>
            <button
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
        <div className="rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] p-6 space-y-3">
          <div className="text-[15px] font-medium text-[#F1F3F7]">Custom private questions</div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiFetch("/api/v1/custom-questions", { method: "POST", body: JSON.stringify({ ...cqForm, control_type: "yes_compliant", required: true }) });
              setCqForm({ title: "", question_text: "" });
              onNotify("Custom question added");
              await load();
            }}
            className="space-y-2.5"
          >
            <input required value={cqForm.title} onChange={(e) => setCqForm({ ...cqForm, title: e.target.value })} placeholder="Short title" className={`w-full ${INPUT_CLS}`} />
            <input required value={cqForm.question_text} onChange={(e) => setCqForm({ ...cqForm, question_text: e.target.value })} placeholder="Question prompt" className={`w-full ${INPUT_CLS}`} />
            <button type="submit" className={BTN_PRIMARY}>Add question</button>
          </form>
          <div className="divide-y divide-[#F1F3F7]/6">
            {customQs.map((q) => (
              <div key={q.id} className="py-2.5 text-[13px]">
                <div className="font-medium text-[#F1F3F7]">{q.title}</div>
                <div className="text-[#858E9F]">{q.question_text}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Duplicate Merge Requests */}
        <div className="rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] p-6 space-y-3">
          <div className="text-[15px] font-medium text-[#F1F3F7]">Duplicate vendor merge requests</div>
          {merges.length === 0 ? (
            <p className="text-[13px] text-[#858E9F]">No pending merge requests. Human confirmation is required before merging two vendor identities.</p>
          ) : (
            <div className="divide-y divide-[#F1F3F7]/6">
              {merges.map((m) => (
                <div key={m.id} className="flex items-center justify-between py-2.5 text-[13px]">
                  <div>
                    <div className="font-medium text-[#F1F3F7]">{m.source_org_name} → {m.target_org_name}</div>
                    <div className="text-[12px] text-[#858E9F]">{m.detection_reason}</div>
                  </div>
                  <StatusIndicator status={m.status} />
                </div>
              ))}
            </div>
          )}
        </div>
        {/* Team Members & Roles */}
        <div className="rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] p-6 space-y-3 lg:col-span-2">
          <div className="text-[15px] font-medium text-[#F1F3F7]">Team members & roles</div>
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
            <button type="submit" className={BTN_PRIMARY}>Add teammate</button>
          </form>
          <div className="divide-y divide-[#F1F3F7]/6">
            {teamUsers.map((u) => (
              <div key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[13px]">
                <div>
                  <span className="font-medium text-[#F1F3F7]">{u.full_name}</span>{" "}
                  <span className="font-mono text-[12px] text-[#858E9F]">({u.email})</span>
                </div>
                {u.role === "owner" ? (
                  <span className="font-mono text-[12px] text-[#2DD4BF]">owner</span>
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
                    className="h-8 rounded-[6px] border border-[#F1F3F7]/12 bg-[#10131A] px-2 text-[12px] text-[#F1F3F7]"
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
