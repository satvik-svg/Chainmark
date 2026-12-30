"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Bookmark, ChevronDown, SlidersHorizontal, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { BTN_PRIMARY, BTN_QUIET, BTN_SECONDARY, CARD_CLS, Field, INPUT_CLS, LoadError, PageHeader, SearchInput, Segmented, Steps } from "@/components/ui/Controls";
import { InfoTip } from "@/components/ui/InfoTip";
import { DirectorySkeleton } from "@/components/ui/Skeleton";
import { useDirectory, type DirectoryData, type Enquiry, type Match, type Product, type Vendor } from "./useDirectory";

type Control = { id: string; code: string; title: string; domain_name: string };
type Policy = { id: string; name: string; rules: { control_id: string; is_required: boolean }[] };
type Reference = { policies: Policy[]; controls: Control[] };
/** A vendor as a whole, or one of its products. Each has its own match. */
type Item = Vendor & { product?: Product };
type Save = (action: "shortlist" | "enquire" | "connect", body: object) => Promise<void>;

const TABS = [
  { key: "Directory", label: "All vendors" },
  { key: "Recommended", label: "Full match" },
  { key: "Shortlist", label: "Shortlist" },
  { key: "Compare", label: "Compare" },
  { key: "Enquiries", label: "Enquiries" },
] as const;
type Tab = (typeof TABS)[number]["key"];

const PAGE_SIZE = 20;
const MAX_COMPARE = 4;
const DEFAULT_COLLECTION = "Favourites";
const CERTIFICATES = { "B.1": "ISO 27001", "B.2": "SOC 2", "B.3": "Cyber Essentials" };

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
const outcome = (status?: string) => (status && OUTCOMES[status]) || NOT_SHARED;
const isMet = (status?: string) => status === "Verified" || status === "Self-declared";

const keyOf = (v: Item) => v.product?.id || v.ID;
const scopesOf = (v: Vendor): Item[] => [v, ...v.Products.map((product) => ({ ...v, product }))];
const modeOf = (v: Item) => (v.product ? v.product.mode || "" : v.Mode);
const titleOf = (v: Item) => (v.product ? `${v.Name} · ${v.product.name}` : v.Name);
const regionsOf = (v: Item) => (v.product ? v.product.regions.join(", ") : v.Details.regions);
const percent = (m?: Match) => (m?.Required ? `${m.Score}%` : "—");
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

function enquiryStatus(e: Enquiry): { label: string; dot: string } {
  if (e.status === "pending") return { label: "Waiting for reply", dot: "bg-[var(--warning)]" };
  if (e.status === "accepted") return { label: e.kind === "access" ? "Results shared" : "Accepted", dot: "bg-[var(--positive)]" };
  return { label: e.status === "blocked" ? "Blocked by the vendor" : "Declined", dot: "bg-[var(--negative)]" };
}

function friendlyError(action: string, e: any): string {
  // The directory answers 409 both for a repeated request and for a vendor that is gone.
  if (e?.status === 409 && action !== "connect") {
    return action === "enquire" ? "You already have a request waiting with this vendor" : "This vendor is no longer listed";
  }
  return e?.message || "That did not work. Please try again.";
}

export function DiscoverVendors({
  org,
  activityTick = 0,
  targetTab,
  onNotify,
}: {
  org: { id: string; name: string; role: string };
  activityTick?: number;
  targetTab?: { tab: string; nonce: number } | null;
  onNotify: (s: string) => void;
}) {
  const viewer = org.role === "viewer";
  const [tab, setTab] = useState<Tab>("Directory");
  const [policy, setPolicy] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Record<string, string>>({});
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  // A vendor can share a link to a listing that is not in the directory.
  const [direct, setDirect] = useState(() => new URLSearchParams(location.search).get("listing") || "");
  const [sheet, setSheet] = useState<{ vendorId: string; productId: string; ask: "" | "contact" | "access" } | null>(null);
  const [reference, setReference] = useState<Reference>();
  const [referenceError, setReferenceError] = useState("");
  const { data, shownPolicy, updating, error, reload } = useDirectory({ orgId: org.id, workspace: "buyer", policy, direct, activityTick });

  async function loadReference() {
    try {
      const [p, f] = await Promise.all([apiFetch("/api/v1/policies"), apiFetch("/api/v1/framework/active")]);
      setReference({ policies: p.policies || [], controls: f.controls || [] });
      setReferenceError("");
    } catch (e: any) {
      setReferenceError(e?.message || "Policies could not be loaded");
    }
  }
  useEffect(() => { loadReference(); }, []);

  useEffect(() => {
    if (TABS.some((t) => t.key === targetTab?.tab)) {
      setTab(targetTab!.tab as Tab);
      setPage(0);
    }
  }, [targetTab?.nonce]);

  // Someone who followed a vendor's link wants to see that vendor.
  const linked = useRef(false);
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!direct || linked.current || !data?.vendors?.length || !reference) return;
    linked.current = true;
    openVendor(data.vendors[0]);
  }, [data, direct, reference]);

  function showTab(next: Tab) {
    setTab(next);
    setPage(0);
    // From far down a list, the new tab would otherwise open below its start.
    if ((tabs.current?.getBoundingClientRect().top ?? 0) < 0) tabs.current?.scrollIntoView({ block: "start" });
  }

  function openVendor(v: Item, ask: "" | "contact" | "access" = "") {
    setSheet({ vendorId: v.ID, productId: v.product?.id || "", ask });
    if (!viewer) apiFetch("/api/v1/directory/view", { method: "POST", body: JSON.stringify({ id: v.ID }) }).catch(() => {});
  }

  const save: Save = async (action, body) => {
    try {
      await apiFetch(action === "connect" ? "/api/v1/vendors/invite" : `/api/v1/directory/${action}`, {
        method: "POST",
        body: JSON.stringify(body),
      });
    } catch (e: any) {
      throw new Error(friendlyError(action, e));
    }
    await reload();
  };

  if (!data || !reference) {
    const failed = error || referenceError;
    return failed ? <LoadError message={failed} onRetry={() => { reload(); loadReference(); }} /> : <DirectorySkeleton />;
  }

  const vendors = data.vendors || [];
  const enquiries = data.enquiries.filter((e) => e.buyer_id === org.id);
  const matchOf = (v: Item) => data.matches?.[keyOf(v)];
  const fullMatch = (v: Item) => matchOf(v)?.Score === 100;
  const chosenPolicy = reference.policies.find((p) => p.id === shownPolicy);
  const policyName = chosenPolicy?.name || "Standard policy";
  const optional = new Set(
    reference.controls
      .filter((c) => chosenPolicy?.rules.some((r) => r.control_id === c.id && !r.is_required))
      .map((c) => c.code),
  );
  const titles = Object.fromEntries(reference.controls.map((c) => [c.code, c.title]));
  const compared = selected.flatMap((k) => vendors.flatMap(scopesOf).find((v) => keyOf(v) === k) || []);

  const needle = query.trim().toLowerCase();
  // Whole companies by default. Products show up when the search or category points at them.
  const found = vendors.flatMap((v) => {
    const d = v.Details;
    const options = scopesOf(v).filter(({ product: p }) => {
      const fields = p ? [p.name, p.description, p.category, ...p.regions] : [d.description, d.category, d.regions];
      return (!filter.Category || (p ? p.category : d.category) === filter.Category)
        && [v.Name, v.Domain, v.Industry, ...fields].join(" ").toLowerCase().includes(needle);
    });
    if (needle) {
      const exact = options.filter((x) => x.product?.name.toLowerCase() === needle);
      if (exact.length) return exact;
      const named = options.filter((x) => x.product?.name.toLowerCase().includes(needle));
      if (named.length) return named;
    }
    const company = options.find((x) => !x.product);
    return company ? [company] : options;
  });
  const inTab = (v: Item) => (tab !== "Shortlist" || !!v.Collection) && (tab !== "Recommended" || fullMatch(v));
  const shown = found
    .filter((v) => {
      const d = v.Details, m = matchOf(v);
      return inTab(v)
        && (!filter.Industry || v.Industry === filter.Industry)
        && (!filter.Country || d.country === filter.Country)
        && (!filter.Size || d.size_band === filter.Size)
        && (!filter.Certificate || isMet(m?.Results[filter.Certificate]))
        && (!filter.Control || isMet(m?.Results[filter.Control]))
        && (!filter.Match || (m?.Score ?? -1) >= +filter.Match)
        && (!filter.Evidence || (m?.Coverage ?? -1) >= +filter.Evidence)
        && (tab !== "Shortlist" || !filter.Collection || v.Collection === filter.Collection);
    })
    .sort((a, b) =>
      filter.Sort === "Name" ? a.Name.localeCompare(b.Name) : (matchOf(b)?.Score ?? -1) - (matchOf(a)?.Score ?? -1),
    );
  const lastPage = Math.max(0, Math.ceil(shown.length / PAGE_SIZE) - 1);
  const current = Math.min(page, lastPage);

  const activeFilters = Object.entries(filter).filter(([k, v]) => v && k !== "Sort" && (k !== "Collection" || tab === "Shortlist")).length;
  const setChoice = (name: string, value: string) => { setPage(0); setFilter({ ...filter, [name]: value }); };
  const clearSearch = () => { setQuery(""); setFilter({ Sort: filter.Sort || "" }); setPage(0); };
  const choices = (values: string[]) => Object.fromEntries([...new Set(values.filter(Boolean))].sort().map((v) => [v, v]));
  const filterField = (name: string, label: string, options: Record<string, string>) => (
    <Field label={label}>
      <select value={filter[name] || ""} onChange={(e) => setChoice(name, e.target.value)} className={INPUT_CLS}>
        <option value="">Any</option>
        {Object.entries(options).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </Field>
  );

  const toggleCompare = (key: string) =>
    setSelected((now) => (now.includes(key) ? now.filter((k) => k !== key) : now.length < MAX_COMPARE ? [...now, key] : now));
  const counts: Record<Tab, number> = {
    Directory: vendors.length,
    Recommended: vendors.filter(fullMatch).length,
    Shortlist: vendors.filter((v) => v.Collection).length,
    Compare: compared.length,
    Enquiries: enquiries.length,
  };
  const sheetVendor = sheet && vendors.find((v) => v.ID === sheet.vendorId);
  const listing = tab !== "Compare" && tab !== "Enquiries";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Discover vendors"
        description="Find a vendor, see how well it meets your security policy, and talk to it before you buy."
      />
      <Steps
        items={[
          ["Check the match", "The share of your required controls a vendor meets. Unanswered ones count against it."],
          ["Compare", "Tick two to four vendors to see them side by side."],
          ["Enquire or connect", "Ask a question first, or connect to add the vendor to your list."],
        ]}
      />

      <div ref={tabs} role="tablist" aria-label="Vendors" className="flex scroll-mt-4 gap-1 overflow-x-auto border-b border-[#172235]/8 pb-3">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => showTab(t.key)}
            className={`flat inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-[8px] px-3 text-[13px] font-medium transition-colors duration-150 ${
              tab === t.key ? "bg-[#E1E9F7] text-[#172235]" : "text-[#546174] hover:text-[#172235]"
            }`}
          >
            {t.label}
            <span className="font-normal tabular-nums text-[#546174]">{counts[t.key]}</span>
          </button>
        ))}
      </div>

      {direct && (
        <div className={`${CARD_CLS} flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[13px] text-[#39475C] sm:px-5`}>
          <span>{vendors.length ? "You opened a vendor’s direct link, so only that vendor is shown" : "This link does not lead to a vendor you can see"}</span>
          <button
            type="button"
            onClick={() => {
              const url = new URL(location.href);
              url.searchParams.delete("listing");
              history.replaceState(null, "", url.pathname + url.search);
              setDirect("");
            }}
            className={BTN_SECONDARY}
          >
            Show all vendors
          </button>
        </div>
      )}

      {tab !== "Enquiries" && (
        <div className="space-y-4">
          <div className={`grid items-end gap-3 ${listing ? "sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_220px_150px_auto]" : "sm:max-w-[280px]"}`}>
            {listing && (
              <SearchInput label="Search vendors or products" value={query} onChange={(v) => { setQuery(v); setPage(0); }} className="sm:col-span-2 lg:col-span-1" />
            )}
            <Field label="Check against">
              <span className="flex items-center gap-1.5">
                <select value={policy} onChange={(e) => { setPolicy(e.target.value); setPage(0); }} className={`min-w-0 flex-1 ${INPUT_CLS}`}>
                  <option value="">Standard policy</option>
                  {reference.policies.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <InfoTip align="right" text="Scores every listed supplier against the required controls and thresholds in this policy." />
              </span>
            </Field>
            {listing && (
              <>
                <Field label="Sort by">
                  <select value={filter.Sort || ""} onChange={(e) => setChoice("Sort", e.target.value)} className={INPUT_CLS}>
                    <option value="">Best match</option>
                    <option value="Name">Name</option>
                  </select>
                </Field>
                <button type="button" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)} className={`${BTN_SECONDARY} sm:justify-self-start`}>
                  <SlidersHorizontal className="h-4 w-4" strokeWidth={1.5} />
                  {activeFilters ? `Filters (${activeFilters})` : "Filters"}
                </button>
              </>
            )}
          </div>
          {listing && filtersOpen && (
            <div className={`${CARD_CLS} p-4 sm:p-5`}>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {filterField("Category", "Category", choices(vendors.flatMap((v) => [v.Details.category, ...v.Products.map((p) => p.category)])))}
                {filterField("Industry", "Industry", choices(vendors.map((v) => v.Industry)))}
                {filterField("Country", "Country", choices(vendors.map((v) => v.Details.country)))}
                {filterField("Size", "Company size", choices(vendors.map((v) => v.Details.size_band)))}
                {filterField("Certificate", "Has certificate", CERTIFICATES)}
                {filterField("Control", "Meets control", Object.fromEntries(reference.controls.map((c) => [c.code, `${c.code} ${c.title}`])))}
                {filterField("Match", "Match", { 75: "75% or more", 90: "90% or more", 100: "100%" })}
                {vendors.some((v) => scopesOf(v).some((x) => (matchOf(x)?.Coverage || 0) > 0))
                  && filterField("Evidence", "Proof checked", { 50: "50% or more", 90: "90% or more", 100: "100%" })}
                {tab === "Shortlist" && filterField("Collection", "Shortlist folder", choices(vendors.map((v) => v.Collection)))}
              </div>
              {activeFilters > 0 && (
                <button type="button" onClick={() => setFilter({ Sort: filter.Sort || "" })} className={`mt-3 -ml-2.5 ${BTN_QUIET}`}>Clear filters</button>
              )}
            </div>
          )}
        </div>
      )}

      {error && tab !== "Enquiries" && <LoadError message={error} onRetry={reload} />}

      <div aria-busy={updating} className={`space-y-4 transition-opacity duration-150 ${updating ? "opacity-60" : ""}`}>
        {listing && !error && (
          shown.length ? (
            <>
              <p className="text-[13px] text-[#546174]">
                {shown.length > PAGE_SIZE
                  ? `${current * PAGE_SIZE + 1} to ${Math.min(shown.length, (current + 1) * PAGE_SIZE)} of ${shown.length} vendors`
                  : plural(shown.length, "vendor")}
              </p>
              <div className={`${CARD_CLS} overflow-hidden`}>
                <div aria-hidden="true" className={`hidden border-b border-[#172235]/8 px-5 py-3 text-[12px] text-[#546174] md:grid ${ROW_GRID}`}>
                  <span />
                  <span>Vendor</span>
                  <span className="truncate">Match with {policyName}</span>
                  <span />
                </div>
                <ul className="divide-y divide-[#172235]/8">
                  {shown.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map((v) => (
                    <VendorRow
                      key={keyOf(v)}
                      vendor={v}
                      match={matchOf(v)}
                      accessPending={enquiries.some((e) => e.supplier_id === v.ID && e.kind === "access" && e.status === "pending")}
                      viewer={viewer}
                      compared={selected.includes(keyOf(v))}
                      compareFull={selected.length >= MAX_COMPARE}
                      onCompare={() => toggleCompare(keyOf(v))}
                      onOpen={(ask) => openVendor(v, ask)}
                      onShortlist={async () => {
                        try {
                          await save("shortlist", v.Collection ? { id: v.ID } : { id: v.ID, collection: DEFAULT_COLLECTION });
                          onNotify(v.Collection ? "Removed from your shortlist" : "Added to your shortlist");
                        } catch (e: any) {
                          onNotify(e.message);
                        }
                      }}
                    />
                  ))}
                </ul>
              </div>
              {lastPage > 0 && (
                <div className="flex items-center justify-between">
                  <button type="button" disabled={current === 0} onClick={() => setPage(current - 1)} className={BTN_SECONDARY}>Previous</button>
                  <button type="button" disabled={current === lastPage} onClick={() => setPage(current + 1)} className={BTN_SECONDARY}>Next</button>
                </div>
              )}
            </>
          ) : vendors.length === 0 ? (
            !direct && (
              <div className="nothing">
                <i aria-hidden="true" className="etch tug" />
                <h2 className="text-[16px] font-medium">No vendors listed yet</h2>
                <p className="mt-1 text-[13px] text-[#546174]">Vendors appear here when they publish a listing</p>
              </div>
            )
          ) : (
            <Empty
              text={
                activeFilters || needle
                  ? "No vendor matches your search and filters"
                  : tab === "Shortlist"
                    ? "Your shortlist is empty. Use the bookmark next to a vendor to keep it here."
                    : `No vendor meets every required control of ${policyName}`
              }
              action={activeFilters || needle ? "Clear search and filters" : "Show all vendors"}
              onAction={activeFilters || needle ? clearSearch : () => showTab("Directory")}
            />
          )
        )}

        {tab === "Compare" && !error && (
          compared.length < 2 ? (
            <Empty
              text={compared.length ? "Tick one more vendor to compare" : "Tick two to four vendors in the list, then come back here"}
              action="Choose vendors"
              onAction={() => showTab("Directory")}
            />
          ) : (
            <CompareTable items={compared} matchOf={matchOf} controls={reference.controls} optional={optional} onOpen={openVendor} onRemove={toggleCompare} />
          )
        )}

        {tab === "Enquiries" && (
          enquiries.length ? (
            <EnquiryList
              enquiries={enquiries}
              canOpen={(id) => vendors.some((v) => v.ID === id)}
              onOpen={(id) => openVendor(vendors.find((v) => v.ID === id)!)}
            />
          ) : (
            <Empty text="You have not contacted a vendor yet. Their replies will show here." action="Find a vendor" onAction={() => showTab("Directory")} />
          )
        )}
      </div>

      {listing && compared.length > 0 && (
        <div className="sticky bottom-4 z-20">
          <div role="region" aria-label="Vendors to compare" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-[12px] border border-[#172235]/12 bg-[#FFFFFF] px-4 py-3 text-[13px]">
            <span className="min-w-0 flex-1 basis-[200px] text-[#39475C]">
              <span className="font-medium text-[#172235]">{compared.length} of {MAX_COMPARE} chosen</span>
              <span className="block truncate">{compared.map(titleOf).join(", ")}</span>
            </span>
            <span className="flex gap-1.5">
              <button type="button" onClick={() => setSelected([])} className={BTN_QUIET}>Clear</button>
              <button type="button" disabled={compared.length < 2} onClick={() => showTab("Compare")} className={BTN_PRIMARY}>
                {compared.length < 2 ? "Tick one more" : "Compare"}
              </button>
            </span>
          </div>
        </div>
      )}

      {sheet && sheetVendor && (
        <VendorSheet
          key={sheet.vendorId}
          vendor={sheetVendor}
          startProduct={sheet.productId}
          ask={sheet.ask}
          data={data}
          enquiries={enquiries.filter((e) => e.supplier_id === sheet.vendorId)}
          titles={titles}
          optional={optional}
          policyId={shownPolicy}
          policyName={policyName}
          collections={Object.keys(choices(vendors.map((v) => v.Collection)))}
          viewer={viewer}
          selected={selected}
          onCompare={toggleCompare}
          save={save}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  );
}

const ROW_GRID = "grid-cols-[20px_minmax(0,1fr)] md:grid-cols-[20px_minmax(0,1fr)_240px_132px] gap-x-4";

function VendorRow({
  vendor: v,
  match,
  accessPending,
  viewer,
  compared,
  compareFull,
  onCompare,
  onOpen,
  onShortlist,
}: {
  vendor: Item;
  match?: Match;
  accessPending: boolean;
  viewer: boolean;
  compared: boolean;
  compareFull: boolean;
  onCompare: () => void;
  onOpen: (ask?: "contact" | "access") => void;
  onShortlist: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const d = v.Details, p = v.product;
  const facts = [p ? p.category : d.category, d.country, d.size_band && `${d.size_band} people`, !p && v.Products.length > 0 && plural(v.Products.length, "product")];
  return (
    <li className={`relative grid items-center gap-y-3 px-4 py-4 transition-colors duration-150 sm:px-5 ${ROW_GRID} ${compared ? "bg-[var(--accent)]/8" : "hover:bg-[#DFE8F6]/40"}`}>
      <label className="relative z-10 -m-2 grid h-9 w-9 cursor-pointer place-items-center self-start md:self-center">
        <input
          type="checkbox"
          aria-label={`Compare ${titleOf(v)}`}
          title={!compared && compareFull ? `You can compare up to ${MAX_COMPARE} vendors` : "Compare"}
          checked={compared}
          disabled={!compared && compareFull}
          onChange={onCompare}
          className="h-4 w-4 accent-[var(--accent)]"
        />
      </label>
      <div className="min-w-0">
        {/* The name's hit area covers the whole row. */}
        <button type="button" onClick={() => onOpen()} className="flat min-h-0! text-left text-[15px] font-medium leading-5 text-[#172235] after:absolute after:inset-0">
          {titleOf(v)}
        </button>
        <p className="mt-0.5 text-[13px] leading-5 text-[#546174]">
          {facts.filter(Boolean).join(" · ")}
          <ConnectionText mode={modeOf(v)} lead=" · " />
          {v.Collection && v.Collection !== DEFAULT_COLLECTION && ` · In ${v.Collection}`}
        </p>
        {(p?.description || d.description) && <p className="mt-0.5 line-clamp-1 text-[13px] leading-5 text-[#39475C]">{p?.description || d.description}</p>}
      </div>
      <div className="col-start-2 md:col-start-auto">
        {match ? (
          <MatchSummary match={match} />
        ) : (
          <div className="text-[13px] text-[#546174]">
            Results are private
            {!viewer && (
              accessPending ? (
                <span className="block text-[#39475C]">Access requested</span>
              ) : (
                <button type="button" onClick={() => onOpen("access")} className="flat relative z-10 block min-h-0! font-medium text-[#2456A2] hover:underline">Ask to see them</button>
              )
            )}
          </div>
        )}
      </div>
      {!viewer && (
        <div className="relative z-10 col-start-2 flex items-center gap-1.5 md:col-start-auto md:justify-end">
          <button
            type="button"
            aria-pressed={!!v.Collection}
            aria-label={`${v.Collection ? "Remove" : "Add"} ${v.Name} ${v.Collection ? "from" : "to"} shortlist`}
            title={v.Collection ? "Remove from shortlist" : "Add to shortlist"}
            disabled={busy}
            onClick={async () => { setBusy(true); await onShortlist(); setBusy(false); }}
            className="flat -ml-2.5 grid h-9 w-9 place-items-center rounded-[8px] text-[#2456A2] md:ml-0 transition-colors duration-150 hover:bg-[#E1E9F7] disabled:opacity-50"
          >
            <Bookmark className={`h-4 w-4 ${v.Collection ? "fill-current" : ""}`} strokeWidth={1.5} />
          </button>
          <button type="button" aria-label={`Enquire with ${v.Name}`} onClick={() => onOpen("contact")} className={BTN_SECONDARY}>Enquire</button>
        </div>
      )}
    </li>
  );
}

function ConnectionText({ mode, lead = "" }: { mode: string; lead?: string }) {
  if (mode === "network_connected") return <>{lead}<span className="text-[#15604D]">Connected</span></>;
  if (mode === "network_invited") return <>{lead}Invitation sent</>;
  return null;
}

/** The share of required controls met, not met and not answered, on one bar. */
function MatchSummary({ match: m, large = false }: { match: Match; large?: boolean }) {
  if (!m.Required) return <p className="text-[13px] text-[#546174]">No required control applies</p>;
  const met = m.Required - m.Failed - m.Unknown;
  const rest = [m.Failed && `${m.Failed} not met`, m.Unknown && `${m.Unknown} not answered`].filter(Boolean).join(" · ");
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className={`font-medium tabular-nums text-[#172235] ${large ? "text-[28px] leading-8" : "text-[15px] leading-5"}`}>{percent(m)}</span>
        <span className="text-[12px] tabular-nums text-[#546174]">{large ? `${met} of ${m.Required} required controls met` : rest || "Every required control met"}</span>
      </div>
      <div aria-hidden="true" className={`mt-1.5 flex gap-0.5 overflow-hidden rounded-[3px] ${large ? "h-2" : "h-1.5"}`}>
        {[
          [met, "bg-[var(--accent)]"],
          [m.Failed, "bg-[var(--negative)]"],
          [m.Unknown, "bg-[var(--reply-none)]"],
        ].map(([n, color]) => (Number(n) > 0 ? <span key={color} className={color as string} style={{ flex: `${n} 0 0` }} /> : null))}
      </div>
      {large && (
        <p className="mt-2 text-[13px] text-[#546174]">
          {[rest, m.Coverage > 0 && `proof checked for ${m.Coverage}%`].filter(Boolean).join(" · ") || "Nothing needs attention"}
        </p>
      )}
    </div>
  );
}

function OutcomeText({ status }: { status?: string }) {
  const { label, dot } = outcome(status);
  return (
    <span className="inline-flex items-center gap-2 text-[13px] text-[#39475C]">
      <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

function Empty({ text, action, onAction }: { text: string; action: string; onAction: () => void }) {
  return (
    <div className={`${CARD_CLS} px-5 py-12 text-center text-[13px] text-[#546174]`}>
      <p>{text}</p>
      <button type="button" onClick={onAction} className={`mt-3 ${BTN_SECONDARY}`}>{action}</button>
    </div>
  );
}

function CompareTable({
  items,
  matchOf,
  controls,
  optional,
  onOpen,
  onRemove,
}: {
  items: Item[];
  matchOf: (v: Item) => Match | undefined;
  controls: Control[];
  optional: Set<string>;
  onOpen: (v: Item) => void;
  onRemove: (key: string) => void;
}) {
  const [onlyDifferent, setOnlyDifferent] = useState(true);
  const facts: [string, (v: Item, m?: Match) => string][] = [
    ["Required controls not met", (_, m) => (m ? String(m.Failed) : "Not shared")],
    ["Not answered", (_, m) => (m ? String(m.Unknown) : "Not shared")],
    ["Proof checked", (_, m) => (m?.Required ? `${m.Coverage}%` : "Not shared")],
    ["What it does", (v) => (v.product ? v.product.category : v.Details.category) || "Not given"],
    ["Country", (v) => v.Details.country || "Not given"],
    ["Company size", (v) => v.Details.size_band || "Not given"],
    ["Hosts data in", (v) => regionsOf(v) || "Not given"],
  ];
  const rows = controls.filter((c) => items.some((v) => matchOf(v)?.Results[c.code]));
  // A vendor that keeps its results private has nothing to differ on.
  const shared = items.flatMap((v) => matchOf(v) || []);
  const different = rows.filter((c) => new Set(shared.map((m) => m.Results[c.code])).size > 1);
  const visible = onlyDifferent && shared.length > 1 ? different : rows;
  const label = "sticky left-0 z-10 whitespace-normal! bg-[var(--bg-canvas)] px-4 py-2.5 text-left align-top font-normal! sm:px-5";
  return (
    <div className="space-y-4">
      <div className={`${CARD_CLS} overflow-x-auto`}>
        <table className="w-full table-fixed border-collapse text-[13px]" style={{ minWidth: 180 + items.length * 190 }}>
          <colgroup>
            <col className="w-[180px] lg:w-[300px]" />
            {items.map((v) => <col key={keyOf(v)} />)}
          </colgroup>
          <thead>
            <tr className="border-b border-[#172235]/8 bg-[var(--bg-canvas)] align-top">
              <th scope="col" className={label}><span className="text-[12px] text-[#546174]">{plural(items.length, "vendor")}</span></th>
              {items.map((v) => (
                <th key={keyOf(v)} scope="col" className="whitespace-normal! px-4 py-3 text-left font-normal!">
                  <div className="flex items-start justify-between gap-2">
                    <button type="button" onClick={() => onOpen(v)} className="flat min-h-0! text-left text-[14px] font-medium leading-5 text-[#172235] hover:underline">{titleOf(v)}</button>
                    <button type="button" aria-label={`Remove ${titleOf(v)} from comparison`} onClick={() => onRemove(keyOf(v))} className="flat -mr-1 -mt-1 grid h-7 w-7 shrink-0 place-items-center rounded-[8px] text-[#546174] hover:bg-[#E1E9F7]">
                      <X className="h-4 w-4" strokeWidth={1.5} />
                    </button>
                  </div>
                  <div className="mt-3">
                    {matchOf(v) ? <MatchSummary match={matchOf(v)!} /> : <span className="text-[#546174]">Results are private</span>}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {facts.map(([name, value]) => (
              <tr key={name} className="border-b border-[#172235]/8 hover:bg-transparent!">
                <th scope="row" className={`${label} text-[#546174]`}>{name}</th>
                {items.map((v) => <td key={keyOf(v)} className="px-4 py-2.5 tabular-nums text-[#172235]">{value(v, matchOf(v))}</td>)}
              </tr>
            ))}
          </tbody>
          <tbody>
            <tr className="border-b border-[#172235]/8 hover:bg-transparent!">
              <th scope="rowgroup" colSpan={items.length + 1} className="px-4 pb-3 pt-6 text-left font-normal! sm:px-5">
                <span className="sticky left-5 inline-flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="text-[14px] font-medium text-[#172235]">Security controls</span>
                  {shared.length > 1 && (
                    <label className="inline-flex items-center gap-2 text-[#39475C]">
                      <input type="checkbox" checked={onlyDifferent} onChange={(e) => setOnlyDifferent(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
                      Only show the {different.length} of {rows.length} that differ
                    </label>
                  )}
                </span>
              </th>
            </tr>
            {visible.map((c) => (
              <tr key={c.code} className="border-b border-[#172235]/8 last:border-b-0 hover:bg-transparent!">
                <th scope="row" className={`${label} text-[#172235]`}>
                  {c.title}
                  {optional.has(c.code) && <span className="text-[#546174]"> · optional</span>}
                </th>
                {items.map((v) => <td key={keyOf(v)} className="px-4 py-2.5"><OutcomeText status={matchOf(v)?.Results[c.code]} /></td>)}
              </tr>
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
    </div>
  );
}

function EnquiryItem({ enquiry: e, title }: { enquiry: Enquiry; title: React.ReactNode }) {
  const status = enquiryStatus(e);
  return (
    <div className="text-[13px]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">{title}</div>
        <span className="inline-flex items-center gap-2 text-[#39475C]">
          <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${status.dot}`} />
          {status.label}
        </span>
      </div>
      <p className="mt-1 whitespace-pre-wrap break-words text-[#39475C]">{e.message}</p>
      {e.reply && (
        <div className="mt-2 border-l border-[#172235]/12 pl-3">
          <span className="text-[#546174]">Their reply</span>
          <p className="whitespace-pre-wrap break-words text-[#172235]">{e.reply}</p>
        </div>
      )}
    </div>
  );
}

const enquiryKind = (e: Enquiry) => `${e.kind === "access" ? "Asked to see results" : "Question"} · ${shortDate(e.created_at)}`;

function EnquiryList({ enquiries, canOpen, onOpen }: { enquiries: Enquiry[]; canOpen: (supplierId: string) => boolean; onOpen: (supplierId: string) => void }) {
  return (
    <div className={`${CARD_CLS} overflow-hidden`}>
      <ul className="divide-y divide-[#172235]/8">
        {enquiries.map((e) => (
          <li key={e.id} className="px-4 py-4 sm:px-5">
            <EnquiryItem
              enquiry={e}
              title={
                <>
                  {canOpen(e.supplier_id) ? (
                    <button type="button" onClick={() => onOpen(e.supplier_id)} className="flat min-h-0! text-[15px] font-medium text-[#172235] hover:underline">{e.company}</button>
                  ) : (
                    <span className="text-[15px] font-medium text-[#172235]">{e.company}</span>
                  )}
                  <span className="block text-[#546174]">{enquiryKind(e)}</span>
                </>
              }
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 border-t border-[#172235]/8 px-5 py-5 sm:px-6">
      <h3 className="text-[14px] font-medium tracking-normal! text-[#172235]">{title}</h3>
      {children}
    </section>
  );
}

function ResultList({ codes, match, titles, optional }: { codes: string[]; match: Match; titles: Record<string, string>; optional: Set<string> }) {
  return (
    <ul className="divide-y divide-[#172235]/8">
      {codes.map((code) => (
        <li key={code} className="flex items-baseline justify-between gap-4 py-2 text-[13px]">
          <span className="min-w-0 text-[#172235]">
            {titles[code] || code}
            {optional.has(code) && <span className="text-[#546174]"> · optional</span>}
          </span>
          <span className="shrink-0"><OutcomeText status={match.Results[code]} /></span>
        </li>
      ))}
    </ul>
  );
}

/** Everything about one vendor, and every action on it, beside the list. */
function VendorSheet({
  vendor,
  startProduct,
  ask,
  data,
  enquiries,
  titles,
  optional,
  policyId,
  policyName,
  collections,
  viewer,
  selected,
  onCompare,
  save,
  onClose,
}: {
  vendor: Vendor;
  startProduct: string;
  ask: "" | "contact" | "access";
  data: DirectoryData;
  enquiries: Enquiry[];
  titles: Record<string, string>;
  optional: Set<string>;
  policyId: string;
  policyName: string;
  collections: string[];
  viewer: boolean;
  selected: string[];
  onCompare: (key: string) => void;
  save: Save;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const message = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  const listId = useId();
  const [productId, setProductId] = useState(startProduct);
  const [busy, setBusy] = useState(false);
  // Shown inside the panel, because page notices sit behind an open panel.
  const [note, setNote] = useState<{ text: string; failed: boolean } | null>(null);
  const [text, setText] = useState("");
  const [kind, setKind] = useState<"contact" | "access">(ask === "access" ? "access" : "contact");
  const [collection, setCollection] = useState(vendor.Collection || DEFAULT_COLLECTION);

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    if (ask) {
      message.current?.scrollIntoView({ block: "center" });
      message.current?.focus({ preventScroll: true });
    }
  }, []);

  const product = vendor.Products.find((p) => p.id === productId);
  const item: Item = { ...vendor, product };
  const key = keyOf(item);
  const match = data.matches?.[key];
  const mode = modeOf(item);
  const linked = mode === "network_connected" || mode === "network_invited";
  const d = vendor.Details;
  const inCompare = selected.includes(key);

  const pending = (k: string) => enquiries.some((e) => e.kind === k && e.status === "pending");
  const kinds = [
    { value: "contact" as const, label: "Ask a question", free: !pending("contact") },
    { value: "access" as const, label: "Ask to see results", free: !match && !pending("access") },
  ].filter((k) => k.free);
  const chosenKind = kinds.some((k) => k.value === kind) ? kind : kinds[0]?.value;

  const byOrder = (a: string, b: string) =>
    Number(optional.has(a)) - Number(optional.has(b)) || outcome(match!.Results[a]).order - outcome(match!.Results[b]).order || a.localeCompare(b, "en", { numeric: true });
  const codes = match ? Object.keys(match.Results).sort(byOrder) : [];
  const groups = {
    attention: codes.filter((c) => outcome(match!.Results[c]).order < 3),
    met: codes.filter((c) => isMet(match!.Results[c])),
    skipped: codes.filter((c) => match!.Results[c] === "Out of scope"),
  };

  async function act(action: Parameters<Save>[0], body: object, done: string) {
    if (busy) return false;
    setBusy(true);
    setNote(null);
    try {
      await save(action, body);
      setNote({ text: done, failed: false });
      return true;
    } catch (e: any) {
      setNote({ text: e.message, failed: true });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const more = (title: string, list: string[]) => list.length > 0 && (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-1 text-[13px] font-medium text-[#2456A2] [&::-webkit-details-marker]:hidden">
        {title} ({list.length})
        <ChevronDown aria-hidden="true" className="h-4 w-4 transition-transform duration-150 group-open:rotate-180" strokeWidth={1.5} />
      </summary>
      <ResultList codes={list} match={match!} titles={titles} optional={optional} />
    </details>
  );

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) dialog.current?.close(); }}
      className="sheet m-0 ml-auto h-dvh max-h-none w-full max-w-[560px] overflow-y-auto overscroll-contain border-l border-[#172235]/12 bg-[var(--bg-canvas)] p-0 text-[13px] text-[#39475C] backdrop:bg-[#0B101B]/45"
    >
      <div className="sticky top-0 z-10 border-b border-[#172235]/8 bg-[var(--bg-canvas)] px-5 py-4 sm:px-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-[20px] font-medium leading-6 tracking-normal! text-[#172235]">{vendor.Name}</h2>
            <p className="mt-1 text-[#546174]">
              {[d.category, vendor.Industry, d.country, d.size_band && `${d.size_band} people`].filter(Boolean).join(" · ")}
            </p>
          </div>
          <button type="button" aria-label="Close" onClick={() => dialog.current?.close()} className="flat -mr-2 -mt-1 grid h-9 w-9 shrink-0 place-items-center rounded-[8px] text-[#546174] hover:bg-[#E1E9F7]">
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>
        {note && <p role={note.failed ? "alert" : "status"} className={`mt-2 font-medium ${note.failed ? "text-[#B32837]" : "text-[#15604D]"}`}>{note.text}</p>}
      </div>

      <div className="space-y-4 px-5 py-5 sm:px-6">
        {d.description && <p className="text-[14px] leading-[1.5]">{d.description}</p>}
        {vendor.Products.length > 0 && (
          <Field label="Show results for">
            <select value={productId} onChange={(e) => setProductId(e.target.value)} className={INPUT_CLS}>
              <option value="">The whole company</option>
              {vendor.Products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        )}
        {product && <p>{[product.category, product.description].filter(Boolean).join(" · ")}</p>}
        {match ? (
          <div>
            <p className="mb-1 text-[#546174]">Match with {policyName}</p>
            <MatchSummary match={match} large />
          </div>
        ) : (
          <p>This vendor keeps its control results private. {pending("access") ? "You asked to see them and are waiting for a reply." : viewer ? "" : "Ask to see them below."}</p>
        )}
        {!viewer && (
          <div className="flex flex-wrap items-center gap-2">
            {linked ? (
              <span className="mr-1 font-medium"><ConnectionText mode={mode} /></span>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => act("connect", { existing_supplier_id: vendor.ID, product_id: productId, policy_id: policyId, standard_policy: !policyId }, `Invitation sent. ${vendor.Name} is now under Vendors.`)}
                className={BTN_PRIMARY}
              >
                Connect
              </button>
            )}
            <button type="button" aria-pressed={inCompare} disabled={!inCompare && selected.length >= MAX_COMPARE} onClick={() => onCompare(key)} className={BTN_SECONDARY}>
              {inCompare ? "Remove from comparison" : "Add to comparison"}
            </button>
          </div>
        )}
        {!viewer && !linked && <p className="text-[#546174]">Connecting invites the vendor and checks it against {policyName}.</p>}
      </div>

      {match && codes.length > 0 && (
        <Section title={groups.attention.length ? `Needs attention (${groups.attention.length})` : "Security controls"}>
          {groups.attention.length ? (
            <ResultList codes={groups.attention} match={match} titles={titles} optional={optional} />
          ) : (
            <p>Every control that applies is met</p>
          )}
          {more("Met", groups.met)}
          {more("Does not apply", groups.skipped)}
        </Section>
      )}

      <Section title="Company details">
        <dl className="grid grid-cols-[120px_minmax(0,1fr)] gap-x-4 gap-y-2">
          <dt className="text-[#546174]">Website</dt>
          <dd className="break-words text-[#172235]">{vendor.Domain || "Not given"}</dd>
          <dt className="text-[#546174]">Hosts data in</dt>
          <dd className="text-[#172235]">{regionsOf(item) || "Not given"}</dd>
          {vendor.Products.length > 0 && (
            <>
              <dt className="text-[#546174]">Products</dt>
              <dd className="space-y-1.5">
                {vendor.Products.map((p) => (
                  <div key={p.id}><span className="text-[#172235]">{p.name}</span>{p.description && <span className="block text-[#546174]">{p.description}</span>}</div>
                ))}
              </dd>
            </>
          )}
        </dl>
      </Section>

      {!viewer && (
        <Section title="Shortlist">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              act("shortlist", { id: vendor.ID, collection: collection.trim() }, vendor.Collection ? "Shortlist folder changed" : "Added to your shortlist");
            }}
            className="flex flex-wrap items-end gap-2"
          >
            <Field label="Folder" className="min-w-0 flex-1 basis-[160px]">
              <input required maxLength={80} pattern=".*\S.*" list={listId} value={collection} onChange={(e) => setCollection(e.target.value)} className={INPUT_CLS} />
            </Field>
            <datalist id={listId}>{collections.map((c) => <option key={c} value={c} />)}</datalist>
            <button type="submit" disabled={busy || collection.trim() === vendor.Collection} className={BTN_SECONDARY}>{vendor.Collection ? "Move" : "Add to shortlist"}</button>
            {vendor.Collection && (
              <button type="button" disabled={busy} onClick={() => act("shortlist", { id: vendor.ID }, "Removed from your shortlist")} className={BTN_QUIET}>Remove</button>
            )}
          </form>
        </Section>
      )}

      {(!viewer || enquiries.length > 0) && (
        <Section title="Enquiries">
          {enquiries.length > 0 && (
            <ul className="divide-y divide-[#172235]/8">
              {enquiries.map((e) => (
                <li key={e.id} className="py-3 first:pt-0">
                  <EnquiryItem enquiry={e} title={<span className="text-[#546174]">{enquiryKind(e)}</span>} />
                </li>
              ))}
            </ul>
          )}
          {!viewer && (chosenKind ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (await act("enquire", { id: vendor.ID, kind: chosenKind, message: text }, `Sent to ${vendor.Name}. You will see the reply here and under Enquiries.`)) setText("");
              }}
              className="space-y-3"
            >
              {kinds.length > 1 && <Segmented label="What do you need?" value={chosenKind} options={kinds} onChange={setKind} />}
              <Field label={chosenKind === "access" ? "Why do you want to see their results?" : "Your question"}>
                <textarea
                  ref={message}
                  required
                  rows={4}
                  maxLength={2000}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder={chosenKind === "access" ? "Say who you are and what you want to buy" : "Do you support EU-only hosting?"}
                  className={`${INPUT_CLS} h-auto py-2 leading-[1.5]`}
                />
              </Field>
              <button type="submit" disabled={busy || !text.trim()} className={BTN_PRIMARY}>Send enquiry</button>
            </form>
          ) : (
            <p className="text-[#546174]">You can write again once {vendor.Name} has replied</p>
          ))}
        </Section>
      )}
    </dialog>
  );
}
