"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Plus, ChevronDown, ChevronUp, SlidersHorizontal, X, FileText, Upload, Download } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { controlsInScope, isControlAnswered } from "@/lib/profile";
import { InfoTip } from "@/components/ui/InfoTip";
import { ProfileSkeleton, Skeleton } from "@/components/ui/Skeleton";

const INPUT_CLS =
  "h-9 rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] px-3 text-[13px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/50 focus:outline-none";

const BTN_PRIMARY =
  "inline-flex min-h-9 items-center whitespace-nowrap justify-center gap-1.5 rounded-[8px] bg-[#172235] px-4 text-[13px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#304663] active:scale-[0.98] disabled:opacity-50";

const BTN_SECONDARY =
  "inline-flex min-h-9 items-center whitespace-nowrap justify-center gap-1.5 rounded-[8px] border border-[#172235]/12 bg-[#E1E9F7] px-3.5 text-[13px] font-medium text-[#172235] transition-[background-color,transform] duration-150 hover:bg-[#CCD7E8] active:scale-[0.98] disabled:opacity-50";

const DOMAIN_NAMES: Record<string, string> = {
  A: "Governance",
  B: "Certifications",
  C: "Workforce",
  D: "Identity & Access",
  E: "Software Security",
  F: "Network & Encryption",
  G: "Physical Security",
  H: "Resilience & Recovery",
  I: "Sub-processors",
  J: "Privacy & Data",
  K: "AI Governance",
  XA: "Compliance Add-ons",
  XB: "Ethics & Supply",
  XC: "Public Sector",
};

const DOC_CATEGORY_LABELS: Record<string, string> = {
  iso27001: "ISO 27001",
  soc2: "SOC 2",
  pentest: "Pen test",
  policy: "Security policy",
  insurance: "Cyber insurance",
  other: "Other",
};

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MyProfileModule({ onNotify }: { onNotify: (m: string) => void }) {
  const [fw, setFw] = useState<any>(null);
  const [products, setProducts] = useState<any[]>([]);
  const [selectedProduct, setSelectedProduct] = useState("");
  const [answerSetId, setAnswerSetId] = useState("");
  const [scoping, setScoping] = useState<Record<string, boolean>>({});
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [masterAnswers, setMasterAnswers] = useState<Record<string, any>>({});
  const [newProd, setNewProd] = useState({ name: "", category: "SaaS", description: "", regions: "" });
  const [productModalOpen, setProductModalOpen] = useState(false);

  function closeProductModal() {
    setProductModalOpen(false);
    setNewProd({ name: "", category: "SaaS", description: "", regions: "" });
  }

  useEffect(() => {
    if (!productModalOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeProductModal(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [productModalOpen]);
  const [scopingOpen, setScopingOpen] = useState(false);
  const [activeDomain, setActiveDomain] = useState<string>("ALL");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  // Vendor-owned evidence documents & manual control links (shared read-only with all approved clients)
  const [vendorDocs, setVendorDocs] = useState<any[]>([]);
  const [evidenceLinks, setEvidenceLinks] = useState<any[]>([]);
  const [docsLoading, setDocsLoading] = useState(true);
  const [docsOpen, setDocsOpen] = useState(false);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [docCategory, setDocCategory] = useState("iso27001");
  const [docExpiry, setDocExpiry] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  async function reloadDocsAndLinks() {
    const [dRes, lRes] = await Promise.all([
      apiFetch("/api/v1/documents"),
      apiFetch("/api/v1/evidence-links").catch(() => ({ links: [] })),
    ]);
    setVendorDocs(dRes.documents || []);
    setEvidenceLinks(lRes.links || []);
  }

  useEffect(() => {
    let active = true;
    setDocsLoading(true);
    Promise.all([
      apiFetch("/api/v1/documents"),
      apiFetch("/api/v1/evidence-links").catch(() => ({ links: [] })),
    ])
      .then(([dRes, lRes]) => {
        if (active) {
          setVendorDocs(dRes.documents || []);
          setEvidenceLinks(lRes.links || []);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setDocsLoading(false);
      });
    return () => { active = false; };
  }, []);

  async function uploadVendorDoc(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedFile || uploadingDoc || readOnly) return;
    setUploadingDoc(true);
    try {
      const fd = new FormData();
      fd.append("file", selectedFile);
      fd.append("doc_category", docCategory);
      if (docExpiry) fd.append("expires_at", docExpiry);
      await apiFetch("/api/v1/documents/upload", {
        method: "POST",
        body: fd,
      });
      setSelectedFile(null);
      setDocExpiry("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      const res = await apiFetch("/api/v1/documents");
      setVendorDocs(res.documents || []);
      onNotify("Evidence uploaded and shared read-only with approved clients");
    } catch (err: any) {
      onNotify(err.message || "Could not upload document");
    } finally {
      setUploadingDoc(false);
    }
  }

  useEffect(() => {
    let current = true;
    setProfileError("");
    setSaveError("");
    setReadOnly(false);
    setDirty(false);
    Promise.all([
      apiFetch("/api/v1/framework/active"),
      apiFetch("/api/v1/products"),
      apiFetch(`/api/v1/assessments/official${selectedProduct ? `?product_id=${selectedProduct}` : ""}`),
      selectedProduct ? apiFetch("/api/v1/assessments/official").catch(() => null) : Promise.resolve(null),
    ]).then(([framework, catalog, profile, master]) => {
      if (!current) return;
      if ((profile.product_id || "") !== selectedProduct || (!profile.answer_set_id && !profile.read_only)) {
        throw new Error("Profile unavailable");
      }
      setFw(framework);
      setProducts(catalog.products || []);
      setScoping(profile.scoping || {});
      setAnswers(profile.answers || {});
      setMasterAnswers(selectedProduct ? (master?.answers || {}) : {});
      setReadOnly(Boolean(profile.read_only));
      setAnswerSetId(profile.answer_set_id || "");
    }).catch(() => {
      if (current) setProfileError("Could not load this profile. Switch profiles or retry.");
    });
    return () => { current = false; };
  }, [selectedProduct, reloadTick]);

  const visibleControls = useMemo(() => {
    if (!fw?.controls) return [];
    return controlsInScope(fw.controls, scoping).filter((c: any) => !selectedProduct || c.product_overridable);
  }, [fw, scoping, selectedProduct]);

  const domainGroups = useMemo(() => {
    const map = new Map<string, { code: string; name: string; controls: any[]; answered: number }>();
    for (const c of visibleControls) {
      const domCode = String(c.code || "").split(".")[0] || "Other";
      if (!map.has(domCode)) {
        map.set(domCode, {
          code: domCode,
          name: c.domain_name || DOMAIN_NAMES[domCode] || `Domain ${domCode}`,
          controls: [],
          answered: 0,
        });
      }
      const g = map.get(domCode)!;
      g.controls.push(c);
      const effective = isControlAnswered(c, answers[c.id]) || (Boolean(selectedProduct) && isControlAnswered(c, masterAnswers[c.id]));
      if (effective) g.answered++;
    }
    return Array.from(map.values());
  }, [visibleControls, answers, masterAnswers, selectedProduct]);

  const overrideCount = useMemo(
    () => visibleControls.filter((c: any) => isControlAnswered(c, answers[c.id])).length,
    [visibleControls, answers]
  );
  const inheritedCount = useMemo(
    () => selectedProduct
      ? visibleControls.filter((c: any) => !isControlAnswered(c, answers[c.id]) && isControlAnswered(c, masterAnswers[c.id])).length
      : 0,
    [visibleControls, answers, masterAnswers, selectedProduct]
  );
  const totalAnswered = overrideCount + inheritedCount;
  const progressPct = visibleControls.length ? Math.round((totalAnswered / visibleControls.length) * 100) : 0;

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
      setDirty(false);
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
      await apiFetch("/api/v1/products", {
        method: "POST",
        body: JSON.stringify({
          name: newProd.name.trim(),
          category: newProd.category.trim() || "SaaS",
          description: newProd.description.trim(),
          hosting_regions: newProd.regions.split(",").map((v) => v.trim()).filter(Boolean),
        }),
      });
      setNewProd({ name: "", category: "SaaS", description: "", regions: "" });
      setProductModalOpen(false);
      onNotify("Product added");
      setProducts((await apiFetch("/api/v1/products")).products || []);
    } catch (err: any) {
      onNotify(err.message || "Failed to add product");
    }
  }

  if (!fw) {
    return profileError ? (
      <div className="py-10 text-[14px] text-[#546174]">{profileError}</div>
    ) : (
      <ProfileSkeleton />
    );
  }

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const activeScopingCount = (fw.scoping_questions || []).filter((sq: any) => (scoping[sq.code] ?? true) === true).length;
  const groupsToRender =
    activeDomain === "ALL"
      ? domainGroups
      : activeDomain === "UNANSWERED"
      ? domainGroups
          .map((g) => ({
            ...g,
            controls: g.controls.filter(
              (c) => !(isControlAnswered(c, answers[c.id]) || (Boolean(selectedProduct) && isControlAnswered(c, masterAnswers[c.id])))
            ),
          }))
          .filter((g) => g.controls.length > 0)
      : domainGroups.filter((g) => g.code === activeDomain);

  return (
    <div className="space-y-6 pb-20">
      {/* Header + Completion Progress */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#172235]">Security profile</h1>
          <p className="mt-1 text-[14px] text-[#546174]">
            Answer once and share read-only with approved clients.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right">
            <div className="font-mono text-[13px] font-medium tabular-nums text-[#172235]">
              {selectedProduct
                ? `${totalAnswered} / ${visibleControls.length} covered (${progressPct}%)`
                : `${totalAnswered} / ${visibleControls.length} answered (${progressPct}%)`}
            </div>
            {selectedProduct && (
              <div className="mt-0.5 text-[11px] text-[#546174]">
                {overrideCount} product {overrideCount === 1 ? "override" : "overrides"} · {inheritedCount} inherited from company-wide
              </div>
            )}
            <div className="mt-1.5 ml-auto h-1.5 w-36 overflow-hidden rounded-full bg-[#DFE8F6]">
              <div className="h-full rounded-full bg-[#2456A2] transition-[width] duration-300" style={{ width: `${progressPct}%` }} />
            </div>
          </div>
          <button disabled={saving || !answerSetId || readOnly} onClick={saveAllAnswers} className={BTN_PRIMARY}>
            <Check className="h-4 w-4" strokeWidth={1.6} />
            {saving ? "Saving..." : "Save profile"}
          </button>
        </div>
      </div>

      {saveError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#B32837]/30 bg-[#B32837]/8 px-4 py-3 text-[13px] text-[#9E2230]">
          <span>Save incomplete: {saveError} Your edits remain unsaved below.</span>
          <button type="button" disabled={saving || !answerSetId || readOnly} onClick={saveAllAnswers} className={BTN_PRIMARY}>
            Retry save
          </button>
        </div>
      )}

      {/* Compact Controls Bar: Profile Layer + Add Product + Scoping Drawer Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <InfoTip align="left" text="Company-wide answers apply to all products. Add a product only if one product has different security controls." />
          <select
            aria-label="Profile layer"
            disabled={saving}
            value={selectedProduct}
            onChange={(e) => {
              if (e.target.value === selectedProduct) return;
              setAnswerSetId("");
              setAnswers({});
              setScoping({});
              setSaveError("");
              setActiveDomain("ALL");
              setSelectedProduct(e.target.value);
            }}
            className={INPUT_CLS}
          >
            <option value="">Company-wide master profile</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>Product: {p.name}</option>
            ))}
          </select>
          {!readOnly && (
            <button type="button" onClick={() => setProductModalOpen(true)} className={BTN_SECONDARY}>
              <Plus className="h-3.5 w-3.5" strokeWidth={1.6} />
              Add product
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setDocsOpen((v) => !v)}
            className={BTN_SECONDARY}
          >
            <FileText className="h-3.5 w-3.5" strokeWidth={1.6} />
            <span>Evidence docs ({vendorDocs.length})</span>
            {docsOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => setScopingOpen((v) => !v)}
            className={BTN_SECONDARY}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.6} />
            <span>Scoping ({activeScopingCount}/{fw.scoping_questions?.length || 0} active)</span>
            {scopingOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Collapsible Vendor Evidence Documents Panel */}
      {docsOpen && (
        <section className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] font-semibold text-[#172235]">Evidence documents</h2>
                <InfoTip
                  align="left"
                  text="Upload certificates like ISO 27001, SOC 2, or pen test reports once. Approved clients can view and download them automatically."
                />
              </div>
              <p className="mt-0.5 text-[13px] text-[#546174]">
                Shared read-only with all your approved clients.
              </p>
            </div>
            <span className="font-mono text-[12px] text-[#546174]">
              {vendorDocs.length} {vendorDocs.length === 1 ? "file" : "files"}
            </span>
          </div>

          {!readOnly && (
            <form onSubmit={uploadVendorDoc} className="grid gap-3 rounded-[10px] border border-[#172235]/8 bg-[#FFFFFF] p-4 md:grid-cols-12 md:items-end">
              <div className="md:col-span-3">
                <label className="mb-1 block text-[12px] font-medium text-[#39475C]">Document type</label>
                <select
                  aria-label="Document type"
                  value={docCategory}
                  onChange={(e) => setDocCategory(e.target.value)}
                  className={`w-full ${INPUT_CLS}`}
                >
                  <option value="iso27001">ISO 27001</option>
                  <option value="soc2">SOC 2</option>
                  <option value="pentest">Pen test</option>
                  <option value="policy">Security policy</option>
                  <option value="insurance">Cyber insurance</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div className="md:col-span-3">
                <label className="mb-1 block text-[12px] font-medium text-[#39475C]">Expiry date (optional)</label>
                <input
                  type="date"
                  aria-label="Document expiry date"
                  value={docExpiry}
                  onChange={(e) => setDocExpiry(e.target.value)}
                  className={`w-full ${INPUT_CLS}`}
                />
              </div>
              <div className="md:col-span-4">
                <label className="mb-1 block text-[12px] font-medium text-[#39475C]">File (PDF, TXT, CSV, DOCX)</label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.txt,.md,.csv,.docx"
                  onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                  className="block w-full text-[12px] text-[#39475C] file:mr-2.5 file:h-9 file:cursor-pointer file:rounded-[8px] file:border file:border-[#172235]/12 file:bg-[#E1E9F7] file:px-3 file:text-[12px] file:font-medium file:text-[#172235]"
                />
              </div>
              <div className="md:col-span-2">
                <button
                  type="submit"
                  disabled={!selectedFile || uploadingDoc}
                  className={`w-full ${BTN_PRIMARY}`}
                >
                  <Upload className="h-3.5 w-3.5" strokeWidth={1.6} />
                  {uploadingDoc ? "Uploading..." : "Upload"}
                </button>
              </div>
            </form>
          )}

          {docsLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-12 w-full rounded-[10px]" />
              <Skeleton className="h-12 w-full rounded-[10px]" />
            </div>
          ) : vendorDocs.length === 0 ? (
            <div className="rounded-[10px] border border-dashed border-[#172235]/15 bg-[#FFFFFF] px-4 py-6 text-center text-[13px] text-[#546174]">
              No evidence documents uploaded yet. Upload your ISO 27001, SOC 2, or policy PDFs so approved clients can verify your controls without emailing you.
            </div>
          ) : (
            <div className="divide-y divide-[#172235]/8 overflow-hidden rounded-[10px] border border-[#172235]/8 bg-[#FFFFFF]">
              {vendorDocs.map((doc) => (
                <div key={doc.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <FileText className="h-4 w-4 shrink-0 text-[#2456A2]" strokeWidth={1.6} />
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-medium text-[#172235]">{doc.file_name}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#546174]">
                        <span>{DOC_CATEGORY_LABELS[doc.doc_category] || doc.doc_category || "Other"}</span>
                        <span>·</span>
                        <span>{formatBytes(doc.size_bytes)}</span>
                        {doc.expires_at && (
                          <>
                            <span>·</span>
                            <span>Expires {doc.expires_at}</span>
                          </>
                        )}
                        {doc.malware_scan_status && (
                          <>
                            <span>·</span>
                            <span className={doc.malware_scan_status === "clean" ? "text-[#15604D]" : "text-[#B32837]"}>
                              {doc.malware_scan_status}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <a
                    href={`/api/v1/documents/${doc.id}/download`}
                    target="_blank"
                    rel="noreferrer"
                    className={BTN_SECONDARY}
                  >
                    <Download className="h-3.5 w-3.5" strokeWidth={1.6} />
                    Download
                  </a>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {!answerSetId && !readOnly ? (
        profileError ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 py-4 text-[14px] text-[#546174]">
            <span>{profileError}</span>
            <button type="button" onClick={() => setReloadTick((n) => n + 1)} className={BTN_PRIMARY}>
              Retry
            </button>
          </div>
        ) : (
          <div role="status" className="space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex items-center justify-between gap-4 rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5">
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-56 max-w-[75%]" />
                  <Skeleton className="h-3.5 w-80 max-w-full" />
                </div>
                <Skeleton className="h-9 w-28 rounded-[8px]" />
              </div>
            ))}
          </div>
        )
      ) : (
        <fieldset disabled={saving || readOnly} className="space-y-6">
          {/* Collapsible Smart Scoping Panel */}
          {scopingOpen && (
            <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5 space-y-3">
              <div className="text-[14px] font-medium text-[#172235]">Turn off domains that do not apply to your business</div>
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
                            type="button"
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
          )}

          {/* Domain Navigation: dropdown on mobile, pills on desktop */}
          <div className="sm:hidden">
            <label className="mb-1 block text-[12px] font-medium text-[#39475C]">Category</label>
            <select
              aria-label="Filter controls by category"
              value={activeDomain}
              onChange={(e) => setActiveDomain(e.target.value)}
              className={`w-full ${INPUT_CLS}`}
            >
              <option value="ALL">All categories ({visibleControls.length})</option>
              <option value="UNANSWERED">Remaining ({visibleControls.length - totalAnswered})</option>
              {domainGroups.map((g) => (
                <option key={g.code} value={g.code}>{g.code} · {g.name} ({g.answered}/{g.controls.length})</option>
              ))}
            </select>
          </div>
          <div className="hidden flex-wrap gap-2 sm:flex">
            <button
              type="button"
              onClick={() => setActiveDomain("ALL")}
              className={`h-8 rounded-[8px] px-3 text-[12px] font-medium transition-colors ${
                activeDomain === "ALL" ? "bg-[#172235] text-white" : "border border-[#172235]/10 bg-[#F1F4F8] text-[#39475C] hover:bg-[#DFE8F6]"
              }`}
            >
              All ({visibleControls.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveDomain("UNANSWERED")}
              className={`h-8 rounded-[8px] px-3 text-[12px] font-medium transition-colors ${
                activeDomain === "UNANSWERED" ? "bg-[#172235] text-white" : "border border-[#172235]/10 bg-[#F1F4F8] text-[#39475C] hover:bg-[#DFE8F6]"
              }`}
            >
              Remaining ({visibleControls.length - totalAnswered})
            </button>
            {domainGroups.map((g) => {
              const complete = g.answered === g.controls.length && g.controls.length > 0;
              return (
                <button
                  type="button"
                  key={g.code}
                  onClick={() => setActiveDomain(g.code)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-[8px] px-3 text-[12px] font-medium transition-colors ${
                    activeDomain === g.code ? "bg-[#172235] text-white" : "border border-[#172235]/10 bg-[#F1F4F8] text-[#39475C] hover:bg-[#DFE8F6]"
                  }`}
                >
                  <span>{g.code} · {g.name}</span>
                  <span className={`font-mono text-[11px] ${activeDomain === g.code ? "opacity-80" : complete ? "text-[#15604D]" : "text-[#546174]"}`}>
                    {g.answered}/{g.controls.length}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Grouped Domain Cards */}
          {groupsToRender.length === 0 ? (
            <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-10 text-center text-[14px] text-[#546174]">
              All controls in this view are answered.
            </div>
          ) : (
            <div className="space-y-5">
              {groupsToRender.map((group) => (
                <section key={group.code} className="overflow-hidden rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8]">
                  <div className="flex items-center justify-between border-b border-[#172235]/8 px-5 py-3.5">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-[12px] font-semibold text-[#2456A2]">{group.code}</span>
                      <h2 className="text-[15px] font-semibold text-[#172235]">{group.name}</h2>
                    </div>
                    <span className="font-mono text-[12px] tabular-nums text-[#546174]">
                      {group.answered} / {group.controls.length} answered
                    </span>
                  </div>

                  <div className="divide-y divide-[#172235]/6">
                    {group.controls.map((c: any) => {
                      const own = answers[c.id];
                      const inherited = selectedProduct ? masterAnswers[c.id] : undefined;
                      const isOverride = isControlAnswered(c, own);
                      const isInherited = Boolean(selectedProduct) && !isOverride && isControlAnswered(c, inherited);
                      const cur = own || (isInherited ? inherited : { value: {}, notes: "" });
                      const answered = isOverride || isInherited;
                      const updateAns = (patch: any) => {
                        setDirty(true);
                        const base = own || { value: cur.value || {}, expiry_date: cur.expiry_date, performed_date: cur.performed_date, notes: "" };
                        setAnswers((prev) => ({ ...prev, [c.id]: { ...base, ...patch } }));
                      };

                      return (
                        <div key={c.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
                          <div className="max-w-2xl">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`h-2 w-2 shrink-0 rounded-full ${isOverride ? "bg-[#4CC38A]" : isInherited ? "bg-[#2456A2]" : "bg-[#546174]/35"}`}
                                title={isOverride ? "Answered" : isInherited ? "Inherited from company-wide profile" : "Not answered yet"}
                              />
                              <span className="font-mono text-[12px] text-[#2456A2]">{c.code}</span>
                              <span className="text-[14px] font-medium text-[#172235]">{c.title}</span>
                              {selectedProduct && isOverride && (
                                <span className="rounded bg-[#2456A2]/12 px-1.5 py-0.5 font-mono text-[11px] text-[#2456A2]">Product override</span>
                              )}
                              {isInherited && (
                                <span className="rounded bg-[#DFE8F6] px-1.5 py-0.5 font-mono text-[11px] text-[#39475C]">Inherited</span>
                              )}
                              {cur.evidence_verification_status === "verified" && (
                                <span className="rounded bg-[#15604D]/10 px-1.5 py-0.5 font-mono text-[11px] text-[#15604D]">Verified</span>
                              )}
                            </div>
                            <p className="mt-1 pl-4 text-[13px] leading-[1.55] text-[#39475C]">{c.question_text}</p>
                            {(() => {
                              const ctrlLinks = evidenceLinks.filter((l) => l.control_id === c.id);
                              if (ctrlLinks.length === 0 && (readOnly || vendorDocs.length === 0)) return null;
                              return (
                                <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-4">
                                  {ctrlLinks.map((l) => (
                                    <span
                                      key={l.id}
                                      className="inline-flex items-center gap-1.5 rounded-[7px] border border-[#172235]/12 bg-[#FFFFFF] px-2.5 py-1 text-[11.5px] text-[#172235]"
                                    >
                                      <FileText className="h-3 w-3 shrink-0 text-[#2456A2]" strokeWidth={1.7} />
                                      <a
                                        href={`/api/v1/documents/${l.document_id}/download`}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="max-w-[180px] truncate font-medium hover:text-[#2456A2] hover:underline"
                                      >
                                        {l.file_name}
                                      </a>
                                      {!readOnly && (
                                        <button
                                          type="button"
                                          aria-label={`Unlink ${l.file_name}`}
                                          onClick={async () => {
                                            try {
                                              await apiFetch(`/api/v1/evidence-links/${l.id}`, { method: "DELETE" });
                                              onNotify("Evidence unlinked");
                                              await reloadDocsAndLinks();
                                            } catch (err: any) {
                                              onNotify(err?.message || "Could not unlink evidence");
                                            }
                                          }}
                                          className="flat ml-0.5 text-[#546174] hover:text-[#B32837]"
                                        >
                                          <X className="h-3 w-3" />
                                        </button>
                                      )}
                                    </span>
                                  ))}
                                  {!readOnly && vendorDocs.length > 0 && (
                                    <select
                                      aria-label={`Attach evidence document to ${c.code}`}
                                      value=""
                                      onChange={async (e) => {
                                        const docId = e.target.value;
                                        if (!docId) return;
                                        try {
                                          await apiFetch("/api/v1/evidence-links", {
                                            method: "POST",
                                            body: JSON.stringify({ document_id: docId, control_id: c.id }),
                                          });
                                          onNotify(`Attached evidence to ${c.code}`);
                                          await reloadDocsAndLinks();
                                        } catch (err: any) {
                                          onNotify(err?.message || "Could not attach evidence");
                                        }
                                      }}
                                      className="h-7 rounded-[7px] border border-dashed border-[#172235]/20 bg-transparent px-2 text-[11.5px] text-[#39475C] hover:border-[#2456A2]"
                                    >
                                      <option value="">+ Attach doc</option>
                                      {vendorDocs
                                        .filter((d) => d.malware_scan_status === "clean")
                                        .map((d) => (
                                          <option key={d.id} value={d.id}>{d.file_name}</option>
                                        ))}
                                    </select>
                                  )}
                                </div>
                              );
                            })()}
                          </div>

                          <div className="flex flex-wrap items-center gap-2.5 pl-4 sm:pl-0">
                            {(c.control_type === "yes_compliant" || c.control_type === "no_compliant" || c.control_type === "yes_with_expiry_date" || c.control_type === "yes_with_past_date") && (
                              <div className="flex gap-1">
                                {[true, false].map((b) => (
                                  <button
                                    type="button"
                                    key={String(b)}
                                    onClick={() => updateAns({ value: { ...cur.value, bool: b } })}
                                    className={`h-9 min-w-[52px] rounded-[8px] px-3 text-[13px] font-medium transition-colors ${
                                      cur.value?.bool === b ? "bg-[#172235] text-white" : "border border-[#172235]/10 bg-[#FFFFFF] text-[#39475C] hover:bg-[#DFE8F6]"
                                    }`}
                                  >
                                    {b ? "Yes" : "No"}
                                  </button>
                                ))}
                              </div>
                            )}

                            {c.control_type === "yes_with_expiry_date" && (
                              <label className="flex items-center gap-2 text-[12px] text-[#546174]">
                                <span>Valid until</span>
                                <input type="date" value={cur.expiry_date || ""} onChange={(e) => updateAns({ expiry_date: e.target.value })} className={INPUT_CLS} />
                              </label>
                            )}

                            {c.control_type === "yes_with_past_date" && (
                              <label className="flex items-center gap-2 text-[12px] text-[#546174]">
                                <span>Last completed</span>
                                <input type="date" value={cur.performed_date || ""} onChange={(e) => updateAns({ performed_date: e.target.value })} className={INPUT_CLS} />
                              </label>
                            )}

                            {(c.control_type === "at_least" || c.control_type === "at_max") && (
                              <input
                                type="number"
                                value={cur.value?.number ?? ""}
                                onChange={(e) => updateAns({ value: { number: Number(e.target.value) } })}
                                placeholder="Enter number"
                                className={`w-32 font-mono ${INPUT_CLS}`}
                              />
                            )}

                            {c.control_type === "multiselect_at_max" && (
                              <div className="flex flex-wrap gap-1.5">
                                {(c.options || []).map((opt: string) => {
                                  const sel: string[] = cur.value?.selected || [];
                                  const active = sel.includes(opt);
                                  return (
                                    <button
                                      type="button"
                                      key={opt}
                                      onClick={() => {
                                        const next = active ? sel.filter((x) => x !== opt) : [...sel, opt];
                                        updateAns({ value: { selected: next } });
                                      }}
                                      className={`h-8 rounded-[7px] px-3 font-mono text-[12px] font-medium transition-colors ${
                                        active ? "bg-[#2456A2] text-white" : "border border-[#172235]/10 bg-[#FFFFFF] text-[#39475C] hover:bg-[#DFE8F6]"
                                      }`}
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
                </section>
              ))}
            </div>
          )}
        </fieldset>
      )}

      {/* Sticky Save Bar when unsaved edits exist */}
      {dirty && !readOnly && (
        <div className="fixed right-6 bottom-6 z-30 flex items-center gap-4 rounded-[12px] border border-[#2456A2]/35 bg-[#FFFFFF] px-4 py-3 shadow-[0_14px_36px_rgba(0,0,0,0.35)]">
          <span className="text-[13px] font-medium text-[#172235]">You have unsaved profile changes</span>
          <button type="button" disabled={saving} onClick={saveAllAnswers} className={BTN_PRIMARY}>
            <Check className="h-4 w-4" strokeWidth={1.6} />
            {saving ? "Saving..." : "Save profile"}
          </button>
        </div>
      )}

      {/* Add Product Modal */}
      {productModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/55 backdrop-blur-sm" onClick={closeProductModal} />
          <div
            role="dialog"
            aria-modal="true"
            className="vendor-modal relative z-10 w-full max-w-[460px] rounded-[16px] border border-[#172235]/12 bg-[#FFFFFF] p-6 shadow-[0_24px_64px_rgba(0,0,0,0.45)]"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-[19px] font-semibold tracking-[-0.02em] text-[#172235]">Add product</h2>
                <p className="mt-1 text-[13px] text-[#546174]">Products inherit company answers and override only product differences.</p>
              </div>
              <button
                type="button"
                onClick={closeProductModal}
                aria-label="Close modal"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[#546174] hover:bg-[#F1F4F8] hover:text-[#172235]"
              >
                <X className="h-4 w-4" strokeWidth={1.6} />
              </button>
            </div>

            <form onSubmit={addProduct} className="mt-5 space-y-4">
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-[#39475C]">Product name</label>
                <input required autoFocus maxLength={120} value={newProd.name} onChange={(e) => setNewProd({ ...newProd, name: e.target.value })} placeholder="e.g. Payroll Cloud API" className={`h-10 w-full ${INPUT_CLS}`} />
              </div>
              <div className="grid gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[13px] font-medium text-[#39475C]">Category</label>
                  <input value={newProd.category} onChange={(e) => setNewProd({ ...newProd, category: e.target.value })} placeholder="SaaS" className={`h-10 w-full ${INPUT_CLS}`} />
                </div>
                <div>
                  <label className="mb-1.5 block text-[13px] font-medium text-[#39475C]">Hosting regions</label>
                  <input value={newProd.regions} onChange={(e) => setNewProd({ ...newProd, regions: e.target.value })} placeholder="EU, UK, US" className={`h-10 w-full ${INPUT_CLS}`} />
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-[#39475C]">Description</label>
                <input value={newProd.description} onChange={(e) => setNewProd({ ...newProd, description: e.target.value })} placeholder="Brief product summary" className={`h-10 w-full ${INPUT_CLS}`} />
              </div>
              <div className="flex items-center justify-end gap-2.5 border-t border-[#172235]/8 pt-4">
                <button type="button" onClick={closeProductModal} className={BTN_SECONDARY}>Cancel</button>
                <button type="submit" className={BTN_PRIMARY}>Add product</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
