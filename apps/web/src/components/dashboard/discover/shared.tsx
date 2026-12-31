"use client";

import { useId, useState } from "react";
import { Bookmark, ChevronRight } from "lucide-react";
import { BTN_SECONDARY, CARD_CLS, INPUT_CLS } from "@/components/ui/Controls";
import { InfoTip } from "@/components/ui/InfoTip";
import type { Match, Product, Vendor } from "../useDirectory";

export type Control = { id: string; code: string; title: string; domain_name: string };
export type Policy = { id: string; name: string; is_default?: boolean; rules: { control_id: string; is_required: boolean }[] };
/** A vendor as a whole, or one of its products. Each has its own match. */
export type Item = Vendor & { product?: Product };
export type Ask = "" | "contact" | "access";
export type Save = (action: "shortlist" | "enquire" | "connect", body: object) => Promise<void>;
export type MatchOf = (v: Item) => Match | undefined;

export const MAX_COMPARE = 4;
export const DEFAULT_FOLDER = "Favourites";

// Worst first, so what needs attention is always read first.
const OUTCOMES: Record<string, { label: string; dot: string; order: number }> = {
  Fail: { label: "Not met", dot: "bg-[var(--negative)]", order: 0 },
  Expired: { label: "Expired", dot: "bg-[var(--negative)]", order: 1 },
  Unknown: { label: "Not answered", dot: "bg-[var(--reply-none)]", order: 2 },
  "Self-declared": { label: "Met, not yet checked", dot: "bg-[var(--accent)]", order: 3 },
  Verified: { label: "Met, proof checked", dot: "bg-[var(--positive)]", order: 4 },
  "Out of scope": { label: "Does not apply", dot: "bg-[var(--reply-none)]", order: 5 },
};
const NOT_SHARED = { label: "Not shared", dot: "bg-[var(--reply-none)]", order: 6 };
export const outcome = (status?: string) => (status && OUTCOMES[status]) || NOT_SHARED;
export const isMet = (status?: string) => status === "Verified" || status === "Self-declared";

export const keyOf = (v: Item) => v.product?.id || v.ID;
export const scopesOf = (v: Vendor): Item[] => [v, ...v.Products.map((product) => ({ ...v, product }))];
export const modeOf = (v: Item) => (v.product ? v.product.mode || "" : v.Mode);
export const titleOf = (v: Item) => (v.product ? `${v.Name} · ${v.product.name}` : v.Name);
export const serviceOf = (v: Item) => (v.product ? v.product.category : v.Details.category);
export const regionsOf = (v: Item) => (v.product ? v.product.regions.join(", ") : v.Details.regions);
export const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export function PolicyField({
  policies,
  value,
  onChange,
  className = "",
}: {
  policies: Policy[];
  value: string;
  onChange: (id: string) => void;
  className?: string;
}) {
  const id = useId();
  const selectedPolicy = policies.find((p) => p.id === value);
  const selectedTitle = selectedPolicy
    ? `${selectedPolicy.name}${selectedPolicy.is_default ? " (Default)" : ""}`
    : "Default policy";
  return (
    <div className={`grid min-w-0 content-start gap-1.5 text-[13px] font-medium text-[#172235] ${className}`}>
      <span className="flex items-center gap-1.5">
        <label htmlFor={id}>Check against policy</label>
        <InfoTip align="right" text="Scores every listed vendor against the required controls and thresholds in this policy." />
      </span>
      <select id={id} title={selectedTitle} value={value} onChange={(e) => onChange(e.target.value)} className={`w-full ${INPUT_CLS}`}>
        {policies.length === 0 ? (
          <option value="">Default policy</option>
        ) : (
          policies.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}{p.is_default ? " (Default)" : ""}
            </option>
          ))
        )}
      </select>
    </div>
  );
}

export function ConnectionText({ mode }: { mode: string }) {
  if (mode === "network_connected") return <span className="text-[#15604D]">Connected</span>;
  if (mode === "network_invited") return <span className="text-[#546174]">Invitation sent</span>;
  return null;
}

/** The share of required controls met, not met and not answered, on one bar. */
export function MatchSummary({ match: m, large = false, unit = false }: { match: Match; large?: boolean; /** Names the number where the column heading is hidden. */ unit?: boolean }) {
  if (!m.Required) return <p className="text-[13px] text-[#546174]">No required control applies</p>;
  const met = m.Required - m.Failed - m.Unknown;
  const rest = [m.Failed && `${m.Failed} not met`, m.Unknown && `${m.Unknown} not answered`].filter(Boolean).join(" · ");
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className={`font-medium tabular-nums text-[#172235] ${large ? "text-[28px] leading-8" : "text-[15px] leading-5"}`}>
          {m.Score}%
          {unit && <span className="text-[13px] font-normal text-[#546174] md:hidden"> of controls met</span>}
        </span>
        <span className="text-[12px] tabular-nums text-[#546174]">{large ? `${met} of ${m.Required} required controls met` : rest}</span>
      </div>
      <div aria-hidden="true" className={`mt-1.5 flex gap-0.5 overflow-hidden rounded-[3px] ${large ? "h-2" : "h-1.5"}`}>
        {[
          [met, "bg-[var(--accent)]"],
          [m.Failed, "bg-[var(--negative)]"],
          [m.Unknown, "bg-[var(--reply-none)]"],
        ].map(([n, color]) => (Number(n) > 0 ? <span key={color} className={color as string} style={{ flex: `${n} 0 0` }} /> : null))}
      </div>
      {large && (rest || m.Coverage > 0) && (
        <p className="mt-2 text-[13px] text-[#546174]">{[rest, m.Coverage > 0 && `${rest ? "proof" : "Proof"} checked for ${m.Coverage}%`].filter(Boolean).join(" · ")}</p>
      )}
    </div>
  );
}

export function OutcomeText({ status }: { status?: string }) {
  const { label, dot } = outcome(status);
  return (
    <span className="inline-flex items-center gap-2 text-[13px] text-[#39475C]">
      <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

export function Empty({ title, text, children }: { title: string; text?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className={`${CARD_CLS} px-5 py-12 text-center text-[13px] text-[#546174]`}>
      <p className="text-[15px] font-medium text-[#172235]">{title}</p>
      {text && <p className="mx-auto mt-1 max-w-[440px] leading-[1.5]">{text}</p>}
      {children && <div className="mt-4 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

export type RowActions = {
  viewer: boolean;
  matchOf: MatchOf;
  selected: string[];
  /** The buyer already asked this vendor to share its results. */
  accessPending: (vendorId: string) => boolean;
  onCompare: (key: string) => void;
  onOpen: (v: Item, ask?: Ask) => void;
  onShortlist: (v: Item) => Promise<void>;
};

const COLUMNS = "md:grid-cols-[56px_minmax(0,1fr)_200px_60px_16px]";

export type VendorGroup = { title?: string; note?: string; action?: React.ReactNode; items: Item[] };

/** Vendors under one row of headings, so no row or group has to repeat what its controls do. */
export function VendorList({ groups, ...actions }: RowActions & { groups: VendorGroup[] }) {
  return (
    <div className={`${CARD_CLS} overflow-hidden`}>
      <div aria-hidden="true" className={`hidden gap-x-4 border-b border-[#172235]/8 px-5 py-2.5 text-[12px] text-[#546174] md:grid ${COLUMNS}`}>
        <span>Compare</span>
        <span>Vendor</span>
        <span>Required controls met</span>
        {!actions.viewer && <span className="text-center">Shortlist</span>}
      </div>
      {groups.map(({ title, note, action, items }) => (
        <section key={title || ""} aria-label={title} className="border-t border-[#172235]/8 first:border-t-0 md:[&:nth-child(2)]:border-t-0">
          {title && (
            <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-[#172235]/8 bg-[#DFE8F6]/40 px-4 py-1.5 sm:px-5">
              <h2 className="min-w-0 break-words text-[14px] font-medium tracking-normal! text-[#172235]">
                {title} <span className="ml-1 text-[13px] font-normal text-[#546174]">{note}</span>
              </h2>
              {action}
            </div>
          )}
          <ul className="divide-y divide-[#172235]/8">
            {items.map((v) => <VendorRow key={keyOf(v)} vendor={v} {...actions} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}

function VendorRow({ vendor: v, viewer, matchOf, selected, accessPending, onCompare, onOpen, onShortlist }: RowActions & { vendor: Item }) {
  const [busy, setBusy] = useState(false);
  const match = matchOf(v);
  const compared = selected.includes(keyOf(v));
  const full = !compared && selected.length >= MAX_COMPARE;
  const saved = !!v.Collection;
  const about = v.product?.description || v.Details.description;
  return (
    <li
      className={`relative grid grid-cols-2 items-center gap-x-4 gap-y-3 px-4 py-4 transition-colors duration-150 sm:px-5 ${COLUMNS} ${
        compared ? "bg-[var(--accent)]/8" : "hover:bg-[#DFE8F6]/40"
      }`}
    >
      <label className={`relative z-10 order-2 -my-2 inline-flex min-h-9 items-center gap-2 justify-self-start text-[13px] text-[#39475C] md:order-none md:w-14 ${full ? "" : "cursor-pointer"}`}>
        <input
          type="checkbox"
          aria-label={`Compare ${titleOf(v)}`}
          title={full ? `You can compare up to ${MAX_COMPARE} vendors` : undefined}
          checked={compared}
          disabled={full}
          onChange={() => onCompare(keyOf(v))}
          className="h-4 w-4 accent-[var(--accent)]"
        />
        <span aria-hidden="true" className="md:hidden">Compare</span>
      </label>
      <div className="col-span-2 min-w-0 md:col-span-1">
        <div className="flex flex-wrap items-baseline gap-x-2.5 text-[12px]">
          {/* The name's hit area covers the whole row. */}
          <button type="button" onClick={() => onOpen(v)} className="flat min-h-0! text-left text-[15px] font-medium leading-5 text-[#172235] after:absolute after:inset-0">
            {titleOf(v)}
          </button>
          <ConnectionText mode={modeOf(v)} />
        </div>
        <p className="mt-0.5 text-[13px] leading-5 text-[#546174]">
          {[serviceOf(v), v.Details.country].filter(Boolean).join(" · ")}
        </p>
        {about && <p className="line-clamp-1 text-[13px] leading-5 text-[#39475C]">{about}</p>}
      </div>
      <div className="col-span-2 md:col-span-1">
        {match ? (
          <MatchSummary match={match} unit />
        ) : (
          <div className="text-[13px] leading-5 text-[#546174]">
            Results are private
            {!viewer && (
              accessPending(v.ID) ? (
                <span className="block text-[#39475C]">Access requested</span>
              ) : (
                <button type="button" onClick={() => onOpen(v, "access")} className="flat relative z-10 block min-h-0! font-medium text-[#2456A2] hover:underline">Ask to see them</button>
              )
            )}
          </div>
        )}
      </div>
      {!viewer && (
        <button
          type="button"
          aria-pressed={saved}
          aria-label={`${saved ? "Remove" : "Add"} ${v.Name} ${saved ? "from" : "to"} shortlist`}
          title={saved ? "Remove from shortlist" : "Add to shortlist"}
          disabled={busy}
          onClick={async () => { setBusy(true); await onShortlist(v); setBusy(false); }}
          className="flat relative z-10 order-3 -my-2 inline-flex min-h-9 min-w-9 items-center justify-center gap-2 justify-self-end rounded-[8px] text-[13px] text-[#39475C] transition-colors duration-150 hover:bg-[#E1E9F7] disabled:opacity-50 md:order-none md:justify-self-center"
        >
          <Bookmark className={`h-[18px] w-[18px] text-[#2456A2] ${saved ? "fill-current" : ""}`} strokeWidth={1.5} />
          <span aria-hidden="true" className="md:hidden">{saved ? "Shortlisted" : "Shortlist"}</span>
        </button>
      )}
      <ChevronRight aria-hidden="true" className="col-start-[-2] hidden h-4 w-4 text-[#546174] md:block" strokeWidth={1.5} />
    </li>
  );
}

/** Leads to another section of the page. */
export function LinkButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return <button type="button" onClick={onClick} className={BTN_SECONDARY}>{children}</button>;
}
