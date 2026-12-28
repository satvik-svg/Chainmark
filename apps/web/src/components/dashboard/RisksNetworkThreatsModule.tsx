"use client";

import { useEffect, useState } from "react";
import { ReactFlow, Background, Controls, Node, Edge } from "@xyflow/react";
import { Plus } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { StatusIndicator } from "@/components/ui/BrandMark";

const INPUT_CLS =
  "h-9 rounded-[8px] border border-[#F1F3F7]/10 bg-[#10131A] px-3 text-[13px] text-[#F1F3F7] placeholder-[#858E9F] focus:border-[#2DD4BF]/50 focus:outline-none";

const BTN_PRIMARY =
  "inline-flex min-h-9 items-center whitespace-nowrap justify-center gap-1.5 rounded-[8px] bg-[#F1F3F7] px-4 text-[13px] font-medium text-[#0B0D12] transition-[background-color,transform] duration-150 hover:bg-white active:scale-[0.98]";

export function RiskRegisterModule({ onNotify }: { onNotify: (m: string) => void }) {
  const [risks, setRisks] = useState<any[]>([]);
  const [connections, setConnections] = useState<any[]>([]);
  const [form, setForm] = useState({ name: "", description: "", connection_id: "", risk_type: "Cybersecurity", likelihood: 4, impact: 4 });

  async function load() {
    const [rRes, cRes] = await Promise.all([apiFetch("/api/v1/risks"), apiFetch("/api/v1/connections")]);
    setRisks(rRes.risks || []);
    setConnections(cRes.connections || []);
  }
  useEffect(() => { load().catch(() => {}); }, []);

  async function createRisk(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch("/api/v1/risks", { method: "POST", body: JSON.stringify(form) });
    setForm({ name: "", description: "", connection_id: "", risk_type: "Cybersecurity", likelihood: 4, impact: 4 });
    onNotify("Risk logged in register");
    await load();
  }

  const matrixCounts: Record<string, number> = {};
  for (const rk of risks.filter((x) => x.status === "open")) {
    const k = `${rk.likelihood}-${rk.impact}`;
    matrixCounts[k] = (matrixCounts[k] || 0) + 1;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#F1F3F7]">Risk register</h1>
        <p className="mt-1 text-[14px] text-[#858E9F]">
          Score unmitigated vendor gaps by likelihood and impact, assign owners, and track closure
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <form onSubmit={createRisk} className="rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] p-6 space-y-3 lg:col-span-7">
          <div className="text-[15px] font-medium text-[#F1F3F7]">Log new risk</div>
          <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Risk title" className={`w-full ${INPUT_CLS}`} />
          <textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Operational or regulatory impact" className="w-full rounded-[8px] border border-[#F1F3F7]/10 bg-[#10131A] p-3 text-[13px] text-[#F1F3F7] placeholder-[#858E9F] focus:border-[#2DD4BF]/50 focus:outline-none" />
          <div className="grid gap-3 sm:grid-cols-3">
            <select value={form.connection_id} onChange={(e) => setForm({ ...form, connection_id: e.target.value })} className={INPUT_CLS}>
              <option value="">General risk</option>
              {connections.map((c) => <option key={c.id} value={c.id}>{c.supplier_name}</option>)}
            </select>
            <label className="flex h-9 items-center justify-between rounded-[8px] border border-[#F1F3F7]/10 bg-[#10131A] px-3 text-[12px] text-[#B2BAC9]">
              <span>Likelihood</span>
              <input type="number" min={1} max={5} value={form.likelihood} onChange={(e) => setForm({ ...form, likelihood: Number(e.target.value) })} className="w-10 bg-transparent text-right font-mono text-[#F1F3F7] focus:outline-none" />
            </label>
            <label className="flex h-9 items-center justify-between rounded-[8px] border border-[#F1F3F7]/10 bg-[#10131A] px-3 text-[12px] text-[#B2BAC9]">
              <span>Impact</span>
              <input type="number" min={1} max={5} value={form.impact} onChange={(e) => setForm({ ...form, impact: Number(e.target.value) })} className="w-10 bg-transparent text-right font-mono text-[#F1F3F7] focus:outline-none" />
            </label>
          </div>
          <div className="flex items-center justify-between pt-1">
            <span className="font-mono text-[13px] text-[#B2BAC9]">Computed score: {form.likelihood * form.impact} / 25</span>
            <button type="submit" className={BTN_PRIMARY}>Log risk</button>
          </div>
        </form>

        {/* Quiet 5x5 Heatmap */}
        <div className="rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] p-6 lg:col-span-5">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-medium text-[#F1F3F7]">Open risk matrix</span>
            <span className="font-mono text-[11px] text-[#858E9F]">Likelihood × Impact</span>
          </div>
          <div className="mt-4 grid grid-cols-5 gap-1.5">
            {[5, 4, 3, 2, 1].map((l) =>
              [1, 2, 3, 4, 5].map((i) => {
                const sc = l * i;
                const cnt = matrixCounts[`${l}-${i}`] || 0;
                const cellTone =
                  sc >= 15
                    ? "border-[#E5484D]/30 bg-[#E5484D]/12 text-[#F38B8E]"
                    : sc >= 8
                    ? "border-[#D99B26]/25 bg-[#D99B26]/10 text-[#E5B85C]"
                    : "border-[#F1F3F7]/8 bg-[#10131A] text-[#858E9F]";
                return (
                  <div key={`${l}-${i}`} className={`flex h-11 flex-col items-center justify-center rounded-[6px] border font-mono text-[12px] tabular-nums ${cellTone}`}>
                    <span className={cnt > 0 ? "font-medium text-[#F1F3F7]" : "opacity-40"}>{cnt}</span>
                    <span className="text-[9px] opacity-65">{l}×{i}</span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      <div className="w-full overflow-x-auto rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922]">
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-[#F1F3F7]/8 text-[12px] text-[#858E9F]">
              <th className="px-5 py-3.5 font-normal">ID</th>
              <th className="px-5 py-3.5 font-normal">Risk & supplier</th>
              <th className="px-5 py-3.5 font-normal">Score</th>
              <th className="px-5 py-3.5 font-normal">Status</th>
              <th className="px-5 py-3.5 text-right font-normal">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F3F7]/6 text-[13px]">
            {risks.length === 0 && (
              <tr><td colSpan={5} className="px-5 py-10 text-center text-[#858E9F]">No risks logged yet</td></tr>
            )}
            {risks.map((rk) => (
              <tr key={rk.id} className="hover:bg-[#1C212D]/60">
                <td className="px-5 py-3.5 font-mono text-[12px] text-[#858E9F]">R-{rk.risk_number}</td>
                <td className="px-5 py-3.5">
                  <div className="font-medium text-[#F1F3F7]">{rk.name}</div>
                  <div className="text-[12px] text-[#858E9F]">{rk.target_org_name} · {rk.risk_type}</div>
                </td>
                <td className="px-5 py-3.5 font-mono tabular-nums text-[#F1F3F7]">
                  {rk.risk_score}/25 <span className="text-[#858E9F]">({rk.likelihood}×{rk.impact})</span>
                </td>
                <td className="px-5 py-3.5"><StatusIndicator status={rk.status} /></td>
                <td className="px-5 py-3.5 text-right">
                  {rk.status !== "closed" && (
                    <button
                      onClick={async () => {
                        await apiFetch(`/api/v1/risks/${rk.id}`, { method: "PATCH", body: JSON.stringify({ status: "closed" }) });
                        onNotify("Risk closed");
                        await load();
                      }}
                      className="h-8 rounded-[6px] border border-[#F1F3F7]/12 bg-[#1C212D] px-3 text-[12px] text-[#F1F3F7]"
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

export function SupplyChainMapModule({ onNotify }: { onNotify: (m: string) => void }) {
  const [graph, setGraph] = useState<any>({ nodes: [], edges: [], concentration_risks: [] });
  const [subForm, setSubForm] = useState({ supplier_name: "", supplier_domain: "", service_description: "Core Cloud Infrastructure", criticality: "critical" });

  async function load() {
    const res = await apiFetch("/api/v1/network/graph?depth=5");
    setGraph(res);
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

  const rfNodes: Node[] = [];
  Object.entries(tierBuckets).forEach(([tierStr, list]) => {
    const tier = Number(tierStr);
    list.forEach((n, idx) => {
      const isBottleneck = tier > 0 && (n.dependent_count || 0) >= 2;
      rfNodes.push({
        id: n.id,
        position: { x: tier * 270 + 36, y: idx * 108 + 36 },
        data: { label: `${n.name}\n${n.role}${isBottleneck ? ` · ${n.dependent_count} deps` : ""}` },
        style: {
          background: tier === 0 ? "#1C212D" : isBottleneck ? "#241317" : "#151922",
          color: "#F1F3F7",
          border: tier === 0 ? "1px solid #2DD4BF" : isBottleneck ? "1px solid #E5484D" : "1px solid rgba(238,240,245,0.14)",
          borderRadius: 10,
          fontSize: 12,
          fontWeight: 500,
          fontFamily: "var(--font-plex-sans)",
          padding: 12,
          width: 215,
          whiteSpace: "pre-line",
        },
      });
    });
  });

  const rfEdges: Edge[] = (graph.edges || []).map((e: any) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    label: e.label,
    animated: e.criticality === "critical",
    style: { stroke: e.criticality === "critical" ? "#2DD4BF" : "#4A5264", strokeWidth: 1.5 },
    labelStyle: { fontSize: 10, fill: "#B2BAC9", fontFamily: "var(--font-plex-mono)" },
    labelBgStyle: { fill: "#10131A", fillOpacity: 0.9 },
  }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#F1F3F7]">Supply chain map</h1>
        <p className="mt-1 text-[14px] text-[#858E9F]">
          Recursive multi-hop graph across third, fourth, and fifth-party dependencies
        </p>
      </div>

      {graph.concentration_risks?.length > 0 && (
        <div className="rounded-[14px] border border-[#E5484D]/30 bg-[#1B1216] p-5 space-y-2.5">
          <StatusIndicator status="critical" label={`${graph.concentration_risks.length} systemic concentration choke point(s)`} mono />
          {graph.concentration_risks.map((cr: any) => (
            <div key={cr.supplier_org_id} className="rounded-[8px] border border-[#F1F3F7]/8 bg-[#10131A] px-3.5 py-2.5 text-[13px] text-[#F1F3F7]">
              <span className="font-medium">{cr.supplier_name}</span>{" "}
              <span className="font-mono text-[12px] text-[#858E9F]">(Tier {cr.tier})</span> — shared dependency for{" "}
              <span className="font-mono text-[#E5484D]">{cr.dependent_count}</span> organisations: {(cr.depended_on_by || []).join(", ")}
            </div>
          ))}
        </div>
      )}

      <div className="relative h-[460px] w-full overflow-hidden rounded-[14px] border border-[#F1F3F7]/8 bg-[#0D1016]">
        {rfNodes.length <= 1 ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <div className="text-[15px] font-medium text-[#F1F3F7]">No supplier edges mapped yet</div>
            <p className="mt-1.5 max-w-sm text-[13px] text-[#858E9F]">
              Add vendors or declare critical sub-suppliers below to render your interactive 3rd, 4th, and 5th-party dependency graph.
            </p>
          </div>
        ) : (
          <ReactFlow nodes={rfNodes} edges={rfEdges} fitView>
            <Background color="rgba(241,243,247,0.06)" gap={24} />
            <Controls />
          </ReactFlow>
        )}
      </div>

      <form onSubmit={addMyCriticalSupplier} className="flex flex-wrap items-center gap-2 rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] p-4">
        <input required value={subForm.supplier_name} onChange={(e) => setSubForm({ ...subForm, supplier_name: e.target.value })} placeholder="Declare critical sub-supplier (e.g. Cloudflare)" className={`flex-1 ${INPUT_CLS}`} />
        <input value={subForm.supplier_domain} onChange={(e) => setSubForm({ ...subForm, supplier_domain: e.target.value })} placeholder="Domain" className={`w-48 ${INPUT_CLS}`} />
        <button type="submit" className={BTN_PRIMARY}>
          <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
          Add dependency
        </button>
      </form>
    </div>
  );
}

export function EmergingThreatsModule({ onNotify }: { onNotify: (m: string) => void }) {
  const [threats, setThreats] = useState<any[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<any>(null);
  const [form, setForm] = useState({ title: "", cve: "", severity: "critical", description: "" });

  async function load() {
    const res = await apiFetch("/api/v1/threats");
    setThreats(res.threats || []);
  }
  useEffect(() => { load().catch(() => {}); }, []);

  async function loadMetrics(id: string) {
    setSelected(id);
    const m = await apiFetch(`/api/v1/threats/${id}/metrics`);
    setMetrics(m);
  }

  async function publish(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch("/api/v1/threats", {
      method: "POST",
      body: JSON.stringify({ title: form.title, cve_ids: form.cve ? [form.cve] : [], severity: form.severity, description: form.description }),
    });
    setForm({ title: "", cve: "", severity: "critical", description: "" });
    onNotify("Threat alert published");
    await load();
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
        <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#F1F3F7]">Emerging threats</h1>
        <p className="mt-1 text-[14px] text-[#858E9F]">
          Broadcast major incidents or CVEs; suppliers report status once for every connected client
        </p>
      </div>

      <form onSubmit={publish} className="rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] p-6 space-y-3">
        <div className="text-[15px] font-medium text-[#F1F3F7]">Publish supply-chain threat alert</div>
        <div className="grid gap-3 sm:grid-cols-3">
          <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Incident title (e.g. Critical OpenSSL zero-day)" className={`sm:col-span-2 ${INPUT_CLS}`} />
          <input value={form.cve} onChange={(e) => setForm({ ...form, cve: e.target.value })} placeholder="CVE ID (e.g. CVE-2026-9999)" className={`font-mono ${INPUT_CLS}`} />
        </div>
        <textarea required rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Scope and vendor impact question" className="w-full rounded-[8px] border border-[#F1F3F7]/10 bg-[#10131A] p-3 text-[13px] text-[#F1F3F7] placeholder-[#858E9F] focus:border-[#2DD4BF]/50 focus:outline-none" />
        <button type="submit" className="inline-flex min-h-9 items-center whitespace-nowrap rounded-[8px] border border-[#E5484D]/40 bg-[#E5484D]/15 px-4 text-[13px] font-medium text-[#F38B8E] hover:bg-[#E5484D]/25">
          Publish alert
        </button>
      </form>

      <div className="space-y-4">
        {threats.map((t) => (
          <div key={t.id} className="rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-3">
                  <StatusIndicator status={t.severity} mono />
                  <span className="text-[15px] font-medium text-[#F1F3F7]">{t.title}</span>
                  {(t.cve_ids || []).map((c: string) => (
                    <span key={c} className="font-mono text-[12px] text-[#858E9F]">{c}</span>
                  ))}
                </div>
                <p className="mt-1.5 text-[13px] text-[#B2BAC9]">{t.description}</p>
              </div>
              <button onClick={() => loadMetrics(t.id)} className="h-8 rounded-[8px] border border-[#F1F3F7]/12 bg-[#1C212D] px-3 text-[12px] font-medium text-[#F1F3F7]">
                Blast radius ({t.responded_count}/{t.total_vendors})
              </button>
            </div>

            {!t.is_publisher ? (
              <div className="flex flex-wrap items-center gap-2 border-t border-[#F1F3F7]/6 pt-3 text-[12px]">
                <span className="text-[#858E9F]">Your status:</span>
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
                    className={`h-7 rounded-[6px] px-2.5 font-medium ${t.my_status === st ? "bg-[#F1F3F7] text-[#0B0D12]" : "border border-[#F1F3F7]/10 bg-[#10131A] text-[#B2BAC9]"}`}
                  >
                    {st.replace("_", " ")}
                  </button>
                ))}
              </div>
            ) : (
              <div className="border-t border-[#F1F3F7]/6 pt-3 text-[12px] text-[#858E9F]">
                Published by your organisation · Click <span className="text-[#F1F3F7]">Blast radius</span> to view vendor responses.
              </div>
            )}

            {selected === t.id && metrics && (
              <div className="rounded-[10px] border border-[#F1F3F7]/8 bg-[#10131A] p-4 space-y-3 text-[12px]">
                <div className="flex flex-wrap gap-5 font-mono">
                  <span className="text-[#E5484D]">Affected: {metrics.counts.affected}</span>
                  <span className="text-[#D99B26]">Investigating: {metrics.counts.investigating}</span>
                  <span className="text-[#4CC38A]">Fixed: {metrics.counts.fixed}</span>
                  <span className="text-[#B2BAC9]">Not affected: {metrics.counts.not_affected}</span>
                  <span className="text-[#858E9F]">Unanswered: {metrics.counts.unanswered}</span>
                </div>
                <div className="divide-y divide-[#F1F3F7]/6">
                  {metrics.vendors?.map((v: any) => (
                    <div key={v.connection_id} className="flex items-center justify-between py-2">
                      <span className="text-[#F1F3F7]">{v.supplier_name} <span className="font-mono text-[#858E9F]">({v.criticality})</span></span>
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
