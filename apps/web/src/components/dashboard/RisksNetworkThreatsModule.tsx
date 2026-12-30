"use client";

import { useEffect, useRef, useState } from "react";
import { ReactFlow, Background, Controls, Node, Edge, Position } from "@xyflow/react";
import { Plus } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { StatusIndicator } from "@/components/ui/BrandMark";
import { Skeleton, SupplyMapSkeleton } from "@/components/ui/Skeleton";

const INPUT_CLS =
  "h-9 rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] px-3 text-[13px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/50 focus:outline-none";

const BTN_PRIMARY =
  "inline-flex min-h-9 items-center whitespace-nowrap justify-center gap-1.5 rounded-[8px] bg-[#172235] px-4 text-[13px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#304663] active:scale-[0.98] disabled:opacity-50";

function newSubmissionKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function RiskRegisterModule({ viewer = false, onNotify }: { viewer?: boolean; onNotify: (m: string) => void }) {
  const [risks, setRisks] = useState<any[]>([]);
  const [connections, setConnections] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({ name: "", description: "", connection_id: "", risk_type: "Cybersecurity", likelihood: 4, impact: 4 });
  const submissionKeyRef = useRef<string>("");

  function updateForm(patch: Partial<typeof form>) {
    submissionKeyRef.current = "";
    setForm((prev) => ({ ...prev, ...patch }));
  }

  async function load() {
    try {
      const [rRes, cRes] = await Promise.all([apiFetch("/api/v1/risks"), apiFetch("/api/v1/connections")]);
      setRisks(rRes.risks || []);
      setConnections(cRes.connections || []);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { load().catch((e) => onNotify(e.message)); }, []);

  async function createRisk(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || !form.name.trim()) return;
    setSubmitting(true);
    const key = submissionKeyRef.current || (submissionKeyRef.current = newSubmissionKey());
    try {
      await apiFetch("/api/v1/risks", {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify(form),
      });
      submissionKeyRef.current = "";
      setForm({ name: "", description: "", connection_id: "", risk_type: "Cybersecurity", likelihood: 4, impact: 4 });
      onNotify("Risk logged in register");
      await load();
    } catch (err: any) {
      onNotify(err.message || "Failed to log risk");
    } finally {
      setSubmitting(false);
    }
  }

  const matrixCounts: Record<string, number> = {};
  for (const rk of risks.filter((x) => x.status === "open")) {
    const k = `${rk.likelihood}-${rk.impact}`;
    matrixCounts[k] = (matrixCounts[k] || 0) + 1;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#172235]">Risks</h1>
        <p className="mt-1 text-[14px] text-[#546174]">
          Track open vendor risks and closure status.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {!viewer && (
        <form onSubmit={createRisk} className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-3 lg:col-span-7">
          <div className="text-[15px] font-medium text-[#172235]">Log new risk</div>
          <input required value={form.name} onChange={(e) => updateForm({ name: e.target.value })} placeholder="Risk title" className={`w-full ${INPUT_CLS}`} />
          <textarea rows={2} value={form.description} onChange={(e) => updateForm({ description: e.target.value })} placeholder="Operational or regulatory impact" className="w-full rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] p-3 text-[13px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/50 focus:outline-none" />
          <div className="grid gap-3 sm:grid-cols-3">
            <select value={form.connection_id} onChange={(e) => updateForm({ connection_id: e.target.value })} className={INPUT_CLS}>
              <option value="">General risk</option>
              {connections.map((c) => <option key={c.id} value={c.id}>{c.supplier_name}</option>)}
            </select>
            <label className="flex h-9 items-center justify-between rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] px-3 text-[12px] text-[#39475C]">
              <span>Likelihood</span>
              <input type="number" min={1} max={5} value={form.likelihood} onChange={(e) => updateForm({ likelihood: Number(e.target.value) })} className="w-10 bg-transparent text-right font-mono text-[#172235] focus:outline-none" />
            </label>
            <label className="flex h-9 items-center justify-between rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] px-3 text-[12px] text-[#39475C]">
              <span>Impact</span>
              <input type="number" min={1} max={5} value={form.impact} onChange={(e) => updateForm({ impact: Number(e.target.value) })} className="w-10 bg-transparent text-right font-mono text-[#172235] focus:outline-none" />
            </label>
          </div>
          <div className="flex items-center justify-between pt-1">
            <span className="font-mono text-[13px] text-[#39475C]">Computed score: {form.likelihood * form.impact} / 25</span>
            <button type="submit" disabled={submitting} className={BTN_PRIMARY}>{submitting ? "Logging..." : "Log risk"}</button>
          </div>
        </form>
        )}

        {/* Quiet 5x5 Heatmap */}
        <div className={`rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 ${viewer ? "lg:col-span-12" : "lg:col-span-5"}`}>
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-medium text-[#172235]">Open risk matrix</span>
            <span className="font-mono text-[11px] text-[#546174]">Likelihood × Impact</span>
          </div>
          <div className="mt-4 grid grid-cols-5 gap-1.5">
            {[5, 4, 3, 2, 1].map((l) =>
              [1, 2, 3, 4, 5].map((i) => {
                const sc = l * i;
                const cnt = matrixCounts[`${l}-${i}`] || 0;
                const cellTone =
                  sc >= 15
                    ? "border-[#B32837]/30 bg-[#B32837]/12 text-[#9E2230]"
                    : sc >= 8
                    ? "border-[#8B5100]/25 bg-[#8B5100]/10 text-[#875007]"
                    : "border-[#172235]/8 bg-[#FFFFFF] text-[#546174]";
                return (
                  <div key={`${l}-${i}`} className={`flex h-11 flex-col items-center justify-center rounded-[6px] border font-mono text-[12px] tabular-nums ${cellTone}`}>
                    <span className={cnt > 0 ? "font-medium text-[#172235]" : "opacity-40"}>{cnt}</span>
                    <span className="text-[9px] opacity-65">{l}×{i}</span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      <div className="w-full overflow-x-auto rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8]">
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-[#172235]/8 text-[12px] text-[#546174]">
              <th className="px-5 py-3.5 font-normal">ID</th>
              <th className="px-5 py-3.5 font-normal">Risk & supplier</th>
              <th className="px-5 py-3.5 font-normal">Score</th>
              <th className="px-5 py-3.5 font-normal">Status</th>
              <th className="px-5 py-3.5 text-right font-normal">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#172235]/6 text-[13px]">
            {loading && risks.length === 0 && (
              <>
                {Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i}>
                    <td className="px-5 py-3.5"><Skeleton className="h-4 w-12" /></td>
                    <td className="px-5 py-3.5">
                      <Skeleton className="h-4 w-52" />
                      <Skeleton className="mt-1.5 h-3 w-36" />
                    </td>
                    <td className="px-5 py-3.5"><Skeleton className="h-4 w-20" /></td>
                    <td className="px-5 py-3.5"><Skeleton className="h-5 w-16" /></td>
                    <td className="px-5 py-3.5 text-right"><Skeleton className="ml-auto h-8 w-16 rounded-[6px]" /></td>
                  </tr>
                ))}
              </>
            )}
            {!loading && risks.length === 0 && (
              <tr><td colSpan={5} className="px-5 py-10 text-center text-[#546174]">No risks logged yet</td></tr>
            )}
            {risks.map((rk) => (
              <tr key={rk.id} className="hover:bg-[#E1E9F7]/60">
                <td className="px-5 py-3.5 font-mono text-[12px] text-[#546174]">R-{rk.risk_number}</td>
                <td className="px-5 py-3.5">
                  <div className="font-medium text-[#172235]">{rk.name}</div>
                  <div className="text-[12px] text-[#546174]">{rk.target_org_name} · {rk.risk_type}</div>
                </td>
                <td className="px-5 py-3.5 font-mono tabular-nums text-[#172235]">
                  {rk.risk_score}/25 <span className="text-[#546174]">({rk.likelihood}×{rk.impact})</span>
                </td>
                <td className="px-5 py-3.5"><StatusIndicator status={rk.status} /></td>
                <td className="px-5 py-3.5 text-right">
                  {!viewer && rk.status !== "closed" && (
                    <button
                      onClick={async () => {
                        await apiFetch(`/api/v1/risks/${rk.id}`, { method: "PATCH", body: JSON.stringify({ status: "closed" }) });
                        onNotify("Risk closed");
                        await load();
                      }}
                      className="h-8 rounded-[6px] border border-[#172235]/12 bg-[#E1E9F7] px-3 text-[12px] text-[#172235]"
                    >
                      Close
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

export function SupplyChainMapModule({ viewer = false, onNotify }: { viewer?: boolean; onNotify: (m: string) => void }) {
  const [graph, setGraph] = useState<any>({ nodes: [], edges: [], concentration_risks: [] });
  const [loading, setLoading] = useState(true);
  const [subForm, setSubForm] = useState({ supplier_name: "", supplier_domain: "", service_description: "Core Cloud Infrastructure", criticality: "critical" });

  async function load() {
    try {
      const res = await apiFetch("/api/v1/network/graph?depth=5");
      setGraph(res);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { load().catch(() => {}); }, []);

  async function addMyCriticalSupplier(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch("/api/v1/own-critical-suppliers", { method: "POST", body: JSON.stringify(subForm) });
    setSubForm({ supplier_name: "", supplier_domain: "", service_description: "Core Cloud Infrastructure", criticality: "critical" });
    onNotify("Dependency added to supply chain graph");
    await load();
  }

  const tierBuckets: Record<number, any[]> = {};
  for (const n of graph.nodes || []) {
    const t = n.tier ?? 0;
    tierBuckets[t] = tierBuckets[t] || [];
    tierBuckets[t].push(n);
  }

  const ROW_GAP = 112;
  const COL_GAP = 370;
  const maxRows = Math.max(1, ...Object.values(tierBuckets).map((list) => list.length));

  const rfNodes: Node[] = [];
  Object.entries(tierBuckets).forEach(([tierStr, list]) => {
    const tier = Number(tierStr);
    const yOffset = ((maxRows - list.length) * ROW_GAP) / 2;
    list.forEach((n, idx) => {
      const isBottleneck = tier > 0 && (n.dependent_count || 0) >= 2;
      rfNodes.push({
        id: n.id,
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
        position: { x: tier * COL_GAP + 40, y: Math.round(yOffset + idx * ROW_GAP + 40) },
        data: {
          label: (
            <div className="text-left leading-snug">
              <div className="truncate text-[13px] font-semibold">{n.name}</div>
              <div className="mt-1 flex items-center gap-1.5 text-[11px] opacity-70">
                <span>{n.role}</span>
                {isBottleneck && <span className="font-mono font-semibold text-[#F38B8E]">· {n.dependent_count} deps</span>}
              </div>
            </div>
          ),
        },
        style: {
          background: tier === 0 ? "var(--bg-raised)" : isBottleneck ? "rgba(179, 40, 55, 0.14)" : "var(--bg-card)",
          color: "var(--text-primary)",
          border: tier === 0 ? "1.5px solid var(--accent)" : isBottleneck ? "1.5px solid var(--negative)" : "1px solid var(--border-hairline)",
          borderRadius: 12,
          padding: "12px 14px",
          width: 230,
          boxShadow: "0 4px 14px rgba(0, 0, 0, 0.14)",
        },
      });
    });
  });

  const rfEdges: Edge[] = (graph.edges || []).map((e: any) => {
    const rawLabel = (e.label || "").trim();
    const shortLabel = rawLabel.length > 26 ? rawLabel.slice(0, 25).trimEnd() + "…" : rawLabel;
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      type: "default",
      label: shortLabel,
      animated: e.criticality === "critical",
      style: { stroke: e.criticality === "critical" ? "#4F83D8" : "#5B6B82", strokeWidth: 1.6 },
      labelStyle: { fontSize: 10, fill: "var(--text-secondary)", fontWeight: 500 },
      labelBgStyle: { fill: "var(--bg-canvas)", fillOpacity: 0.94, stroke: "var(--border-hairline)", strokeWidth: 1 },
      labelBgPadding: [8, 4] as [number, number],
      labelBgBorderRadius: 6,
    };
  });

  if (loading) return <SupplyMapSkeleton />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#172235]">Supply map</h1>
        <p className="mt-1 text-[14px] text-[#546174]">
          Direct vendors and shared upstream dependencies.
        </p>
      </div>

      {graph.concentration_risks?.length > 0 && (
        <div className="rounded-[14px] border border-[#B32837]/30 bg-[#FFF4F4] p-5 space-y-2.5">
          <StatusIndicator status="critical" label={`${graph.concentration_risks.length} systemic concentration choke point(s)`} mono />
          {graph.concentration_risks.map((cr: any) => (
            <div key={cr.supplier_org_id} className="rounded-[8px] border border-[#172235]/8 bg-[#FFFFFF] px-3.5 py-2.5 text-[13px] text-[#172235]">
              <span className="font-medium">{cr.supplier_name}</span>{" "}
              <span className="font-mono text-[12px] text-[#546174]">(Tier {cr.tier})</span> — shared dependency for{" "}
              <span className="font-mono text-[#B32837]">{cr.dependent_count}</span> organisations: {(cr.depended_on_by || []).join(", ")}
            </div>
          ))}
        </div>
      )}

      <div className="relative h-[520px] w-full overflow-hidden rounded-[14px] border border-[#172235]/8 bg-[#F4F6F9]">
        {rfNodes.length <= 1 ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <div className="text-[15px] font-medium text-[#172235]">No supplier edges mapped yet</div>
            <p className="mt-1.5 max-w-sm text-[13px] text-[#546174]">
              Add vendors or declare critical sub-suppliers below to render your interactive 3rd, 4th, and 5th-party dependency graph.
            </p>
          </div>
        ) : (
          <>
            <div className="pointer-events-none absolute top-3 right-3 z-10 flex items-center gap-3 rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF]/90 px-3 py-1.5 text-[11px] text-[#546174] backdrop-blur-sm">
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#2456A2]" />Your org</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#5B6B82]" />Supplier</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#B32837]" />Choke point</span>
            </div>
            <ReactFlow
              key={`${rfNodes.length}-${rfEdges.length}`}
              nodes={rfNodes}
              edges={rfEdges}
              fitView
              fitViewOptions={{ padding: 0.28, maxZoom: 1 }}
              minZoom={0.4}
              maxZoom={1.5}
              nodesConnectable={false}
              proOptions={{ hideAttribution: true }}
            >
              <Background color="rgba(148, 163, 184, 0.22)" gap={24} />
              <Controls showInteractive={false} />
            </ReactFlow>
          </>
        )}
      </div>

      {!viewer && (
      <form onSubmit={addMyCriticalSupplier} className="flex flex-wrap items-center gap-2 rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-4">
        <input required value={subForm.supplier_name} onChange={(e) => setSubForm({ ...subForm, supplier_name: e.target.value })} placeholder="Declare critical sub-supplier (e.g. Cloudflare)" className={`flex-1 ${INPUT_CLS}`} />
        <input value={subForm.supplier_domain} onChange={(e) => setSubForm({ ...subForm, supplier_domain: e.target.value })} placeholder="Domain" className={`w-48 ${INPUT_CLS}`} />
        <button type="submit" className={BTN_PRIMARY}>
          <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
          Add dependency
        </button>
      </form>
      )}
    </div>
  );
}

export function EmergingThreatsModule({
  supplier = false,
  viewer = false,
  isPlatformAdmin = false,
  activityTick = 0,
  onNotify,
}: {
  supplier?: boolean;
  viewer?: boolean;
  isPlatformAdmin?: boolean;
  activityTick?: number;
  onNotify: (m: string) => void;
}) {
  const [threats, setThreats] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<any>(null);
  const [form, setForm] = useState({
    title: "",
    cve: "",
    severity: "critical",
    description: "",
    scope: isPlatformAdmin ? "global" : "private",
  });

  async function load() {
    try {
      const res = await apiFetch("/api/v1/threats");
      setThreats(res.threats || []);
    } finally {
      setLoading(false);
    }
  }
  useEffect(()=>{
const update=()=>{if(document.hidden)return;load().catch(e=>onNotify(e.message));if(selected)loadMetrics(selected).catch(e=>onNotify(e.message))}
update()
window.addEventListener("focus",update)
const timer=setInterval(update,30000)
return ()=>{window.removeEventListener("focus",update);clearInterval(timer)}
},[selected, activityTick])

  async function loadMetrics(id: string) {

    const m = await apiFetch(`/api/v1/threats/${id}/metrics`);
    setMetrics(m);
  }

  async function publish(e: React.FormEvent) {
    e.preventDefault();
    setPublishing(true);
    try {
      const scope = isPlatformAdmin ? form.scope : "private";
      await apiFetch("/api/v1/threats", {
        method: "POST",
        body: JSON.stringify({
          title: form.title,
          cve_ids: form.cve ? [form.cve] : [],
          severity: form.severity,
          description: form.description,
          scope,
        }),
      });
      setForm({ title: "", cve: "", severity: "critical", description: "", scope });
      onNotify(scope === "global" ? "Global network advisory published" : "Custom incident check sent to connected vendors");
      await load();
    } catch (err: any) {
      onNotify(err.message || "Failed to publish alert");
    } finally {
      setPublishing(false);
    }
  }

  async function respond(threatId: string, status: string) {
    await apiFetch(`/api/v1/threats/${threatId}/respond`, {
      method: "PUT",
      body: JSON.stringify({ status, notes: `Updated to ${status}` }),
    });
    onNotify(`Status recorded: ${status}`);
    await load();
    if (selected === threatId) await loadMetrics(threatId);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#172235]">Threats</h1>
        <p className="mt-1 text-[14px] text-[#546174]">
          {supplier
            ? "Review security alerts from your clients and submit your organisation's response."
            : "Alert connected suppliers and track incident responses."}
        </p>
      </div>

      {(!supplier && !viewer) || isPlatformAdmin ? (
      <form onSubmit={publish} className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[15px] font-medium text-[#172235]">
              {isPlatformAdmin && form.scope === "global" ? "Publish global network advisory" : "Send custom incident check"}
            </div>
            <p className="mt-0.5 text-[12px] text-[#546174]">
              {isPlatformAdmin && form.scope === "global"
                ? "Platform admin advisory visible across the network. Vendors answer once and all connected clients see their status."
                : "Private to your connected vendors only (max 5 per hour). Global CVE advisories are published by Chainmark admins."}
            </p>
          </div>
          {isPlatformAdmin && (
            <div className="inline-flex rounded-[8px] border border-[#172235]/12 bg-[#FFFFFF] p-0.5 text-[12px]">
              <button
                type="button"
                onClick={() => setForm((f) => ({ ...f, scope: "global" }))}
                className={`rounded-[6px] px-2.5 py-1 font-medium ${form.scope === "global" ? "bg-[#172235] text-white" : "text-[#39475C]"}`}
              >
                Global advisory
              </button>
              <button
                type="button"
                onClick={() => setForm((f) => ({ ...f, scope: "private" }))}
                className={`rounded-[6px] px-2.5 py-1 font-medium ${form.scope === "private" ? "bg-[#172235] text-white" : "text-[#39475C]"}`}
              >
                Private check
              </button>
            </div>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-4">
          <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Incident title (e.g. Critical OpenSSL zero-day)" className={`sm:col-span-2 ${INPUT_CLS}`} />
          <input value={form.cve} onChange={(e) => setForm({ ...form, cve: e.target.value })} placeholder="CVE ID (optional)" className={`font-mono ${INPUT_CLS}`} />
          <select value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })} className={INPUT_CLS}>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </div>
        <textarea required rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Scope and vendor impact question" className="w-full rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] p-3 text-[13px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/50 focus:outline-none" />
        <button disabled={publishing} type="submit" className="inline-flex min-h-9 items-center whitespace-nowrap rounded-[8px] border border-[#B32837]/40 bg-[#B32837]/15 px-4 text-[13px] font-medium text-[#9E2230] hover:bg-[#B32837]/25 disabled:opacity-50">
          {publishing ? "Sending…" : isPlatformAdmin && form.scope === "global" ? "Publish global advisory" : "Send to connected vendors"}
        </button>
      </form>
      ) : null}

      <div className="space-y-4">
        {loading && threats.length === 0 && (
          <>
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5 space-y-3">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 flex-1">
                    <Skeleton className="h-5 w-16" />
                    <Skeleton className="h-5 w-60 max-w-[70%]" />
                  </div>
                  <Skeleton className="h-8 w-28 rounded-[8px]" />
                </div>
                <Skeleton className="h-3.5 w-full max-w-[85%]" />
              </div>
            ))}
          </>
        )}
        {threats.map((t) => (
          <div key={t.id} className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <StatusIndicator status={t.severity} mono />
                  <span className="text-[15px] font-medium text-[#172235]">{t.title}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${t.is_global ? "bg-[#2456A2]/12 text-[#2456A2]" : "border border-[#172235]/12 bg-[#FFFFFF] text-[#546174]"}`}>
                    {t.is_global ? "Global advisory" : t.is_publisher ? "Private check" : `Private · ${t.publisher_name || "Client"}`}
                  </span>
                  {(t.cve_ids || []).map((c: string) => (
                    <span key={c} className="font-mono text-[12px] text-[#546174]">{c}</span>
                  ))}
                </div>
                <p className="mt-1.5 text-[13px] text-[#39475C]">{t.description}</p>
              </div>
              {!supplier && (t.is_publisher || t.is_global) && (
                <button onClick={() => {setMetrics(null);setSelected(selected===t.id?null:t.id)}} className="h-8 rounded-[8px] border border-[#172235]/12 bg-[#E1E9F7] px-3 text-[12px] font-medium text-[#172235]">
                  Blast radius ({t.responded_count}/{t.total_vendors})
                </button>
              )}
            </div>

            {!t.is_publisher && !viewer ? (
              <div className="flex flex-wrap items-center gap-2 border-t border-[#172235]/6 pt-3 text-[12px]">
                <span className="text-[#546174]">Your status:</span>
                {["not_affected", "investigating", "affected", "fixed"].map((st) => (
                  <button
                    key={st}
                    onClick={async () => {
                      try {
                        await respond(t.id, st);
                      } catch (err: any) {
                        onNotify(err.message);
                      }
                    }}
                    className={`h-7 rounded-[6px] px-2.5 font-medium ${t.my_status === st ? "bg-[#172235] text-white" : "border border-[#172235]/10 bg-[#FFFFFF] text-[#39475C]"}`}
                  >
                    {st.replace("_", " ")}
                  </button>
                ))}
              </div>
            ) : t.is_publisher ? (
              <div className="border-t border-[#172235]/6 pt-3 text-[12px] text-[#546174]">
                Sent privately to your connected vendors · Click <span className="text-[#172235]">Blast radius</span> to view responses.
              </div>
            ) : null}

            {selected === t.id && metrics && (
              <div className="rounded-[10px] border border-[#172235]/8 bg-[#FFFFFF] p-4 space-y-3 text-[12px]">
                <div className="flex flex-wrap gap-5 font-mono">
                  <span className="text-[#B32837]">Affected: {metrics.counts.affected}</span>
                  <span className="text-[#8B5100]">Investigating: {metrics.counts.investigating}</span>
                  <span className="text-[#15604D]">Fixed: {metrics.counts.fixed}</span>
                  <span className="text-[#39475C]">Not affected: {metrics.counts.not_affected}</span>
                  <span className="text-[#546174]">Unanswered: {metrics.counts.unanswered}</span>
                </div>
                <div className="divide-y divide-[#172235]/6">
                  {metrics.vendors?.map((v: any) => (
                    <div key={v.connection_id} className="flex items-center justify-between py-2">
                      <span className="text-[#172235]">{v.supplier_name} <span className="font-mono text-[#546174]">({v.criticality})</span></span>
                      <StatusIndicator status={v.status} />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
