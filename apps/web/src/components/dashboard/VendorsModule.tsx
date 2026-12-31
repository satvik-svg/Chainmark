"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, Send, RefreshCw, ExternalLink, ArrowLeft, X, Search, ChevronDown, FileText, Check, AlertTriangle } from "lucide-react";
import { apiFetch, gradeTextClass, formatLabel } from "@/lib/api";
import { StatusIndicator } from "@/components/ui/BrandMark";
import { InfoTip } from "@/components/ui/InfoTip";
import { Skeleton, VendorDetailSkeleton } from "@/components/ui/Skeleton";

export type VendorDetailTab = "compliance" | "docs" | "scanner" | "remediations" | "custom" | "approval" | "subsuppliers";
export type VendorTarget = { connectionId?: string; tab?: VendorDetailTab; taskId?: string; nonce: number };

const EMPTY_ADD_FORM = { name: "", domain: "", trust_centre_url: "", invite_email: "", criticality: "high", policy_id: "" };

const INPUT_CLS =
  "h-9 rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] px-3 text-[13px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/50 focus:outline-none";

const BTN_PRIMARY =
  "inline-flex min-h-9 items-center whitespace-nowrap justify-center gap-1.5 rounded-[8px] bg-[#172235] px-4 text-[13px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#304663] active:scale-[0.98] disabled:opacity-50";

const BTN_SECONDARY =
  "inline-flex min-h-9 items-center whitespace-nowrap justify-center gap-1.5 rounded-[8px] border border-[#172235]/12 bg-[#E1E9F7] px-3.5 text-[13px] font-medium text-[#172235] transition-[background-color,transform] duration-150 hover:bg-[#CCD7E8] active:scale-[0.98] disabled:opacity-50";

export function VendorsModule({
  supplier,
  viewer,
  admin,
  aiEnabled = true,
  activeOrgId,
  openAddTrigger,
  onAddTriggerHandled,
  target,
  onSelectConnection,
  activityTick = 0,
  onNotify,
}: {
  supplier: boolean;
  viewer: boolean;
  /** Invite links connect a vendor without a second look, so only owners and admins make them. */
  admin: boolean;
  aiEnabled?: boolean;
  activeOrgId?: string;
  openAddTrigger?: number;
  onAddTriggerHandled?: () => void;
  target?: VendorTarget | null;
  onSelectConnection?: (id: string | null, tab?: VendorDetailTab) => void;
  activityTick?: number;
  onNotify: (m: string) => void;
}) {
  const side=supplier?"supplier":"client";
  const [connections, setConnections] = useState<any[]>([]);
  const [policies, setPolicies] = useState<any[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(() => target?.connectionId || null);
  const [addMode, setAddMode] = useState<null | "private" | "link" | "invite">(null);
  const [form, setForm] = useState(EMPTY_ADD_FORM);
  const [vendorInviteUrl, setVendorInviteUrl] = useState("");
  const [vendorInviteLinks, setVendorInviteLinks] = useState<any[]>([]);
  const [inviteMultiUse, setInviteMultiUse] = useState(false);
  const [loading, setLoading] = useState(false);
  const [listLoading, setListLoading] = useState(true);
  const lastScopeRef = useRef(`${side}:${activeOrgId || ""}`);

  function closeAddModal() {
    setAddMode(null);
    setForm(EMPTY_ADD_FORM);
    setVendorInviteUrl("");
    setInviteMultiUse(false);
  }

  useEffect(() => {
    if (openAddTrigger && !supplier && !viewer) {
      setSelectedId(null);
      setAddMode("private");
      onAddTriggerHandled?.();
    }
  }, [openAddTrigger, supplier, viewer, onAddTriggerHandled]);

  useEffect(() => {
    if (!target) return;
    setSelectedId(target.connectionId || null);
  }, [target?.nonce]);

  useEffect(() => {
    if (!addMode) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeAddModal(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addMode]);

  async function loadList(silent = false) {
    if (!silent) setListLoading(true);
    try {
      const [cRes, pRes, lRes] = await Promise.all([
        apiFetch(`/api/v1/connections?side=${side}`),
        apiFetch("/api/v1/policies"),
        side === "client" && admin ? apiFetch("/api/v1/invite-links").catch(() => ({ invite_links: [] })) : Promise.resolve({ invite_links: [] }),
      ]);
      setConnections(cRes.connections || []);
      setPolicies(pRes.policies || []);
      setVendorInviteLinks((lRes.invite_links || []).filter((l: any) => l.purpose === "vendor_connect"));
    } catch (e: any) {
      if (!silent) onNotify(e.message || "Failed to load vendors");
    } finally {
      if (!silent) setListLoading(false);
    }
  }

  useEffect(() => {
    const scopeKey = `${side}:${activeOrgId || ""}`;
    if (lastScopeRef.current !== scopeKey) {
      lastScopeRef.current = scopeKey;
      setSelectedId(target?.connectionId || null);
    }
    loadList();
  }, [side, activeOrgId]);

  useEffect(() => {
    if (activityTick > 0) void loadList(true);
  }, [activityTick]);

  async function submitAdd(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      if (addMode === "link") {
        const res = await apiFetch("/api/v1/invite-links", {
          method: "POST",
          body: JSON.stringify({
            purpose: "vendor_connect",
            target_email: form.invite_email.trim(),
            policy_id: form.policy_id,
            criticality: form.criticality,
            multi_use: inviteMultiUse,
            expires_in_days: 14,
          }),
        });
        setVendorInviteUrl(res.invite_url || "");
        onNotify("Vendor invite link created.");
        await loadList(true);
        return;
      }
      if (addMode === "private") {
        const res = await apiFetch("/api/v1/vendors/private", {
          method: "POST",
          body: JSON.stringify(form),
        });
        onNotify("Private vendor record created.");
        setSelectedId(res.connection_id);
        onSelectConnection?.(res.connection_id, "compliance");
      } else {
        const res = await apiFetch("/api/v1/vendors/invite", {
          method: "POST",
          body: JSON.stringify(form),
        });
        onNotify(res.duplicate_hint || "Network invite sent.");
        setSelectedId(res.connection_id);
        onSelectConnection?.(res.connection_id, "compliance");
      }
      closeAddModal();
      await loadList();
    } catch (err: any) {
      onNotify(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function respondToClient(connId: string, decision: "approve" | "decline" | "block", clientName?: string) {
    try {
      await apiFetch(`/api/v1/connections/${connId}/respond`, {
        method: "POST",
        body: JSON.stringify({ decision }),
      });
      if (decision === "approve") {
        onNotify(`You're now connected to ${clientName || "this client"}.`);
      } else if (decision === "decline") {
        onNotify("Connection request declined.");
      } else {
        onNotify("Organisation blocked.");
      }
      await loadList();
    } catch (err: any) {
      onNotify(err.message);
    }
  }

  if (selectedId) {
    const targetForCurrent = target?.connectionId === selectedId ? target : null;
    return (
      <VendorDetailWorkspace
        connectionId={selectedId}
        viewer={viewer}
        aiEnabled={aiEnabled}
        perspective={side}
        clientName={connections.find(c=>c.id===selectedId)?.client_name}
        policies={policies}
        initialTab={targetForCurrent?.tab}
        focusTaskId={targetForCurrent?.taskId}
        targetNonce={targetForCurrent?.nonce}
        activityTick={activityTick}
        onTabChange={(nextTab) => onSelectConnection?.(selectedId, nextTab)}
        onBack={() => {
          setSelectedId(null);
          onSelectConnection?.(null);
          loadList();
        }}
        onNotify={onNotify}
      />
    );
  }

  return (
    <div className="space-y-6 overflow-x-hidden">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#172235]">{supplier?"Clients and incoming requests":"Vendors"}</h1>
          <p className="mt-1 text-[14px] text-[#546174]">
            {supplier?"Approve a request to share your security profile.":"Private records send no email. Network invitations require approval."}
          </p>
        </div>
        {!supplier&&!viewer&&<div className="flex flex-wrap gap-2">
          <button onClick={() => setAddMode("private")} className={BTN_PRIMARY}>
            <Plus className="h-4 w-4" strokeWidth={1.5} />
            Add private vendor
          </button>
          <button onClick={() => setAddMode(admin ? "link" : "invite")} className={BTN_SECONDARY}>
            <Send className="h-4 w-4" strokeWidth={1.5} />
            Invite vendor
          </button>
        </div>}
      </div>

      {addMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/55 backdrop-blur-sm" onClick={closeAddModal} />
          <div
            role="dialog"
            aria-modal="true"
            className="vendor-modal relative z-10 w-full max-w-[500px] rounded-[16px] border border-[#172235]/12 bg-[#FFFFFF] p-6 shadow-[0_24px_64px_rgba(0,0,0,0.45)]"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-[19px] font-semibold tracking-[-0.02em] text-[#172235]">
                  {addMode === "private" ? "Add private vendor" : addMode === "link" ? "Create vendor invite link" : "Direct vendor invite"}
                </h2>
                <p className="mt-1 text-[13px] leading-[1.5] text-[#546174]">
                  {addMode === "private"
                    ? "Private to your workspace with zero emails sent. Upload PDFs or scan their domain right away."
                    : addMode === "link"
                    ? "Generate a copyable link to share with a vendor. When they sign up or sign in, they connect automatically with your chosen policy."
                    : "Emails the vendor and asks them to share their security profile with you."}
                </p>
              </div>
              <button
                type="button"
                onClick={closeAddModal}
                aria-label="Close modal"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[#546174] hover:bg-[#F1F4F8] hover:text-[#172235]"
              >
                <X className="h-4 w-4" strokeWidth={1.6} />
              </button>
            </div>

            <div className={`mt-4 grid gap-1 rounded-[10px] bg-[#F1F4F8] p-1 ${admin ? "grid-cols-3" : "grid-cols-2"}`}>
              <button
                type="button"
                onClick={() => { setAddMode("private"); setVendorInviteUrl(""); }}
                className={`h-8 rounded-[7px] text-[12.5px] font-medium transition-colors ${
                  addMode === "private" ? "bg-[#FFFFFF] text-[#172235] shadow-sm" : "text-[#546174] hover:text-[#172235]"
                }`}
              >
                Private record
              </button>
              {admin && (
                <button
                  type="button"
                  onClick={() => setAddMode("link")}
                  className={`h-8 rounded-[7px] text-[12.5px] font-medium transition-colors ${
                    addMode === "link" ? "bg-[#FFFFFF] text-[#172235] shadow-sm" : "text-[#546174] hover:text-[#172235]"
                  }`}
                >
                  Invite link
                </button>
              )}
              <button
                type="button"
                onClick={() => { setAddMode("invite"); setVendorInviteUrl(""); }}
                className={`h-8 rounded-[7px] text-[12.5px] font-medium transition-colors ${
                  addMode === "invite" ? "bg-[#FFFFFF] text-[#172235] shadow-sm" : "text-[#546174] hover:text-[#172235]"
                }`}
              >
                Direct invite
              </button>
            </div>

            <form onSubmit={submitAdd} className="mt-5 space-y-4">
              {addMode !== "link" && (
                <div>
                  <label className="mb-1.5 block text-[13px] font-medium text-[#39475C]">Vendor name</label>
                  <input
                    required
                    autoFocus
                    maxLength={120}
                    placeholder="e.g. Stripe, Northstar Payroll"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className={`h-10 w-full ${INPUT_CLS}`}
                  />
                </div>
              )}

              {addMode === "link" ? (
                <div className="space-y-3">
                  <div>
                    <label className="mb-1.5 block text-[13px] font-medium text-[#39475C]">Lock to vendor email (optional)</label>
                    <input
                      type="email"
                      placeholder="Leave blank so any vendor with the link can connect"
                      value={form.invite_email}
                      onChange={(e) => setForm({ ...form, invite_email: e.target.value })}
                      className={`h-10 w-full ${INPUT_CLS}`}
                    />
                  </div>
                  <label className="inline-flex items-center gap-2 text-[12.5px] text-[#39475C]">
                    <input type="checkbox" checked={inviteMultiUse} onChange={(e) => setInviteMultiUse(e.target.checked)} />
                    Allow multiple vendors to use this link (valid for 14 days)
                  </label>
                </div>
              ) : (
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-[13px] font-medium text-[#39475C]">Primary domain</label>
                    <input
                      placeholder="e.g. stripe.com"
                      value={form.domain}
                      onChange={(e) => setForm({ ...form, domain: e.target.value })}
                      className={`h-10 w-full ${INPUT_CLS}`}
                    />
                  </div>
                  {addMode === "private" ? (
                    <div>
                      <label className="mb-1.5 flex items-center gap-1.5 text-[13px] font-medium text-[#39475C]">
                        Trust centre URL
                        <InfoTip align="right" text="Public security page (e.g. trust.stripe.com). We automatically pull their certificates and security docs from it." />
                      </label>
                      <input
                        placeholder="Optional"
                        value={form.trust_centre_url}
                        onChange={(e) => setForm({ ...form, trust_centre_url: e.target.value })}
                        className={`h-10 w-full ${INPUT_CLS}`}
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-[#39475C]">Vendor security email</label>
                      <input
                        type="email"
                        required
                        placeholder="security@vendor.com"
                        value={form.invite_email}
                        onChange={(e) => setForm({ ...form, invite_email: e.target.value })}
                        className={`h-10 w-full ${INPUT_CLS}`}
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="grid gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 flex items-center gap-1.5 text-[13px] font-medium text-[#39475C]">
                    Criticality
                    <InfoTip align="left" text="How much your business depends on this vendor: Critical/High = core data or uptime, Low = minor tool." />
                  </label>
                  <select value={form.criticality} onChange={(e) => setForm({ ...form, criticality: e.target.value })} className={`h-10 w-full ${INPUT_CLS}`}>
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 flex items-center gap-1.5 text-[13px] font-medium text-[#39475C]">
                    Compliance policy
                    <InfoTip align="right" text="The security rulebook used to grade this vendor's pass/fail compliance score." />
                  </label>
                  <select value={form.policy_id} onChange={(e) => setForm({ ...form, policy_id: e.target.value })} className={`h-10 w-full ${INPUT_CLS}`}>
                    {policies.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}{p.is_default ? " (Default)" : ""}</option>
                    ))}
                  </select>
                </div>
              </div>

              {addMode === "link" && vendorInviteUrl && (
                <div className="rounded-[10px] border border-[#2456A2]/25 bg-[#F8F9FB] p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-[#172235]">Shareable vendor invite link</span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(vendorInviteUrl).catch(() => {});
                        onNotify("Vendor invite link copied.");
                      }}
                      className="rounded-[6px] border border-[#172235]/14 bg-[#E1E9F7] px-2.5 py-1 text-[11.5px] font-medium text-[#172235] hover:bg-[#CCD7E8]"
                    >
                      Copy link
                    </button>
                  </div>
                  <input readOnly value={vendorInviteUrl} onFocus={(e) => e.target.select()} className="h-9 w-full rounded-[7px] border border-[#172235]/10 bg-white px-2.5 font-mono text-[11.5px] text-[#39475C]" />
                </div>
              )}

              {addMode === "link" && vendorInviteLinks.length > 0 && (
                <div className="max-h-36 overflow-y-auto border-t border-[#172235]/8 pt-3 space-y-1.5">
                  <div className="text-[11.5px] font-medium text-[#546174]">Active vendor invite links</div>
                  {vendorInviteLinks.slice(0, 5).map((l) => (
                    <div key={l.id} className="flex items-center justify-between gap-2 text-[12px]">
                      <span className="truncate text-[#39475C]">
                        {l.target_email || "Any vendor"} · {l.policy_name || "Default"} · {l.status}
                      </span>
                      {l.status === "active" && (
                        <div className="flex shrink-0 items-center gap-2.5">
                          {l.invite_url && (
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(l.invite_url);
                                onNotify("Invite link copied.");
                              }}
                              className="text-[11.5px] font-medium text-[#2456A2] hover:underline"
                            >
                              Copy
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await apiFetch(`/api/v1/invite-links/${l.id}`, { method: "DELETE" });
                                onNotify("Invite link revoked.");
                                await loadList(true);
                              } catch (err: any) {
                                onNotify(err?.message || "Could not revoke this link. Please try again.");
                              }
                            }}
                            className="text-[11.5px] font-medium text-[#B32837] hover:underline"
                          >
                            Revoke
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 border-t border-[#172235]/8 pt-4">
                <button type="button" onClick={closeAddModal} className={BTN_SECONDARY}>
                  {vendorInviteUrl ? "Done" : "Cancel"}
                </button>
                <button disabled={loading} type="submit" className={BTN_PRIMARY}>
                  {loading ? "Saving..." : addMode === "private" ? "Create private vendor" : addMode === "link" ? "Generate invite link" : "Send network invite"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Mobile Stacked Cards (visible on small screens without horizontal scroll) */}
      <div className="space-y-3 md:hidden">
        {listLoading && connections.length === 0 && (
          <>
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-4 space-y-3">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-28" />
                <div className="flex items-center justify-between pt-1">
                  <Skeleton className="h-5 w-24" />
                  <Skeleton className="h-8 w-16 rounded-[8px]" />
                </div>
              </div>
            ))}
          </>
        )}
        {!listLoading && connections.length === 0 && (
          <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] px-5 py-10 text-center text-[13px] text-[#546174]">
            {supplier
              ? "No client requests or active connections yet."
              : "No vendor connections yet. Add a private vendor or send a network invite to begin."}
          </div>
        )}
        {connections.map((c) => {
          const canOpen = !(side === "supplier" && c.mode !== "network_connected");
          const openRow = () => {
            if (!canOpen) return;
            const defaultTab = side === "supplier" ? "remediations" : "compliance";
            setSelectedId(c.id);
            onSelectConnection?.(c.id, defaultTab);
          };
          return (
          <div
            key={c.id}
            role={canOpen ? "button" : undefined}
            tabIndex={canOpen ? 0 : undefined}
            onClick={openRow}
            onKeyDown={(e) => {
              if (canOpen && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                openRow();
              }
            }}
            className={`rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-4 space-y-3 transition-colors ${
              canOpen ? "cursor-pointer hover:border-[#2456A2]/40 hover:bg-[#E1E9F7]/40" : ""
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate text-[14px] font-medium text-[#172235]">
                  {side === "client" ? c.supplier_name : c.client_name}{c.product_name && " · " + c.product_name}
                </div>
                <div className="mt-0.5 truncate font-mono text-[12px] text-[#546174]">{c.domain || "No domain set"}</div>
              </div>
              {canOpen && <span className="shrink-0 text-[12px] font-medium text-[#2456A2]">Open</span>}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px]">
              <StatusIndicator status={c.mode} />
              <StatusIndicator status={c.criticality} label={formatLabel(c.criticality)} />
              {c.policy_name && <span className="text-[#39475C]">{c.policy_name}</span>}
            </div>
            {side === "supplier" && c.mode === "network_invited" && !viewer && (
              <div onClick={(e) => e.stopPropagation()} className="flex flex-wrap gap-2 border-t border-[#172235]/8 pt-3">
                <button onClick={() => respondToClient(c.id, "approve")} className="h-8 rounded-[6px] bg-[#172235] px-3 text-[12px] font-medium text-white">Approve</button>
                <button onClick={() => respondToClient(c.id, "decline")} className="h-8 rounded-[6px] border border-[#172235]/12 bg-[#E1E9F7] px-3 text-[12px] text-[#39475C]">Decline</button>
                <button onClick={() => respondToClient(c.id, "block")} className="h-8 rounded-[6px] border border-[#B32837]/35 bg-[#B32837]/10 px-3 text-[12px] text-[#9E2230]">Block</button>
              </div>
            )}
          </div>
          );
        })}
      </div>

      {/* Desktop Connections Ledger Table */}
      <div className="hidden w-full overflow-x-auto rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] md:block">
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-[#172235]/8 text-[12px] text-[#546174]">
              <th className="px-5 py-3.5 font-normal">{side === "client" ? "Vendor" : "Client"}</th>
              <th className="px-5 py-3.5 font-normal">Status</th>
              {side === "client" && <th className="px-5 py-3.5 font-normal">Criticality</th>}
              {side === "client" && <th className="px-5 py-3.5 font-normal">Policy</th>}
              {side === "supplier" && connections.some((c) => c.mode === "network_invited") && !viewer && (
                <th className="px-5 py-3.5 text-right font-normal">Request</th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#172235]/6 text-[14px]">
            {listLoading && connections.length === 0 && (
              <>
                {Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i}>
                    <td className="px-5 py-3.5">
                      <Skeleton className="h-4 w-40" />
                      <Skeleton className="mt-1.5 h-3 w-28" />
                    </td>
                    <td className="px-5 py-3.5"><Skeleton className="h-5 w-24" /></td>
                    <td className="px-5 py-3.5"><Skeleton className="h-5 w-16" /></td>
                    <td className="px-5 py-3.5"><Skeleton className="h-4 w-28" /></td>
                  </tr>
                ))}
              </>
            )}
            {!listLoading && connections.length === 0 && (
              <tr>
                <td colSpan={5} className="px-5 py-12 text-center text-[13px] text-[#546174]">
                  {supplier
                    ? "No client requests or active connections yet."
                    : "No vendor connections yet. Add a private vendor or send a network invite to begin."}
                </td>
              </tr>
            )}
            {connections.map((c) => {
              const canOpen = !(side === "supplier" && c.mode !== "network_connected");
              const showRequestCol = side === "supplier" && connections.some((x) => x.mode === "network_invited") && !viewer;
              const openRow = () => {
                if (!canOpen) return;
                const defaultTab = side === "supplier" ? "remediations" : "compliance";
                setSelectedId(c.id);
                onSelectConnection?.(c.id, defaultTab);
              };
              return (
              <tr
                key={c.id}
                role={canOpen ? "button" : undefined}
                tabIndex={canOpen ? 0 : undefined}
                onClick={openRow}
                onKeyDown={(e) => {
                  if (canOpen && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    openRow();
                  }
                }}
                className={`group transition-colors duration-150 ${canOpen ? "cursor-pointer hover:bg-[#E1E9F7]/60" : ""}`}
              >
                <td className="px-5 py-3.5">
                  <div className="flex items-center gap-2 font-medium text-[#172235] group-hover:text-[#2456A2]">
                    <span>{side === "client" ? c.supplier_name : c.client_name}{c.product_name && " · " + c.product_name}</span>
                  </div>
                  <div className="mt-0.5 font-mono text-[12px] text-[#546174]">{c.domain || "No domain set"}</div>
                </td>
                <td className="px-5 py-3.5">
                  <StatusIndicator status={c.mode} />
                </td>
                {side === "client" && (
                  <td className="px-5 py-3.5">
                    <StatusIndicator status={c.criticality} label={formatLabel(c.criticality)} />
                  </td>
                )}
                {side === "client" && (
                  <td className="px-5 py-3.5 text-[13px] text-[#39475C]">{c.policy_name}</td>
                )}
                {showRequestCol && (
                  <td onClick={(e) => e.stopPropagation()} className="px-5 py-3.5 text-right">
                    {c.mode === "network_invited" ? (
                      <div className="inline-flex gap-2">
                        <button onClick={() => respondToClient(c.id, "approve", c.client_name)} className="h-8 rounded-[6px] bg-[#172235] px-3 text-[12px] font-medium text-white">Approve</button>
                        <button onClick={() => respondToClient(c.id, "decline", c.client_name)} className="h-8 rounded-[6px] border border-[#172235]/12 bg-[#E1E9F7] px-3 text-[12px] text-[#39475C]">Decline</button>
                        <button onClick={() => respondToClient(c.id, "block", c.client_name)} className="h-8 rounded-[6px] border border-[#B32837]/35 bg-[#B32837]/10 px-3 text-[12px] text-[#9E2230]">Block</button>
                      </div>
                    ) : null}
                  </td>
                )}
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function VendorDetailWorkspace({
  connectionId,
  viewer, aiEnabled = true, perspective,clientName,
  policies,
  initialTab,
  focusTaskId,
  targetNonce,
  activityTick = 0,
  onTabChange,
  onBack,
  onNotify,
}: {
  connectionId: string;
  clientName?:string; viewer:boolean; aiEnabled?: boolean; perspective: "client" | "supplier";
  policies: any[];
  initialTab?: VendorDetailTab;
  focusTaskId?: string;
  targetNonce?: number;
  activityTick?: number;
  onTabChange?: (tab: VendorDetailTab) => void;
  onBack: () => void;
  onNotify: (m: string) => void;
}) {
  const defaultTab: VendorDetailTab = perspective === "supplier" ? "remediations" : "compliance";
  const normalizeTab = (t?: VendorDetailTab): VendorDetailTab => {
    if (!t) return defaultTab;
    if (perspective === "supplier" && t !== "remediations" && t !== "custom") return "remediations";
    return t;
  };
  const [tab, setTab] = useState<VendorDetailTab>(() => normalizeTab(initialTab));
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
  const [reviews, setReviews] = useState<any[]>([]);
  const [subSuppliers, setSubSuppliers] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);

  // Private -> Network upgrade modal
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [upgradeQuery, setUpgradeQuery] = useState("");
  const [upgradeMatches, setUpgradeMatches] = useState<any[]>([]);
  const [upgradeBusy, setUpgradeBusy] = useState(false);

  // Report card filter & readability controls
  const [rcFilter, setRcFilter] = useState<"all" | "failing" | "compliant" | "not_scored" | "contradiction">("all");
  const [rcQuery, setRcQuery] = useState("");
  const [collapsedDomains, setCollapsedDomains] = useState<Record<string, boolean>>({});
  const [openCitations, setOpenCitations] = useState<Record<string, boolean>>({});

  const [docForm, setDocForm] = useState({ file_name: "", doc_category: "soc2", expires_at: "", content_text: "" });
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [tcURL, setTcURL] = useState("");
  const [newAssetDomain, setNewAssetDomain] = useState("");
  const [remForm, setRemForm] = useState({ title: "", description: "", priority: "high", due_date: "2027-02-15" });
  const [chatMsg, setChatMsg] = useState("");
  const [bossForm, setBossForm] = useState({ approver_name: "", approver_email: "" });
  const [createdBossLink, setCreatedBossLink] = useState("");
  const [subForm, setSubForm] = useState({ supplier_name: "", supplier_domain: "", service_description: "Cloud Hosting", criticality: "critical" });

  useEffect(() => {
    if (initialTab) setTab(normalizeTab(initialTab));
  }, [initialTab, targetNonce, perspective]);

  async function refreshAll() {
    if(perspective==="supplier"){
const [connection,fixes,chat,custom]=await Promise.all([apiFetch(`/api/v1/connections/${connectionId}`),apiFetch(`/api/v1/remediations?connection_id=${connectionId}`),apiFetch(`/api/v1/connections/${connectionId}/discussions`),apiFetch(`/api/v1/connections/${connectionId}/custom-answers`)])
setConn(connection);setRems(fixes.remediations||[]);setMessages(chat.messages||[]);setCustomAnswers(custom.custom_answers||[]);return
}
const [cRes, repRes, dRes, runRes, fRes, scRes, rRes, mRes, caRes, apRes, revRes] = await Promise.all([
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
      apiFetch(`/api/v1/connections/${connectionId}/reviews`).catch(() => ({ reviews: [] })),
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
    setReviews(revRes.reviews || []);
    if (cRes?.supplier_org_id) {
      apiFetch(`/api/v1/vendors/${cRes.supplier_org_id}/trust-centre`).then(setTrustCentre).catch(() => {});
      apiFetch(`/api/v1/own-critical-suppliers?org_id=${cRes.supplier_org_id}`)
        .then((res) => setSubSuppliers(res.critical_suppliers || []))
        .catch(() => setSubSuppliers([]));
    }
  }

  useEffect(() => {
    refreshAll().catch((e) => onNotify(e.message));
  }, [connectionId]);

  useEffect(() => {
    if (activityTick > 0) refreshAll().catch(() => {});
  }, [activityTick]);

  useEffect(() => {
    if (!focusTaskId || tab !== "remediations") return;
    const el = document.getElementById(`remediation-${focusTaskId}`);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [focusTaskId, tab, rems.length]);

  async function uploadEvidence(e: React.FormEvent) {
    e.preventDefault();
    if (!docForm.content_text.trim()) return;
    setBusy(true);
    try {
      await apiFetch("/api/v1/documents/upload", {
        method: "POST",
        body: JSON.stringify({
          ...docForm,
          file_name: docForm.file_name.trim() || "Pasted-evidence.txt",
          connection_id: connectionId,
        }),
      });
      onNotify("Uploaded and checked.");
      setDocForm({ file_name: "", doc_category: "soc2", expires_at: "", content_text: "" });
      await refreshAll();
    } catch (err: any) {
      onNotify(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function uploadRealFile(file: File) {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("connection_id", connectionId);
      fd.append("doc_category", docForm.doc_category);
      if (docForm.expires_at) fd.append("expires_at", docForm.expires_at);
      await apiFetch("/api/v1/documents/upload", { method: "POST", body: fd });
      onNotify("Uploaded and checked.");
      setDocForm((prev) => ({ ...prev, file_name: "", expires_at: "" }));
      await refreshAll();
    } catch (err: any) {
      onNotify(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function runAIMapping() {
    setBusy(true);
    try {
      const res = await apiFetch(`/api/v1/connections/${connectionId}/ai/mapping-runs`, { method: "POST" });
      onNotify(`Suggested evidence for ${res.controls_mapped_count} controls (review required)`);
      await refreshAll();
    } catch (err: any) {
      onNotify(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function runAIReview() {
    setBusy(true);
    try {
      const res = await apiFetch(`/api/v1/connections/${connectionId}/ai/review`, { method: "POST" });
      onNotify(`Generated ${res.findings_created} review findings`);
      await refreshAll();
    } catch (err: any) {
      onNotify(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function fetchTC(e: React.FormEvent) {
    e.preventDefault();
    if (!conn?.supplier_org_id || !tcURL.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/api/v1/vendors/${conn.supplier_org_id}/trust-centre/fetch`, {
        method: "POST",
        body: JSON.stringify({ url: tcURL.trim() }),
      });
      onNotify("Trust centre imported");
      await refreshAll();
    } catch (err: any) {
      onNotify(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function scanDomainNow(assetId?: string) {
    setBusy(true);
    try {
      if (assetId) {
        await apiFetch(`/api/v1/external-monitoring/assets/${assetId}/scan-now`, { method: "POST" });
      } else {
        const d = newAssetDomain.trim() || conn?.domain;
        if (!d) throw new Error("Enter a public domain first");
        await apiFetch("/api/v1/external-monitoring/assets", {
          method: "POST",
          body: JSON.stringify({ supplier_org_id: conn.supplier_org_id, value: d, scan_now: true }),
        });
        setNewAssetDomain("");
      }
      onNotify("Outside-in scan completed and contradiction checks refreshed");
      await refreshAll();
    } catch (err: any) {
      onNotify(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitReview(status: "in_review" | "reviewed" | "reviewed_approved" | "reviewed_rejected", customNotes?: string) {
    try {
      await apiFetch(`/api/v1/connections/${connectionId}/reviews`, {
        method: "POST",
        body: JSON.stringify({ status, summary_notes: customNotes?.trim() || `Review stage: ${formatLabel(status)}` }),
      });
      onNotify(`Review status updated: ${formatLabel(status)}.`);
      await refreshAll();
    } catch (err: any) {
      onNotify(err.message || "Could not record review.");
    }
  }

  async function searchNetworkForUpgrade(q: string) {
    setUpgradeQuery(q);
    try {
      const res = await apiFetch(`/api/v1/orgs/search?q=${encodeURIComponent(q.trim())}`);
      setUpgradeMatches(res.organisations || []);
    } catch {
      setUpgradeMatches([]);
    }
  }

  async function upgradePrivateRecord(networkOrgId: string, networkOrgName: string) {
    setUpgradeBusy(true);
    try {
      await apiFetch(`/api/v1/connections/${connectionId}/upgrade-to-network`, {
        method: "POST",
        body: JSON.stringify({ network_supplier_org_id: networkOrgId }),
      });
      setUpgradeOpen(false);
      onNotify(`Invite sent to ${networkOrgName} to take over this profile`);
      await refreshAll();
    } catch (err: any) {
      onNotify(err.message || "Could not upgrade private record");
    } finally {
      setUpgradeBusy(false);
    }
  }

  async function overrideControl(controlId: string, override_status: string) {
    try {
      await apiFetch(`/api/v1/connections/${connectionId}/controls/${controlId}/review`, {
        method: "PUT",
        body: JSON.stringify({ override_status, review_status: "approved", notes: `Analyst set ${override_status}` }),
      });
      onNotify("Analyst override saved");
      await refreshAll();
    } catch (err: any) {
      onNotify(err.message || "Override failed");
    }
  }

  if (!conn || (perspective==="client"&&!report)) {
    return <VendorDetailSkeleton />;
  }

  return (
    <div className="space-y-6 overflow-x-hidden">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#172235]/8 pb-5">
        <div>
          <button onClick={onBack} className="inline-flex items-center gap-1.5 text-[13px] text-[#546174] transition-colors hover:text-[#172235]">
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
            {perspective==="supplier"?"Back to clients":"Back to vendors"}
          </button>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#172235]">
              {perspective === "supplier" ? clientName : conn.supplier_name}
              {conn.product_name ? ` · ${conn.product_name}` : ""}
            </h1>
            {reviews[0]?.status === "reviewed_rejected" ? (
              <StatusIndicator status="reviewed_rejected" label="Rejected" />
            ) : (
              <StatusIndicator status={conn.mode} />
            )}
            {report?.contradiction_count > 0 && (
              <StatusIndicator status="contradiction" label={`${report.contradiction_count} live contradiction(s)`} mono />
            )}
          </div>
          <p className="mt-1 font-mono text-[12px] text-[#546174]">
            {report
              ? `Scope · ${conn.product_name || report.product_name || "Company profile"} · Policy · ${report.policy_name}`
              : `Scope · ${conn.product_name || "Company profile"} · Shared workspace`}
            {reviews[0] ? ` · Stage · ${formatLabel(reviews[0].status)}` : ""}
          </p>
        </div>

        {!viewer && perspective === "client" && (
          <div className="flex flex-wrap items-center gap-2">
            {conn.mode === "private_only" && (
              <button
                type="button"
                onClick={() => {
                  setUpgradeOpen(true);
                  searchNetworkForUpgrade(conn.supplier_name || "");
                }}
                className={BTN_SECONDARY}
              >
                Invite to take over profile
              </button>
            )}
            <label className="inline-flex items-center gap-1.5 text-[12px] text-[#546174]">
              <span>Re-review</span>
              <input
                type="date"
                aria-label="Next review due date"
                value={conn.next_review_due_at ? String(conn.next_review_due_at).slice(0, 10) : ""}
                onChange={async (e) => {
                  if (!e.target.value) return;
                  try {
                    await apiFetch(`/api/v1/connections/${connectionId}`, {
                      method: "PATCH",
                      body: JSON.stringify({ next_review_due_at: e.target.value }),
                    });
                    onNotify(`Next review scheduled for ${e.target.value}.`);
                    await refreshAll();
                  } catch (err: any) {
                    onNotify(err.message || "Could not update review date.");
                  }
                }}
                className={INPUT_CLS}
              />
            </label>
            <select
              aria-label="Assigned policy"
              value={conn.policy_id || ""}
              onChange={async (e) => {
                await apiFetch(`/api/v1/connections/${connectionId}`, {
                  method: "PATCH",
                  body: JSON.stringify({ policy_id: e.target.value }),
                });
                onNotify("Policy updated.");
                await refreshAll();
              }}
              className={`w-full sm:w-auto sm:min-w-[260px] ${INPUT_CLS}`}
            >
              {policies.map((p) => (
                <option key={p.id} value={p.id}>{p.name}{p.is_default ? " (Default)" : ""}</option>
              ))}
            </select>
            <select
              aria-label="Review stage"
              value=""
              onChange={(e) => {
                const v = e.target.value as "in_review" | "reviewed" | "reviewed_approved" | "reviewed_rejected" | "";
                if (v === "reviewed_rejected") {
                  setRejectModalOpen(true);
                } else if (v) {
                  submitReview(v);
                }
              }}
              className={INPUT_CLS}
            >
              <option value="">{reviews[0] ? `Stage: ${formatLabel(reviews[0].status)}` : "Set review stage…"}</option>
              <option value="in_review">In review</option>
              <option value="reviewed">Reviewed (pending sign-off)</option>
              <option value="reviewed_approved">Approved</option>
              <option value="reviewed_rejected">Rejected</option>
            </select>
            <button onClick={() => submitReview("reviewed_approved")} className={BTN_PRIMARY}>
              Approve vendor
            </button>
            {reviews[0]?.status === "reviewed_rejected" ? (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await apiFetch(`/api/v1/connections/${connectionId}/reviews/latest`, { method: "DELETE" });
                    onNotify("Rejection undone.");
                    await refreshAll();
                  } catch (err: any) {
                    onNotify(err?.message || "Could not undo rejection.");
                  }
                }}
                className={BTN_SECONDARY}
              >
                Undo reject
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setRejectModalOpen(true)}
                className="inline-flex min-h-9 items-center whitespace-nowrap rounded-[8px] border border-[#B32837]/35 bg-[#B32837]/10 px-3.5 text-[13px] font-medium text-[#9E2230] hover:bg-[#B32837]/20"
              >
                Reject
              </button>
            )}
          </div>
        )}
      </div>

      {/* Reject Vendor Confirmation Modal */}
      {rejectModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/55 backdrop-blur-sm" onClick={() => setRejectModalOpen(false)} />
          <div role="dialog" aria-modal="true" className="vendor-modal relative z-10 w-full max-w-[440px] rounded-[16px] border border-[#172235]/12 bg-[#FFFFFF] p-6 shadow-[0_24px_64px_rgba(0,0,0,0.45)] space-y-4">
            <h2 className="text-[18px] font-semibold text-[#172235]">Reject {conn.supplier_name}?</h2>
            <p className="text-[13px] text-[#546174]">
              This marks the vendor review as rejected and notifies any connected webhooks. You can undo this later.
            </p>
            <div>
              <label className="mb-1 block text-[12.5px] font-medium text-[#39475C]">Reason (optional)</label>
              <textarea
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. Missing SOC 2 report and unresolved critical findings"
                className="w-full rounded-[8px] border border-[#172235]/12 bg-[#F8F9FB] p-3 text-[13px] text-[#172235] focus:border-[#2456A2] focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2 border-t border-[#172235]/8 pt-4">
              <button type="button" onClick={() => setRejectModalOpen(false)} className={BTN_SECONDARY}>Cancel</button>
              <button
                type="button"
                onClick={async () => {
                  await submitReview("reviewed_rejected", rejectReason);
                  setRejectReason("");
                  setRejectModalOpen(false);
                }}
                className="inline-flex min-h-9 items-center rounded-[8px] bg-[#B32837] px-4 text-[13px] font-medium text-white hover:bg-[#9E2230]"
              >
                Confirm reject
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Upgrade Private Record to Live Network Modal */}
      {upgradeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/55 backdrop-blur-sm" onClick={() => setUpgradeOpen(false)} />
          <div
            role="dialog"
            aria-modal="true"
            className="vendor-modal relative z-10 w-full max-w-[500px] rounded-[16px] border border-[#172235]/12 bg-[#FFFFFF] p-6 shadow-[0_24px_64px_rgba(0,0,0,0.45)] space-y-4"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-[19px] font-semibold tracking-[-0.02em] text-[#172235]">Invite vendor to take over profile</h2>
                <p className="mt-1 text-[13px] text-[#546174]">
                  Link this private record to the vendor&apos;s live Chainmark account. Your existing evidence, risks, and review history stay in one place.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUpgradeOpen(false)}
                aria-label="Close modal"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[#546174] hover:bg-[#F1F4F8] hover:text-[#172235]"
              >
                <X className="h-4 w-4" strokeWidth={1.6} />
              </button>
            </div>
            <input
              value={upgradeQuery}
              onChange={(e) => searchNetworkForUpgrade(e.target.value)}
              placeholder="Search listed vendors on Chainmark..."
              className={`w-full ${INPUT_CLS}`}
            />
            <div className="max-h-60 divide-y divide-[#172235]/8 overflow-y-auto rounded-[10px] border border-[#172235]/10 bg-[#F8F9FB]">
              {upgradeMatches.length === 0 ? (
                <div className="px-4 py-6 text-center text-[13px] text-[#546174]">
                  No listed network vendors match &ldquo;{upgradeQuery}&rdquo;.
                </div>
              ) : (
                upgradeMatches.map((m) => (
                  <div key={m.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-medium text-[#172235]">{m.name}</div>
                      <div className="truncate font-mono text-[11px] text-[#546174]">{m.primary_domain || "No domain"}</div>
                    </div>
                    <button
                      type="button"
                      disabled={upgradeBusy}
                      onClick={() => upgradePrivateRecord(m.id, m.name)}
                      className={BTN_PRIMARY}
                    >
                      {upgradeBusy ? "Linking…" : "Link & invite"}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {report&&(
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
        {[
          {
            label: "Compliance score",
            value: (report.compliant_count || 0) + (report.non_compliant_count || 0) === 0 ? "Not assessed yet" : `${report.compliance_score}%`,
            isText: (report.compliant_count || 0) + (report.non_compliant_count || 0) === 0,
            color: "text-[#2456A2]",
            bar: "bg-[#2456A2]",
            tip: "Percentage of required controls currently passing against the selected policy.",
            align: "left" as const,
          },
          {
            label: "Compliant",
            value: String(report.compliant_count),
            color: "text-[#15604D]",
            bar: "bg-[#15604D]",
            tip: "Controls that pass your selected policy rules.",
            align: "center" as const,
          },
          {
            label: "Failing",
            value: String(report.non_compliant_count),
            color: "text-[#B32837]",
            bar: "bg-[#B32837]",
            tip: "Controls that failed your policy rules, such as a No answer or expired certificate.",
            align: "center" as const,
          },
          {
            label: "Contradictions",
            value: String(report.contradiction_count),
            color: "text-[#8B5100]",
            bar: "bg-[#8B5100]",
            tip: "Controls where the vendor claimed Yes, but our live outside-in domain scan detected a failure.",
            align: "center" as const,
          },
          {
            label: "Out of scope / unscored",
            value: `${report.out_of_scope_count} / ${report.not_scored_count}`,
            color: "text-[#39475C]",
            bar: "bg-[#546174]",
            tip: "Left: controls skipped because they do not apply. Right: required controls with no answer yet.",
            align: "right" as const,
          },
        ].map((s) => (
          <div key={s.label} className="cm-report-kpi rounded-[12px] border border-[#172235]/8 bg-[#F1F4F8] p-4">
            <div className="flex items-center justify-between gap-2 text-[12px] text-[#546174]">
              <span>{s.label}</span>
              <InfoTip text={s.tip} align={s.align} />
            </div>
            <div className={`mt-2 font-mono font-medium tabular-nums ${"isText" in s && s.isText ? "text-[16px]" : "text-[24px]"} ${s.color}`}>{s.value}</div>
            <span aria-hidden="true" className="cm-report-kpi-track">
              <span className={`cm-report-kpi-bar ${s.bar}`} />
            </span>
          </div>
        ))}
      </div>)}

      {/* Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#172235]/8 pb-3">
        <div className="flex flex-wrap items-center gap-1">
          {[
            ["compliance", "Report card"],
            ["docs", `Documents & AI (${docs.length})`],
            ["scanner", `Outside-in scan (${scans.length})`],
            ["remediations", `Fixes & chat (${rems.length})`],
            ["custom", `Custom questions (${customAnswers.length})`],
            ["approval", `Boss approval (${approvals.length})`],
            ["subsuppliers", "4th-party vendors"],
          ].filter(([k])=>perspective==="client"||["remediations","custom"].includes(k)).map(([k, label]) => (
            <button
              key={k}
              onClick={() => {
                const nextTab = k as VendorDetailTab;
                setTab(nextTab);
                onTabChange?.(nextTab);
              }}
              className={`h-8 rounded-[8px] px-3 text-[13px] font-medium transition-colors duration-150 ${
                tab === k
                  ? "bg-[#E1E9F7] text-[#172235] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                  : "text-[#546174] hover:text-[#172235]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <InfoTip
          align="right"
          text={
            tab === "compliance"
              ? "34 standard security controls scored against your policy. Mark Pass or Fail directly on private vendors."
              : tab === "docs"
              ? "Upload SOC 2, ISO 27001, or pen test PDFs, or import a Trust Centre URL."
              : tab === "scanner"
              ? "Live outside-in domain checks (TLS grade, HTTP headers, SPF/DMARC, exposed ports)."
              : tab === "remediations"
              ? "Assign security fix tasks with due dates, push them to Jira, and message the vendor."
              : tab === "custom"
              ? "Extra Yes/No questions unique to your company (created in Settings → Your own questions)."
              : tab === "approval"
              ? "Generate a no-login sign-off link so a VP, CFO, or risk owner can approve or reject onboarding risk."
              : "Critical fourth-party sub-processors this vendor relies on (shown on your Supply map)."
          }
        />
      </div>

      {/* TAB 1: COMPLIANCE REPORT CARD */}
      {tab === "compliance" && (() => {
        const allControls: any[] = report.controls || [];
        const q = rcQuery.trim().toLowerCase();
        const filtered = allControls.filter((c) => {
          if (rcFilter === "failing" && c.status !== "NotCompliant") return false;
          if (rcFilter === "compliant" && c.status !== "Compliant") return false;
          if (rcFilter === "not_scored" && c.status !== "NotScored") return false;
          if (rcFilter === "contradiction" && !c.contradiction_detected) return false;
          if (q) {
            const hay = `${c.code} ${c.title} ${c.question_text} ${c.domain_name || ""}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });

        const domainMap = new Map<string, { code: string; name: string; controls: any[]; passed: number; failed: number }>();
        for (const c of filtered) {
          const domCode = c.domain_code || String(c.code || "").split(".")[0] || "Other";
          if (!domainMap.has(domCode)) {
            domainMap.set(domCode, {
              code: domCode,
              name: c.domain_name || `Domain ${domCode}`,
              controls: [],
              passed: 0,
              failed: 0,
            });
          }
          const g = domainMap.get(domCode)!;
          g.controls.push(c);
          if (c.status === "Compliant") g.passed++;
          if (c.status === "NotCompliant") g.failed++;
        }
        const groups = Array.from(domainMap.values());

        const filterPills: { key: typeof rcFilter; label: string; count: number }[] = [
          { key: "all", label: "All", count: allControls.length },
          { key: "failing", label: "Failing", count: report.non_compliant_count || 0 },
          { key: "compliant", label: "Compliant", count: report.compliant_count || 0 },
          { key: "not_scored", label: "Not scored", count: report.not_scored_count || 0 },
          ...((report.contradiction_count || 0) > 0
            ? [{ key: "contradiction" as const, label: "Contradictions", count: report.contradiction_count }]
            : []),
        ];

        return (
          <div className="space-y-4">
            {/* Filter & Search Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#172235]/8 bg-[#F1F4F8] px-4 py-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {filterPills.map((fp) => {
                  const active = rcFilter === fp.key;
                  return (
                    <button
                      key={fp.key}
                      type="button"
                      onClick={() => setRcFilter(fp.key)}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-[8px] px-3 text-[12px] font-medium transition-colors ${
                        active
                          ? "bg-[#172235] text-white"
                          : "border border-[#172235]/10 bg-[#FFFFFF] text-[#39475C] hover:bg-[#DFE8F6]"
                      }`}
                    >
                      <span>{fp.label}</span>
                      <span className={`font-mono text-[11px] ${active ? "opacity-80" : "text-[#546174]"}`}>{fp.count}</span>
                    </button>
                  );
                })}
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#546174]" />
                <input
                  value={rcQuery}
                  onChange={(e) => setRcQuery(e.target.value)}
                  placeholder="Search controls..."
                  className={`w-full pl-9 ${INPUT_CLS}`}
                />
              </div>
            </div>

            {/* Domain-Grouped Control Sections */}
            {groups.length === 0 ? (
              <div className="rounded-[14px] border border-dashed border-[#172235]/12 bg-[#F1F4F8] px-6 py-10 text-center text-[13px] text-[#546174]">
                No controls match the current filter.
                {(rcFilter !== "all" || rcQuery) && (
                  <button
                    type="button"
                    onClick={() => {
                      setRcFilter("all");
                      setRcQuery("");
                    }}
                    className="ml-2 font-medium text-[#2456A2] hover:underline"
                  >
                    Reset filters
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {groups.map((group) => {
                  const isCollapsed = Boolean(collapsedDomains[group.code]) && !q && rcFilter === "all";
                  return (
                    <section key={group.code} className="overflow-hidden rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8]">
                      <button
                        type="button"
                        onClick={() => setCollapsedDomains((prev) => ({ ...prev, [group.code]: !prev[group.code] }))}
                        className="flat flex w-full items-center justify-between gap-4 border-b border-[#172235]/8 px-5 py-3.5 text-left transition-colors hover:bg-[#E1E9F7]/40"
                      >
                        <div className="flex items-center gap-2.5">
                          <ChevronDown
                            className={`h-4 w-4 text-[#546174] transition-transform duration-150 ${isCollapsed ? "-rotate-90" : ""}`}
                            strokeWidth={1.6}
                          />
                          <span className="font-mono text-[12px] font-semibold text-[#2456A2]">{group.code}</span>
                          <span className="text-[14.5px] font-semibold text-[#172235]">{group.name}</span>
                        </div>
                        <div className="flex items-center gap-3 font-mono text-[11.5px] tabular-nums">
                          {group.passed > 0 && <span className="text-[#15604D]">{group.passed} passed</span>}
                          {group.failed > 0 && <span className="text-[#B32837]">{group.failed} failing</span>}
                          <span className="text-[#546174]">{group.controls.length} {group.controls.length === 1 ? "control" : "controls"}</span>
                        </div>
                      </button>

                      {!isCollapsed && (
                        <div className="divide-y divide-[#172235]/6">
                          {group.controls.map((c: any) => {
                            const isCompliant = c.status === "Compliant";
                            const isFailing = c.status === "NotCompliant";
                            const isNotScored = c.status === "NotScored";
                            const hasCitations = Array.isArray(c.ai_citations) && c.ai_citations.length > 0;
                            const citOpen = Boolean(openCitations[c.control_id]);
                            const dotColor = c.contradiction_detected
                              ? "bg-[#8B5100]"
                              : isCompliant
                              ? "bg-[#15604D]"
                              : isFailing
                              ? "bg-[#B32837]"
                              : "bg-[#546174]/35";
                            const pillCls = isCompliant
                              ? "bg-[#15604D]/12 text-[#15604D]"
                              : isFailing
                              ? "bg-[#B32837]/12 text-[#B32837]"
                              : "bg-[#172235]/6 text-[#546174]";
                            const pillLabel = isCompliant
                              ? "Compliant"
                              : isFailing
                              ? "Failing"
                              : c.status === "OutOfScope"
                              ? "Out of scope"
                              : "Not scored";

                            return (
                              <div key={c.control_id} className="px-5 py-4">
                                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-5">
                                  <div className="min-w-0 flex-1 space-y-1.5">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className={`h-2 w-2 shrink-0 rounded-full ${dotColor}`} />
                                      <span className="font-mono text-[12px] font-medium text-[#2456A2]">{c.code}</span>
                                      <span className="text-[14px] font-semibold text-[#172235]">{c.title}</span>
                                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${pillCls}`}>
                                        {pillLabel}
                                      </span>
                                      {c.contradiction_detected && (
                                        <span className="inline-flex items-center gap-1 rounded-full bg-[#8B5100]/14 px-2 py-0.5 text-[11px] font-medium text-[#8B5100]">
                                          <AlertTriangle className="h-3 w-3" strokeWidth={1.7} />
                                          Live contradiction
                                        </span>
                                      )}
                                      {c.ai_generated && (
                                        <span className="rounded-full border border-[#2456A2]/25 bg-[#2456A2]/8 px-2 py-0.5 text-[11px] text-[#2456A2]">
                                          Review suggested
                                        </span>
                                      )}
                                    </div>

                                    <p className="pl-4 text-[13px] leading-[1.5] text-[#39475C]">{c.question_text}</p>

                                    {(!isNotScored || c.answer_source) && (
                                      <div className="flex flex-wrap items-center gap-2 pl-4 text-[12px] text-[#546174]">
                                        <span>{c.reason}</span>
                                        {c.answer_source && (
                                          <>
                                            <span>·</span>
                                            <span className="font-mono text-[11px]">{formatLabel(c.answer_source)}</span>
                                          </>
                                        )}
                                      </div>
                                    )}

                                    {c.contradiction_detail && (
                                      <div className="mt-2 ml-4 rounded-[8px] border border-[#B32837]/25 bg-[#B32837]/8 px-3 py-2 font-mono text-[12px] text-[#9E2230]">
                                        {c.contradiction_detail}
                                      </div>
                                    )}

                                    {((c.linked_documents && c.linked_documents.length > 0) || (!viewer && perspective === "client" && docs.length > 0)) && (
                                      <div className="flex flex-wrap items-center gap-1.5 pl-4 pt-1">
                                        {(c.linked_documents || []).map((ld: any) => (
                                          <span
                                            key={ld.link_id}
                                            className="inline-flex items-center gap-1.5 rounded-[7px] border border-[#172235]/12 bg-[#FFFFFF] px-2.5 py-1 text-[11.5px] text-[#172235]"
                                          >
                                            <FileText className="h-3 w-3 shrink-0 text-[#2456A2]" strokeWidth={1.7} />
                                            <a
                                              href={`/api/v1/documents/${ld.document_id}/download`}
                                              target="_blank"
                                              rel="noreferrer"
                                              className="max-w-[180px] truncate font-medium hover:text-[#2456A2] hover:underline"
                                            >
                                              {ld.file_name}
                                            </a>
                                            {ld.scope === "vendor" && (
                                              <span className="rounded bg-[#15604D]/10 px-1 text-[10px] text-[#15604D]">Vendor</span>
                                            )}
                                            {!viewer && perspective === "client" && ld.scope === "client" && (
                                              <button
                                                type="button"
                                                aria-label={`Unlink ${ld.file_name}`}
                                                onClick={async () => {
                                                  try {
                                                    await apiFetch(`/api/v1/evidence-links/${ld.link_id}`, { method: "DELETE" });
                                                    onNotify("Evidence unlinked");
                                                    await refreshAll();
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
                                        {!viewer && perspective === "client" && docs.length > 0 && (
                                          <select
                                            aria-label={`Link evidence document to ${c.code}`}
                                            value=""
                                            onChange={async (e) => {
                                              const docId = e.target.value;
                                              if (!docId) return;
                                              try {
                                                await apiFetch("/api/v1/evidence-links", {
                                                  method: "POST",
                                                  body: JSON.stringify({ document_id: docId, control_id: c.control_id, connection_id: connectionId }),
                                                });
                                                onNotify(`Linked evidence to ${c.code}`);
                                                await refreshAll();
                                              } catch (err: any) {
                                                onNotify(err?.message || "Could not link evidence");
                                              }
                                            }}
                                            className="h-7 rounded-[7px] border border-dashed border-[#172235]/20 bg-transparent px-2 text-[11.5px] text-[#39475C] hover:border-[#2456A2]"
                                          >
                                            <option value="">+ Link doc</option>
                                            {docs
                                              .filter((d) => d.malware_scan_status === "clean")
                                              .map((d) => (
                                                <option key={d.id} value={d.id}>{d.file_name}</option>
                                              ))}
                                          </select>
                                        )}
                                      </div>
                                    )}

                                    {hasCitations && (
                                      <div className="pl-4 pt-1">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setOpenCitations((prev) => ({ ...prev, [c.control_id]: !prev[c.control_id] }))
                                          }
                                          className="flat inline-flex items-center gap-1.5 text-[12px] font-medium text-[#2456A2] hover:underline"
                                        >
                                          <FileText className="h-3.5 w-3.5" strokeWidth={1.6} />
                                          <span>
                                            {citOpen
                                              ? "Hide evidence citation"
                                              : `View evidence citation (${c.ai_citations.length})`}
                                          </span>
                                        </button>
                                        {citOpen && (
                                          <div className="mt-2 space-y-1.5 rounded-[8px] border-l-2 border-[#2456A2] bg-[#FFFFFF] px-3.5 py-2.5 text-[12px] leading-[1.55] text-[#39475C]">
                                            {c.ai_citations.map((cit: any, idx: number) => (
                                              <div key={idx}>
                                                <span className="font-mono font-medium text-[#172235]">
                                                  {cit.file_name || cit.source_url}
                                                  {cit.page ? ` · p.${cit.page}` : ""}
                                                </span>
                                                <span className="mx-1.5 text-[#546174]">—</span>
                                                <span>{cit.quote}</span>
                                              </div>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  </div>

                                  {!viewer && perspective === "client" && c.answer_source !== "vendor_official" && (
                                    <div className="inline-flex shrink-0 items-center self-start overflow-hidden rounded-[8px] border border-[#172235]/12 bg-[#FFFFFF] pl-0 sm:mt-0.5">
                                      <button
                                        type="button"
                                        onClick={() => overrideControl(c.control_id, "override_compliant")}
                                        className={`flat inline-flex h-8 items-center gap-1 px-3 text-[12px] font-medium transition-colors ${
                                          isCompliant
                                            ? "bg-[#15604D] text-white"
                                            : "text-[#15604D] hover:bg-[#15604D]/10"
                                        }`}
                                      >
                                        {isCompliant && <Check className="h-3.5 w-3.5" strokeWidth={2} />}
                                        Pass
                                      </button>
                                      <span className="h-4 w-px bg-[#172235]/12" />
                                      <button
                                        type="button"
                                        onClick={() => overrideControl(c.control_id, "override_not_compliant")}
                                        className={`flat inline-flex h-8 items-center gap-1 px-3 text-[12px] font-medium transition-colors ${
                                          isFailing
                                            ? "bg-[#B32837] text-white"
                                            : "text-[#B32837] hover:bg-[#B32837]/10"
                                        }`}
                                      >
                                        Fail
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {/* TAB 2: DOCS, TRUST CENTRE & AI */}
      {tab === "docs" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="min-w-0 space-y-6 lg:col-span-6">
            {!viewer && (
            <form onSubmit={uploadEvidence} className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-4">
              <div>
                <div className="text-[15px] font-medium text-[#172235]">Upload private evidence</div>
                <p className="mt-1 text-[13px] text-[#546174]">
                  Upload PDF or text reports to extract answers automatically.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-[#39475C]">Document name</label>
                  <input value={docForm.file_name} onChange={(e) => setDocForm({ ...docForm, file_name: e.target.value })} placeholder="Auto-filled from chosen file" className={`w-full ${INPUT_CLS}`} />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-[#39475C]">Expiry date (optional)</label>
                  <input type="date" value={docForm.expires_at} onChange={(e) => setDocForm({ ...docForm, expires_at: e.target.value })} className={`w-full ${INPUT_CLS}`} />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[#39475C]">Upload file (PDF, TXT, MD, CSV)</label>
                <input
                  type="file"
                  accept=".pdf,.txt,.md,.csv"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setDocForm((prev) => ({ ...prev, file_name: f.name }));
                      uploadRealFile(f);
                    }
                  }}
                  className="block w-full text-[13px] text-[#39475C] file:mr-3 file:h-8 file:rounded-[6px] file:border file:border-[#172235]/12 file:bg-[#E1E9F7] file:px-3 file:text-[12px] file:font-medium file:text-[#172235]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[#39475C]">Or paste text</label>
                <textarea
                  rows={3}
                  value={docForm.content_text}
                  onChange={(e) => setDocForm({ ...docForm, content_text: e.target.value })}
                  placeholder="Paste report excerpt if you do not have a file to upload"
                  className="w-full rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] p-3 text-[13px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/50 focus:outline-none"
                />
              </div>
              {docForm.content_text.trim().length > 0 && (
                <button disabled={busy} type="submit" className={BTN_PRIMARY}>
                  {busy ? "Uploading…" : "Save pasted text"}
                </button>
              )}
            </form>
            )}

            <form onSubmit={fetchTC} className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-3">
              <div className="text-[15px] font-medium text-[#172235]">Trust centre importer</div>
              {/* Only a private vendor record belongs to you; a network vendor maintains its own trust centre link. */}
              {!viewer && conn.mode === "private_only" ? (
                <div className="flex gap-2">
                  <input value={tcURL} onChange={(e) => setTcURL(e.target.value)} placeholder="https://trust.vendor.com" className={`flex-1 ${INPUT_CLS}`} />
                  <button disabled={busy} type="submit" className={BTN_SECONDARY}>Import</button>
                </div>
              ) : (
                <p className="text-[13px] text-[#546174]">
                  {viewer
                    ? "View-only access. The latest trust centre import is shown below."
                    : "This vendor manages its own trust centre link on Chainmark. The latest import is shown below."}
                </p>
              )}
              {trustCentre?.found && (
                <div className="rounded-[8px] border border-[#172235]/8 bg-[#FFFFFF] p-3 text-[12px] text-[#39475C]">
                  <div className="font-mono text-[#2456A2]">{trustCentre.source_url}</div>
                  <div className="mt-1">Certifications: {(trustCentre.structured_data?.certifications || []).join(", ") || "None detected"}</div>
                  <div>Regions: {(trustCentre.structured_data?.data_residency_regions || []).join(", ") || "Unspecified"}</div>
                </div>
              )}
            </form>
          </div>

          <div className="min-w-0 space-y-6 lg:col-span-6">
            <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[15px] font-medium text-[#172235]">AI mapping & review agent</span>
                <span className="font-mono text-[12px] text-[#546174]">
                  Status: {!aiEnabled ? "Disabled" : !aiRun?.status || aiRun.status === "no_answer_set" ? "Ready" : formatLabel(aiRun.status)}
                </span>
              </div>
              {!aiEnabled ? (
                <div className="rounded-[10px] border border-[#8B5100]/25 bg-[#8B5100]/8 px-4 py-3 text-[13px] leading-[1.55] text-[#172235]">
                  <div className="font-medium">AI features are not enabled for your organisation</div>
                  <p className="mt-1 text-[#39475C]">
                    Automated document mapping and AI review findings are currently turned off. Ask your organisation admin to enable AI features in <strong>Settings</strong> (or contact your platform administrator) to unlock this workflow.
                  </p>
                </div>
              ) : (
                <p className="text-[13px] leading-[1.55] text-[#39475C]">
                  Populates your private answer set from clean indexed documents and trust centre records without altering the vendor&apos;s official profile.
                </p>
              )}
              {!viewer && (
              <div className="flex flex-wrap gap-2">
                <button
                  disabled={busy || !aiEnabled}
                  title={!aiEnabled ? "AI features are disabled for this organisation" : undefined}
                  onClick={runAIMapping}
                  className="inline-flex min-h-9 items-center whitespace-nowrap rounded-[8px] bg-[#2456A2] px-4 text-[13px] font-medium text-white hover:bg-[#183F80] disabled:opacity-50"
                >
                  Run AI mapping
                </button>
                <button
                  disabled={busy || !aiEnabled}
                  title={!aiEnabled ? "AI features are disabled for this organisation" : undefined}
                  onClick={runAIReview}
                  className={BTN_SECONDARY}
                >
                  Generate review findings
                </button>
              </div>
              )}

              {findings.length > 0 && (
                <div className="space-y-2.5 border-t border-[#172235]/8 pt-4">
                  <div className="text-[13px] text-[#546174]">Findings ({findings.length})</div>
                  {findings.slice(0, 6).map((f) => (
                    <div key={f.id} className="rounded-[10px] border border-[#172235]/8 bg-[#FFFFFF] p-3.5 text-[13px]">
                      <div className="flex items-center justify-between gap-2">
                        <StatusIndicator status={f.severity} label={`${formatLabel(f.finding_type)} · ${f.severity}`} mono />
                        {!viewer && (
                        <div className="flex gap-1.5">
                          {["accepted", "dismissed"].map((fb) => (
                            <button
                              key={fb}
                              onClick={async () => {
                                try {
                                  await apiFetch(`/api/v1/ai/findings/${f.id}/feedback`, { method: "POST", body: JSON.stringify({ feedback: fb }) });
                                  onNotify(`Feedback recorded: ${fb}`);
                                  await refreshAll();
                                } catch (err: any) {
                                  onNotify(err.message);
                                }
                              }}
                              className={`h-6 rounded-[4px] px-2 text-[11px] font-medium ${f.analyst_feedback === fb ? "bg-[#172235] text-white" : "border border-[#172235]/10 text-[#546174] hover:text-[#172235]"}`}
                            >
                              {fb}
                            </button>
                          ))}
                        </div>
                        )}
                      </div>
                      <p className="mt-2 text-[#172235]">{f.summary_text}</p>
                      <p className="mt-1 text-[12px] text-[#546174]">{f.recommended_action}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6">
              <div className="text-[15px] font-medium text-[#172235]">Uploaded documents ({docs.length})</div>
              <div className="mt-4 divide-y divide-[#172235]/6">
                {docs.map((d) => (
                  <div key={d.id} className="flex items-center justify-between py-3 text-[13px]">
                    <div>
                      <div className="font-medium text-[#172235]">{d.file_name}</div>
                      <div className="mt-0.5 font-mono text-[12px] text-[#546174]">
                        {d.chunk_count} {d.chunk_count === 1 ? "chunk" : "chunks"} · {d.expires_at ? `Expires ${d.expires_at}` : "No expiry"}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <StatusIndicator status={d.malware_scan_status} mono />
                      {d.malware_scan_status === "clean" && (
                        <a
                          href={`/api/v1/documents/${d.id}/download?raw=1`}
                          className="rounded-[6px] border border-[#172235]/12 bg-[#E1E9F7] px-2.5 py-1 text-[12px] font-medium text-[#172235] hover:bg-[#CCD7E8]"
                        >
                          Download
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: GO OUTSIDE-IN SCANNER */}
      {tab === "scanner" && (
        <div className="space-y-4">
          {!viewer && conn.mode === "private_only" ? (
            <div className="flex flex-wrap gap-2 rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-4">
              <input value={newAssetDomain} onChange={(e) => setNewAssetDomain(e.target.value)} placeholder={conn.domain || "Enter public domain"} className={`flex-1 ${INPUT_CLS}`} />
              <button disabled={busy} onClick={() => scanDomainNow()} className={BTN_PRIMARY}>
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} strokeWidth={1.5} />
                {busy ? "Scanning..." : "Run live scan"}
              </button>
            </div>
          ) : (
            <p className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-4 text-[13px] text-[#546174]">
              {viewer
                ? "View-only access. Latest outside-in scan results are shown below."
                : "This vendor declares its own domains. You can re-scan them below; scans also run automatically each week."}
            </p>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            {scans.map((s, idx) => (
              <div key={idx} className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-mono text-[12px] text-[#546174]">{formatLabel(s.scan_type) || "Asset"}</div>
                    <div className="mt-0.5 text-[15px] font-medium text-[#172235]">{s.domain}</div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className={`font-mono text-[24px] font-medium ${gradeTextClass(s.grade)}`}>{s.grade || "-"}</span>
                    {!viewer && <button disabled={busy} onClick={() => scanDomainNow(s.asset_id)} className={BTN_SECONDARY}>Re-scan</button>}
                  </div>
                </div>
                {s.findings && (
                  <pre className="mt-4 overflow-x-auto rounded-[8px] border border-[#172235]/6 bg-[#FFFFFF] p-3 font-mono text-[11px] text-[#39475C]">
                    {JSON.stringify(s.findings, null, 2)}
                  </pre>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: REMEDIATIONS & DISCUSSIONS */}
      {tab === "remediations" && (
        <div className="grid gap-6 lg:grid-cols-2 lg:items-stretch">
          <div className="flex flex-col rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5">
            <div className="flex items-start justify-between gap-3 border-b border-[#172235]/8 pb-3.5">
              <div>
                <div className="text-[15px] font-semibold text-[#172235]">Remediation tasks</div>
                <p className="mt-0.5 text-[12px] text-[#546174]">
                  {perspective === "supplier"
                    ? "Track security fixes requested by this client and submit when ready."
                    : "Assign security fixes with priority and due dates, or sync to Jira."}
                </p>
              </div>
              <span className="shrink-0 rounded-full border border-[#172235]/10 bg-[#FFFFFF] px-2.5 py-0.5 font-mono text-[11px] text-[#546174]">
                {rems.length} {rems.length === 1 ? "task" : "tasks"}
              </span>
            </div>

            {!viewer && perspective === "client" && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiFetch("/api/v1/remediations", { method: "POST", body: JSON.stringify({ ...remForm, connection_id: connectionId }) });
                    setRemForm({ title: "", description: "", priority: "high", due_date: "2027-02-15" });
                    onNotify("Remediation assigned");
                    await refreshAll();
                  } catch (err: any) {
                    onNotify(err.message);
                  }
                }}
                className="mt-4 space-y-3 border-b border-[#172235]/8 pb-4"
              >
                <div className="space-y-1">
                  <label className="block text-[12px] font-medium text-[#39475C]">Task title</label>
                  <input required maxLength={160} value={remForm.title} onChange={(e) => setRemForm({ ...remForm, title: e.target.value })} placeholder="e.g. Enforce DMARC reject policy on primary domain" className={`w-full ${INPUT_CLS}`} />
                </div>
                <div className="space-y-1">
                  <label className="block text-[12px] font-medium text-[#39475C]">Acceptance criteria</label>
                  <textarea rows={2} value={remForm.description} onChange={(e) => setRemForm({ ...remForm, description: e.target.value })} placeholder="What proof or change is required to mark this verified" className="w-full resize-none rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] p-3 text-[13px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/50 focus:outline-none" />
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-12 sm:items-end">
                  <div className="sm:col-span-4 space-y-1">
                    <label className="block text-[12px] font-medium text-[#39475C]">Priority</label>
                    <select value={remForm.priority} onChange={(e) => setRemForm({ ...remForm, priority: e.target.value })} className={`w-full ${INPUT_CLS}`}>
                      <option value="critical">Critical</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
                    </select>
                  </div>
                  <div className="sm:col-span-4 space-y-1">
                    <label className="block text-[12px] font-medium text-[#39475C]">Due date</label>
                    <input type="date" value={remForm.due_date} onChange={(e) => setRemForm({ ...remForm, due_date: e.target.value })} className={`w-full ${INPUT_CLS}`} />
                  </div>
                  <div className="col-span-2 sm:col-span-4">
                    <button type="submit" className={`w-full ${BTN_PRIMARY}`}>Create task</button>
                  </div>
                </div>
              </form>
            )}

            <div className="mt-4 flex-1 space-y-3">
              {rems.length === 0 ? (
                <div className="flex min-h-[140px] flex-col items-center justify-center rounded-[10px] border border-dashed border-[#172235]/12 bg-[#FFFFFF] px-5 py-6 text-center">
                  <div className="text-[13px] font-medium text-[#172235]">No remediation tasks yet</div>
                  <p className="mt-1 max-w-[260px] text-[12px] leading-[1.5] text-[#546174]">
                    {perspective === "supplier"
                      ? "Any security fixes assigned by this client will appear here."
                      : "Create a task above to track required fixes and due dates."}
                  </p>
                </div>
              ) : (
                rems.map((r) => (
                  <div
                    key={r.id}
                    id={`remediation-${r.id}`}
                    className={`rounded-[10px] border bg-[#FFFFFF] p-4 space-y-2.5 text-[13px] ${
                      focusTaskId === r.id ? "border-[#2456A2] ring-2 ring-[#2456A2]/30" : "border-[#172235]/8"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[#172235]">{r.title}</span>
                      <StatusIndicator status={r.status} />
                    </div>
                    {r.description && <p className="text-[#39475C]">{r.description}</p>}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="font-mono text-[12px] text-[#546174]">{r.due_date ? `Due ${r.due_date}` : "No due date"}{r.jira_issue_key ? ` · ${r.jira_issue_key}` : ""}</span>
                      <div className="flex gap-2">
                        {viewer?null:perspective === "supplier" ? (
                          <>
                            {(r.status === "open" || r.status === "rejected") && (
                              <button
                                onClick={async () => {
                                  await apiFetch(`/api/v1/remediations/${r.id}/status`, { method: "PATCH", body: JSON.stringify({ status: "in_progress" }) });
                                  onNotify("Marked in progress");
                                  await refreshAll();
                                }}
                                className="h-8 rounded-[6px] border border-[#172235]/12 bg-[#E1E9F7] px-3 text-[12px] font-medium text-[#172235] hover:bg-[#CCD7E8]"
                              >
                                Start fix
                              </button>
                            )}
                            {r.status === "in_progress" && (
                              <button
                                onClick={async () => {
                                  await apiFetch(`/api/v1/remediations/${r.id}/status`, { method: "PATCH", body: JSON.stringify({ status: "submitted" }) });
                                  onNotify("Submitted fix for client verification");
                                  await refreshAll();
                                }}
                                className="h-8 rounded-[6px] bg-[#172235] px-3 text-[12px] font-medium text-white hover:bg-[#304663]"
                              >
                                Submit fix
                              </button>
                            )}
                            {r.status === "submitted" && (
                              <span className="rounded-full bg-[#2456A2]/10 px-2.5 py-1 text-[11px] font-medium text-[#2456A2]">
                                Awaiting client verification
                              </span>
                            )}
                          </>
                        ) : (
                          <>
                            {(r.status === "submitted" || (conn.mode === "private_only" && r.status !== "verified" && r.status !== "closed")) && (
                              <button
                                onClick={async () => {
                                  try {
                                    await apiFetch(`/api/v1/remediations/${r.id}/status`, { method: "PATCH", body: JSON.stringify({ status: "verified" }) });
                                    onNotify("Remediation marked verified.");
                                    await refreshAll();
                                  } catch (err: any) {
                                    onNotify(err.message);
                                  }
                                }}
                                className="h-8 rounded-[6px] bg-[#172235] px-3 text-[12px] font-medium text-white"
                              >
                                {conn.mode === "private_only" ? "Mark fixed" : "Verify fixed"}
                              </button>
                            )}
                            <button
                              onClick={async () => {
                                try {
                                  const jr = await apiFetch(`/api/v1/remediations/${r.id}/push-jira`, { method: "POST" });
                                  onNotify(`Synced to Jira ${jr.jira_issue_key}`);
                                  await refreshAll();
                                } catch (e: any) {
                                  onNotify(e.message);
                                }
                              }}
                              className="h-8 rounded-[6px] border border-[#172235]/12 bg-[#E1E9F7] px-3 text-[12px] text-[#172235]"
                            >
                              Push to Jira
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="flex flex-col rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5">
            <div className="flex items-start justify-between gap-3 border-b border-[#172235]/8 pb-3.5">
              <div>
                <div className="text-[15px] font-semibold text-[#172235]">Discussion thread</div>
                <p className="mt-0.5 text-[12px] text-[#546174]">
                  {perspective === "supplier"
                    ? "Clarify remediation requirements or share proof updates with this client."
                    : "Ask follow-up questions or request extra proof on open fixes."}
                </p>
              </div>
              <span className="shrink-0 rounded-full border border-[#172235]/10 bg-[#FFFFFF] px-2.5 py-0.5 font-mono text-[11px] text-[#546174]">
                {messages.length} {messages.length === 1 ? "msg" : "msgs"}
              </span>
            </div>

            <div className="mt-4 min-h-[240px] max-h-[420px] flex-1 space-y-3 overflow-y-auto overflow-x-hidden pr-1">
              {messages.length === 0 ? (
                <div className="flex h-[220px] flex-col items-center justify-center rounded-[10px] border border-dashed border-[#172235]/12 bg-[#FFFFFF] px-5 text-center">
                  <div className="text-[13px] font-medium text-[#172235]">No messages yet</div>
                  <p className="mt-1 max-w-[260px] text-[12px] leading-[1.5] text-[#546174]">
                    Start a conversation below to ask questions or confirm when a fix is ready for review.
                  </p>
                </div>
              ) : (
                messages.map((m) => {
                  const initials = (m.sender_name || "?")
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((p: string) => p[0]?.toUpperCase() || "")
                    .join("");
                  const ts = m.created_at
                    ? new Date(m.created_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
                    : "";
                  return (
                    <div key={m.id} className="rounded-[10px] border border-[#172235]/8 bg-[#FFFFFF] p-3.5 text-[13px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#2456A2]/12 font-mono text-[10px] font-semibold text-[#2456A2]">
                            {initials}
                          </span>
                          <span className="truncate font-medium text-[#172235]">{m.sender_name}</span>
                          {m.org_name && (
                            <span className="truncate rounded-full bg-[#F1F4F8] px-2 py-0.5 text-[11px] text-[#546174]">
                              {m.org_name}
                            </span>
                          )}
                        </div>
                        {ts && <span className="shrink-0 font-mono text-[11px] text-[#546174]">{ts}</span>}
                      </div>
                      <p className="mt-2 whitespace-pre-wrap break-words leading-[1.55] text-[#39475C]">{m.body}</p>
                    </div>
                  );
                })
              )}
            </div>

            {!viewer && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!chatMsg.trim()) return;
                  try {
                    await apiFetch(`/api/v1/connections/${connectionId}/discussions`, { method: "POST", body: JSON.stringify({ body: chatMsg.trim() }) });
                    setChatMsg("");
                    await refreshAll();
                  } catch (err: any) {
                    onNotify(err?.message || "Could not send message");
                  }
                }}
                className="mt-4 space-y-2 border-t border-[#172235]/8 pt-4"
              >
                <textarea
                  rows={2}
                  value={chatMsg}
                  onChange={(e) => setChatMsg(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      if (chatMsg.trim()) e.currentTarget.form?.requestSubmit();
                    }
                  }}
                  placeholder="Write a follow-up question or update (Enter to send, Shift+Enter for new line)"
                  className="w-full resize-none rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] p-3 text-[13px] leading-[1.5] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/50 focus:outline-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-[#546174]">
                    {conn.mode === "private_only" ? "Internal notes (visible only to your organisation)" : "Visible to both organisations"}
                  </span>
                  <button type="submit" disabled={!chatMsg.trim()} className={BTN_PRIMARY}>Send message</button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: CUSTOM PRIVATE QUESTIONS */}
      {tab === "custom" && (
        <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#172235]/8 pb-3">
            <div>
              <div className="flex items-center gap-2 text-[15px] font-semibold text-[#172235]">
                <span>Custom private questions</span>
                <InfoTip align="left" text="These are extra Yes/No questions specific to your company (e.g. UK data residency or industry rules) beyond the 34 standard controls." />
              </div>
              <p className="mt-0.5 text-[13px] text-[#546174]">
                Private to your organisation and this vendor. Manage the question list in Settings → Your own questions.
              </p>
            </div>
            <span className="font-mono text-[12px] text-[#546174]">{customAnswers.length} {customAnswers.length === 1 ? "question" : "questions"}</span>
          </div>
          {customAnswers.length === 0 ? (
            <div className="rounded-[10px] border border-dashed border-[#172235]/12 bg-[#FFFFFF] px-5 py-8 text-center text-[13px] text-[#546174]">
              No custom questions yet. Add them under <strong className="text-[#172235]">Settings → Your own questions</strong> (or import a CSV) and they will appear here for every vendor.
            </div>
          ) : (
            <div className="divide-y divide-[#172235]/6">
              {customAnswers.map((q) => (
                <div key={q.custom_question_id} className="flex items-center justify-between py-3.5 text-[13px]">
                  <div>
                    <div className="font-medium text-[#172235]">{q.title}</div>
                    <div className="mt-0.5 text-[#546174]">{q.question_text}</div>
                  </div>
                  <div className="flex gap-1.5">
                    {[true, false].map((val) => (
                      <button
                        key={String(val)}
                        disabled={viewer}
                        onClick={async () => {
                          await apiFetch(`/api/v1/connections/${connectionId}/custom-answers`, {
                            method: "PUT",
                            body: JSON.stringify({ answers: [{ custom_question_id: q.custom_question_id, value: { bool: val }, notes: "" }] }),
                          });
                          onNotify("Saved custom answer");
                          await refreshAll();
                        }}
                        className={`h-8 rounded-[6px] px-3 text-[12px] font-medium disabled:opacity-50 ${q.value?.bool === val ? "bg-[#172235] text-white" : "border border-[#172235]/10 bg-[#FFFFFF] text-[#39475C]"}`}
                      >
                        {val ? "Yes" : "No"}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 6: PUBLIC BOSS APPROVAL */}
      {tab === "approval" && (
        <div className="grid gap-6 lg:grid-cols-2">
          {!viewer && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await apiFetch(`/api/v1/connections/${connectionId}/business-approval`, { method: "POST", body: JSON.stringify(bossForm) });
              setCreatedBossLink(`${window.location.origin}${res.public_path}`);
              setBossForm({ approver_name: "", approver_email: "" });
              onNotify("Generated executive approval link");
              await refreshAll();
            }}
            className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-4"
          >
            <div>
              <div className="text-[15px] font-medium text-[#172235]">Request executive approval</div>
              <p className="mt-1 text-[13px] text-[#546174]">
                Creates a signed no-login decision page for a business stakeholder to formally accept or reject onboarding risk.
              </p>
            </div>
            <input required value={bossForm.approver_name} onChange={(e) => setBossForm({ ...bossForm, approver_name: e.target.value })} placeholder="Executive name" className={`w-full ${INPUT_CLS}`} />
            <input required type="email" value={bossForm.approver_email} onChange={(e) => setBossForm({ ...bossForm, approver_email: e.target.value })} placeholder="Executive email" className={`w-full ${INPUT_CLS}`} />
            <button type="submit" className={BTN_PRIMARY}>Generate decision link</button>
            {createdBossLink && (
              <div className="rounded-[10px] border border-[#2456A2]/25 bg-[#FFFFFF] p-3.5 text-[12px] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[#2456A2]">Public decision URL</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(createdBossLink);
                      onNotify("Approval link copied to clipboard");
                    }}
                    className="rounded-[6px] border border-[#172235]/14 bg-[#E1E9F7] px-2.5 py-1 text-[11px] font-medium text-[#172235] hover:bg-[#CCD7E8]"
                  >
                    Copy link
                  </button>
                </div>
                <a href={createdBossLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 break-all font-mono text-[#172235] underline">
                  {createdBossLink} <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              </div>
            )}
          </form>
          )}

          <div className={`rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-3 ${viewer ? "lg:col-span-2" : ""}`}>
            <div className="text-[15px] font-medium text-[#172235]">Sign-off history</div>
            <div className="divide-y divide-[#172235]/6">
              {approvals.length === 0 && <div className="py-3 text-[13px] text-[#546174]">No approval requests sent yet</div>}
              {approvals.map((a) => (
                <div key={a.id} className="py-3 text-[13px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[#172235]">{a.approver_name}</span>
                    <StatusIndicator status={a.status} />
                  </div>
                  <div className="font-mono text-[12px] text-[#546174]">{a.approver_email}</div>
                  <div className="mt-1 font-mono text-[11px] text-[#546174]">
                    {a.decided_at
                      ? `Decided ${new Date(a.decided_at).toLocaleString()}`
                      : a.created_at
                      ? `Requested ${new Date(a.created_at).toLocaleString()}`
                      : ""}
                  </div>
                  {a.decision_comment && <p className="mt-1 text-[#39475C]">{a.decision_comment}</p>}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 7: 4TH-PARTY SUB-SUPPLIERS */}
      {tab === "subsuppliers" && (
        <div className="space-y-4">
          {!viewer && conn.mode === "private_only" ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                try {
                  await apiFetch("/api/v1/own-critical-suppliers", { method: "POST", body: JSON.stringify({ ...subForm, org_id: conn.supplier_org_id }) });
                  setSubForm({ supplier_name: "", supplier_domain: "", service_description: "Cloud Hosting", criticality: "critical" });
                  onNotify("Added fourth-party dependency to supply chain map");
                  await refreshAll();
                } catch (err: any) {
                  onNotify(err.message || "Could not add fourth-party dependency");
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-4"
            >
              <div>
                <div className="text-[15px] font-medium text-[#172235]">Fourth-party dependencies for {conn.supplier_name}</div>
                <p className="mt-1 text-[13px] text-[#546174]">
                  List critical sub-processors this private vendor record relies on.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <input required value={subForm.supplier_name} onChange={(e) => setSubForm({ ...subForm, supplier_name: e.target.value })} placeholder="Sub-supplier name (e.g. Amazon Web Services)" className={INPUT_CLS} />
                <input value={subForm.supplier_domain} onChange={(e) => setSubForm({ ...subForm, supplier_domain: e.target.value })} placeholder="Domain (e.g. aws.amazon.com)" className={INPUT_CLS} />
                <input value={subForm.service_description} onChange={(e) => setSubForm({ ...subForm, service_description: e.target.value })} placeholder="Service role" className={INPUT_CLS} />
                <button disabled={busy} type="submit" className={BTN_PRIMARY}>{busy ? "Adding..." : "Add fourth-party edge"}</button>
              </div>
            </form>
          ) : (
            <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5 text-[13px] text-[#546174]">
              <div className="text-[15px] font-medium text-[#172235]">Fourth-party dependencies for {conn.supplier_name}</div>
              <p className="mt-1">
                {conn.mode === "private_only"
                  ? "Only editors and administrators can add fourth-party dependencies."
                  : "This vendor declares and maintains its own fourth-party dependencies from its Supply map. Declared dependencies are shown below."}
              </p>
            </div>
          )}

          <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6">
            <div className="flex items-center justify-between">
              <span className="text-[15px] font-medium text-[#172235]">Declared sub-processors</span>
              <span className="font-mono text-[12px] text-[#546174]">{subSuppliers.length}</span>
            </div>
            <div className="mt-3 divide-y divide-[#172235]/6 text-[13px]">
              {subSuppliers.length === 0 && (
                <p className="py-3 text-[#546174]">No fourth-party dependencies declared for this vendor yet.</p>
              )}
              {subSuppliers.map((s: any) => (
                <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div>
                    <div className="font-medium text-[#172235]">{s.supplier_name}</div>
                    <div className="font-mono text-[12px] text-[#546174]">
                      {[s.domain, s.service_description].filter(Boolean).join(" · ") || "Sub-processor"}
                    </div>
                  </div>
                  <StatusIndicator status={s.criticality} label={formatLabel(s.criticality)} />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
