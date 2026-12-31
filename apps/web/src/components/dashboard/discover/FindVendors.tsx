"use client";

import { useRef, useState } from "react";
import { ChevronDown, Search, SlidersHorizontal } from "lucide-react";
import { BTN_PRIMARY, BTN_QUIET, BTN_SECONDARY, INPUT_CLS } from "@/components/ui/Controls";
import type { Vendor } from "../useDirectory";
import { type Control, Empty, type Item, isMet, LinkButton, plural, type Policy, PolicyField, type RowActions, scopesOf, serviceOf, VendorList } from "./shared";

const PAGE_SIZE = 20;
const SHOWN_OPTIONS = 5;
const CERTIFICATES = { "B.1": "ISO 27001", "B.2": "SOC 2", "B.3": "Cyber Essentials" };

type Filters = {
  met: string;
  proof: string;
  control: string;
  service: string[];
  certificate: string[];
  country: string[];
  industry: string[];
  size: string[];
};
type ListFilter = "service" | "certificate" | "country" | "industry" | "size";
const NO_FILTERS: Filters = { met: "", proof: "", control: "", service: [], certificate: [], country: [], industry: [], size: [] };

export type FindState = { query: string; filters: Filters; sort: "match" | "name"; page: number };
export const NEW_SEARCH: FindState = { query: "", filters: NO_FILTERS, sort: "match", page: 0 };

const wordsOf = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);
const hasAll = (text: string, words: string[]) => words.every((w) => text.toLowerCase().includes(w));

/** What the search box finds. Whole companies, unless the words or the service point at a product. */
function search(vendors: Vendor[], words: string[], services: string[]): Item[] {
  return vendors.flatMap((v) => {
    const options = scopesOf(v).filter((x) => {
      const fields = x.product
        ? [x.product.name, x.product.description, x.product.category, ...x.product.regions]
        : [x.Details.description, x.Details.category, x.Details.regions];
      return (!services.length || services.includes(serviceOf(x)))
        && hasAll([v.Name, v.Domain, v.Industry, v.Details.country, ...fields].join(" "), words);
    });
    const company = options.find((x) => !x.product);
    if (company && hasAll(v.Name, words)) return [company];
    const named = options.filter((x) => x.product && hasAll(x.product.name, words));
    if (words.length && named.length) return named;
    return company ? [company] : options;
  });
}

export function FindVendors({
  vendors,
  controls,
  policies,
  policy,
  onPolicy,
  policyName,
  state,
  onState,
  updating,
  linkOnly,
  failed,
  ...actions
}: RowActions & {
  vendors: Vendor[];
  controls: Control[];
  policies: Policy[];
  policy: string;
  onPolicy: (id: string) => void;
  policyName: string;
  state: FindState;
  onState: (next: FindState) => void;
  updating: boolean;
  /** Only the vendor from a direct link is loaded. */
  linkOnly: boolean;
  failed: React.ReactNode;
}) {
  const { matchOf } = actions;
  const { query, filters, sort } = state;
  const [text, setText] = useState(query);
  const [open, setOpen] = useState(false);
  // Coming back to a search that uses one of the folded filters.
  const [moreOpen] = useState(() => !!(filters.proof || filters.control || filters.industry.length || filters.size.length));
  const results = useRef<HTMLDivElement>(null);
  const update = (patch: Partial<FindState>) => onState({ ...state, page: 0, ...patch });

  const words = wordsOf(query);
  const pass = (f: Filters) =>
    search(vendors, words, f.service).filter((v) => {
      const m = matchOf(v);
      return (!f.met || (m?.Score ?? -1) >= +f.met)
        && (!f.proof || (m?.Coverage ?? -1) >= +f.proof)
        && (!f.control || isMet(m?.Results[f.control]))
        && f.certificate.every((code) => isMet(m?.Results[code]))
        && (!f.country.length || f.country.includes(v.Details.country))
        && (!f.industry.length || f.industry.includes(v.Industry))
        && (!f.size.length || f.size.includes(v.Details.size_band));
    });
  const shown = pass(filters).sort((a, b) =>
    (sort === "match" && (matchOf(b)?.Score ?? -1) - (matchOf(a)?.Score ?? -1)) || a.Name.localeCompare(b.Name),
  );
  const lastPage = Math.max(0, Math.ceil(shown.length / PAGE_SIZE) - 1);
  const page = Math.min(state.page, lastPage);
  const active = Object.values(filters).flat().filter(Boolean).length;

  const toResults = () => results.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  const clearAll = () => { setText(""); onState({ ...NEW_SEARCH, sort }); };
  const setFilter = (patch: Partial<Filters>) => update({ filters: { ...filters, ...patch } });

  // The most common values first. The order comes from the whole directory, so it holds still while filtering.
  const values = (of: (v: Vendor) => string[]) => {
    const seen = new Map<string, number>();
    for (const v of vendors) for (const value of new Set(of(v))) if (value) seen.set(value, (seen.get(value) || 0) + 1);
    return Object.fromEntries([...seen].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([value]) => [value, value]));
  };
  const many = (label: string, name: ListFilter, options: Record<string, string>) => (
    <Options
      label={label}
      options={options}
      chosen={filters[name]}
      count={(value) => pass({ ...filters, [name]: name === "certificate" ? [...new Set([...filters.certificate, value])] : [value] }).length}
      onToggle={(value) => setFilter({ [name]: filters[name].includes(value) ? filters[name].filter((v) => v !== value) : [...filters[name], value] })}
    />
  );
  const one = (label: string, name: "met" | "proof", options: Record<string, string>) => (
    <Options single label={label} options={options} chosen={[filters[name]]} count={(value) => pass({ ...filters, [name]: value }).length} onToggle={(value) => setFilter({ [name]: value })} />
  );

  return (
    <div className="space-y-6">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          update({ query: text.trim() });
          // On a phone the results start below the search.
          if ((results.current?.getBoundingClientRect().top ?? 0) > innerHeight * 0.7) toResults();
        }}
        className="directory-title gap-8! overflow-visible!"
      >
        <div className="min-w-0 flex-1 py-3">
          <h2 className="text-[20px] font-medium leading-7 tracking-[-0.01em] text-[#172235]">What do you need a vendor for?</h2>
          <div className="mt-4 grid items-end gap-3 md:grid-cols-[minmax(0,1fr)_minmax(270px,310px)_auto]">
            <label className="grid min-w-0 gap-1.5 text-[13px] font-medium text-[#172235]">
              Company, product or service
              <span className="relative">
                <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#546174]" strokeWidth={1.5} />
                <input
                  type="search"
                  value={text}
                  placeholder="Payroll, backup, Northwind"
                  // Emptying the box shows everything again; anything else waits for Search.
                  onChange={(e) => { setText(e.target.value); if (!e.target.value && query) update({ query: "" }); }}
                  className={`w-full pl-9 ${INPUT_CLS}`}
                />
              </span>
            </label>
            <PolicyField policies={policies} value={policy} onChange={(id) => { onPolicy(id); update({}); }} />
            <button type="submit" className={`${BTN_PRIMARY} px-6`}>Search</button>
          </div>
          <p className="text-[13px] text-[#546174]">You can also type a country, an industry, a website or a hosting region</p>
        </div>
        <i aria-hidden="true" className="etch step-02 max-xl:hidden!" />
      </form>

      {failed || (vendors.length === 0 ? (
        !linkOnly && <Empty title="No vendors listed yet" text="Vendors appear here when they publish their profile" />
      ) : (
        <div className="grid items-start gap-x-8 gap-y-4 xl:grid-cols-[216px_minmax(0,1fr)]">
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`${BTN_SECONDARY} justify-self-start xl:hidden`}>
            <SlidersHorizontal className="h-4 w-4" strokeWidth={1.5} />
            {active ? `Filters (${active})` : "Filters"}
          </button>
          <section aria-label="Filters" className={`text-[13px] sm:max-xl:grid-cols-2 sm:max-xl:gap-x-8 xl:block ${open ? "grid" : "hidden"}`}>
            <div className="flex min-h-9 items-center justify-between sm:max-xl:col-span-2">
              <h3 className="text-[14px] font-medium tracking-normal! text-[#172235]">Narrow the list</h3>
              {active > 0 && <button type="button" onClick={() => setFilter(NO_FILTERS)} className={`${BTN_QUIET} -mr-2.5`}>Clear filters</button>}
            </div>
            {one("Required controls met", "met", { "": "Any", 75: "75% or more", 90: "90% or more", 100: "All of them" })}
            {many("Type of service", "service", values((v) => scopesOf(v).map(serviceOf)))}
            {many("Certificate", "certificate", CERTIFICATES)}
            {many("Country", "country", values((v) => [v.Details.country]))}
            <details open={moreOpen} className="group border-t border-[#172235]/8 sm:max-xl:col-span-2">
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 font-medium text-[#2456A2] [&::-webkit-details-marker]:hidden">
                More filters
                <ChevronDown aria-hidden="true" className="h-4 w-4 transition-transform duration-150 group-open:rotate-180" strokeWidth={1.5} />
              </summary>
              <div className="sm:max-xl:grid sm:max-xl:grid-cols-2 sm:max-xl:gap-x-8">
                {many("Industry", "industry", values((v) => [v.Industry]))}
                {many("Company size", "size", values((v) => [v.Details.size_band]))}
                {one("Proof checked", "proof", { "": "Any", 50: "50% or more", 90: "90% or more" })}
                <label className="grid content-start gap-2 border-t border-[#172235]/8 py-4 font-medium text-[#172235]">
                  Meets a specific control
                  <select value={filters.control} onChange={(e) => setFilter({ control: e.target.value })} className={`w-full ${INPUT_CLS}`}>
                    <option value="">Any</option>
                    {controls.map((c) => <option key={c.code} value={c.code}>{c.title}</option>)}
                  </select>
                </label>
              </div>
            </details>
          </section>

          <div ref={results} aria-busy={updating} className={`min-w-0 scroll-mt-4 space-y-3 transition-opacity duration-150 ${updating ? "opacity-60" : ""}`}>
            <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[13px] text-[#546174]">
              <p role="status">
                <span className="text-[14px] font-medium text-[#172235]">{plural(shown.length, "vendor")}{query && ` for “${query}”`}</span>
                {" "}checked against {policyName}
              </p>
              <label className="flex items-center gap-2">
                Sort by
                <select value={sort} onChange={(e) => update({ sort: e.target.value as FindState["sort"] })} className={INPUT_CLS}>
                  <option value="match">Best match</option>
                  <option value="name">Name</option>
                </select>
              </label>
            </div>
            {shown.length ? (
              <VendorList groups={[{ items: shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE) }]} {...actions} />
            ) : (
              <Empty
                title={query ? `No vendor matches “${query}”${active ? " with these filters" : ""}` : "No vendor fits these filters"}
                text={!actions.viewer && "Looking for a company that is not listed? Invite it with Add vendor at the top of the page."}
              >
                {query !== "" && active > 0 && <LinkButton onClick={() => setFilter(NO_FILTERS)}>Clear filters</LinkButton>}
                <LinkButton onClick={clearAll}>Show all vendors</LinkButton>
              </Empty>
            )}
            {lastPage > 0 && (
              <div className="flex items-center justify-between gap-3 text-[13px] tabular-nums text-[#546174]">
                <button type="button" disabled={page === 0} onClick={() => { update({ page: page - 1 }); toResults(); }} className={BTN_SECONDARY}>Previous</button>
                Page {page + 1} of {lastPage + 1}
                <button type="button" disabled={page === lastPage} onClick={() => { update({ page: page + 1 }); toResults(); }} className={BTN_SECONDARY}>Next</button>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/** One group of filters, with how many vendors each choice would leave. */
function Options({
  label,
  options,
  chosen,
  single = false,
  count,
  onToggle,
}: {
  label: string;
  options: Record<string, string>;
  chosen: string[];
  single?: boolean;
  count: (value: string) => number;
  onToggle: (value: string) => void;
}) {
  const [all, setAll] = useState(false);
  // "Any" reads first, although objects list number-like keys before others.
  const entries = Object.entries(options)
    .map(([value, text]) => ({ value, text, n: count(value), on: chosen.includes(value) }))
    .filter((o) => single || o.n > 0 || o.on)
    .sort((a, b) => Number(b.value === "") - Number(a.value === ""));
  if (!entries.length) return null;
  const visible = all ? entries : entries.filter((o, i) => i < SHOWN_OPTIONS || o.on);
  return (
    <fieldset className="min-w-0 border-t border-[#172235]/8 py-4">
      <legend className="float-left mb-1.5 w-full font-medium text-[#172235]">{label}</legend>
      <div className="clear-both">
        {visible.map(({ value, text, n, on }) => (
          <label key={value} className={`flex min-h-7 items-center gap-2.5 py-1 leading-5 ${n || on ? "cursor-pointer text-[#39475C] hover:text-[#172235]" : "text-[#546174] opacity-60"}`}>
            <input type={single ? "radio" : "checkbox"} name={single ? label : undefined} checked={on} disabled={!n && !on} onChange={() => onToggle(value)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" />
            <span className="min-w-0 flex-1 break-words">{text}</span>
            <span className="tabular-nums text-[#546174]">{n}</span>
          </label>
        ))}
        {entries.length > SHOWN_OPTIONS && (all || visible.length < entries.length) && (
          <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="flat mt-1 min-h-0! py-1 font-medium text-[#2456A2] hover:underline">
            {all ? "Show fewer" : `Show ${entries.length - visible.length} more`}
          </button>
        )}
      </div>
    </fieldset>
  );
}
