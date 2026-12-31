"use client";

import { useEffect, useId, useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { apiFetch, formatLabel } from "@/lib/api";
import { StatusIndicator } from "@/components/ui/BrandMark";
import { InfoTip } from "@/components/ui/InfoTip";
import { BTN_PRIMARY, BTN_QUIET, BTN_SECONDARY, CARD_CLS, Field, INPUT_CLS, LoadError, PageHeader, Segmented, Steps } from "@/components/ui/Controls";
import { Skeleton } from "@/components/ui/Skeleton";

type Answer = "not_affected" | "investigating" | "affected" | "fixed";
type Threat = {
  id: string;
  title: string;
  cve_ids: string[] | null;
  severity: string;
  description: string;
  published_at: string;
  is_publisher: boolean;
  /** Sent by Chainmark to every organisation, not by one client to its vendors. */
  is_global: boolean;
  is_targeted?: boolean;
  publisher_name: string;
  my_status: Answer | "unanswered";
  affected_count: number;
  investigating_count: number;
  fixed_count: number;
  not_affected_count: number;
  unanswered_count: number;
  total_vendors: number;
};
type VendorReply = { connection_id: string; supplier_name: string; criticality: string; status: Answer | "unanswered"; updated_at: string | null };

const ANSWERS: { value: Answer; label: string }[] = [
  { value: "not_affected", label: "Not affected" },
  { value: "investigating", label: "Investigating" },
  { value: "affected", label: "Affected" },
  { value: "fixed", label: "Was affected, now fixed" },
];

// Most urgent first. The same order is used in the bar, its legend and the vendor list.
const REPLIES = [
  { status: "affected", field: "affected_count", label: "Affected", color: "bg-[var(--negative)]" },
  { status: "investigating", field: "investigating_count", label: "Investigating", color: "bg-[var(--warning)]" },
  { status: "fixed", field: "fixed_count", label: "Fixed", color: "bg-[var(--accent)]" },
  { status: "not_affected", field: "not_affected_count", label: "Not affected", color: "bg-[var(--positive)]" },
  { status: "unanswered", field: "unanswered_count", label: "No reply yet", color: "bg-[var(--reply-none)]" },
] as const;

type Scope = "global" | "private";

const EMPTY_FORM = { title: "", cve: "", severity: "critical", description: "" };

const formatDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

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
  const [threats, setThreats] = useState<Threat[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [replies, setReplies] = useState<{ id: string; vendors: VendorReply[] } | null>(null);
  const [composing, setComposing] = useState(false);

  async function load() {
    try {
      const res = await apiFetch("/api/v1/threats");
      setThreats(res.threats || []);
      setError("");
    } catch (e: any) {
      setError(e?.message || "Alerts could not be loaded");
    } finally {
      setLoading(false);
    }
  }

  async function loadReplies(id: string) {
    const res = await apiFetch(`/api/v1/threats/${id}/metrics`);
    setReplies({ id, vendors: res.vendors || [] });
  }

  useEffect(() => {
    const update = () => {
      if (document.hidden) return;
      load();
      if (openId) loadReplies(openId).catch((e) => onNotify(e.message));
    };
    update();
    window.addEventListener("focus", update);
    const timer = setInterval(update, 30000);
    return () => {
      window.removeEventListener("focus", update);
      clearInterval(timer);
    };
  }, [openId, activityTick]);

  async function respond(id: string, status: Answer) {
    try {
      await apiFetch(`/api/v1/threats/${id}/respond`, {
        method: "PUT",
        body: JSON.stringify({ status, notes: `Updated to ${status}` }),
      });
      onNotify(`Answer saved: ${ANSWERS.find((a) => a.value === status)?.label}`);
      await load();
    } catch (e: any) {
      onNotify(e.message);
    }
  }

  const canSend = (!supplier && !viewer) || isPlatformAdmin;
  const sent = threats.filter((t) => t.is_publisher);
  const received = threats.filter((t) => !t.is_publisher);
  const waiting = received.filter((t) => t.my_status === "unanswered");
  const answered = received.filter((t) => t.my_status !== "unanswered");

  const vendorReplies = (t: Threat) => (
    <VendorReplies
      threat={t}
      open={openId === t.id}
      vendors={replies?.id === t.id ? replies.vendors : null}
      onToggle={() => setOpenId(openId === t.id ? null : t.id)}
    />
  );

  const receivedCard = (t: Threat) => (
    <AlertCard key={t.id} threat={t} source={t.is_global ? "From Chainmark to everyone" : `From ${t.publisher_name || "your client"}`}>
      {viewer ? (
        <p className="text-[13px] text-[#39475C]">
          Your organisation&rsquo;s answer: {ANSWERS.find((a) => a.value === t.my_status)?.label || "none yet"}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="text-[13px] font-medium text-[#172235]">Is your organisation affected?</span>
          <Segmented<Answer>
            label={`Your answer to ${t.title}`}
            value={t.my_status === "unanswered" ? null : t.my_status}
            options={ANSWERS}
            onChange={(status) => respond(t.id, status)}
          />
        </div>
      )}
      {/* Vendors answer a global alert once, and every client connected to them sees it. */}
      {t.is_global && !supplier && <div className="mt-5 border-t border-[#172235]/6 pt-4">{vendorReplies(t)}</div>}
    </AlertCard>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Threats"
        description={
          supplier
            ? "When a client or Chainmark hears about a new security problem, they ask here whether you are affected. Your clients see your answer."
            : "When a new security problem appears, ask all your vendors at once whether they are affected. Chainmark also posts alerts about widespread problems here."
        }
      >
        {canSend && !composing && (
          <button type="button" onClick={() => setComposing(true)} className={BTN_PRIMARY}>
            <Plus className="h-4 w-4" strokeWidth={1.5} />
            New alert
          </button>
        )}
      </PageHeader>

      {!supplier && (
        <Steps
          items={[
            ["You send an alert", "Describe the problem once. Every connected vendor gets it."],
            ["Vendors answer", "Affected, investigating, fixed or not affected."],
            ["You follow up", "See who is affected and who has not replied."],
          ]}
        />
      )}

      {composing && (
        <AlertForm
          isPlatformAdmin={isPlatformAdmin}
          onNotify={onNotify}
          onClose={() => setComposing(false)}
          onSent={async () => {
            setComposing(false);
            await load();
          }}
        />
      )}

      {error && <LoadError message={error} onRetry={load} />}

      {loading && (
        <div className={`${CARD_CLS} space-y-4 p-6`}>
          <Skeleton className="h-5 w-72 max-w-full" />
          <Skeleton className="h-4 w-full max-w-[520px]" />
          <Skeleton className="h-3 w-full" />
        </div>
      )}

      {!loading && !error && threats.length === 0 && (
        <div className="nothing">
          <i aria-hidden="true" className="etch lighthouse mx-auto mb-4 w-[116px]!" />
          <h2 className="text-[20px] font-medium text-[#172235]">No alerts</h2>
          <p className="mt-1 text-[14px] text-[#546174]">
            {supplier ? "Alerts from your clients and from Chainmark will appear here." : "Send one when you need to know which vendors a new problem affects."}
          </p>
        </div>
      )}

      {waiting.length > 0 && <AlertGroup title="Waiting for your answer" count={waiting.length}>{waiting.map(receivedCard)}</AlertGroup>}

      {sent.length > 0 && (
        <AlertGroup title="Alerts you sent" count={sent.length}>
          {sent.map((t) => (
            <AlertCard key={t.id} threat={t} source={t.is_targeted ? "Sent to selected connected vendors" : "Private to your connected vendors"}>{vendorReplies(t)}</AlertCard>
          ))}
        </AlertGroup>
      )}

      {answered.length > 0 && <AlertGroup title="Alerts you answered" count={answered.length}>{answered.map(receivedCard)}</AlertGroup>}
    </div>
  );
}

function AlertGroup({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-[16px] font-medium text-[#172235]">
        {title} <span className="ml-1 font-normal tabular-nums text-[#546174]">{count}</span>
      </h2>
      {children}
    </section>
  );
}

function AlertCard({ threat, source, children }: { threat: Threat; source: string; children: React.ReactNode }) {
  return (
    <div className={`${CARD_CLS} p-6`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-[#546174]">
        <StatusIndicator status={threat.severity} />
        <span>{formatDate(threat.published_at)}</span>
        <span>{source}</span>
        {(threat.cve_ids || []).map((c) => <span key={c} className="tabular-nums">{c}</span>)}
      </div>
      <h3 className="mt-2 text-[17px] font-medium text-[#172235]">{threat.title}</h3>
      <p className="mt-1 max-w-[760px] text-[14px] leading-[1.5] text-[#39475C]">{threat.description}</p>
      <div className="mt-5 border-t border-[#172235]/6 pt-5">{children}</div>
    </div>
  );
}

function VendorReplies({ threat, open, vendors, onToggle }: { threat: Threat; open: boolean; vendors: VendorReply[] | null; onToggle: () => void }) {
  const panelId = useId();
  if (threat.total_vendors === 0) {
    return (
      <p className="text-[13px] text-[#546174]">
        {threat.is_global
          ? "You have no connected vendors yet. Vendors you connect later will see this alert too."
          : "No connected vendor received this alert. Vendors you connect later will not see it."}
      </p>
    );
  }
  const counts = REPLIES.map((r) => ({ ...r, count: threat[r.field] || 0 }));
  const replied = threat.total_vendors - (threat.unanswered_count || 0);
  const rank = (status: string) => REPLIES.findIndex((r) => r.status === status);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="text-[14px] text-[#39475C]">
          <strong className="font-semibold tabular-nums text-[#172235]">{replied} of {threat.total_vendors}</strong> vendors replied
        </p>
        <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={panelId} className={BTN_QUIET}>
          {open ? "Hide vendor replies" : "Show vendor replies"}
          <ChevronDown aria-hidden="true" className={`h-4 w-4 transition-transform duration-150 ${open ? "rotate-180" : ""}`} strokeWidth={1.5} />
        </button>
      </div>
      <div aria-hidden="true" className="mt-2 flex h-3 gap-0.5 overflow-hidden rounded-[4px]">
        {counts.filter((r) => r.count > 0).map((r) => <span key={r.status} className={r.color} style={{ flexGrow: r.count, flexBasis: 0 }} />)}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1.5 text-[13px]">
        {counts.map((r) => (
          <li key={r.status} className={`flex items-center gap-2 ${r.count ? "text-[#172235]" : "text-[#546174]"}`}>
            <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-[2px] ${r.color}`} />
            {r.label} <span className="tabular-nums">{r.count}</span>
          </li>
        ))}
      </ul>
      {open && (
        <div id={panelId} className="mt-5 border-t border-[#172235]/6">
          {!vendors && <Skeleton className="mt-4 h-5 w-full" />}
          <ul className="divide-y divide-[#172235]/6">
            {[...(vendors || [])]
              .sort((a, b) => rank(a.status) - rank(b.status) || a.supplier_name.localeCompare(b.supplier_name))
              .map((v) => {
                const reply = REPLIES[rank(v.status)];
                return (
                  <li key={v.connection_id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 py-3 text-[13px] sm:grid-cols-[minmax(0,1fr)_160px_160px_100px]">
                    <span className="font-medium text-[#172235]">{v.supplier_name}</span>
                    <span className="flex items-center gap-2 text-[#172235]">
                      <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-[2px] ${reply?.color}`} />
                      {reply?.label || formatLabel(v.status)}
                    </span>
                    <span className="text-[#546174]">{formatLabel(v.criticality)} criticality</span>
                    <span className="text-right tabular-nums text-[#546174]">{v.updated_at ? formatDate(v.updated_at) : ""}</span>
                  </li>
                );
              })}
          </ul>
        </div>
      )}
    </>
  );
}

function AlertForm({
  isPlatformAdmin,
  onNotify,
  onClose,
  onSent,
}: {
  isPlatformAdmin: boolean;
  onNotify: (m: string) => void;
  onClose: () => void;
  onSent: () => Promise<void>;
}) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [scope, setScope] = useState<Scope>(isPlatformAdmin ? "global" : "private");
  const [recipientMode, setRecipientMode] = useState<"all" | "selected">("all");
  const [connectedVendors, setConnectedVendors] = useState<{ id: string; name: string; criticality: string }[]>([]);
  const [selectedVendorIds, setSelectedVendorIds] = useState<string[]>([]);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    apiFetch("/api/v1/connections?side=client")
      .then((res) => {
        const seen = new Set<string>();
        const list: { id: string; name: string; criticality: string }[] = [];
        for (const c of res.connections || []) {
          if (c.mode !== "network_connected" || !c.supplier_org_id || seen.has(c.supplier_org_id)) continue;
          seen.add(c.supplier_org_id);
          list.push({ id: c.supplier_org_id, name: c.supplier_name || "Vendor", criticality: c.criticality || "medium" });
        }
        list.sort((a, b) => a.name.localeCompare(b.name));
        setConnectedVendors(list);
      })
      .catch(() => {});
  }, []);

  function toggleVendor(id: string) {
    setSelectedVendorIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function publish(e: React.FormEvent) {
    e.preventDefault();
    if (scope === "private" && recipientMode === "selected" && selectedVendorIds.length === 0) {
      onNotify("Select at least one connected vendor, or switch to all connected vendors.");
      return;
    }
    setSending(true);
    try {
      await apiFetch("/api/v1/threats", {
        method: "POST",
        body: JSON.stringify({
          title: form.title,
          cve_ids: form.cve.split(/[\s,]+/).filter(Boolean),
          severity: form.severity,
          description: form.description,
          scope,
          ...(scope === "private" && recipientMode === "selected" ? { recipient_org_ids: selectedVendorIds } : {}),
        }),
      });
      onNotify(
        scope === "global"
          ? "Alert sent to every organisation."
          : recipientMode === "selected"
          ? `Alert sent to ${selectedVendorIds.length} selected ${selectedVendorIds.length === 1 ? "vendor" : "vendors"}.`
          : "Alert sent to all connected vendors."
      );
      await onSent();
    } catch (err: any) {
      onNotify(err?.message || "The alert could not be sent");
      setSending(false);
    }
  }

  return (
    <form onSubmit={publish} className={`${CARD_CLS} space-y-4 p-6`}>
      <div>
        <h2 className="text-[17px] font-medium text-[#172235]">New alert</h2>
        <p className="mt-1 text-[13px] text-[#546174]">
          {scope === "global"
            ? "Every organisation on Chainmark sees this. Vendors answer once and all their clients see the answer."
            : "Only connected network vendors receive alerts (private records are never contacted). You can send up to 5 per hour."}
        </p>
      </div>
      {isPlatformAdmin && (
        <Segmented<Scope>
          label="Who gets this alert"
          value={scope}
          onChange={setScope}
          options={[{ value: "global", label: "Every organisation" }, { value: "private", label: "My connected vendors" }]}
        />
      )}
      {scope === "private" && (
        <div className="space-y-2.5 rounded-[10px] border border-[#172235]/10 bg-[#F8F9FB] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-[#172235]">Recipients</span>
            <Segmented<"all" | "selected">
              label="Recipient selection"
              value={recipientMode}
              onChange={setRecipientMode}
              options={[
                { value: "all", label: `All connected vendors (${connectedVendors.length})` },
                { value: "selected", label: `Pick vendors${selectedVendorIds.length ? ` (${selectedVendorIds.length})` : ""}` },
              ]}
            />
          </div>
          {recipientMode === "selected" && (
            connectedVendors.length === 0 ? (
              <p className="text-[12.5px] text-[#546174]">No connected network vendors yet.</p>
            ) : (
              <div className="grid max-h-44 gap-1.5 overflow-y-auto pt-1 sm:grid-cols-2">
                {connectedVendors.map((v) => {
                  const checked = selectedVendorIds.includes(v.id);
                  return (
                    <label
                      key={v.id}
                      className={`flex cursor-pointer items-center justify-between gap-2 rounded-[8px] border px-3 py-2 text-[13px] transition-colors ${
                        checked ? "border-[#2456A2] bg-[#EDF3FC] text-[#172235]" : "border-[#172235]/10 bg-white text-[#39475C] hover:border-[#172235]/20"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleVendor(v.id)}
                          className="h-3.5 w-3.5 rounded accent-[#172235]"
                        />
                        <span className="truncate font-medium">{v.name}</span>
                      </span>
                      <span className="shrink-0 text-[11px] capitalize text-[#546174]">{v.criticality}</span>
                    </label>
                  );
                })}
              </div>
            )
          )}
        </div>
      )}
      <div className="grid gap-x-5 gap-y-4 md:grid-cols-[minmax(0,1fr)_160px_240px]">
        <Field label="What happened?">
          <input autoFocus required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Critical flaw in OpenSSL" className={INPUT_CLS} />
        </Field>
        <Field label="Severity">
          <select value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })} className={INPUT_CLS}>
            {["critical", "high", "medium", "low"].map((s) => <option key={s} value={s}>{formatLabel(s)}</option>)}
          </select>
        </Field>
        <Field label="CVE number (optional)">
          <span className="flex items-center gap-1.5">
            <input value={form.cve} onChange={(e) => setForm({ ...form, cve: e.target.value })} placeholder="CVE-2026-9999" className={`w-full ${INPUT_CLS}`} />
            <InfoTip align="right" text="Optional standard ID for a known software flaw (e.g. CVE-2026-9999) so vendors know what to check." />
          </span>
        </Field>
      </div>
      <Field label="What should vendors check?">
        <textarea
          required
          rows={3}
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          placeholder="Say which versions are affected and what you need to know"
          className="rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] px-3 py-2 text-[13px] font-normal leading-[1.5] text-[#172235]"
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={sending} className={BTN_PRIMARY}>
          {sending
            ? "Sending…"
            : scope === "global"
            ? "Send to every organisation"
            : recipientMode === "selected"
            ? `Send to ${selectedVendorIds.length} selected ${selectedVendorIds.length === 1 ? "vendor" : "vendors"}`
            : "Send to connected vendors"}
        </button>
        <button type="button" onClick={onClose} className={BTN_SECONDARY}>Cancel</button>
      </div>
    </form>
  );
}
