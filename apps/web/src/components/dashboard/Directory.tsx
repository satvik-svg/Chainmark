"use client";
import { useEffect, useState } from "react";
import { DiscoverVendors } from "./DiscoverVendors";
import { useDirectory } from "./useDirectory";
import { VendorFields } from "./VendorFields";
import { Save } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { LoadError } from "@/components/ui/Controls";
import { InfoTip } from "@/components/ui/InfoTip";
import { MetricIcon, type MetricIconKind } from "@/components/ui/MetricIcon";
import { DirectorySkeleton } from "@/components/ui/Skeleton";

const visibility = {
  private: "Hidden from the directory. Only your organisation can see this listing.",
  limited: "Clients can find your listing and request access to control outcomes.",
  unlisted: "Clients need a direct link and your approval to view matches.",
  listed: "Clients can find your products and compare control outcomes. Documents and notes stay private.",
};

type Props = {
  org: { id: string; name: string; role: string };
  activityTick?: number;
  targetTab?: { tab: string; nonce: number } | null;
  onNotify: (s: string) => void;
};

/** Clients discover vendors here; suppliers manage the listing those clients see. */
export function Directory({ supplier, ...props }: Props & { supplier: boolean }) {
  return supplier ? <SupplierListing key={props.org.id} {...props} /> : <DiscoverVendors key={props.org.id} {...props} />;
}

function SupplierListing({ org, activityTick = 0, targetTab, onNotify }: Props) {
  const [visibilityChoice, setVisibilityChoice] = useState("");
  const [tab, setTab] = useState("Listing");
  const [busy, setBusy] = useState(false);
  const { data, error, reload } = useDirectory({ orgId: org.id, workspace: "supplier", activityTick });
  const viewer = org.role === "viewer";

  useEffect(() => {
    if (targetTab?.tab) setTab(targetTab.tab);
  }, [targetTab?.nonce]);

  async function save(action: string, body: object, notice: string) {
    setBusy(true);
    try {
      await apiFetch("/api/v1/directory/" + action, { method: "POST", body: JSON.stringify(body) });
      onNotify(notice);
      await reload();
    } catch (e: any) {
      onNotify(e.message);
    } finally {
      setBusy(false);
    }
  }
  if (!data) return error ? <LoadError message={error} onRetry={reload} /> : <DirectorySkeleton />;

  const listing = data.listing;
  const access = (visibilityChoice || listing?.visibility || "private") as keyof typeof visibility;
  const enquiries = data.enquiries.filter((e) => e.supplier_id === org.id);
  const pending = enquiries.filter((e) => e.status === "pending");
  return (
    <section className="directory">
      <div className="directory-title">
        <div><h1>{org.name}</h1>
        <p>Edit what potential clients see in the directory and reply to incoming buyer requests.</p></div>
        <i aria-hidden="true" className="etch step-01" />
      </div>
      <div className="metrics">
        {([
          ["Directory status", listing?.visibility || "private", listing?.visibility && listing.visibility !== "private" ? "globe" : "lock"],
          ["Buyers reached", listing?.views || 0, "vendors"],
          ["Pending buyer requests", pending.length, "inbox"],
          ["Connected clients", listing?.clients || 0, "clients"],
        ] as [string, string | number, MetricIconKind][]).map(([name, value, iconKind]) => (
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
        {["Listing", "Enquiries"].map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
            {t === "Listing" ? "Public profile" : pending.length > 0 ? `Buyer requests (${pending.length})` : "Buyer requests"}
          </button>
        ))}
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

            {(listing?.visibility === "listed" || listing?.visibility === "unlisted") && (
              <div className="rounded-[10px] border border-[#172235]/10 bg-[#F8F9FB] p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-[#172235]">Public Trust Profile link (no login required)</span>
                  <button
                    type="button"
                    onClick={() => {
                      const url = `${window.location.origin}/p/trust/${org.id}`;
                      navigator.clipboard?.writeText(url).catch(() => {});
                      onNotify("Public Trust Profile link copied");
                    }}
                    className="inline-flex h-8 items-center rounded-[7px] border border-[#172235]/12 bg-white px-3 text-[12px] font-medium text-[#172235] hover:bg-[#DFE8F6]"
                  >
                    Copy public link
                  </button>
                </div>
                <input
                  readOnly
                  value={`${typeof window !== "undefined" ? window.location.origin : ""}/p/trust/${org.id}`}
                  onFocus={(e) => e.target.select()}
                  className="h-9 w-full rounded-[8px] border border-[#172235]/10 bg-white px-3 font-mono text-[12px] text-[#39475C]"
                />
              </div>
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
                Buyer messages and security access requests will appear here.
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

                {!viewer && e.status === "pending" && (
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
                {!viewer && e.status === "accepted" && e.kind === "access" && (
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
    </section>
  );
}
