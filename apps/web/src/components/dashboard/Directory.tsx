"use client";
import { useEffect, useState } from "react";
import { VendorFields } from "./VendorFields";
import { Save, LockKeyhole, Globe, Building2, Mail, Handshake } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { InfoTip } from "@/components/ui/InfoTip";
import { MetricIcon, type MetricIconKind } from "@/components/ui/MetricIcon";
import { DirectorySkeleton } from "@/components/ui/Skeleton";

type Match = {
  Score: number;
  Coverage: number;
  Failed: number;
  Unknown: number;
  Required: number;
  Results: Record<string, string>;
};
type Product = { id: string; name: string; category: string; description: string; mode?: string; regions: string[] };
type Listing = {
  description: string;
  category: string;
  country: string;
  size_band: string;
  regions: string;
  visibility: string;
  updated_at: string;
  views: number;
  clients: number;
};
type Vendor = {
  ID: string;
  Name: string;
  Industry: string;
  Domain: string;
  Details: Listing;
  Mode: string;
  Collection: string;
  Products: Product[];
  product?: Product;
};
type Enquiry = {
  id: string;
  company: string;
  supplier_id: string;
  buyer_id: string;
  message: string;
  reply: string;
  kind: string;
  status: string;
};
type Data = { listing?: Listing; enquiries: Enquiry[]; vendors?: Vendor[]; matches?: Record<string, Match> };
type Option = { id: string; name: string };
const visibility = {
  private: "Hidden from the directory. Only your organisation can see this listing.",
  limited: "Clients can find your listing and request access to control outcomes.",
  unlisted: "Clients need a direct link and your approval to view matches.",
  listed: "Clients can find your products and compare control outcomes. Documents and notes stay private.",
};
const percent = (m?: Match) => (m?.Required ? m.Score + "%" : "—");

export function Directory({
  org,
  supplier,
  activityTick = 0,
  targetTab,
  onNotify,
}: {
  org: { id: string; name: string; role: string };
  supplier: boolean;
  activityTick?: number;
  targetTab?: { tab: string; nonce: number } | null;
  onNotify: (s: string) => void;
}) {
  const [visibilityChoice, setVisibilityChoice] = useState("");
  const [data, setData] = useState<Data>();
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [policies, setPolicies] = useState<Option[]>([]);
  const [policy, setPolicy] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [tab, setTab] = useState(supplier ? "Listing" : "Directory");
  const [page, setPage] = useState(0);
  const [rev, refresh] = useState(0);
  const [silentRev, setSilentRev] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [direct, setDirect] = useState(() =>
    supplier ? "" : new URLSearchParams(location.search).get("listing") || "",
  );
  const [products, setProducts] = useState<Record<string, string>>({});
  const viewer = org.role === "viewer";

  useEffect(() => {
    setTab(supplier ? "Listing" : "Directory");
  }, [supplier]);

  useEffect(() => {
    if (targetTab?.tab) {
      setTab(targetTab.tab);
      setPage(0);
    }
  }, [targetTab?.nonce]);

  useEffect(() => {
    if (activityTick > 0) setSilentRev((n) => n + 1);
  }, [activityTick]);

  useEffect(() => {
    const poll = () => {
      if (!document.hidden) setSilentRev((n) => n + 1);
    };
    const timer = window.setInterval(poll, 30000);
    window.addEventListener("focus", poll);
    window.addEventListener("online", poll);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", poll);
      window.removeEventListener("online", poll);
    };
  }, []);

  useEffect(() => {
    let live = true;
    setData(undefined);
    setError("");
    Promise.all([
      apiFetch<Data>(
        "/api/v1/directory?" +
          new URLSearchParams({ workspace: supplier ? "supplier" : "buyer", policy, id: direct }),
      ),
      supplier ? Promise.resolve({ policies: [] }) : apiFetch("/api/v1/policies"),
      supplier ? Promise.resolve({ controls: [] }) : apiFetch("/api/v1/framework/active"),
    ])
      .then(([d, p, f]) => {
        if (live) {
          setData(d);
          setPolicies(p.policies);
          setTitles(Object.fromEntries(f.controls.map((c: { code: string; title: string }) => [c.code, c.title])));
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [policy, supplier, rev, direct]);

  useEffect(() => {
    if (silentRev === 0) return;
    let live = true;
    apiFetch<Data>(
      "/api/v1/directory?" +
        new URLSearchParams({ workspace: supplier ? "supplier" : "buyer", policy, id: direct }),
    )
      .then((d) => {
        if (live) {
          setData(d);
          setError("");
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [silentRev, policy, supplier, direct]);
  async function save(action: string, body: object, notice: string) {
    setBusy(true);
    try {
      await apiFetch(action === "connect" ? "/api/v1/vendors/invite" : "/api/v1/directory/" + action, {
        method: "POST",
        body: JSON.stringify(body),
      });
      onNotify(notice);
      refresh((n) => n + 1);
    } catch (e: any) {
      onNotify(e.message);
    } finally {
      setBusy(false);
    }
  }
  if (!data) {
    return error ? (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#B32837]/30 bg-[#FFF4F4] px-4 py-3 text-[13px] text-[#9E2230]">
        <span>{error}</span>
        <button
          type="button"
          onClick={() => refresh((n) => n + 1)}
          className="inline-flex h-8 items-center rounded-[8px] bg-[#172235] px-3 text-[12px] font-medium text-white hover:bg-[#304663]"
        >
          Retry
        </button>
      </div>
    ) : (
      <DirectorySkeleton />
    );
  }
  const vendors = data.vendors || [];
  const listing = data.listing;
  const access = (visibilityChoice || listing?.visibility || "private") as keyof typeof visibility;
  const enquiries = data.enquiries.filter((e) => (supplier ? e.supplier_id === org.id : e.buyer_id === org.id));
  const pending = enquiries.filter((e) => e.status === "pending");
  const key = (v: Vendor) => v.product?.id || v.ID;
  const match = (v: Vendor) => data.matches?.[key(v)];
  const full = (v: Vendor) => match(v)?.Score === 100;
  const needle = query.trim().toLowerCase();
  const scopes = (v: Vendor): Vendor[] => [v, ...v.Products.map(product => ({ ...v, product }))];
  const compared = vendors.flatMap(scopes).filter(v => selected.includes(key(v)));
  const filtered = vendors.flatMap(v => {
    const d = v.Details;
    const options = scopes(v).filter(({ product: p }) => {
      const fields = p ? [p.name, p.description, p.category, ...p.regions] : [d.description, d.category, d.regions];
      return (!filter.Category || (p ? p.category : d.category) === filter.Category) &&
        [v.Name, v.Domain, v.Industry, ...fields].join(" ").toLowerCase().includes(needle);
    });
    if (!options.length) return [];
    const chosenId = products[v.ID];
    if (chosenId !== undefined) {
      const explicit = options.find(x => (x.product?.id || "") === chosenId);
      if (explicit) return [explicit];
    }
    if (needle) {
      const exactProducts = options.filter(x => x.product && x.product.name.toLowerCase() === needle);
      if (exactProducts.length) return exactProducts;
      const namedProducts = options.filter(x => x.product && x.product.name.toLowerCase().includes(needle));
      if (namedProducts.length) return namedProducts;
    }
    const companyScope = options.find(x => !x.product);
    return companyScope ? [companyScope] : options;
  })
    .filter((v) => {
      const d = v.Details, m = match(v);
      return (
        (tab !== "Shortlist" || v.Collection) &&
        (tab !== "Recommended" || full(v)) &&
        (!filter.Control || ["Self-declared", "Verified"].includes(m?.Results[filter.Control] || "")) &&
        (!filter.Country || d.country === filter.Country) &&
        (!filter.Industry || v.Industry === filter.Industry) &&
        (!filter.Size || d.size_band === filter.Size) &&
        (tab!=="Shortlist" || !filter.Collection || v.Collection === filter.Collection) &&
        (!filter.Certificate || ["Verified", "Self-declared"].includes(m?.Results[filter.Certificate] || "")) &&
        (!filter.Match || (m?.Score ?? -1) >= +filter.Match) &&
        (!filter.Evidence || (m?.Coverage ?? -1) >= +filter.Evidence)
      );
    })
    .sort((a, b) =>
      filter.Sort === "Name" ? a.Name.localeCompare(b.Name) : (match(b)?.Score ?? -1) - (match(a)?.Score ?? -1),
    );
  function select(key: string, values: string[] | Record<string, string>) {
    const choices = Array.isArray(values)
      ? Object.fromEntries([...new Set(values.filter(Boolean))].sort().map((v) => [v, v]))
      : values;
    return (
      <label>
        {key}
        <select
          value={filter[key] || ""}
          onChange={(e) => {
            setPage(0);
            setFilter({ ...filter, [key]: e.target.value });
          }}
        >
          <option value="">{key === "Sort" ? "Best match" : "All"}</option>
          {Object.entries(choices).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
    );
  }
  const current = Math.min(page, Math.max(0, Math.ceil(filtered.length / 10) - 1));
  return (
    <section className="directory">
      <div className="directory-title">
        <div><h1>{supplier ? org.name : "Discover vendors"}</h1>
        <p>{supplier ? "Edit what potential clients see in the directory and reply to incoming buyer requests." : "Compare suppliers against your security requirements."}</p></div>
        <i aria-hidden="true" className={supplier ? "etch step-01" : "etch step-02"} />
      </div>
      <div className="metrics">
        {(supplier
          ? ([
              ["Directory status", listing?.visibility || "private", listing?.visibility && listing.visibility !== "private" ? "globe" : "lock"],
              ["Buyers reached", listing?.views || 0, "vendors"],
              ["Pending buyer requests", pending.length, "inbox"],
              ["Connected clients", listing?.clients || 0, "clients"],
            ] as [string, string | number, MetricIconKind][])
          : ([
              ["Discoverable suppliers", vendors.length, "globe"],
              ["All requirements met", vendors.filter(full).length, "shield"],
              ["Shortlisted", vendors.filter((v) => v.Collection).length, "bookmark"],
              ["Enquiries", enquiries.length, "inbox"],
            ] as [string, string | number, MetricIconKind][])
        ).map(([name, value, iconKind]) => (
          <div key={name}>
            <div className="cm-kpi-head">
              <small>{name}</small>
              <MetricIcon kind={iconKind} />
            </div>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <div className="row">
        {(supplier
          ? ["Listing", "Enquiries"]
          : ["Directory", "Recommended", "Shortlist", "Compare", "Enquiries"]
        ).map((t) => {
          const displayLabel = supplier
            ? t === "Listing"
              ? "Public profile"
              : pending.length > 0
              ? `Buyer requests (${pending.length})`
              : "Buyer requests"
            : t === "Compare"
            ? `Compare (${compared.length})`
            : t;
          return (
            <button
              key={t}
              aria-pressed={tab === t}
              onClick={() => {
                setTab(t);
                setPage(0);
              }}
            >
              {displayLabel}
            </button>
          );
        })}
      </div>
      {tab === "Listing" && (
        <form
          className="listing-editor space-y-6"
          onSubmit={(e) => {
            e.preventDefault();
            const d = Object.fromEntries(new FormData(e.currentTarget));
            save("listing", { ...d, visibility: access, size: d.size_band }, "Public profile saved");
          }}
        >
          <div className="border-b border-[#172235]/8 pb-3">
            <h2 className="text-[19px] font-semibold tracking-[-0.02em] text-[#172235]">Public company profile</h2>
            <p className="mt-0.5 text-[13px] text-[#546174]">Shown to buyers browsing Chainmark&apos;s vendor directory so they can evaluate your services before connecting.</p>
          </div>

          <fieldset disabled={busy || !["owner", "admin"].includes(org.role)} className="space-y-6">
            <VendorFields listing={listing} />

            {/* Structured Visibility Picker */}
            <div className="space-y-2.5 border-t border-[#172235]/8 pt-5">
              <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#172235]">
                <span>Visibility</span>
                <InfoTip align="left" text="Controls who can find your listing in Discover. Your uploaded documents and internal notes always stay private." />
              </div>
              <input type="hidden" name="visibility" value={access} />
              <div className="grid gap-2.5 sm:grid-cols-3">
                {([
                  { id: "private", label: "Private", desc: "Hidden from search" },
                  { id: "unlisted", label: "Unlisted", desc: "Direct link only" },
                  { id: "listed", label: "Listed", desc: "Visible to buyers" },
                ] as const).map((opt) => {
                  const active = access === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setVisibilityChoice(opt.id)}
                      className={`!block !w-full !justify-self-stretch rounded-[10px] border !p-3.5 text-left transition-colors ${
                        active
                          ? "!border-[#2456A2] !bg-[#2456A2]/10"
                          : "border-[#172235]/12 bg-[#F8F9FB] hover:border-[#2456A2]/40"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-[#172235]">{opt.label}</span>
                        <span
                          className={`h-2.5 w-2.5 rounded-full border ${
                            active ? "border-[#2456A2] bg-[#2456A2]" : "border-[#546174]/40 bg-transparent"
                          }`}
                        />
                      </div>
                      <div className="mt-1 text-[12px] font-normal text-[#546174]">{opt.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {listing?.visibility === "unlisted" && (
              <label>
                Direct share link
                <input
                  readOnly
                  value={location.origin + "/dashboard?listing=" + org.id}
                  onFocus={(e) => e.target.select()}
                />
              </label>
            )}

            <div className="listing-actions border-t border-[#172235]/8 pt-4">
              <p className="text-[12px] text-[#546174]">Products &amp; security controls are managed in Security profile.</p>
              <button className="primary" type="submit">
                <Save size={15} aria-hidden="true" />
                {busy ? "Saving…" : "Save listing"}
              </button>
            </div>
          </fieldset>
          {!["owner", "admin"].includes(org.role) && (
            <p className="text-[12px] text-[#546174]">Only organisation owners and admins can publish changes.</p>
          )}
        </form>
      )}
      {tab === "Enquiries" && (
        <div className="space-y-4">
          {!enquiries.length && (
            <div className="rounded-[14px] border border-dashed border-[#172235]/14 bg-[#F8F9FB] px-6 py-10 text-center">
              <div className="text-[15px] font-medium text-[#172235]">No enquiries yet</div>
              <p className="mt-1 text-[13px] text-[#546174]">
                {supplier
                  ? "Buyer messages and security access requests will appear here."
                  : "Enquiries you send to listed vendors will appear here."}
              </p>
            </div>
          )}
          {enquiries.map((e) => {
            const statusTone =
              e.status === "accepted"
                ? "bg-[#15604D]/14 text-[#15604D]"
                : e.status === "pending"
                ? "bg-[#8B5100]/14 text-[#8B5100]"
                : e.status === "blocked"
                ? "bg-[#B32837]/14 text-[#B32837]"
                : "bg-[#172235]/8 text-[#546174]";
            return (
              <form
                key={e.id}
                onSubmit={(event) => {
                  event.preventDefault();
                  const d = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
                  save("reply", { id: e.id, ...Object.fromEntries(d) }, "Decision saved");
                }}
                className="rounded-[14px] border border-[#172235]/10 bg-[#FFFFFF] p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#172235]/8 pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[15px] font-semibold text-[#172235]">{e.company}</span>
                    <span className="rounded-full bg-[#2456A2]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#2456A2]">
                      {e.kind === "access" ? "Security access" : "Business enquiry"}
                    </span>
                  </div>
                  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium capitalize ${statusTone}`}>
                    {e.status}
                  </span>
                </div>

                <div className="space-y-2.5">
                  <div className="rounded-[10px] border border-[#172235]/8 bg-[#F8F9FB] px-3.5 py-2.5 text-[13px] leading-[1.5] text-[#172235]">
                    {e.message}
                  </div>
                  {e.reply && (
                    <div className="rounded-[10px] border border-[#2456A2]/20 bg-[#2456A2]/6 px-3.5 py-2.5 text-[13px] leading-[1.5] text-[#39475C]">
                      <span className="mr-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#2456A2]">Reply</span>
                      {e.reply}
                    </div>
                  )}
                </div>

                {supplier && !viewer && e.status === "pending" && (
                  <div className="space-y-2.5 border-t border-[#172235]/8 pt-3">
                    <input aria-label="Reply" placeholder="Optional note to buyer…" name="message" maxLength={2000} />
                    <div className="row">
                      <button className="primary" name="status" value="accepted">
                        {e.kind === "access" ? "Approve access" : "Accept"}
                      </button>
                      <button name="status" value="declined">
                        Decline
                      </button>
                      <button name="status" value="blocked">
                        Block
                      </button>
                    </div>
                  </div>
                )}
                {supplier && !viewer && e.status === "accepted" && e.kind === "access" && (
                  <div className="border-t border-[#172235]/8 pt-3">
                    <button name="status" value="declined">
                      Revoke access
                    </button>
                  </div>
                )}
              </form>
            );
          })}
        </div>
      )}
      {!supplier && tab !== "Enquiries" && (
        <>
          <label>
            <span className="inline-flex items-center gap-1.5">
              Evaluate against
              <InfoTip align="left" text="Scores every listed supplier against the required controls and thresholds in this policy." />
            </span>
            <select
              value={policy}
              onChange={(e) => {
                setPolicy(e.target.value);
                setPage(0);
              }}
            >
              <option value="">Standard policy</option>
              {policies.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <p>
            Unknown required answers lower the match. Only verified official answers count toward evidence coverage. Private reviews stay private. A dash
            means no shared score. Recommendations meet every applicable requirement.
          </p>
          {direct && (
            <button
              onClick={() => {
                history.replaceState(null, "", "/dashboard");
                setDirect("");
              }}
            >
              Browse all suppliers
            </button>
          )}
          {tab === "Compare" ? (
            compared.length < 2 ? (
              <p>Select two to four suppliers in the directory to compare them.</p>
            ) : (
              <div className="overflow-x-auto">
                <table>
                  <thead>
                    <tr>
                      <th>Requirement</th>
                      {compared.map((v) => (
                        <th key={key(v)}>
                          {v.Name} {v.product?.name} · {percent(match(v))}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from(new Set(compared.flatMap((v) => Object.keys(match(v)?.Results || {}))))
                      .sort()
                      .map((code) => (
                        <tr key={code}>
                          <td>
                            {code} {titles[code]}
                          </td>
                          {compared.map((v) => (
                            <td key={key(v)}>{match(v)?.Results[code] || "Private"}</td>
                          ))}
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )
          ) : (
            <>
              <input
                type="search"
                aria-label="Search directory"
                placeholder="Search vendors or products"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                }}
              />
              <details><summary>Filters and sorting ({Object.values(filter).filter(Boolean).length} active)</summary><div className="filters">
                {select(
                  "Category",
                  vendors.flatMap((v) => [v.Details.category, ...v.Products.map((p) => p.category)]),
                )}
                {select(
                  "Industry",
                  vendors.map((v) => v.Industry),
                )}
                {select(
                  "Country",
                  vendors.map((v) => v.Details.country),
                )}
                {select(
                  "Size",
                  vendors.map((v) => v.Details.size_band),
                )}
                {select("Certificate", { "B.1": "ISO 27001", "B.2": "SOC 2", "B.3": "Cyber Essentials" })}
                {select("Control", titles)}
                {select("Match", { 75: "75%+", 90: "90%+", 100: "100%" })}
                {vendors.some(v => scopes(v).some(x => (match(x)?.Coverage || 0) > 0)) && select("Evidence", { 50: "50%+", 90: "90%+", 100: "100%" })}
                {select("Sort", ["Name"])}
                {tab === "Shortlist" &&
                  select(
                    "Collection",
                    vendors.map((v) => v.Collection),
                  )}
              </div></details>
              {!filtered.length ? <div className="nothing"><i aria-hidden="true" className="etch tug"/><h2>{tab === "Shortlist" ? "No shortlisted suppliers here" : "No matching suppliers"}</h2><p>{vendors.length ? "Try another policy or adjust your search filters." : "Published supplier listings will appear here."}</p></div> : <b>{filtered.length} results</b>}
              {filtered.slice(current * 10, current * 10 + 10).map((v) => {
                const d = v.Details,
                  m = match(v),
                  p = v.product, mode = p ? p.mode || "" : v.Mode;
                return (
                  <article key={key(v)}>
                    <div className="row">
                      <h2>{v.Name}{p && " · " + p.name}</h2>
                      <strong className="match-score" style={{backgroundSize: (m?.Score ?? 0)+"% 3px"}}>
                        {percent(m)} match · {p ? p.name : "Company profile"}
                      </strong>
                      <label className="compare">
                        <input
                          type="checkbox"
                          checked={selected.includes(key(v))}
                          disabled={selected.length >= 4 && !selected.includes(key(v))}
                          onChange={(e) =>
                            setSelected(
                              e.target.checked ? [...selected, key(v)] : selected.filter((id) => id !== key(v)),
                            )
                          }
                        />
                        Compare
                      </label>
                    </div>
                    <p>{[p ? p.category : d.category, v.Industry, d.country, d.size_band, v.Domain].filter(Boolean).join(" · ")}</p>
                    {v.Products.length > 0 && (
                      <select
                        aria-label={"Product at " + v.Name}
                        value={p?.id || ""}
                        onChange={(e) => {
                          setProducts({ ...products, [v.ID]: e.target.value });
                          setQuery("");
                          setFilter({ ...filter, Category: "" });
                          setPage(0);
                        }}
                      >
                        <option value="">Company profile</option>
                        {v.Products.map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name}
                          </option>
                        ))}
                      </select>
                    )}
                    {m ? (
                      <p>
                        {m.Coverage}% verified evidence coverage · {m.Failed} required failures · {m.Unknown} unknown
                      </p>
                    ) : (
                      <p>Control outcomes require permission.</p>
                    )}
                    <details
                      onToggle={(e) => {
                        if (e.currentTarget.open && !viewer)
                          apiFetch("/api/v1/directory/view", {
                            method: "POST",
                            body: JSON.stringify({ id: v.ID }),
                          }).catch(() => {});
                      }}
                    >
                      <summary>Profile and requirements</summary>
                      <p>
                        {d.description} {d.regions && "Hosting regions · " + d.regions}
                      </p>
                      {v.Products.map((x) => (
                        <p key={x.id}>
                          <b>{x.name}</b> · {x.category} {x.description} {x.regions.join(", ")}
                        </p>
                      ))}
                      {m && (
                        <div className="filters">
                          {Object.entries(m.Results)
                            .sort()
                            .map(([code, status]) => (
                              <span key={code}>
                                {code} {titles[code]} · {status}
                              </span>
                            ))}
                        </div>
                      )}
                    </details>
                    {!viewer && (
                      <div className="row">
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            save(
                              "shortlist",
                              { id: v.ID, collection: new FormData(e.currentTarget).get("collection") },
                              "Shortlist updated",
                            );
                          }}
                        >
                          <input
                            required
                            name="collection"
                            aria-label="Collection"
                            maxLength={80}
                            defaultValue={v.Collection || "Favourites"}
                          />
                          <button>{v.Collection ? "Move" : "Shortlist"}</button>
                        </form>
                        {v.Collection && (
                          <button onClick={() => save("shortlist", { id: v.ID }, "Removed from shortlist")}>
                            Remove
                          </button>
                        )}
                        {["network_connected", "network_invited"].includes(mode) ? (
                          <b>{mode === "network_connected" ? "Connected" : "Invitation sent"}</b>
                        ) : (
                          <button
                            className="primary"
                            disabled={busy}
                            onClick={() =>
                              save("connect", { existing_supplier_id: v.ID, product_id: p?.id || "", policy_id: policy, standard_policy: !policy }, "Invitation sent")
                            }
                          >
                            Connect
                          </button>
                        )}
                      </div>
                    )}
                    {!viewer && (
                      <details>
                        <summary>Contact vendor</summary>
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            save(
                              "enquire",
                              { id: v.ID, ...Object.fromEntries(new FormData(e.currentTarget)) },
                              "Enquiry sent",
                            );
                          }}
                        >
                          <select name="kind" aria-label="Enquiry type">
                            <option value="contact">Business enquiry</option>
                            {!m && <option value="access">Request security match access</option>}
                          </select>
                          <textarea
                            name="message"
                            aria-label="Message"
                            placeholder="Introduce your organisation and describe your request"
                            required
                            maxLength={2000}
                          />
                          <button disabled={busy}>Send enquiry</button>
                        </form>
                      </details>
                    )}
                  </article>
                );
              })}
              <div className="row">
                {current > 0 && <button onClick={() => setPage(current - 1)}>Previous</button>}
                {filtered.length > (current + 1) * 10 && (
                  <button onClick={() => setPage(current + 1)}>Next</button>
                )}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
