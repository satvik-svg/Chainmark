"use client";

import { useEffect, useRef, useState } from "react";
import { ReactFlow, Background, Controls, Node, Edge, Position } from "@xyflow/react";
import { Plus } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { StatusIndicator } from "@/components/ui/BrandMark";
import { InfoTip } from "@/components/ui/InfoTip";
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
        <form onSubmit={createRisk} className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-3.5 lg:col-span-7">
          <div className="text-[15px] font-medium text-[#172235]">Log new risk</div>
          <div>
            <label className="mb-1 block text-[12px] font-medium text-[#39475C]">Risk title</label>
            <input required value={form.name} onChange={(e) => updateForm({ name: e.target.value })} placeholder="e.g. Missing annual penetration test" className={`w-full ${INPUT_CLS}`} />
          </div>
          <div>
            <label className="mb-1 block text-[12px] font-medium text-[#39475C]">Description</label>
            <textarea rows={2} value={form.description} onChange={(e) => updateForm({ description: e.target.value })} placeholder="Operational or regulatory impact" className="w-full rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] p-3 text-[13px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/50 focus:outline-none" />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#39475C]">Related vendor</label>
              <select value={form.connection_id} onChange={(e) => updateForm({ connection_id: e.target.value })} className={`w-full ${INPUT_CLS}`}>
                <option value="">General risk</option>
                {connections.map((c) => <option key={c.id} value={c.id}>{c.supplier_name}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 flex items-center gap-1.5 text-[12px] font-medium text-[#39475C]">
                Likelihood (1–5)
                <InfoTip text="How likely this risk is to happen: 1 = Rare, 3 = Possible, 5 = Almost certain." />
              </label>
              <input type="number" min={1} max={5} value={form.likelihood} onChange={(e) => updateForm({ likelihood: Number(e.target.value) })} className={`w-full font-mono ${INPUT_CLS}`} />
            </div>
            <div>
              <label className="mb-1 flex items-center gap-1.5 text-[12px] font-medium text-[#39475C]">
                Impact (1–5)
                <InfoTip align="right" text="How badly this hurts your business if it happens: 1 = Minor, 3 = Moderate, 5 = Severe breach or outage." />
              </label>
              <input type="number" min={1} max={5} value={form.impact} onChange={(e) => updateForm({ impact: Number(e.target.value) })} className={`w-full font-mono ${INPUT_CLS}`} />
            </div>
          </div>
          <div className="flex items-center justify-between pt-1">
            <span className="font-mono text-[13px] text-[#39475C]">Risk score: {form.likelihood * form.impact} / 25</span>
            <button type="submit" disabled={submitting} className={BTN_PRIMARY}>{submitting ? "Logging…" : "Log risk"}</button>
          </div>
        </form>
        )}

        {/* Quiet 5x5 Heatmap with clear axis labels */}
        <div className={`rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 ${viewer ? "lg:col-span-12" : "lg:col-span-5"}`}>
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[#172235]">
              Open risk matrix
              <InfoTip align="left" text="Score = Likelihood × Impact (1–25). Red cells (15+) are serious risks needing priority action." />
            </span>
            <span className="text-[11px] text-[#546174]">Count of open risks</span>
          </div>
          <div className="mt-4 flex items-center gap-2">
            <div className="w-4 shrink-0 -rotate-90 whitespace-nowrap text-center text-[10px] font-semibold uppercase tracking-[0.1em] text-[#546174]">
              Likelihood
            </div>
            <div className="flex-1 space-y-1.5">
              {[5, 4, 3, 2, 1].map((l) => (
                <div key={l} className="grid grid-cols-[16px_repeat(5,minmax(0,1fr))] items-center gap-1.5">
                  <span className="text-right font-mono text-[11px] text-[#546174]">{l}</span>
                  {[1, 2, 3, 4, 5].map((i) => {
                    const sc = l * i;
                    const cnt = matrixCounts[`${l}-${i}`] || 0;
                    const cellTone =
                      sc >= 15
                        ? "border-[#B32837]/30 bg-[#B32837]/12 text-[#9E2230]"
                        : sc >= 8
                        ? "border-[#8B5100]/25 bg-[#8B5100]/10 text-[#875007]"
                        : "border-[#172235]/8 bg-[#FFFFFF] text-[#546174]";
                    return (
                      <div
                        key={`${l}-${i}`}
                        title={`Likelihood ${l}, Impact ${i} (Score ${sc}/25): ${cnt} open`}
                        className={`flex h-10 items-center justify-center rounded-[6px] border font-mono text-[13px] tabular-nums ${cellTone}`}
                      >
                        <span className={cnt > 0 ? "font-semibold text-[#172235]" : "opacity-35"}>{cnt}</span>
                      </div>
                    );
                  })}
                </div>
              ))}
              <div className="grid grid-cols-[16px_repeat(5,minmax(0,1fr))] gap-1.5 pt-1 text-center font-mono text-[11px] text-[#546174]">
                <span />
                {[1, 2, 3, 4, 5].map((i) => <span key={i}>{i}</span>)}
              </div>
              <div className="pl-5 text-center text-[10px] font-semibold uppercase tracking-[0.1em] text-[#546174]">
                Impact
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="w-full overflow-x-auto rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8]">
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-[#172235]/8 text-[12px] text-[#546174]">
              <th className="px-5 py-3.5 font-normal">ID</th>
              <th className="px-5 py-3.5 font-normal">Risk & vendor</th>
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

export function SupplyChainMapModule({ supplier = false, viewer = false, onNotify }: { supplier?: boolean; viewer?: boolean; onNotify: (m: string) => void }) {
  const [graph, setGraph] = useState<any>({ nodes: [], edges: [], concentration_risks: [] });
  const [privateVendors, setPrivateVendors] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [addingDep, setAddingDep] = useState(false);
  const [subForm, setSubForm] = useState({ org_id: "", supplier_name: "", supplier_domain: "", service_description: "Cloud Infrastructure", criticality: "critical" });

  async function load() {
    try {
      const [res, cRes] = await Promise.all([
        apiFetch("/api/v1/network/graph?depth=5"),
        apiFetch("/api/v1/connections?side=client").catch(() => ({ connections: [] })),
      ]);
      setGraph(res);
      setPrivateVendors((cRes.connections || []).filter((c: any) => c.mode === "private_only"));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { load().catch(() => {}); }, []);

  async function addMyCriticalSupplier(e: React.FormEvent) {
    e.preventDefault();
    if (addingDep) return;
    setAddingDep(true);
    try {
      await apiFetch("/api/v1/own-critical-suppliers", {
        method: "POST",
        body: JSON.stringify({
          org_id: subForm.org_id || undefined,
          supplier_name: subForm.supplier_name,
          supplier_domain: subForm.supplier_domain,
          service_description: subForm.service_description,
          criticality: subForm.criticality,
        }),
      });
      setSubForm({ org_id: "", supplier_name: "", supplier_domain: "", service_description: "Cloud Infrastructure", criticality: "critical" });
      onNotify("Dependency added to supply map.");
      await load();
    } catch (err: any) {
      onNotify(err?.message || "Could not add dependency.");
    } finally {
      setAddingDep(false);
    }
  }

  const tierBuckets: Record<number, any[]> = {};
  for (const n of graph.nodes || []) {
    const t = n.tier ?? 0;
    tierBuckets[t] = tierBuckets[t] || [];
    tierBuckets[t].push(n);
  }

  const ROW_GAP = 148;
  const COL_GAP = 430;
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
              <div className="truncate text-[14px] font-semibold" title={n.name}>{n.name}</div>
              <div className="mt-1 flex items-center gap-1.5 text-[12px] opacity-80">
                <span>{n.role}</span>
                {isBottleneck && <span className="font-mono font-semibold text-[#B32837]">· {n.dependent_count} deps</span>}
              </div>
            </div>
          ),
        },
        style: {
          background: tier === 0 ? "var(--bg-raised)" : isBottleneck ? "rgba(179, 40, 55, 0.14)" : "var(--bg-card)",
          color: "var(--text-primary)",
          border: tier === 0 ? "1.5px solid var(--accent)" : isBottleneck ? "1.5px solid var(--negative)" : "1px solid var(--border-hairline)",
          borderRadius: 12,
          padding: "14px 16px",
          width: 264,
          boxShadow: "0 4px 14px rgba(0, 0, 0, 0.14)",
        },
      });
    });
  });

  const rfEdges: Edge[] = (graph.edges || []).map((e: any) => {
    const rawLabel = (e.label || "").trim();
    const shortLabel = rawLabel.length > 28 ? rawLabel.slice(0, 27).trimEnd() + "…" : rawLabel;
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      type: "default",
      label: shortLabel,
      animated: e.criticality === "critical",
      style: { stroke: e.criticality === "critical" ? "#4F83D8" : "#5B6B82", strokeWidth: 1.8 },
      labelStyle: { fontSize: 12, fill: "var(--text-primary)", fontWeight: 500 },
      labelBgStyle: { fill: "var(--bg-canvas)", fillOpacity: 0.96, stroke: "var(--border-hairline)", strokeWidth: 1 },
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
          <StatusIndicator status="critical" label={`${graph.concentration_risks.length} shared dependency risk${graph.concentration_risks.length === 1 ? "" : "s"}`} mono />
          {graph.concentration_risks.map((cr: any) => (
            <div key={cr.supplier_org_id} className="rounded-[8px] border border-[#172235]/8 bg-[#FFFFFF] px-3.5 py-2.5 text-[13px] text-[#172235]">
              <span className="font-medium">{cr.supplier_name}</span> — relied on by{" "}
              <span className="font-mono text-[#B32837]">{cr.dependent_count}</span> companies: {(cr.depended_on_by || []).join(", ")}
            </div>
          ))}
        </div>
      )}

      <div className="relative h-[420px] w-full overflow-hidden rounded-[14px] border border-[#172235]/8 bg-[#F4F6F9] sm:h-[580px]">
        {rfNodes.length <= 1 ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <div className="text-[15px] font-medium text-[#172235]">No dependencies mapped yet</div>
            <p className="mt-1.5 max-w-md text-[13px] text-[#546174]">
              {supplier
                ? "List a critical provider below (such as AWS or Cloudflare) to map the key sub-processors your service relies on."
                : "Add vendors in your Vendors tab or list a critical provider below (such as AWS or Cloudflare) to see how your vendors and their key providers connect."}
            </p>
          </div>
        ) : (
          <>
            <div className="pointer-events-none absolute top-3 right-3 z-10 flex items-center gap-3 rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF]/90 px-3 py-1.5 text-[11px] text-[#546174] backdrop-blur-sm">
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#2456A2]" />Your company</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#5B6B82]" />Vendor</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#B32837]" />Shared provider</span>
            </div>
            <ReactFlow
              key={`${rfNodes.length}-${rfEdges.length}`}
              nodes={rfNodes}
              edges={rfEdges}
              fitView
              fitViewOptions={{ padding: 0.22, minZoom: 0.72, maxZoom: 1.15 }}
              minZoom={0.45}
              maxZoom={1.75}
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
      <form onSubmit={addMyCriticalSupplier} className="grid gap-3 rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-4 sm:grid-cols-12 sm:items-end">
        <div className="sm:col-span-3">
          <label className="mb-1 block text-[12px] font-medium text-[#39475C]">Which company depends on this?</label>
          <select value={subForm.org_id} onChange={(e) => setSubForm({ ...subForm, org_id: e.target.value })} className={`w-full ${INPUT_CLS}`}>
            <option value="">Your company</option>
            {privateVendors.map((v) => (
              <option key={v.id} value={v.supplier_org_id}>{v.supplier_name}</option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-4">
          <label className="mb-1 block text-[12px] font-medium text-[#39475C]">Provider name</label>
          <input required value={subForm.supplier_name} onChange={(e) => setSubForm({ ...subForm, supplier_name: e.target.value })} placeholder="e.g. Amazon Web Services, Cloudflare" className={`w-full ${INPUT_CLS}`} />
        </div>
        <div className="sm:col-span-3">
          <label className="mb-1 block text-[12px] font-medium text-[#39475C]">Domain (optional)</label>
          <input value={subForm.supplier_domain} onChange={(e) => setSubForm({ ...subForm, supplier_domain: e.target.value })} placeholder="e.g. aws.amazon.com" className={`w-full ${INPUT_CLS}`} />
        </div>
        <div className="sm:col-span-2">
          <button type="submit" disabled={addingDep} className={`w-full ${BTN_PRIMARY}`}>
            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
            {addingDep ? "Adding…" : "Add"}
          </button>
        </div>
      </form>
      )}
    </div>
  );
}
