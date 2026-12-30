"use client";

import { Fragment, useState } from "react";
import { X } from "lucide-react";
import { BTN_QUIET, CARD_CLS, Field, INPUT_CLS } from "@/components/ui/Controls";
import type { Match, Vendor } from "../useDirectory";
import { type Control, Empty, type Item, keyOf, LinkButton, type MatchOf, MatchSummary, MAX_COMPARE, OutcomeText, regionsOf, scopesOf, serviceOf, titleOf } from "./shared";

/** Chooses who to compare, without going back to the list. */
export function AddToComparison({ vendors, selected, onAdd }: { vendors: Vendor[]; selected: string[]; onAdd: (key: string) => void }) {
  const full = selected.length >= MAX_COMPARE;
  const group = (label: string, list: Vendor[]) => {
    const options = list.flatMap(scopesOf).filter((v) => !selected.includes(keyOf(v)));
    return options.length > 0 && (
      <optgroup label={label}>
        {options.map((v) => <option key={keyOf(v)} value={keyOf(v)}>{titleOf(v)}</option>)}
      </optgroup>
    );
  };
  return (
    <Field label="Add a vendor to compare" className="w-full sm:w-[280px]">
      <select value="" disabled={full} onChange={(e) => onAdd(e.target.value)} className={INPUT_CLS}>
        <option value="">{full ? `${MAX_COMPARE} is the most you can compare` : "Choose a vendor"}</option>
        {group("On your shortlist", vendors.filter((v) => v.Collection))}
        {group("All other vendors", vendors.filter((v) => !v.Collection))}
      </select>
    </Field>
  );
}

export function CompareVendors({
  items,
  matchOf,
  controls,
  optional,
  onOpen,
  onRemove,
  onFind,
}: {
  items: Item[];
  matchOf: MatchOf;
  controls: Control[];
  optional: Set<string>;
  onOpen: (v: Item) => void;
  onRemove: (key: string) => void;
  onFind: () => void;
}) {
  const [onlyDifferent, setOnlyDifferent] = useState(true);
  if (items.length < 2) {
    return (
      <Empty
        title={items.length ? `${titleOf(items[0])} is ready to compare` : "Choose two to four vendors"}
        text={items.length ? "Add at least one more vendor above to see them side by side" : "Pick them above, or tick Compare next to vendors in the list"}
      >
        <LinkButton onClick={onFind}>Find vendors</LinkButton>
      </Empty>
    );
  }
  const facts: [string, (v: Item, m?: Match) => string][] = [
    ["Type of service", (v) => serviceOf(v) || "Not given"],
    ["Country", (v) => v.Details.country || "Not given"],
    ["Company size", (v) => (v.Details.size_band ? `${v.Details.size_band} people` : "Not given")],
    ["Hosts data in", (v) => regionsOf(v) || "Not given"],
    ["Proof checked", (_, m) => (m?.Required ? `${m.Coverage}% of controls` : "Not shared")],
  ];
  const rows = controls.filter((c) => items.some((v) => matchOf(v)?.Results[c.code]));
  // A vendor that keeps its results private has nothing to differ on.
  const shared = items.flatMap((v) => matchOf(v) || []);
  const different = rows.filter((c) => new Set(shared.map((m) => m.Results[c.code])).size > 1);
  const visible = onlyDifferent && shared.length > 1 ? different : rows;
  const side = "sticky left-0 z-10 whitespace-normal! bg-[var(--bg-canvas)] px-4 text-left align-top font-normal! sm:px-5";
  const band = (title: React.ReactNode) => (
    <tr className="border-b border-[#172235]/8 bg-[#DFE8F6]/40 hover:bg-[#DFE8F6]/40!">
      <th scope="rowgroup" colSpan={items.length + 1} className="whitespace-normal! px-4 py-2.5 text-left font-normal! sm:px-5">
        <span className="sticky left-5 inline-flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">{title}</span>
      </th>
    </tr>
  );
  return (
    <div className={`${CARD_CLS} overflow-x-auto`}>
      <table className="w-full table-fixed border-collapse text-[13px]" style={{ minWidth: 180 + items.length * 190 }}>
        <colgroup>
          <col className="w-[150px] lg:w-[180px] xl:w-[280px]" />
          {items.map((v) => <col key={keyOf(v)} />)}
        </colgroup>
        <thead>
          <tr className="border-b border-[#172235]/8 bg-[var(--bg-canvas)] align-top">
            <th scope="col" className={`${side} py-4 align-bottom! text-[#546174]`}>Required controls met</th>
            {items.map((v) => (
              <th key={keyOf(v)} scope="col" className="whitespace-normal! px-4 py-4 text-left font-normal!">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[15px] font-medium leading-5 text-[#172235]">{titleOf(v)}</span>
                  <button type="button" aria-label={`Remove ${titleOf(v)} from comparison`} title="Remove" onClick={() => onRemove(keyOf(v))} className="flat -mr-1 -mt-1 grid h-7 min-h-7! w-7 shrink-0 place-items-center rounded-[8px] text-[#546174] hover:bg-[#E1E9F7]">
                    <X className="h-4 w-4" strokeWidth={1.5} />
                  </button>
                </div>
                <button type="button" aria-label={`Open ${titleOf(v)}`} onClick={() => onOpen(v)} className={`${BTN_QUIET} -ml-2.5`}>Details and questions</button>
                <div className="mt-2">
                  {matchOf(v) ? <MatchSummary match={matchOf(v)!} /> : <span className="text-[#546174]">Results are private</span>}
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {band(<span className="font-medium text-[#172235]">The company</span>)}
          {facts.map(([name, value]) => (
            <tr key={name} className="border-b border-[#172235]/8 hover:bg-transparent!">
              <th scope="row" className={`${side} py-2.5 text-[#546174]`}>{name}</th>
              {items.map((v) => <td key={keyOf(v)} className="px-4 py-2.5 tabular-nums text-[#172235]">{value(v, matchOf(v))}</td>)}
            </tr>
          ))}
        </tbody>
        <tbody>
          {band(
            <>
              <span className="font-medium text-[#172235]">Security controls</span>
              {shared.length > 1 && (
                <label className="inline-flex cursor-pointer items-center gap-2 text-[#39475C]">
                  <input type="checkbox" checked={onlyDifferent} onChange={(e) => setOnlyDifferent(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
                  Only show the {different.length} of {rows.length} that differ
                </label>
              )}
            </>,
          )}
          {visible.map((c, i) => (
            <Fragment key={c.code}>
              {c.domain_name !== visible[i - 1]?.domain_name && (
                <tr data-group className="hover:bg-transparent!">
                  <th scope="rowgroup" colSpan={items.length + 1} className="whitespace-normal! px-4 pb-1 pt-4 text-left text-[12px] font-normal! text-[#546174] sm:px-5">
                    <span className="sticky left-5">{c.domain_name}</span>
                  </th>
                </tr>
              )}
              <tr className="border-b border-[#172235]/8 last:border-b-0 hover:bg-transparent!">
                <th scope="row" className={`${side} py-2.5 text-[#172235]`}>
                  {c.title}
                  {optional.has(c.code) && <span className="text-[#546174]"> · optional</span>}
                </th>
                {items.map((v) => <td key={keyOf(v)} className="px-4 py-2.5"><OutcomeText status={matchOf(v)?.Results[c.code]} /></td>)}
              </tr>
            </Fragment>
          ))}
          {visible.length === 0 && (
            <tr>
              <td colSpan={items.length + 1} className="px-5 py-6 text-[#546174]">
                {rows.length ? "These vendors have the same result on every control" : "These vendors have not shared their results"}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
