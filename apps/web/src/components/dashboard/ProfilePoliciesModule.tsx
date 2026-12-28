"use client";

import { useEffect, useState } from "react";
import { Check, Plus } from "lucide-react";
import { apiFetch } from "@/lib/api";

const INPUT_CLS =
  "h-9 rounded-[8px] border border-[#F1F3F7]/10 bg-[#10131A] px-3 text-[13px] text-[#F1F3F7] placeholder-[#858E9F] focus:border-[#2DD4BF]/50 focus:outline-none";

const BTN_PRIMARY =
  "inline-flex min-h-9 items-center whitespace-nowrap justify-center gap-1.5 rounded-[8px] bg-[#F1F3F7] px-4 text-[13px] font-medium text-[#0B0D12] transition-[background-color,transform] duration-150 hover:bg-white active:scale-[0.98] disabled:opacity-50";

export function MyProfileModule({ onNotify }: { onNotify: (m: string) => void }) {
  const [fw, setFw] = useState<any>(null);
  const [products, setProducts] = useState<any[]>([]);
  const [selectedProduct, setSelectedProduct] = useState("");
  const [answerSetId, setAnswerSetId] = useState("");
  const [scoping, setScoping] = useState<Record<string, boolean>>({});
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [newProd, setNewProd] = useState({ name: "", category: "SaaS", description: "" });
  const [saving, setSaving] = useState(false);

  async function loadProfile(prodId: string) {
    const [fRes, pRes, aRes] = await Promise.all([
      apiFetch("/api/v1/framework/active"),
      apiFetch("/api/v1/products"),
      apiFetch(`/api/v1/assessments/official${prodId ? `?product_id=${prodId}` : ""}`),
    ]);
    setFw(fRes);
    setProducts(pRes.products || []);
    setAnswerSetId(aRes.answer_set_id);
    setScoping(aRes.scoping || {});
    setAnswers(aRes.answers || {});
  }

  useEffect(() => {
    loadProfile(selectedProduct).catch(() => {});
  }, [selectedProduct]);

  async function saveScoping(next: Record<string, boolean>) {
    setScoping(next);
    await apiFetch(`/api/v1/assessments/answer-sets/${answerSetId}/scoping`, {
      method: "PUT",
      body: JSON.stringify({ answers: next }),
    });
    onNotify("Scoping saved");
  }

  async function saveAllAnswers() {
    setSaving(true);
    try {
      const list = Object.entries(answers).map(([control_id, a]) => ({
        control_id,
        value: a.value || {},
        expiry_date: a.expiry_date || null,
        performed_date: a.performed_date || null,
        notes: a.notes || "",
      }));
      const res = await apiFetch(`/api/v1/assessments/answer-sets/${answerSetId}/answers`, {
        method: "PUT",
        body: JSON.stringify({ answers: list }),
      });
      onNotify(`Saved ${res.saved_count} official control answers`);
    } catch (e: any) {
      onNotify(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function addProduct(e: React.FormEvent) {
    e.preventDefault();
    if (!newProd.name.trim()) return;
    try {
      await apiFetch("/api/v1/products", { method: "POST", body: JSON.stringify({ ...newProd, hosting_regions: [] }) });
      setNewProd({ name: "", category: "SaaS", description: "" });
      onNotify("Product added");
      await loadProfile(selectedProduct);
    } catch (err: any) {
      onNotify(err.message || "Failed to add product");
    }
  }

  if (!fw) return <div className="py-10 text-[14px] text-[#858E9F]">Loading standardized framework</div>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#F1F3F7]">My security profile</h1>
          <p className="mt-1 text-[14px] text-[#858E9F]">
            Framework v{fw.version_tag} · Owned exclusively by your organisation and shared read-only with approved clients
          </p>
        </div>
        <button disabled={saving} onClick={saveAllAnswers} className={BTN_PRIMARY}>
          <Check className="h-4 w-4" strokeWidth={1.5} />
          {saving ? "Saving..." : "Save profile"}
        </button>
      </div>

      {/* Product Inherit-and-Override Selector */}
      <div className="rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[14px] font-medium text-[#F1F3F7]">Profile layer</div>
            <div className="text-[12px] text-[#858E9F]">Products inherit all company answers by default and override only product differences</div>
          </div>
          <select value={selectedProduct} onChange={(e) => setSelectedProduct(e.target.value)} className={INPUT_CLS}>
            <option value="">Company-wide master profile</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>Product override: {p.name}</option>
            ))}
          </select>
        </div>
        <form onSubmit={addProduct} className="flex flex-wrap gap-2 border-t border-[#F1F3F7]/6 pt-3">
          <input value={newProd.name} onChange={(e) => setNewProd({ ...newProd, name: e.target.value })} placeholder="Add product name (e.g. Payroll Cloud API)" className={`flex-1 ${INPUT_CLS}`} />
          <button type="submit" className="inline-flex min-h-9 items-center whitespace-nowrap gap-1.5 rounded-[8px] border border-[#F1F3F7]/12 bg-[#1C212D] px-3.5 text-[13px] font-medium text-[#F1F3F7]">
            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
            Add product
          </button>
        </form>
      </div>

      {/* Smart Scoping */}
      <div className="rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] p-6 space-y-4">
        <div>
          <div className="text-[15px] font-medium text-[#F1F3F7]">Smart scoping</div>
          <div className="text-[13px] text-[#858E9F]">Irrelevant control domains are automatically marked out of scope</div>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {fw.scoping_questions.map((sq: any) => {
            const val = scoping[sq.code] ?? true;
            return (
              <div key={sq.id} className="flex items-center justify-between gap-4 rounded-[10px] border border-[#F1F3F7]/8 bg-[#10131A] p-4">
                <div>
                  <div className="text-[13px] font-medium text-[#F1F3F7]">{sq.prompt}</div>
                  <div className="mt-0.5 text-[12px] text-[#858E9F]">{sq.help_text}</div>
                </div>
                <div className="flex shrink-0 gap-1">
                  {[true, false].map((b) => (
                    <button
                      key={String(b)}
                      onClick={() => saveScoping({ ...scoping, [sq.code]: b })}
                      className={`h-8 rounded-[6px] px-3 text-[12px] font-medium ${val === b ? "bg-[#F1F3F7] text-[#0B0D12]" : "border border-[#F1F3F7]/10 bg-[#151922] text-[#858E9F]"}`}
                    >
                      {b ? "Yes" : "No"}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Typed Control Answers */}
      <div className="overflow-hidden rounded-[14px] border border-[#F1F3F7]/8 bg-[#151922] divide-y divide-[#F1F3F7]/6">
