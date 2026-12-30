"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/api";
import { BTN_PRIMARY, BTN_SECONDARY, Field, INPUT_CLS } from "@/components/ui/Controls";
import { Card, GRID } from "../home/shared";
import { plural } from "../home/todo";
import { type Draft, errorText, type Message, MessageForm, Messages, NEW_DRAFT } from "./shared";

export type CompanyGroup = {
  sub_entities: { id: string; name: string; domain: string; vendor_count: number; open_risks: number }[];
  rolled_up_vendors: number;
  rolled_up_risks: number;
  communications: Message[];
  /** Notices from this organisation's own parent. */
  received?: Message[];
};

function AddSubsidiary({ onAdded, onCancel }: { onAdded: (name: string) => Promise<void>; onCancel: () => void }) {
  const [form, setForm] = useState({ name: "", domain: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await apiFetch("/api/v1/federated/sub-entities", { method: "POST", body: JSON.stringify(form) });
          await onAdded(form.name.trim());
        } catch (err) {
          setError(errorText(err));
          setBusy(false);
        }
      }}
      className="grid grid-cols-12 gap-4"
    >
      <Field label="Company name" className="col-span-12 sm:col-span-6">
        <input required autoFocus maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Acme Europe" className={INPUT_CLS} />
      </Field>
      <Field label="Website (optional)" className="col-span-12 sm:col-span-6">
        <input value={form.domain} onChange={(e) => setForm({ ...form, domain: e.target.value })} placeholder="acme.eu" className={INPUT_CLS} />
      </Field>
      <p className="col-span-12 text-[13px] leading-[1.45] text-[#546174]">
        If you already manage this company on Chainmark, it is linked. If not, a new company is created and you become its owner.
      </p>
      {error && <p role="alert" className="col-span-12 text-[13px] text-[#B32837]">{error}</p>}
      <div className="col-span-12 flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={BTN_PRIMARY}>Add subsidiary</button>
        <button type="button" disabled={busy} onClick={onCancel} className={BTN_SECONDARY}>Cancel</button>
      </div>
    </form>
  );
}

const NAME = "col-span-6 min-w-0";
const NUMBER = "col-span-3 text-right tabular-nums";

export function Subsidiaries({
  group,
  admin,
  reload,
  onOrgsChanged,
  onNotify,
}: {
  group: CompanyGroup;
  admin: boolean;
  reload: () => Promise<void>;
  /** The list of organisations in the sidebar is out of date. */
  onOrgsChanged: () => void;
  onNotify: (message: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const companies = group.sub_entities;
  const sent = group.communications;
  const received = group.received || [];

  const form = adding && (
    <AddSubsidiary
      onCancel={() => setAdding(false)}
      onAdded={async (name) => {
        await reload();
        setAdding(false);
        onNotify(`${name} is now a subsidiary`);
        onOrgsChanged();
      }}
    />
  );

  return (
    <div className={GRID}>
      {received.length > 0 && (
        <Card title="From your parent company" hint="Security notices for your company" size="full">
          <div className="pt-1"><Messages items={received} /></div>
        </Card>
      )}

      {companies.length === 0 ? (
        <Card title="Add the companies your company owns" hint="For example, branches in other countries. If you have none, you can skip this." size="full">
          {form || (
            <>
              <ul className="list-disc space-y-1 pl-4 text-[14px] leading-[1.5] text-[#39475C]">
                <li>See their vendors and open risks in one place</li>
                <li>Send one security notice to all of them</li>
              </ul>
              {admin ? (
                <button type="button" onClick={() => setAdding(true)} className={`mt-4 ${BTN_PRIMARY}`}>Add a subsidiary</button>
              ) : (
                <p className="mt-4 text-[13px] text-[#546174]">Only an owner or admin can add a subsidiary</p>
              )}
            </>
          )}
        </Card>
      ) : (
        <Card
          title="Your subsidiaries"
          hint="Companies your company owns, with their vendors and open risks"
          action={admin && !adding ? { label: "Add a subsidiary", onClick: () => setAdding(true) } : undefined}
          size="wide"
        >
          {form && <div className="mb-4 border-b border-[#172235]/8 pb-6 pt-1">{form}</div>}
          <div role="table" aria-label="Your subsidiaries" className="text-[14px]">
            <div role="row" className="grid grid-cols-12 gap-x-4 py-2 text-[13px] text-[#546174]">
              <span role="columnheader" className={NAME}>Company</span>
              <span role="columnheader" className={NUMBER}>Vendors</span>
              <span role="columnheader" className={NUMBER}>Open risks</span>
            </div>
            {companies.map((c) => (
              <div key={c.id} role="row" className="grid grid-cols-12 items-center gap-x-4 border-t border-[#172235]/8 py-3 text-[#39475C]">
                <span role="cell" className={`${NAME} [overflow-wrap:anywhere]`}>
                  <span className="block font-medium leading-[1.4] text-[#172235]">{c.name}</span>
                  {c.domain && <span className="mt-0.5 block text-[13px] text-[#546174]">{c.domain}</span>}
                </span>
                <span role="cell" className={NUMBER}>{c.vendor_count}</span>
                <span role="cell" className={NUMBER}>{c.open_risks}</span>
              </div>
            ))}
            <div role="row" className="grid grid-cols-12 gap-x-4 border-t border-[#172235]/20 pt-3 font-medium text-[#172235]">
              <span role="cell" className={NAME}>Total for {plural(companies.length, "company", "companies")}</span>
              <span role="cell" className={NUMBER}>{group.rolled_up_vendors}</span>
              <span role="cell" className={NUMBER}>{group.rolled_up_risks}</span>
            </div>
          </div>
        </Card>
      )}

      {(companies.length > 0 || sent.length > 0) && (
        <Card
          title="Notices"
          hint="Messages you send to all your subsidiaries at once"
          action={admin && companies.length > 0 && !draft ? { label: "Write a notice", onClick: () => setDraft(NEW_DRAFT) } : undefined}
          size={companies.length ? "side" : "full"}
        >
          {draft && (
            <div className="mb-4 border-b border-[#172235]/8 pb-6 pt-1">
              <MessageForm
                draft={draft}
                onChange={setDraft}
                example="Turn on two-step sign-in by Friday"
                bodyLabel="What should they do?"
                readers={`Everyone in ${companies.length === 1 ? companies[0].name : `your ${companies.length} subsidiaries`} gets a notification.`}
                send="Send notice"
                onCancel={() => setDraft(undefined)}
                onSend={async () => {
                  await apiFetch("/api/v1/federated/communications", { method: "POST", body: JSON.stringify(draft) });
                  setDraft(undefined);
                  onNotify(`Notice sent to ${plural(companies.length, "subsidiary", "subsidiaries")}`);
                  await reload();
                }}
              />
            </div>
          )}
          {sent.length > 0 ? <div className="pt-1"><Messages items={sent} /></div> : !draft && <p className="py-3 text-[14px] text-[#546174]">No notices sent yet</p>}
        </Card>
      )}
      {!admin && companies.length > 0 && (
        <p className="col-span-12 text-[13px] text-[#546174]">Only an owner or admin can add a subsidiary or send a notice</p>
      )}
    </div>
  );
}
