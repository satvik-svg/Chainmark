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
