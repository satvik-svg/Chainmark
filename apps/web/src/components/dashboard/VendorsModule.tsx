"use client";

import { useEffect, useState } from "react";
import { Plus, Send, RefreshCw, ExternalLink, ArrowLeft } from "lucide-react";
import { apiFetch, gradeTextClass, formatLabel } from "@/lib/api";
import { StatusIndicator } from "@/components/ui/BrandMark";

const INPUT_CLS =
  "h-9 rounded-[8px] border border-[#F1F3F7]/10 bg-[#10131A] px-3 text-[13px] text-[#F1F3F7] placeholder-[#858E9F] focus:border-[#2DD4BF]/50 focus:outline-none";

const BTN_PRIMARY =
  "inline-flex min-h-9 items-center whitespace-nowrap justify-center gap-1.5 rounded-[8px] bg-[#F1F3F7] px-4 text-[13px] font-medium text-[#0B0D12] transition-[background-color,transform] duration-150 hover:bg-white active:scale-[0.98] disabled:opacity-50";

const BTN_SECONDARY =
  "inline-flex min-h-9 items-center whitespace-nowrap justify-center gap-1.5 rounded-[8px] border border-[#F1F3F7]/12 bg-[#1C212D] px-3.5 text-[13px] font-medium text-[#F1F3F7] transition-[background-color,transform] duration-150 hover:bg-[#242A38] active:scale-[0.98] disabled:opacity-50";

export function VendorsModule({ activeOrgId, onNotify }: { activeOrgId?: string; onNotify: (m: string) => void }) {
  const [side, setSide] = useState<"client" | "supplier">("client");
  const [connections, setConnections] = useState<any[]>([]);
  const [policies, setPolicies] = useState<any[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [addMode, setAddMode] = useState<null | "private" | "invite">(null);
  const [form, setForm] = useState({ name: "", domain: "", trust_centre_url: "", invite_email: "", criticality: "high", policy_id: "" });
  const [loading, setLoading] = useState(false);
  const [listLoading, setListLoading] = useState(true);

  async function loadList() {
    setListLoading(true);
    try {
      const [cRes, pRes] = await Promise.all([
        apiFetch(`/api/v1/connections?side=${side}`),
        apiFetch("/api/v1/policies"),
      ]);
      setConnections(cRes.connections || []);
      setPolicies(pRes.policies || []);
    } catch (e: any) {
      onNotify(e.message || "Failed to load vendors");
    } finally {
      setListLoading(false);
    }
  }

  useEffect(() => {
    setSelectedId(null);
    loadList();
  }, [side, activeOrgId]);

  async function submitAdd(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      if (addMode === "private") {
        const res = await apiFetch("/api/v1/vendors/private", {
          method: "POST",
          body: JSON.stringify(form),
        });
        onNotify(`Created silent private vendor record (${res.emails_sent} emails sent)`);
        setSelectedId(res.connection_id);
      } else {
        const res = await apiFetch("/api/v1/vendors/invite", {
          method: "POST",
          body: JSON.stringify(form),
        });
        onNotify(res.duplicate_hint || "Network invite sent");
        setSelectedId(res.connection_id);
      }
      setAddMode(null);
      setForm({ name: "", domain: "", trust_centre_url: "", invite_email: "", criticality: "high", policy_id: "" });
      await loadList();
    } catch (err: any) {
      onNotify(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function respondToClient(connId: string, decision: "approve" | "decline" | "block") {
    try {
      await apiFetch(`/api/v1/connections/${connId}/respond`, {
        method: "POST",
        body: JSON.stringify({ decision }),
      });
      onNotify(`Connection marked ${decision}`);
      await loadList();
    } catch (err: any) {
      onNotify(err.message);
    }
  }

  if (selectedId) {
    return (
      <VendorDetailWorkspace
        connectionId={selectedId}
        perspective={side}
        policies={policies}
        onBack={() => { setSelectedId(null); loadList(); }}
        onNotify={onNotify}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#F1F3F7]">Vendors</h1>
          <p className="mt-1 text-[14px] text-[#858E9F]">
            Private vendor pages send zero emails; network invites require vendor approval before sharing
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setAddMode("private")} className={BTN_PRIMARY}>
            <Plus className="h-4 w-4" strokeWidth={1.5} />
            Add private vendor
          </button>
          <button onClick={() => setAddMode("invite")} className={BTN_SECONDARY}>
            <Send className="h-4 w-4" strokeWidth={1.5} />
            Invite to network
          </button>
        </div>
      </div>

      {/* Perspective Tabs */}
      <div className="inline-flex rounded-[10px] border border-[#F1F3F7]/8 bg-[#0B0D12] p-1">
        {[
          ["client", "Managed vendors"],
          ["supplier", "Incoming client requests"],
        ].map(([k, label]) => (
          <button
            key={k}
            onClick={() => setSide(k as any)}
            className={`h-8 rounded-[6px] px-3.5 text-[13px] font-medium transition-colors duration-150 ${
              side === k
                ? "bg-[#1C212D] text-[#F1F3F7] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                : "text-[#858E9F] hover:text-[#B2BAC9]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Add Vendor Panel */}
      {addMode && (
        <form onSubmit={submitAdd} className="rounded-[14px] border border-[#F1F3F7]/12 bg-[#151922] p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-[15px] font-medium text-[#F1F3F7]">
                {addMode === "private"
                  ? "Create silent private vendor record"
                  : "Send verified network invite"}
              </div>
              <p className="mt-1 text-[13px] text-[#858E9F]">
                {addMode === "private"
                  ? "Isolated to your workspace with zero outbound email. Upload PDFs or import a Trust Centre URL immediately."
                  : "Checks existing network organisations first, applies a 72-hour cooldown, and waits for vendor approval."}
              </p>
            </div>
            <button type="button" onClick={() => setAddMode(null)} className="text-[13px] text-[#858E9F] hover:text-[#F1F3F7]">
              Cancel
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <input required placeholder="Vendor name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={INPUT_CLS} />
            <input placeholder="Primary domain (e.g. stripe.com)" value={form.domain} onChange={(e) => setForm({ ...form, domain: e.target.value })} className={INPUT_CLS} />
            {addMode === "private" ? (
              <input placeholder="Trust centre URL (optional)" value={form.trust_centre_url} onChange={(e) => setForm({ ...form, trust_centre_url: e.target.value })} className={INPUT_CLS} />
            ) : (
              <input type="email" required placeholder="Vendor security email" value={form.invite_email} onChange={(e) => setForm({ ...form, invite_email: e.target.value })} className={INPUT_CLS} />
            )}
            <select value={form.criticality} onChange={(e) => setForm({ ...form, criticality: e.target.value })} className={INPUT_CLS}>
              <option value="critical">Criticality: Critical</option>
              <option value="high">Criticality: High</option>
              <option value="medium">Criticality: Medium</option>
              <option value="low">Criticality: Low</option>
            </select>
            <select value={form.policy_id} onChange={(e) => setForm({ ...form, policy_id: e.target.value })} className={INPUT_CLS}>
              <option value="">Default policy</option>
              {policies.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <button disabled={loading} type="submit" className={BTN_PRIMARY}>
              {loading ? "Saving..." : addMode === "private" ? "Create private record" : "Send invite"}
            </button>
          </div>
        </form>
      )}

      {/* Connections Ledger Table */}
      <div className="w-full overflow-x-auto rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922]">
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-[#F1F3F7]/8 text-[12px] text-[#858E9F]">
              <th className="px-5 py-3.5 font-normal">{side === "client" ? "Supplier" : "Requesting client"}</th>
              <th className="px-5 py-3.5 font-normal">Status</th>
              <th className="px-5 py-3.5 font-normal">Criticality</th>
              <th className="px-5 py-3.5 font-normal">Policy</th>
              <th className="px-5 py-3.5 text-right font-normal">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F3F7]/6 text-[14px]">
            {listLoading && connections.length === 0 && (
              <tr>
                <td colSpan={5} className="px-5 py-10 text-center text-[13px] text-[#858E9F]">
                  Loading vendor connections...
                </td>
              </tr>
            )}
            {!listLoading && connections.length === 0 && (
              <tr>
                <td colSpan={5} className="px-5 py-12 text-center text-[13px] text-[#858E9F]">
                  No vendor connections yet. Add a private vendor or send a network invite to begin.
                </td>
              </tr>
            )}
            {connections.map((c) => (
              <tr key={c.id} className="transition-colors duration-150 hover:bg-[#1C212D]/60">
                <td className="px-5 py-3.5">
                  <div className="font-medium text-[#F1F3F7]">
                    {side === "client" ? c.supplier_name : c.client_name}
                  </div>
                  <div className="mt-0.5 font-mono text-[12px] text-[#858E9F]">{c.domain || "No domain set"}</div>
                </td>
                <td className="px-5 py-3.5">
                  <StatusIndicator status={c.mode} />
                </td>
                <td className="px-5 py-3.5">
                  <StatusIndicator status={c.criticality} label={formatLabel(c.criticality)} />
                </td>
                <td className="px-5 py-3.5 text-[13px] text-[#B2BAC9]">{c.policy_name}</td>
                <td className="px-5 py-3.5 text-right">
                  {side === "supplier" && c.mode === "network_invited" ? (
                    <div className="inline-flex gap-2">
                      <button onClick={() => respondToClient(c.id, "approve")} className="h-8 rounded-[6px] bg-[#F1F3F7] px-3 text-[12px] font-medium text-[#0B0D12]">Approve</button>
                      <button onClick={() => respondToClient(c.id, "decline")} className="h-8 rounded-[6px] border border-[#F1F3F7]/12 bg-[#1C212D] px-3 text-[12px] text-[#B2BAC9]">Decline</button>
                      <button onClick={() => respondToClient(c.id, "block")} className="h-8 rounded-[6px] border border-[#E5484D]/35 bg-[#E5484D]/10 px-3 text-[12px] text-[#F38B8E]">Block</button>
                    </div>
                  ) : (
                    <button onClick={() => setSelectedId(c.id)} className={BTN_SECONDARY}>
                      Open
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function VendorDetailWorkspace({
  connectionId,
  perspective,
  policies,
  onBack,
  onNotify,
}: {
  connectionId: string;
  perspective: "client" | "supplier";
  policies: any[];
  onBack: () => void;
  onNotify: (m: string) => void;
}) {
  const [tab, setTab] = useState<"compliance" | "docs" | "scanner" | "remediations" | "custom" | "approval" | "subsuppliers">(
    perspective === "supplier" ? "remediations" : "compliance"
  );
  const [conn, setConn] = useState<any>(null);
  const [report, setReport] = useState<any>(null);
  const [docs, setDocs] = useState<any[]>([]);
  const [aiRun, setAiRun] = useState<any>(null);
  const [findings, setFindings] = useState<any[]>([]);
  const [trustCentre, setTrustCentre] = useState<any>(null);
  const [scans, setScans] = useState<any[]>([]);
  const [rems, setRems] = useState<any[]>([]);
  const [messages, setMessages] = useState<any[]>([]);
  const [customAnswers, setCustomAnswers] = useState<any[]>([]);
  const [approvals, setApprovals] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);

  const [docForm, setDocForm] = useState({ file_name: "SOC2-TypeII-2026.txt", doc_category: "soc2", expires_at: "2027-12-31", content_text: "" });
  const [tcURL, setTcURL] = useState("");
  const [newAssetDomain, setNewAssetDomain] = useState("");
  const [remForm, setRemForm] = useState({ title: "", description: "", priority: "high", due_date: "2027-02-15" });
  const [chatMsg, setChatMsg] = useState("");
  const [bossForm, setBossForm] = useState({ approver_name: "", approver_email: "" });
  const [createdBossLink, setCreatedBossLink] = useState("");
  const [subForm, setSubForm] = useState({ supplier_name: "", supplier_domain: "", service_description: "Cloud Hosting", criticality: "critical" });

  async function refreshAll() {
    const [cRes, repRes, dRes, runRes, fRes, scRes, rRes, mRes, caRes, apRes] = await Promise.all([
      apiFetch(`/api/v1/connections/${connectionId}`),
      apiFetch(`/api/v1/connections/${connectionId}/compliance`),
      apiFetch(`/api/v1/documents?connection_id=${connectionId}`),
      apiFetch(`/api/v1/connections/${connectionId}/ai/mapping-runs/current`),
      apiFetch(`/api/v1/connections/${connectionId}/ai/findings`),
      apiFetch(`/api/v1/connections/${connectionId}/external-monitoring/results`),
      apiFetch(`/api/v1/remediations?connection_id=${connectionId}`),
      apiFetch(`/api/v1/connections/${connectionId}/discussions`),
      apiFetch(`/api/v1/connections/${connectionId}/custom-answers`),
      apiFetch(`/api/v1/connections/${connectionId}/business-approvals`),
    ]);
    setConn(cRes);
    setReport(repRes);
    setDocs(dRes.documents || []);
    setAiRun(runRes);
    setFindings(fRes.findings || []);
    setScans(scRes.results || []);
    setRems(rRes.remediations || []);
    setMessages(mRes.messages || []);
    setCustomAnswers(caRes.custom_answers || []);
    setApprovals(apRes.approvals || []);
    if (cRes?.supplier_org_id) {
      apiFetch(`/api/v1/vendors/${cRes.supplier_org_id}/trust-centre`).then(setTrustCentre).catch(() => {});
    }
  }

  useEffect(() => {
    refreshAll().catch((e) => onNotify(e.message));
  }, [connectionId]);

  async function uploadEvidence(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiFetch("/api/v1/documents/upload", {
        method: "POST",
        body: JSON.stringify({ ...docForm, connection_id: connectionId }),
      });
      onNotify(`Document ${res.malware_scan_status} · ${res.chunks_indexed} chunks indexed`);
      setDocForm({ ...docForm, content_text: "" });
      await refreshAll();
    } catch (err: any) {
      onNotify(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function uploadRealFile(file: File) {
