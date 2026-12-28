"use client";

import { useEffect, useState } from "react";
import { Check, Plus } from "lucide-react";
import { apiFetch } from "@/lib/api";

const INPUT_CLS =
  "h-9 rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] px-3 text-[13px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/50 focus:outline-none";

const BTN_PRIMARY =
  "inline-flex min-h-9 items-center whitespace-nowrap justify-center gap-1.5 rounded-[8px] bg-[#172235] px-4 text-[13px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#304663] active:scale-[0.98] disabled:opacity-50";

export function MyProfileModule({ onNotify }: { onNotify: (m: string) => void }) {
  const [fw, setFw] = useState<any>(null);
  const [products, setProducts] = useState<any[]>([]);
  const [selectedProduct, setSelectedProduct] = useState("");
  const [answerSetId, setAnswerSetId] = useState("");
  const [scoping, setScoping] = useState<Record<string, boolean>>({});
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [newProd, setNewProd] = useState({ name: "", category: "SaaS", description: "" });
  const [saving, setSaving] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let current = true;
    setProfileError("");
    setSaveError("");
    setReadOnly(false);
    Promise.all([
      apiFetch("/api/v1/framework/active"),
      apiFetch("/api/v1/products"),
      apiFetch(`/api/v1/assessments/official${selectedProduct ? `?product_id=${selectedProduct}` : ""}`),
    ]).then(([framework, catalog, profile]) => {
      if (!current) return;
      if ((profile.product_id || "") !== selectedProduct || (!profile.answer_set_id && !profile.read_only)) {
        throw new Error("Profile unavailable");
      }
      setFw(framework);
      setProducts(catalog.products || []);
      setScoping(profile.scoping || {});
      setAnswers(profile.answers || {});
      setReadOnly(Boolean(profile.read_only));
      setAnswerSetId(profile.answer_set_id || "");
    }).catch(() => {
      if (current) setProfileError("Could not load this profile. Switch profiles or retry.");
    });
    return () => { current = false; };
  }, [selectedProduct, reloadTick]);

  async function saveScoping(next: Record<string, boolean>) {
    if (!answerSetId || saving || readOnly) return;
    setSaving(true);
    setSaveError("");
    try {
      await apiFetch(`/api/v1/assessments/answer-sets/${answerSetId}/scoping`, {
        method: "PUT",
        body: JSON.stringify({ answers: next }),
      });
      setScoping(next);
      onNotify("Scoping saved");
    } catch (e: any) {
      const msg = e.message || "Could not save scoping changes. No changes were committed.";
      setSaveError(msg);
      onNotify(msg);
    } finally {
      setSaving(false);
    }
  }

  async function saveAllAnswers() {
    if (!answerSetId || saving || readOnly) return;
    setSaving(true);
    setSaveError("");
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
      const msg = e.message || "Save failed. Your edits are still on screen and can be retried.";
      setSaveError(msg);
      onNotify(msg);
    } finally {
      setSaving(false);
    }
  }

  async function addProduct(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!newProd.name.trim()) return;
    try {
      await apiFetch("/api/v1/products", { method: "POST", body: JSON.stringify({ ...newProd, hosting_regions:String(new FormData(e.currentTarget).get("regions")||"").split(",").map(v=>v.trim()).filter(Boolean) }) });
      setNewProd({ name: "", category: "SaaS", description: "" });
      onNotify("Product added");
      setProducts((await apiFetch("/api/v1/products")).products || []);
    } catch (err: any) {
      onNotify(err.message || "Failed to add product");
    }
  }

  if (!fw) return <div className="py-10 text-[14px] text-[#546174]">{profileError || "Loading standardized framework"}</div>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#172235]">My security profile</h1>
          <p className="mt-1 text-[14px] text-[#546174]">
            Framework v{fw.version_tag} · Owned exclusively by your organisation and shared read-only with approved clients
          </p>
        </div>
        <button disabled={saving || !answerSetId || readOnly} onClick={saveAllAnswers} className={BTN_PRIMARY}>
          <Check className="h-4 w-4" strokeWidth={1.5} />
          {saving ? "Saving..." : "Save profile"}
        </button>
      </div>

      {saveError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#B32837]/30 bg-[#B32837]/8 px-4 py-3 text-[13px] text-[#9E2230]">
          <span>Save incomplete: {saveError} Your edits remain unsaved below.</span>
          <button type="button" disabled={saving || !answerSetId || readOnly} onClick={saveAllAnswers} className={BTN_PRIMARY}>
            Retry save
          </button>
        </div>
      )}

      {/* Product Inherit-and-Override Selector */}
      <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[14px] font-medium text-[#172235]">Profile layer</div>
            <div className="text-[12px] text-[#546174]">Products inherit all company answers by default and override only product differences</div>
          </div>
          <select
            aria-label="Profile layer"
            disabled={saving}
            value={selectedProduct}
            onChange={(e) => {
              setAnswerSetId("");
              setAnswers({});
              setScoping({});
              setSaveError("");
              setSelectedProduct(e.target.value);
            }}
            className={INPUT_CLS}
          >
            <option value="">Company-wide master profile</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>Product override: {p.name}</option>
            ))}
          </select>
        </div>
        <form onSubmit={addProduct} className="flex flex-wrap gap-2 border-t border-[#172235]/6 pt-3">
          <input value={newProd.name} onChange={(e) => setNewProd({ ...newProd, name: e.target.value })} placeholder="Add product name (e.g. Payroll Cloud API)" className={`flex-1 ${INPUT_CLS}`} />
          <input aria-label="Product category" placeholder="Category" value={newProd.category} onChange={e=>setNewProd({...newProd,category:e.target.value})} className={INPUT_CLS}/>
<input placeholder="Product description" value={newProd.description} onChange={e=>setNewProd({...newProd,description:e.target.value})} className={INPUT_CLS}/>
<input placeholder="Hosting regions, comma separated" name="regions" className={INPUT_CLS}/>
<button type="submit" className="inline-flex min-h-9 items-center whitespace-nowrap gap-1.5 rounded-[8px] border border-[#172235]/12 bg-[#E1E9F7] px-3.5 text-[13px] font-medium text-[#172235]">
            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
            Add product
          </button>
        </form>
      </div>

      {!answerSetId && !readOnly ? (
        <div role={profileError ? "alert" : "status"} className="flex flex-wrap items-center gap-3 py-4 text-[14px] text-[#546174]">
          <span>{profileError || "Loading profile…"}</span>
          {profileError && (
            <button type="button" onClick={() => setReloadTick((n) => n + 1)} className={BTN_PRIMARY}>
              Retry
            </button>
          )}
        </div>
      ) : <fieldset disabled={saving || readOnly} className="space-y-6">
      {/* Smart Scoping */}
      <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-4">
        <div>
          <div className="text-[15px] font-medium text-[#172235]">Smart scoping</div>
          <div className="text-[13px] text-[#546174]">Irrelevant control domains are automatically marked out of scope</div>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {fw.scoping_questions.map((sq: any) => {
            const val = scoping[sq.code] ?? true;
            return (
              <div key={sq.id} className="flex items-center justify-between gap-4 rounded-[10px] border border-[#172235]/8 bg-[#FFFFFF] p-4">
                <div>
                  <div className="text-[13px] font-medium text-[#172235]">{sq.prompt}</div>
                  <div className="mt-0.5 text-[12px] text-[#546174]">{sq.help_text}</div>
                </div>
                <div className="flex shrink-0 gap-1">
                  {[true, false].map((b) => (
                    <button
                      key={String(b)}
                      onClick={() => saveScoping({ ...scoping, [sq.code]: b })}
                      className={`h-8 rounded-[6px] px-3 text-[12px] font-medium ${val === b ? "bg-[#172235] text-white" : "border border-[#172235]/10 bg-[#F1F4F8] text-[#546174]"}`}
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
      <div className="overflow-hidden rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] divide-y divide-[#172235]/6">
        {fw.controls.map((c: any) => {
          const reqScope = c.scoping_rule?.requires_scoping;
          if (reqScope && scoping[reqScope] === false) return null;
          if (selectedProduct && !c.product_overridable) return null;
          const cur = answers[c.id] || { value: {}, notes: "" };
          const updateAns = (patch: any) => setAnswers((prev) => ({ ...prev, [c.id]: { ...cur, ...patch } }));

          return (
            <div key={c.id} className="flex flex-wrap items-start justify-between gap-4 p-5">
              <div className="max-w-2xl">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-[12px] text-[#2456A2]">{c.code}</span>
                  <span className="text-[14px] font-medium text-[#172235]">{c.title}</span>
                  <span className="font-mono text-[11px] text-[#546174]">{c.control_type}</span>
                  {cur.evidence_verification_status === "verified" && (
                    <span className="rounded bg-[#15604D]/10 px-1.5 py-0.5 font-mono text-[11px] text-[#15604D]">Verified</span>
                  )}
                </div>
                <p className="mt-1 text-[13px] text-[#39475C]">{c.question_text}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(c.control_type === "yes_compliant" || c.control_type === "no_compliant" || c.control_type === "yes_with_expiry_date" || c.control_type === "yes_with_past_date") && (
                  <div className="flex gap-1">
                    {[true, false].map((b) => (
                      <button
                        key={String(b)}
                        onClick={() => updateAns({ value: { ...cur.value, bool: b } })}
                        className={`h-8 rounded-[6px] px-3 text-[12px] font-medium ${cur.value?.bool === b ? "bg-[#172235] text-white" : "border border-[#172235]/10 bg-[#FFFFFF] text-[#39475C]"}`}
                      >
                        {b ? "Yes" : "No"}
                      </button>
                    ))}
                  </div>
                )}

                {c.control_type === "yes_with_expiry_date" && (
                  <input type="date" value={cur.expiry_date || ""} onChange={(e) => updateAns({ expiry_date: e.target.value })} className={INPUT_CLS} />
                )}

                {c.control_type === "yes_with_past_date" && (
                  <input type="date" value={cur.performed_date || ""} onChange={(e) => updateAns({ performed_date: e.target.value })} className={INPUT_CLS} />
                )}

                {(c.control_type === "at_least" || c.control_type === "at_max") && (
                  <input type="number" value={cur.value?.number ?? ""} onChange={(e) => updateAns({ value: { number: Number(e.target.value) } })} placeholder="Value" className={`w-28 font-mono ${INPUT_CLS}`} />
                )}

                {c.control_type === "multiselect_at_max" && (
                  <div className="flex flex-wrap gap-1.5">
                    {(c.options || []).map((opt: string) => {
                      const sel: string[] = cur.value?.selected || [];
                      const active = sel.includes(opt);
                      return (
                        <button
                          key={opt}
                          onClick={() => {
                            const next = active ? sel.filter((x) => x !== opt) : [...sel, opt];
                            updateAns({ value: { selected: next } });
                          }}
                          className={`h-7 rounded-[6px] px-2.5 font-mono text-[11px] font-medium ${active ? "bg-[#2456A2] text-white" : "border border-[#172235]/10 bg-[#FFFFFF] text-[#39475C]"}`}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      </fieldset>}
    </div>
  );
}

export function PoliciesModule({ onNotify }: { onNotify: (m: string) => void }) {
  const [policies, setPolicies] = useState<any[]>([]);
  const [controls, setControls] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [optional,setOptional]=useState<string[]>([]);
 const [patchSLA, setPatchSLA] = useState(7);
  const [rtoHours, setRtoHours] = useState(12);

  async function load() {
    const [pRes, fRes] = await Promise.all([apiFetch("/api/v1/policies"), apiFetch("/api/v1/framework/active")]);
    setPolicies(pRes.policies || []);
    setControls(fRes.controls || []);
  }
  useEffect(() => { load().catch(() => {}); }, []);

  async function createPolicy(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    if (patchSLA < 1 || patchSLA > 3650 || rtoHours < 1 || rtoHours > 3650) {
      onNotify("Thresholds must be between 1 and 3650");
      return;
    }
    try {
      const rules = controls.map((c) => {
        const threshold: Record<string, any> = {};
        if (c.code === "D.3") threshold.max_value = patchSLA;
        if (c.code === "H.2") threshold.max_value = rtoHours;
        return { control_id: c.id, is_required: !optional.includes(c.id), threshold, severity: c.code.startsWith("F") || c.code === "D.1" ? "critical" : "medium" };
      });
      await apiFetch("/api/v1/policies", { method: "POST", body: JSON.stringify({ name, description, rules }) });
      setName("");
      setDescription("");
      onNotify("Policy created");
      await load();
    } catch (err: any) {
      onNotify(err.message || "Failed to create policy");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#172235]">Client policies</h1>
        <p className="mt-1 text-[14px] text-[#546174]">
          Apply different pass/fail thresholds per vendor tier over the same standardized supplier profile
        </p>
      </div>

      <form onSubmit={createPolicy} className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-4">
        <div className="text-[15px] font-medium text-[#172235]">Create policy tier</div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Policy name (e.g. Tier 1 Banking)" className={INPUT_CLS} />
          <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description" className={INPUT_CLS} />
          <label className="flex h-9 items-center justify-between rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] px-3 text-[12px] text-[#39475C]">
            <span>Max patch SLA (d)</span>
            <input type="number" min={1} max={3650} value={patchSLA} onChange={(e) => setPatchSLA(Number(e.target.value))} className="w-16 bg-transparent text-right font-mono text-[#172235] focus:outline-none" />
          </label>
          <label className="flex h-9 items-center justify-between rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] px-3 text-[12px] text-[#39475C]">
            <span>Max RTO (h)</span>
            <input type="number" min={1} max={3650} value={rtoHours} onChange={(e) => setRtoHours(Number(e.target.value))} className="w-16 bg-transparent text-right font-mono text-[#172235] focus:outline-none" />
          </label>
        </div>
        <details><summary className="cursor-pointer">Required controls ({controls.length-optional.length})</summary>
<div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">{controls.map(c=><label key={c.id}><input type="checkbox" checked={!optional.includes(c.id)} onChange={e=>setOptional(e.target.checked?optional.filter(id=>id!==c.id):[...optional,c.id])}/> {c.code} · {c.title}</label>)}</div></details>
<button type="submit" disabled={optional.length===controls.length} className={BTN_PRIMARY}>Create policy</button>
      </form>

      <div className="grid gap-4 md:grid-cols-2">
        {policies.map((p) => (
          <div key={p.id} className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5">
            <div className="flex items-center justify-between">
              <span className="text-[15px] font-medium text-[#172235]">{p.name}</span>
              {p.is_default && <span className="font-mono text-[12px] text-[#2456A2]">Default</span>}
            </div>
            <p className="mt-1 text-[13px] text-[#39475C]">{p.description}</p>
            <div className="mt-4 flex gap-5 font-mono text-[12px] text-[#546174]">
              <span>{p.rule_count} rules</span>
              <span>{p.vendor_count} vendors</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
