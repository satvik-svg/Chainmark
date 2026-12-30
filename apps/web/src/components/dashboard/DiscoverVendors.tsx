"use client";

import { useEffect, useRef, useState } from "react";
import { Bookmark, Columns3, MessageSquare, Search } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { BTN_PRIMARY, BTN_QUIET, BTN_SECONDARY, CARD_CLS, LoadError, PageHeader } from "@/components/ui/Controls";
import { DirectorySkeleton } from "@/components/ui/Skeleton";
import { AddToComparison, CompareVendors } from "./discover/CompareVendors";
import { Enquiries } from "./discover/Enquiries";
import { FindVendors, NEW_SEARCH } from "./discover/FindVendors";
import { Shortlist } from "./discover/Shortlist";
import { type Ask, type Control, DEFAULT_FOLDER, type Item, keyOf, MAX_COMPARE, type Policy, PolicyField, type RowActions, type Save, scopesOf, titleOf } from "./discover/shared";
import { VendorPanel } from "./discover/VendorPanel";
import { useDirectory } from "./useDirectory";

const SECTIONS = [
  { key: "Directory", label: "Find vendors", about: "Search and filter the directory", icon: Search },
  { key: "Shortlist", label: "Shortlist", about: "Vendors you saved for later", icon: Bookmark },
  { key: "Compare", label: "Compare", about: "Two to four side by side", icon: Columns3 },
  { key: "Enquiries", label: "Enquiries", about: "Your questions and the replies", icon: MessageSquare },
] as const;
type SectionKey = (typeof SECTIONS)[number]["key"];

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
  const [section, setSection] = useState<SectionKey>("Directory");
  const [policy, setPolicy] = useState("");
  // Kept here, so a search is still there after a look at the shortlist.
  const [find, setFind] = useState(NEW_SEARCH);
  const [selected, setSelected] = useState<string[]>([]);
  // A vendor can share a link to a listing that is not in the directory.
  const [direct, setDirect] = useState(() => new URLSearchParams(location.search).get("listing") || "");
  const [panel, setPanel] = useState<{ vendorId: string; productId: string; ask: Ask } | null>(null);
  const [reference, setReference] = useState<{ policies: Policy[]; controls: Control[] }>();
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
    const target = SECTIONS.find((s) => s.key === targetTab?.tab);
    if (target) setSection(target.key);
  }, [targetTab?.nonce]);

  // Someone who followed a vendor's link wants to see that vendor.
  const followed = useRef(false);
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!direct || followed.current || !data?.vendors?.length || !reference) return;
    followed.current = true;
    openVendor(data.vendors[0]);
  }, [data, direct, reference]);

  function show(next: SectionKey) {
    setSection(next);
    // From far down a list, the next section would otherwise open below its start.
    if ((tabs.current?.getBoundingClientRect().top ?? 0) < 0) tabs.current?.scrollIntoView({ block: "start" });
  }

  function openVendor(v: Item, ask: Ask = "") {
    setPanel({ vendorId: v.ID, productId: v.product?.id || "", ask });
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
  const chosenPolicy = reference.policies.find((p) => p.id === shownPolicy);
  const policyName = chosenPolicy?.name || "Standard policy";
  const optional = new Set(
    reference.controls
      .filter((c) => chosenPolicy?.rules.some((r) => r.control_id === c.id && !r.is_required))
      .map((c) => c.code),
  );
  const compared = selected.flatMap((k) => vendors.flatMap(scopesOf).find((v) => keyOf(v) === k) || []);
  const counts: Partial<Record<SectionKey, number>> = {
    Shortlist: vendors.filter((v) => v.Collection).length,
    Compare: compared.length,
    Enquiries: enquiries.length,
  };

  const toggleCompare = (key: string) =>
    setSelected((now) => (now.includes(key) ? now.filter((k) => k !== key) : now.length < MAX_COMPARE ? [...now, key] : now));
  const actions: RowActions = {
    viewer,
    matchOf: (v) => data.matches?.[keyOf(v)],
    selected,
    accessPending: (id) => enquiries.some((e) => e.supplier_id === id && e.kind === "access" && e.status === "pending"),
    onCompare: toggleCompare,
    onOpen: openVendor,
    onShortlist: async (v) => {
      try {
        await save("shortlist", v.Collection ? { id: v.ID } : { id: v.ID, collection: DEFAULT_FOLDER });
        onNotify(v.Collection ? "Removed from your shortlist" : "Added to your shortlist");
      } catch (e: any) {
        onNotify(e.message);
      }
    },
  };
  const panelVendor = panel && vendors.find((v) => v.ID === panel.vendorId);
  const failed = error && <LoadError message={error} onRetry={reload} />;
  const toFind = () => show("Directory");

  return (
    <div className="space-y-6">
      <PageHeader title="Discover vendors" description="Find a vendor, check it against your security policy, and ask questions before you connect." />

      <div
        ref={tabs}
        role="tablist"
        aria-label="Discover vendors"
        className="grid scroll-mt-4 grid-cols-2 gap-px overflow-hidden rounded-[14px] border border-[#172235]/8 bg-[var(--border-hairline)] lg:grid-cols-4"
      >
        {SECTIONS.map(({ key, label, about, icon: Icon }) => {
          const on = section === key;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => show(key)}
              className={`flat flex items-start gap-3 px-4 py-3 text-left transition-colors duration-150 ${
                on ? "bg-[#E1E9F7] shadow-[inset_0_-2px_0_var(--accent)]" : "bg-[var(--bg-canvas)] hover:bg-[#DFE8F6]"
              }`}
            >
              <Icon aria-hidden="true" className={`mt-px h-[18px] w-[18px] shrink-0 max-sm:hidden ${on ? "text-[#2456A2]" : "text-[#546174]"}`} strokeWidth={1.5} />
              <span className="min-w-0">
                <span className="block text-[14px] font-medium leading-5 text-[#172235]">
                  {label}
                  {!!counts[key] && <span className="ml-1.5 font-normal tabular-nums text-[#2456A2]">{counts[key]}</span>}
                </span>
                <span className="block text-[12px] leading-[1.45] text-[#546174]">{about}</span>
              </span>
            </button>
          );
        })}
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

      {section === "Directory" && (
        <FindVendors
          vendors={vendors}
          controls={reference.controls}
          policies={reference.policies}
          policy={policy}
          onPolicy={setPolicy}
          policyName={policyName}
          state={find}
          onState={setFind}
          updating={updating}
          linkOnly={!!direct}
          failed={failed}
          {...actions}
        />
      )}

      {(section === "Shortlist" || section === "Compare") && (
        <>
          {(section === "Compare" || !!counts.Shortlist) && (
            <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
              {section === "Compare" ? (
                <AddToComparison vendors={vendors} selected={selected} onAdd={toggleCompare} />
              ) : (
                <p className="max-w-[560px] text-[13px] leading-[1.5] text-[#546174]">
                  Only people at {org.name} see this list. Open a vendor to move it to another folder.
                </p>
              )}
              <PolicyField policies={reference.policies} value={policy} onChange={setPolicy} className="w-full sm:w-[240px]" />
            </div>
          )}
          {failed || (
            <div aria-busy={updating} className={`transition-opacity duration-150 ${updating ? "opacity-60" : ""}`}>
              {section === "Shortlist" ? (
                <Shortlist vendors={vendors} orgName={org.name} onFind={toFind} onCompareAll={(ids) => { setSelected(ids); show("Compare"); }} {...actions} />
              ) : (
                <CompareVendors items={compared} matchOf={actions.matchOf} controls={reference.controls} optional={optional} onOpen={openVendor} onRemove={toggleCompare} onFind={toFind} />
              )}
            </div>
          )}
        </>
      )}

      {section === "Enquiries" && (
        <Enquiries
          enquiries={enquiries}
          canOpen={(id) => vendors.some((v) => v.ID === id)}
          onOpen={(id) => openVendor(vendors.find((v) => v.ID === id)!)}
          onFind={toFind}
        />
      )}

      {(section === "Directory" || section === "Shortlist") && compared.length > 0 && (
        <div className="sticky bottom-4 z-20">
          <div role="region" aria-label="Vendors to compare" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-[12px] border border-[#172235]/12 bg-[#FFFFFF] px-4 py-3 text-[13px]">
            <span className="min-w-0 flex-1 basis-[200px] text-[#39475C]">
              <span className="font-medium text-[#172235]">{compared.length} of {MAX_COMPARE} chosen to compare</span>
              <span className="block truncate">{compared.map(titleOf).join(", ")}</span>
            </span>
            <span className="flex gap-1.5">
              <button type="button" onClick={() => setSelected([])} className={BTN_QUIET}>Clear</button>
              <button type="button" disabled={compared.length < 2} onClick={() => show("Compare")} className={BTN_PRIMARY}>
                {compared.length < 2 ? "Tick one more" : "Compare"}
              </button>
            </span>
          </div>
        </div>
      )}

      {panel && panelVendor && (
        <VendorPanel
          key={panel.vendorId}
          vendor={panelVendor}
          startProduct={panel.productId}
          ask={panel.ask}
          data={data}
          enquiries={enquiries.filter((e) => e.supplier_id === panel.vendorId)}
          titles={Object.fromEntries(reference.controls.map((c) => [c.code, c.title]))}
          optional={optional}
          policyId={shownPolicy}
          policyName={policyName}
          folders={[...new Set(vendors.map((v) => v.Collection).filter(Boolean))].sort()}
          viewer={viewer}
          selected={selected}
          onCompare={toggleCompare}
          save={save}
          onClose={() => setPanel(null)}
        />
      )}
    </div>
  );
}
