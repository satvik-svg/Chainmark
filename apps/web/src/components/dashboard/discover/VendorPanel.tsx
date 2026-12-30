"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Bookmark, ChevronDown, X } from "lucide-react";
import { BTN_PRIMARY, BTN_SECONDARY, Field, INPUT_CLS, Segmented } from "@/components/ui/Controls";
import type { DirectoryData, Enquiry, Match, Vendor } from "../useDirectory";
import { Conversation, enquiryKind, EnquiryStatus } from "./Enquiries";
import { type Ask, ConnectionText, DEFAULT_FOLDER, type Item, isMet, keyOf, MatchSummary, MAX_COMPARE, modeOf, outcome, OutcomeText, regionsOf, type Save } from "./shared";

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
export function VendorPanel({
  vendor,
  startProduct,
  ask,
  data,
  enquiries,
  titles,
  optional,
  policyId,
  policyName,
  folders,
  viewer,
  selected,
  onCompare,
  save,
  onClose,
}: {
  vendor: Vendor;
  startProduct: string;
  ask: Ask;
  data: DirectoryData;
  enquiries: Enquiry[];
  titles: Record<string, string>;
  optional: Set<string>;
  policyId: string;
  policyName: string;
  folders: string[];
  viewer: boolean;
  selected: string[];
  onCompare: (key: string) => void;
  save: Save;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const contact = useRef<HTMLDivElement>(null);
  const message = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  const listId = useId();
  const [productId, setProductId] = useState(startProduct);
  const [busy, setBusy] = useState(false);
  // Shown inside the panel, because page notices sit behind an open panel.
  const [note, setNote] = useState<{ text: string; failed: boolean } | null>(null);
  const [text, setText] = useState("");
  const [kind, setKind] = useState<"contact" | "access">(ask === "access" ? "access" : "contact");
  const [folder, setFolder] = useState(vendor.Collection || DEFAULT_FOLDER);

  function goToContact() {
    contact.current?.scrollIntoView({ block: "center" });
    message.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    if (ask) goToContact();
  }, []);

  const product = vendor.Products.find((p) => p.id === productId);
  const item: Item = { ...vendor, product };
  const key = keyOf(item);
  const match = data.matches?.[key];
  const mode = modeOf(item);
  const linked = mode === "network_connected" || mode === "network_invited";
  const d = vendor.Details;
  const inCompare = selected.includes(key);
  const saved = !!vendor.Collection;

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
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {!viewer && (
            <>
              {linked ? (
                <span className="mr-1 font-medium"><ConnectionText mode={mode} /></span>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  title={`Invites the vendor and checks it against ${policyName}`}
                  onClick={() => act("connect", { existing_supplier_id: vendor.ID, product_id: productId, policy_id: policyId, standard_policy: !policyId }, `Invitation sent. ${vendor.Name} is now under Vendors.`)}
                  className={BTN_PRIMARY}
                >
                  Connect
                </button>
              )}
              <button type="button" onClick={goToContact} className={BTN_SECONDARY}>Ask a question</button>
              <button
                type="button"
                aria-pressed={saved}
                disabled={busy}
                onClick={async () => {
                  const done = await act("shortlist", saved ? { id: vendor.ID } : { id: vendor.ID, collection: DEFAULT_FOLDER }, saved ? "Removed from your shortlist" : "Added to your shortlist");
                  if (done) setFolder(DEFAULT_FOLDER);
                }}
                className={BTN_SECONDARY}
              >
                <Bookmark className={`h-4 w-4 text-[#2456A2] ${saved ? "fill-current" : ""}`} strokeWidth={1.5} />
                {saved ? "Shortlisted" : "Shortlist"}
              </button>
            </>
          )}
          <label
            title={!inCompare && selected.length >= MAX_COMPARE ? `You can compare up to ${MAX_COMPARE} vendors` : undefined}
            className="inline-flex min-h-9 cursor-pointer items-center gap-2 px-1.5 font-medium text-[#172235]"
          >
            <input type="checkbox" checked={inCompare} disabled={!inCompare && selected.length >= MAX_COMPARE} onChange={() => onCompare(key)} className="h-4 w-4 accent-[var(--accent)]" />
            Compare
          </label>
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
            <p className="mb-1 text-[#546174]">Checked against {policyName}</p>
            <MatchSummary match={match} large />
          </div>
        ) : (
          <p>This vendor keeps its control results private. {pending("access") ? "You asked to see them and are waiting for a reply." : viewer ? "" : "You can ask to see them below."}</p>
        )}
        {!viewer && !linked && <p className="text-[#546174]">Connect invites this vendor and adds it to your Vendors page</p>}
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

      {!viewer && saved && (
        <Section title="Shortlist folder">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              act("shortlist", { id: vendor.ID, collection: folder.trim() }, `Moved to ${folder.trim()}`);
            }}
            className="flex items-end gap-2"
          >
            <input required maxLength={80} pattern=".*\S.*" aria-label="Folder" list={listId} value={folder} onChange={(e) => setFolder(e.target.value)} className={`min-w-0 flex-1 ${INPUT_CLS}`} />
            <datalist id={listId}>{folders.map((c) => <option key={c} value={c} />)}</datalist>
            <button type="submit" disabled={busy || folder.trim() === vendor.Collection} className={BTN_SECONDARY}>Move</button>
          </form>
          <p className="text-[#546174]">Pick a folder or type a new name</p>
        </Section>
      )}

      {(!viewer || enquiries.length > 0) && (
        <div ref={contact}>
          <Section title="Enquiries">
            {enquiries.length > 0 && (
              <ul className="divide-y divide-[#172235]/8">
                {enquiries.map((e) => (
                  <li key={e.id} className="space-y-1 py-3 first:pt-0">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-[#546174]">
                      {enquiryKind(e)}
                      <EnquiryStatus enquiry={e} />
                    </div>
                    <Conversation enquiry={e} />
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
        </div>
      )}
    </dialog>
  );
}
