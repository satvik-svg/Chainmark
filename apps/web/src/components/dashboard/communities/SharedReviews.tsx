"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { BTN_PRIMARY, BTN_QUIET, BTN_SECONDARY, Field, INPUT_CLS, LoadError } from "@/components/ui/Controls";
import { Skeleton } from "@/components/ui/Skeleton";
import { Card, GRID } from "../home/shared";
import { daysUntil, plural, shortDate } from "../home/todo";
import { dayLabel, errorText, useLoad } from "./shared";

type Outcome = "" | "reviewed" | "reviewed_approved" | "reviewed_rejected";

export type Grant = {
  id: string;
  supplier_org_id: string;
  supplier_name: string;
  community_name: string;
  owner_org_name: string;
  recipient_org_name: string;
  /** The review belongs to this organisation, so it decides. */
  is_owner: boolean;
  status: "requested" | "approved" | "revoked";
  share_risks: boolean;
  share_notes: boolean;
  created_at: string;
  outcome: Outcome;
  score: number | null;
};

export type ReviewSharing = {
  grants: Grant[];
  /** Vendors this organisation asked about. Who was asked stays unknown. */
  asked?: { supplier_org_id: string; supplier_name: string; asked_at: string }[];
  /** Vendors it can ask about. */
  vendors?: { id: string; name: string }[];
};

type Review = {
  outcome: Outcome;
  score: number | null;
  not_met_count: number;
  product_name: string;
  reviewed_at: string;
  expires_at?: string;
  /** Missing when the owner does not share them. */
  notes?: string;
  risks?: { name: string; score: number }[];
};

export const needsAnswer = (g: Grant) => g.is_owner && g.status === "requested";

const GRANTS = "/api/v1/review-sharing/grants";
const OUTCOMES: Record<Outcome, { label: string; dot: string }> = {
  reviewed_approved: { label: "Approved", dot: "bg-[var(--positive)]" },
  reviewed_rejected: { label: "Rejected", dot: "bg-[var(--negative)]" },
  reviewed: { label: "Checked, not decided", dot: "bg-[var(--warning)]" },
  "": { label: "No review", dot: "bg-[var(--reply-none)]" },
};

const percent = (score: number | null) => (score === null ? "" : `${Math.round(score)}%`);

function Dot({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 text-[13px] text-[#39475C]">
      <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${color}`} />
      {children}
    </span>
  );
}

function Result({ review }: { review: Review }) {
  const { label, dot } = OUTCOMES[review.outcome];
  const over = !!review.expires_at && daysUntil(review.expires_at) < 0;
  const facts = [
    ["Result", <Dot key="r" color={dot}>{label}</Dot>],
    ["Score", percent(review.score) || "Not scored"],
    ...(review.score === null ? [] : [["Checks not met", String(review.not_met_count)]]),
    ["Reviewed", shortDate(review.reviewed_at)],
    ...(review.expires_at ? [[over ? "Ran out" : "Valid until", shortDate(review.expires_at)]] : []),
    ...(review.product_name ? [["Product", review.product_name]] : []),
  ] as [string, ReactNode][];
  return (
    <dl className="flex flex-wrap gap-x-8 gap-y-3">
      {facts.map(([name, value]) => (
        <div key={name}>
          <dt className="text-[13px] text-[#546174]">{name}</dt>
          <dd className={`mt-0.5 flex h-5 items-center text-[14px] font-medium tabular-nums ${name === "Ran out" ? "text-[#B32837]" : "text-[#172235]"}`}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Risks({ items }: { items: { name: string; score: number }[] }) {
  if (!items.length) return <p className="mt-1 text-[14px] text-[#39475C]">No open risks</p>;
  return (
    <ul className="mt-1 text-[14px]">
      {items.map((r, i) => (
        <li key={i} className="flex items-baseline justify-between gap-4 border-t border-[#172235]/8 py-2 first:border-t-0">
          <span className="min-w-0 text-[#172235] [overflow-wrap:anywhere]">{r.name}</span>
          <span className="shrink-0 text-[13px] tabular-nums text-[#546174]">{r.score} of 25</span>
        </li>
      ))}
    </ul>
  );
}

function LoadingReview() {
  return <div className="space-y-2"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>;
}

/** What another company agreed to share. */
function ReadReview({ id }: { id: string }) {
  const { data, error, reload } = useLoad<Review>(`${GRANTS}/${id}`);
  if (error) return <LoadError message={error} onRetry={reload} />;
  if (!data) return <LoadingReview />;
  return (
    <div className="space-y-4">
      <Result review={data} />
      {data.notes && (
        <div>
          <h4 className="text-[13px] font-normal tracking-normal! text-[#546174]">Their notes</h4>
          <p className="mt-1 max-w-[720px] whitespace-pre-line text-[14px] leading-[1.55] text-[#172235] [overflow-wrap:anywhere]">{data.notes}</p>
        </div>
      )}
      {data.risks && (
        <div>
          <h4 className="text-[13px] font-normal tracking-normal! text-[#546174]">Open risks they found, a higher number is worse</h4>
          <Risks items={data.risks} />
        </div>
      )}
    </div>
  );
}

/** Shows the owner exactly what the other company will see, to choose from. */
function ChooseWhatToShare({ grant, onSave, onCancel }: { grant: Grant; onSave: (choice: object) => Promise<void>; onCancel: () => void }) {
  const { data, error: loadError, reload } = useLoad<Review>(`${GRANTS}/${grant.id}`);
  const [risks, setRisks] = useState(grant.share_risks);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const shared = grant.status === "approved";
  useEffect(() => {
    if (data?.notes && (!shared || grant.share_notes)) setNotes(data.notes);
  }, [data]);

  if (loadError) return <LoadError message={loadError} onRetry={reload} />;
  if (!data) return <LoadingReview />;
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        const text = notes.trim();
        try {
          // Empty notes are not shared, but the ones already saved with the review are kept.
          await onSave({ status: "approved", share_risks: risks, share_notes: !!text, ...(text ? { notes: text } : {}) });
        } catch (err) {
          setError(errorText(err));
          setBusy(false);
        }
      }}
      className="space-y-5"
    >
      <div>
        <h4 className="mb-2 text-[14px] font-medium tracking-normal! text-[#172235]">{grant.recipient_org_name} will see your result</h4>
        <Result review={data} />
      </div>
      <div>
        <label className="flex w-fit items-center gap-2 text-[14px] font-medium text-[#172235]">
          <input type="checkbox" checked={risks} onChange={(e) => setRisks(e.target.checked)} className="h-4 w-4 accent-[#2456A2]" />
          Also show the open risks you found
        </label>
        {risks && <div className="pl-6"><Risks items={data.risks || []} /></div>}
      </div>
      <Field label="Notes (optional)" hint="Every company you share this review with sees the same notes. The vendor does not see them.">
        <textarea
          rows={3}
          maxLength={5000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Good support, but ask them about backups"
          className={`${INPUT_CLS} h-auto! resize-y py-2 leading-[1.5]`}
        />
      </Field>
      <p className="max-w-[640px] text-[13px] leading-[1.5] text-[#546174]">
        Only share with a company you know. They see your latest result and risks until you stop sharing, but never the vendor's answers or files.
      </p>
      {error && <p role="alert" className="text-[13px] text-[#B32837]">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={BTN_PRIMARY}>{shared ? "Save changes" : `Share with ${grant.recipient_org_name}`}</button>
        <button type="button" disabled={busy} onClick={onCancel} className={BTN_SECONDARY}>Cancel</button>
      </div>
    </form>
  );
}

function AskForm({ vendors, onAsk, onCancel }: { vendors: { id: string; name: string }[]; onAsk: (id: string) => Promise<void>; onCancel: () => void }) {
  const [vendor, setVendor] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await onAsk(vendor);
        } catch (err) {
          setError(errorText(err));
          setBusy(false);
        }
      }}
      className="grid gap-4"
    >
      <Field label="Which vendor?" hint="Only vendors connected to you on Chainmark are listed" className="max-w-[420px]">
        <select required autoFocus value={vendor} onChange={(e) => setVendor(e.target.value)} className={INPUT_CLS}>
          <option value="">Choose a vendor</option>
          {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
      </Field>
      <p className="max-w-[640px] text-[13px] leading-[1.5] text-[#546174]">
        Companies in your groups that reviewed this vendor see your company name and this vendor. Each one decides if it shares its review.
      </p>
      {error && <p role="alert" className="text-[13px] text-[#B32837]">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={BTN_PRIMARY}>Ask your groups</button>
        <button type="button" disabled={busy} onClick={onCancel} className={BTN_SECONDARY}>Cancel</button>
      </div>
    </form>
  );
}

export function SharedReviews({
  data,
  viewer,
  inGroup,
  reload,
  onChanged,
  onChooseGroup,
  onNotify,
}: {
  data: ReviewSharing;
  viewer: boolean;
  /** This organisation joined at least one group. */
  inGroup: boolean;
  reload: () => Promise<void>;
  /** The to-do list is out of date. */
  onChanged: () => void;
  onChooseGroup: () => void;
  onNotify: (message: string) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [choosing, setChoosing] = useState("");
  const [reading, setReading] = useState("");
  const [busy, setBusy] = useState(false);

  // A server from before this page does not send these two.
  const asked = data.asked || [];
  const known = data.vendors || [];
  const waiting = data.grants.filter(needsAnswer);
  const answered = data.grants.filter((g) => g.is_owner && g.status !== "requested");
  const askedIds = new Set(asked.map((a) => a.supplier_org_id));
  const vendors = known.filter((v) => !askedIds.has(v.id));

  async function ask(vendorId: string, vendorName: string) {
    await apiFetch(GRANTS, { method: "POST", body: JSON.stringify({ supplier_org_id: vendorId }) });
    await reload();
    setAsking(false);
    onNotify(`Your groups were asked about ${vendorName}`);
  }

  async function save(g: Grant, choice: object, done: string) {
    await apiFetch(`${GRANTS}/${g.id}`, { method: "PATCH", body: JSON.stringify(choice) });
    await reload();
    setChoosing("");
    onNotify(done);
    onChanged();
  }

  /** For buttons without a form of their own to show an error in. */
  async function press(work: () => Promise<void>) {
    setBusy(true);
    try {
      await work();
    } catch (e) {
      onNotify(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const share = (g: Grant) => (
    <div className="mt-4 rounded-[10px] border border-[#172235]/12 p-4">
      <ChooseWhatToShare
        grant={g}
        onCancel={() => setChoosing("")}
        onSave={(choice) => save(g, choice, g.status === "approved" ? "Your changes are saved" : `Shared with ${g.recipient_org_name}`)}
      />
    </div>
  );

  const canAsk = !viewer && inGroup && vendors.length > 0;
  let askHelp: ReactNode;
  if (viewer) askHelp = "Your account can only view. Ask a colleague with edit rights to ask for a review.";
  else if (!inGroup) askHelp = "Join a group first. Your request goes to the companies in your groups.";
  else if (!known.length) askHelp = "You can ask once a vendor is connected to you on Chainmark.";

  return (
    <div className={GRID}>
      {waiting.length > 0 && (
        <Card title="Waiting for your answer" hint="These companies use the same vendor and ask how you rated it" size="full">
          <ul>
            {waiting.map((g) => (
              <li key={g.id} className="border-t border-[#172235]/8 py-3 first:border-t-0">
                <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
                  <div className="min-w-0 flex-1 basis-[240px] [overflow-wrap:anywhere]">
                    <p className="text-[14px] font-medium leading-[1.4] text-[#172235]">{g.recipient_org_name} asks for your review of {g.supplier_name}</p>
                    <p className="mt-0.5 text-[13px] text-[#546174]">{g.community_name} · asked {dayLabel(g.created_at)}</p>
                  </div>
                  {!viewer && choosing !== g.id && (
                    <div className="flex flex-wrap gap-2">
                      <button type="button" disabled={busy} onClick={() => setChoosing(g.id)} className={BTN_PRIMARY}>Choose what to share</button>
                      <button type="button" disabled={busy} onClick={() => press(() => save(g, { status: "revoked" }, `You did not share with ${g.recipient_org_name}`))} className={BTN_SECONDARY}>Decline</button>
                    </div>
                  )}
                </div>
                {choosing === g.id && share(g)}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card
        title="Reviews from other companies"
        hint="See how companies in your groups rated a vendor you use"
        action={asked.length > 0 && canAsk && !asking ? { label: "Ask about a vendor", onClick: () => setAsking(true) } : undefined}
        size="wide"
      >
        {asking && (
          <div className={asked.length ? "mb-4 border-b border-[#172235]/8 pb-6 pt-1" : "pt-1"}>
            <AskForm vendors={vendors} onCancel={() => setAsking(false)} onAsk={(id) => ask(id, vendors.find((v) => v.id === id)?.name || "the vendor")} />
          </div>
        )}
        {asked.length === 0 ? !asking && (
          <>
            <p className="max-w-[560px] text-[14px] leading-[1.5] text-[#39475C]">
              Another company may have checked your vendor already. Ask your groups, and read the result, notes and risks of every company that agrees to share.
            </p>
            {askHelp && <p className="mt-3 text-[13px] text-[#546174]">{askHelp}</p>}
            {canAsk && <button type="button" onClick={() => setAsking(true)} className={`mt-4 ${BTN_PRIMARY}`}>Ask for a review</button>}
            {!viewer && !inGroup && <button type="button" onClick={onChooseGroup} className={`mt-4 ${BTN_PRIMARY}`}>Choose a group</button>}
          </>
        ) : (
          <ul>
            {asked.map((a) => {
              const shared = data.grants.filter((g) => !g.is_owner && g.supplier_org_id === a.supplier_org_id);
              return (
                <li key={a.supplier_org_id} className="border-t border-[#172235]/8 py-4 first:border-t-0 first:pt-2 last:pb-0">
                  <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1">
                    <div className="min-w-0">
                      <h3 className="text-[15px] font-medium tracking-normal! text-[#172235] [overflow-wrap:anywhere]">{a.supplier_name}</h3>
                      <p className="mt-0.5 text-[13px] text-[#546174]">
                        Asked {dayLabel(a.asked_at)} · {shared.length ? `${plural(shared.length, "company", "companies")} shared a review` : "no review shared yet"}
                      </p>
                    </div>
                    {!viewer && inGroup && (
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`Ask again about ${a.supplier_name}`}
                        title="Asks companies that joined your groups since"
                        onClick={() => press(() => ask(a.supplier_org_id, a.supplier_name))}
                        className={`-mx-2.5 ${BTN_QUIET}`}
                      >
                        Ask again
                      </button>
                    )}
                  </div>
                  {shared.length > 0 && (
                    <ul className="mt-3 space-y-2">
                      {shared.map((g) => {
                        const on = reading === g.id;
                        const { label, dot } = OUTCOMES[g.outcome];
                        return (
                          <li key={g.id} className="rounded-[10px] border border-[#172235]/12">
                            <button
                              type="button"
                              aria-expanded={on}
                              onClick={() => setReading(on ? "" : g.id)}
                              className="flat grid w-full grid-cols-[minmax(0,1fr)_16px] items-center gap-x-4 rounded-[10px] px-4 py-3 text-left hover:bg-[#DFE8F6]"
                            >
                              <span className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-1">
                                <span className="text-[14px] font-medium text-[#172235] [overflow-wrap:anywhere]">{g.owner_org_name}</span>
                                <Dot color={dot}>{[label, percent(g.score)].filter(Boolean).join(" · ")}</Dot>
                              </span>
                              <ChevronDown aria-hidden="true" className={`h-4 w-4 text-[#546174] transition-transform duration-150 ${on ? "rotate-180" : ""}`} strokeWidth={1.5} />
                            </button>
                            {on && <div className="border-t border-[#172235]/8 p-4"><ReadReview id={g.id} /></div>}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {asked.length > 0 && <p className="mt-4 text-[13px] leading-[1.45] text-[#546174]">You see a company here only after it agrees to share</p>}
      </Card>

      <Card title="What you share" hint="Your reviews that other companies asked for" size="side">
        {answered.length === 0 ? (
          <p className="py-3 text-[14px] leading-[1.5] text-[#546174]">Nothing yet. When a company asks for one of your reviews, you choose what it can see.</p>
        ) : (
          <ul>
            {answered.map((g) => (
              <li key={g.id} className="border-t border-[#172235]/8 py-3 first:border-t-0">
                <p className="text-[14px] font-medium leading-[1.4] text-[#172235] [overflow-wrap:anywhere]">{g.supplier_name}</p>
                <Dot color={g.status === "approved" ? "bg-[var(--positive)]" : "bg-[var(--reply-none)]"}>
                  {g.status === "approved" ? `Shared with ${g.recipient_org_name}` : `Not shared with ${g.recipient_org_name}`}
                </Dot>
                {!viewer && choosing !== g.id && (
                  <div className="-ml-2.5 mt-1 flex flex-wrap">
                    {g.status === "approved" ? (
                      <>
                        <button type="button" disabled={busy} onClick={() => setChoosing(g.id)} className={BTN_QUIET}>Change</button>
                        <button type="button" disabled={busy} onClick={() => press(() => save(g, { status: "revoked" }, `No longer shared with ${g.recipient_org_name}`))} className={BTN_QUIET}>Stop sharing</button>
                      </>
                    ) : (
                      <button type="button" disabled={busy} onClick={() => setChoosing(g.id)} className={BTN_QUIET}>Share after all</button>
                    )}
                  </div>
                )}
                {choosing === g.id && share(g)}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
