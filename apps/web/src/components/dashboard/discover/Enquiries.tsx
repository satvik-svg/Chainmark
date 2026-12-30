"use client";

import { CARD_CLS } from "@/components/ui/Controls";
import type { Enquiry } from "../useDirectory";
import { Empty, LinkButton } from "./shared";

const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
export const enquiryKind = (e: Enquiry) => `${e.kind === "access" ? "Asked to see results" : "Question"} · ${shortDate(e.created_at)}`;

function enquiryStatus(e: Enquiry): { label: string; dot: string } {
  if (e.status === "pending") return { label: "Waiting for reply", dot: "bg-[var(--warning)]" };
  if (e.status === "accepted") return { label: e.kind === "access" ? "Results shared" : "Accepted", dot: "bg-[var(--positive)]" };
  return { label: e.status === "blocked" ? "Blocked by the vendor" : "Declined", dot: "bg-[var(--negative)]" };
}

export function EnquiryStatus({ enquiry }: { enquiry: Enquiry }) {
  const { label, dot } = enquiryStatus(enquiry);
  return (
    <span className="inline-flex items-center gap-2 text-[13px] text-[#39475C]">
      <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

/** What was asked, and the answer under it. */
export function Conversation({ enquiry: e }: { enquiry: Enquiry }) {
  return (
    <div className="min-w-0 text-[13px] leading-[1.5]">
      <p className="whitespace-pre-wrap break-words text-[#39475C]">{e.message}</p>
      {e.reply && (
        <div className="mt-2 border-l-2 border-[#2456A2]/50 pl-3">
          <span className="text-[#546174]">Their reply</span>
          <p className="whitespace-pre-wrap break-words text-[#172235]">{e.reply}</p>
        </div>
      )}
    </div>
  );
}

export function Enquiries({
  enquiries,
  canOpen,
  onOpen,
  onFind,
}: {
  enquiries: Enquiry[];
  canOpen: (supplierId: string) => boolean;
  onOpen: (supplierId: string) => void;
  onFind: () => void;
}) {
  if (!enquiries.length) {
    return (
      <Empty title="You have not contacted a vendor yet" text="Open a vendor and press Ask a question. The reply shows here.">
        <LinkButton onClick={onFind}>Find vendors</LinkButton>
      </Empty>
    );
  }
  const waiting = enquiries.filter((e) => e.status === "pending");
  return (
    <div className="space-y-8">
      {([["Waiting for a reply", waiting], ["Answered", enquiries.filter((e) => e.status !== "pending")]] as const).map(([title, list]) => list.length > 0 && (
        <section key={title} aria-label={title} className="space-y-3">
          <h2 className="text-[16px] font-medium tracking-normal! text-[#172235]">
            {title} <span className="text-[13px] font-normal tabular-nums text-[#546174]">{list.length}</span>
          </h2>
          <ul className={`${CARD_CLS} divide-y divide-[#172235]/8 bg-[var(--bg-canvas)]!`}>
            {list.map((e) => (
              <li key={e.id} className="grid gap-x-6 gap-y-3 px-4 py-4 sm:px-5 md:grid-cols-[240px_minmax(0,1fr)]">
                <div className="text-[13px] leading-5 text-[#546174]">
                  {canOpen(e.supplier_id) ? (
                    <button type="button" onClick={() => onOpen(e.supplier_id)} className="flat min-h-0! text-left text-[15px] font-medium text-[#172235] hover:underline">{e.company}</button>
                  ) : (
                    <span className="text-[15px] font-medium text-[#172235]">{e.company}</span>
                  )}
                  <span className="block">{enquiryKind(e)}</span>
                  {/* The heading already says so for the ones that wait. */}
                  {e.status !== "pending" && <EnquiryStatus enquiry={e} />}
                </div>
                <Conversation enquiry={e} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
