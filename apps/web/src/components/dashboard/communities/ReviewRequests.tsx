"use client";

import { useState, type ReactNode } from "react";
import { apiFetch } from "@/lib/api";
import { BTN_PRIMARY, BTN_QUIET, BTN_SECONDARY } from "@/components/ui/Controls";
import { Card, GRID } from "../home/shared";
import { dayLabel, errorText } from "./shared";

export type Grant = {
  id: string;
  community_name: string;
  supplier_name: string;
  owner_org_name: string;
  recipient_org_name: string;
  /** The review belongs to this organisation, so it decides. */
  is_owner: boolean;
  status: "requested" | "approved" | "revoked";
  created_at: string;
};

export const needsAnswer = (g: Grant) => g.is_owner && g.status === "requested";

const STATUS: Record<Grant["status"], { label: string; dot: string }> = {
  requested: { label: "Waiting for an answer", dot: "bg-[var(--warning)]" },
  approved: { label: "Approved", dot: "bg-[var(--positive)]" },
  revoked: { label: "Not shared", dot: "bg-[var(--reply-none)]" },
};

function Status({ value }: { value: Grant["status"] }) {
  const { label, dot } = STATUS[value];
  return (
    <span className="inline-flex items-center gap-2 text-[13px] text-[#39475C]">
      <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

function Row({ title, grant, children }: { title: string; grant: Grant; children: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-[#172235]/8 py-3 first:border-t-0">
      <div className="min-w-0 flex-1 basis-[240px] [overflow-wrap:anywhere]">
        <p className="text-[14px] font-medium leading-[1.4] text-[#172235]">{title}</p>
        <p className="mt-0.5 text-[13px] text-[#546174]">{grant.community_name} · asked {dayLabel(grant.created_at)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </li>
  );
}

export function ReviewRequests({
  grants,
  viewer,
  reload,
  onNotify,
}: {
  grants: Grant[];
  viewer: boolean;
  reload: () => Promise<void>;
  onNotify: (message: string) => void;
}) {
  const [busy, setBusy] = useState("");
  const waiting = grants.filter(needsAnswer);
  const answered = grants.filter((g) => g.is_owner && g.status !== "requested");
  const mine = grants.filter((g) => !g.is_owner);

  async function answer(g: Grant, status: "approved" | "revoked", done: string) {
    setBusy(g.id);
    try {
      await apiFetch(`/api/v1/review-sharing/grants/${g.id}`, { method: "PATCH", body: JSON.stringify({ status }) });
      await reload();
      onNotify(done);
    } catch (e) {
      onNotify(errorText(e));
    } finally {
      setBusy("");
    }
  }

  return (
    <div className={GRID}>
      <Card title="Waiting for your answer" hint="Companies in your groups that asked for your review of a vendor" size={mine.length ? "wide" : "full"}>
        {waiting.length === 0 ? (
          <p className="py-3 text-[14px] text-[#546174]">Nobody is waiting for an answer</p>
        ) : (
          <ul>
            {waiting.map((g) => (
              <Row key={g.id} title={`${g.recipient_org_name} asks for your review of ${g.supplier_name}`} grant={g}>
                {viewer ? <Status value={g.status} /> : (
                  <>
                    <button type="button" disabled={!!busy} onClick={() => answer(g, "approved", `Approved for ${g.recipient_org_name}`)} className={BTN_PRIMARY}>Approve</button>
                    <button type="button" disabled={!!busy} onClick={() => answer(g, "revoked", `Declined for ${g.recipient_org_name}`)} className={BTN_SECONDARY}>Decline</button>
                  </>
                )}
              </Row>
            ))}
          </ul>
        )}
      </Card>

      {mine.length > 0 && (
        <Card title="You asked others" hint="Reviews your company asked for" size="side">
          <ul>
            {mine.map((g) => (
              <Row key={g.id} title={`${g.owner_org_name}'s review of ${g.supplier_name}`} grant={g}><Status value={g.status} /></Row>
            ))}
          </ul>
        </Card>
      )}

      {answered.length > 0 && (
        <Card title="Already answered" hint="You can change your answer at any time" size="full">
          <ul>
            {answered.map((g) => (
              <Row key={g.id} title={`${g.recipient_org_name} asked for your review of ${g.supplier_name}`} grant={g}>
                <Status value={g.status} />
                {!viewer && (g.status === "approved" ? (
                  <button type="button" disabled={!!busy} onClick={() => answer(g, "revoked", `No longer shared with ${g.recipient_org_name}`)} className={BTN_QUIET}>Stop sharing</button>
                ) : (
                  <button type="button" disabled={!!busy} onClick={() => answer(g, "approved", `Approved for ${g.recipient_org_name}`)} className={BTN_QUIET}>Approve</button>
                ))}
              </Row>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
