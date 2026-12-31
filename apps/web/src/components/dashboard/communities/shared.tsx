"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { apiFetch } from "@/lib/api";
import { BTN_PRIMARY, BTN_SECONDARY, Field, INPUT_CLS, LoadError } from "@/components/ui/Controls";
import { TableRowsSkeleton } from "@/components/ui/Skeleton";
import { shortDate } from "../home/todo";

export const errorText = (e: any): string => e?.message || "That did not work. Please try again.";

/** "today", "yesterday" or a date, as the reader's own calendar counts days. */
export function dayLabel(iso: string): string {
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(new Date()) - midnight(new Date(iso))) / 86_400_000);
  if (days <= 0) return "today";
  return days === 1 ? "yesterday" : shortDate(iso);
}

export type Loaded<T> = { data?: T; error: string; reload: () => Promise<void> };

/** Loads again when `tick` changes: something new happened in the workspace. */
export function useLoad<T>(path: string, tick = 0): Loaded<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const reload = useCallback(async () => {
    try {
      setData(await apiFetch<T>(path));
      setError("");
    } catch (e) {
      setError(errorText(e));
    }
  }, [path]);
  useEffect(() => { reload(); }, [reload, tick]);
  return { data, error, reload };
}

/** What was loaded, or the reason it is missing with a way to try again. */
export function Section<T>({ from, children }: { from: Loaded<T>; children: (data: T) => ReactNode }) {
  return (
    <div className="space-y-4">
      {from.error && <LoadError message={from.error} onRetry={from.reload} />}
      {from.data ? children(from.data) : !from.error && <TableRowsSkeleton rows={4} cols={2} />}
    </div>
  );
}

export type Draft = { title: string; body: string };
export const NEW_DRAFT: Draft = { title: "", body: "" };

/** A title and a message, for a post to a group and for a notice to subsidiaries. */
export function MessageForm({
  draft,
  onChange,
  example,
  bodyLabel,
  readers,
  send,
  onSend,
  onCancel,
}: {
  draft: Draft;
  onChange: (draft: Draft) => void;
  example: string;
  bodyLabel: string;
  /** Who will be able to read it. */
  readers: string;
  send: string;
  onSend: () => Promise<void>;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await onSend();
        } catch (err) {
          setError(errorText(err));
          setBusy(false);
        }
      }}
      className="grid gap-4"
    >
      <Field label="Title">
        <input
          required
          autoFocus
          maxLength={200}
          value={draft.title}
          onChange={(e) => onChange({ ...draft, title: e.target.value })}
          placeholder={example}
          className={INPUT_CLS}
        />
      </Field>
      <Field label={bodyLabel} hint={readers}>
        <textarea
          required
          rows={4}
          maxLength={10000}
          value={draft.body}
          onChange={(e) => onChange({ ...draft, body: e.target.value })}
          className={`${INPUT_CLS} h-auto! resize-y py-2 leading-[1.5]`}
        />
      </Field>
      {error && <p role="alert" className="text-[13px] text-[#B32837]">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={BTN_PRIMARY}>{send}</button>
        <button type="button" disabled={busy} onClick={onCancel} className={BTN_SECONDARY}>Cancel</button>
      </div>
    </form>
  );
}

export type Message = { id: string; title: string; body: string; created_at: string };

/** Newest first, as the server sends them. `heading` is the level that fits the page around it. */
export function Messages({ items, heading: Title = "h3" }: { items: (Message & { from?: string })[]; heading?: "h3" | "h5" }) {
  return (
    <ul>
      {items.map((m) => (
        <li key={m.id} className="border-t border-[#172235]/8 py-4 [overflow-wrap:anywhere] first:border-t-0 first:pt-0 last:pb-0">
          <Title className="text-[15px] font-medium leading-[1.4] tracking-normal! text-[#172235]">{m.title}</Title>
          <p className="mt-0.5 text-[13px] text-[#546174]">
            {m.from && `${m.from} · `}
            <time dateTime={m.created_at}>{dayLabel(m.created_at)}</time>
          </p>
          <p className="mt-2 max-w-[720px] whitespace-pre-line text-[14px] leading-[1.55] text-[#39475C]">{m.body}</p>
        </li>
      ))}
    </ul>
  );
}
