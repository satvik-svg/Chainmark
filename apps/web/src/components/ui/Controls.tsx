"use client";

import { useState } from "react";
import { Check, Copy, Search, type LucideIcon } from "lucide-react";

export const INPUT_CLS =
  "h-9 rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] px-3 text-[13px] font-normal text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/50 focus:outline-none";

const BTN_BASE =
  "inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[8px] text-[13px] font-medium transition-[background-color,transform] duration-150 active:scale-[0.98] disabled:opacity-50";

export const BTN_PRIMARY = `${BTN_BASE} bg-[#172235] px-4 text-white hover:bg-[#304663]`;
export const BTN_SECONDARY = `${BTN_BASE} border border-[#172235]/12 bg-[#E1E9F7] px-3.5 text-[#172235] hover:bg-[#CCD7E8]`;
/** For actions repeated on every row, so the rows stay quiet. */
export const BTN_QUIET = `${BTN_BASE} flat px-2.5 text-[#2456A2] hover:bg-[#E1E9F7]`;

export const CARD_CLS = "rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8]";

/** Page title, one sentence on what the page is for, and its main action. */
export function PageHeader({ title, description, children }: { title: string; description: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 max-w-[720px]">
        <h1 className="text-[28px] font-medium tracking-[-0.02em] text-[#172235]">{title}</h1>
        <p className="mt-1 text-[14px] leading-[1.5] text-[#546174]">{description}</p>
      </div>
      {children}
    </div>
  );
}

/** How the page works, in three short steps. */
export function Steps({ items }: { items: [title: string, text: string][] }) {
  return (
    <ol className="grid gap-x-8 gap-y-4 border-y border-[#172235]/8 py-4 text-[13px] leading-[1.45] text-[#546174] sm:grid-cols-3">
      {items.map(([title, text], i) => (
        <li key={title} className="flex gap-3">
          <span aria-hidden="true" className="text-[20px] font-medium leading-none tabular-nums text-[#2456A2]">{i + 1}</span>
          <span>
            <span className="block font-medium text-[#172235]">{title}</span>
            {text}
          </span>
        </li>
      ))}
    </ol>
  );
}

export type SectionTab<T extends string> = { key: T; label: string; about: string; icon: LucideIcon; count?: number };

const TAB_COLUMNS: Record<number, string> = { 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "grid-cols-2 lg:grid-cols-4" };

/** The parts of a page, each with a line on what it is for. */
export function SectionTabs<T extends string>({
  label,
  items,
  value,
  onChange,
  ref,
}: {
  label: string;
  items: readonly SectionTab<T>[];
  value: T;
  onChange: (key: T) => void;
  ref?: React.Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={ref}
      role="tablist"
      aria-label={label}
      className={`grid scroll-mt-4 gap-px overflow-hidden rounded-[14px] border border-[#172235]/8 bg-[var(--border-hairline)] ${TAB_COLUMNS[items.length]}`}
    >
      {items.map(({ key, label, about, icon: Icon, count }) => {
        const on = value === key;
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(key)}
            className={`flat flex items-start gap-3 px-4 py-3 text-left transition-colors duration-150 ${
              on ? "bg-[#E1E9F7] shadow-[inset_0_-2px_0_var(--accent)]" : "bg-[var(--bg-canvas)] hover:bg-[#DFE8F6]"
            }`}
          >
            <Icon aria-hidden="true" className={`mt-px h-[18px] w-[18px] shrink-0 max-sm:hidden ${on ? "text-[#2456A2]" : "text-[#546174]"}`} strokeWidth={1.5} />
            <span className="min-w-0">
              <span className="block text-[14px] font-medium leading-5 text-[#172235]">
                {label}
                {!!count && <span className="ml-1.5 font-normal tabular-nums text-[#2456A2]">{count}</span>}
              </span>
              <span className="block text-[12px] leading-[1.45] text-[#546174]">{about}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function Field({
  label,
  hint,
  className = "",
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={`grid min-w-0 content-start gap-1.5 text-[13px] font-medium text-[#172235] ${className}`}>
      {label}
      {children}
      {hint && <span className="text-[12px] font-normal leading-[1.45] text-[#546174]">{hint}</span>}
    </label>
  );
}

export function SearchInput({
  label,
  value,
  onChange,
  className = "",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <div className={`relative min-w-0 ${className}`}>
      <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#546174]" strokeWidth={1.5} />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        // Searching inside a form must not submit it.
        onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
        className={`w-full pl-9 ${INPUT_CLS}`}
      />
    </div>
  );
}

/** A secret or address the user has to take elsewhere. */
export function CopyValue({ label, value, note }: { label: string; value: string; note?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-[10px] border border-[#172235]/12 p-3 text-[13px]">
      <div className="font-medium text-[#172235]">{label}</div>
      <div className="mt-1.5 flex items-start justify-between gap-3">
        <code className="min-w-0 break-all pt-2 font-mono text-[12px] text-[#39475C]">{value}</code>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setCopied(true);
            } catch {
              // Clipboard access can be refused; the value stays selectable.
            }
          }}
          className={BTN_SECONDARY}
        >
          {copied ? <Check className="h-4 w-4" strokeWidth={1.5} /> : <Copy className="h-4 w-4" strokeWidth={1.5} />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      {note && <p className="mt-1.5 text-[12px] text-[#546174]">{note}</p>}
    </div>
  );
}

/** One choice out of a few, shown side by side. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: T | null;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          disabled={disabled}
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={`flat min-h-9 rounded-[8px] border px-3 text-[13px] transition-colors duration-150 disabled:opacity-50 ${
            value === o.value
              ? "border-[#2456A2]/50 bg-[#DFE8F6] font-medium text-[#2456A2]"
              : "border-[#172235]/12 text-[#39475C] hover:bg-[#DFE8F6]"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#B32837]/30 bg-[#FFF4F4] px-4 py-3 text-[13px] text-[#9E2230]">
      <span>{message}</span>
      <button type="button" onClick={onRetry} className={BTN_PRIMARY}>Try again</button>
    </div>
  );
}
