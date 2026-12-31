"use client";

import type { ReactNode } from "react";
import { ChevronRight, type LucideIcon } from "lucide-react";
import { MetricIcon, type MetricIconKind } from "@/components/ui/MetricIcon";
import { CARD_CLS } from "@/components/ui/Controls";
import type { Go, NavKey, NavOptions } from "../nav";
import type { TodoItem } from "./todo";

/**
 * Both home pages sit on this grid of 12 columns with one gutter, so every card
 * edge lines up with the ones above and below it.
 */
export const GRID = "grid grid-cols-12 gap-4 xl:gap-6";
const WIDE = "col-span-12 xl:col-span-8";
const SIDE = "col-span-12 xl:col-span-4";

const ROW = "flat group -mx-3 grid w-[calc(100%+24px)] items-center gap-x-4 rounded-[10px] px-3 py-3 text-left hover:bg-[#F1F4F8]";

export function attentionTitle(count: number): string {
  if (count === 0) return "Nothing needs your attention";
  return count === 1 ? "1 thing needs your attention" : `${count} things need your attention`;
}

export function Banner({ title, text, art }: { title: string; text: string; art: "lighthouse" | "step-01" }) {
  return (
    <div className="overview-banner col-span-12">
      <div className="min-w-0">
        <h1 className="text-[28px] font-medium leading-[1.15] text-[#172235]">{title}</h1>
        <p className="mt-2 text-[14px] leading-[1.5] text-[#39475C]">{text}</p>
      </div>
      <i aria-hidden="true" className={`etch ${art}`} />
    </div>
  );
}

export type Stat = {
  icon: MetricIconKind;
  label: string;
  /** null while the number is not known. */
  value: string | null;
  meta: string;
  alert?: boolean;
  nav: NavKey;
  opts?: NavOptions;
};

export function Stats({ items, go }: { items: Stat[]; go: Go }) {
  return (
    <div className={`readings col-span-12 ${GRID}`}>
      {items.map((s) => (
        <div key={s.label} className="col-span-6 flex flex-col bg-[#F1F4F8] xl:col-span-3">
          <div className="cm-kpi-head min-h-[38px] items-start">
            {/* The whole card opens the page behind the number. A transform on press
                would shrink that area to the label and lose the click. */}
            <button
              type="button"
              onClick={() => go(s.nav, s.opts)}
              className="flat min-h-0! transform-none! text-left text-[13px] text-[#39475C] after:absolute after:inset-0 after:rounded-[14px] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-[#2456A2]"
            >
              {s.label}
            </button>
            <MetricIcon kind={s.icon} />
          </div>
          <div className="mt-3 font-mono text-[30px] font-medium leading-none tabular-nums text-[#172235]">{s.value ?? "–"}</div>
          <div className={`mt-3 text-[13px] leading-[1.4] ${s.value !== null && s.alert ? "text-[#B32837]" : "text-[#546174]"}`}>
            {s.value === null ? "Not available right now" : s.meta}
          </div>
        </div>
      ))}
    </div>
  );
}

export function Card({
  title,
  hint,
  action,
  size,
  children,
}: {
  title: string;
  hint?: string;
  action?: { label: string; onClick: () => void };
  size: "wide" | "side" | "full";
  children: ReactNode;
}) {
  return (
    <div className={`${CARD_CLS} flex flex-col p-4 sm:p-6 ${size === "wide" ? WIDE : size === "side" ? SIDE : "col-span-12"}`}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-[16px] font-medium text-[#172235]">{title}</h2>
          {hint && <p className="mt-1 text-[13px] leading-[1.45] text-[#546174]">{hint}</p>}
        </div>
        {action && (
          <button type="button" onClick={action.onClick} className="flat min-h-0! shrink-0 whitespace-nowrap text-[13px] font-medium leading-[24px] text-[#2456A2] hover:underline">
            {action.label}
          </button>
        )}
      </div>
      <div className="mt-3 flex-1">{children}</div>
    </div>
  );
}

export function TodoList({ items, go, stacked = false }: { items: TodoItem[]; go: Go; stacked?: boolean }) {
  return (
    <ul>
      {items.map((item) => {
        const when = item.when && (
          <span className={`text-[13px] tabular-nums ${stacked ? "mt-1 block" : "mt-1 block sm:mt-0 sm:text-right"} ${item.late ? "font-medium text-[#B32837]" : "text-[#546174]"}`}>
            {item.when}
          </span>
        );
        const words = (
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <span className="block text-[14px] font-medium leading-[1.4] text-[#172235]">{item.title}</span>
            <span className="mt-0.5 line-clamp-2 text-[13px] leading-[1.45] text-[#546174]">{item.detail}</span>
          </span>
        );
        const layout = stacked ? "grid-cols-[minmax(0,1fr)_16px]" : "grid-cols-[minmax(0,1fr)_16px] sm:grid-cols-[minmax(0,1fr)_auto_16px]";
        const body = stacked ? (
          <span className="min-w-0">{words}{when}</span>
        ) : (
          <>
            {words}
            {when ? <span className="col-start-1 row-start-2 sm:col-start-2 sm:row-start-1">{when}</span> : <span className="hidden sm:block" />}
          </>
        );
        return (
          <li key={item.id} className="border-t border-[#172235]/8 first:border-t-0">
            <button type="button" onClick={() => go(item.nav, item.opts)} className={`${ROW} ${layout}`}>
              {body}
              <ChevronRight aria-hidden="true" className="col-start-2 row-span-2 row-start-1 h-4 w-4 text-[#546174] sm:row-span-1 sm:col-start-auto" strokeWidth={1.5} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** What people come to do, in their words, with the menu name of the page that does it. */
export function CommonTasks({ items, go }: { items: { icon: LucideIcon; label: string; page: string; nav: NavKey }[]; go: Go }) {
  return (
    <Card title="Common tasks" size="side">
      <ul>
        {items.map(({ icon: Icon, label, page, nav }) => (
          <li key={label} className="border-t border-[#172235]/8 first:border-t-0">
            <button type="button" onClick={() => go(nav)} className={`${ROW} grid-cols-[16px_minmax(0,1fr)_16px]`}>
              <Icon aria-hidden="true" className="h-4 w-4 text-[#546174]" strokeWidth={1.5} />
              <span className="min-w-0">
                <span className="block text-[14px] font-medium leading-[1.4] text-[#172235]">{label}</span>
                <span className="mt-0.5 block text-[13px] text-[#546174]">{page}</span>
              </span>
              <ChevronRight aria-hidden="true" className="h-4 w-4 text-[#546174]" strokeWidth={1.5} />
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export type Company = { id: string; name: string; website: string; importance?: string; status: ReactNode; open?: () => void };

/** Vendors or clients in 12 columns: name 6, importance 3, status 3. */
export function CompanyList({ head, rows }: { head: [string, string, string] | [string, string]; rows: Company[] }) {
  const middle = head.length === 3;
  const name = middle ? "col-span-7 sm:col-span-6" : "col-span-7 sm:col-span-8";
  const last = middle ? "col-span-5 sm:col-span-3" : "col-span-5 sm:col-span-4";
  return (
    <>
      <div aria-hidden="true" className="grid grid-cols-12 gap-x-4 pb-2 pr-8 text-[13px] text-[#546174] max-sm:hidden">
        <span className={name}>{head[0]}</span>
        {middle && <span className="col-span-3">{head[1]}</span>}
        <span className={last}>{head[head.length - 1]}</span>
      </div>
      <ul className="sm:border-t sm:border-[#172235]/8">
        {rows.map((c) => {
          const cells = (
            <span className="grid min-w-0 grid-cols-12 items-center gap-x-4">
              <span className={`min-w-0 ${name}`}>
                <span className="block truncate text-[14px] font-medium leading-[1.4] text-[#172235]">{c.name}</span>
                <span className="mt-0.5 block truncate text-[13px] text-[#546174]">{c.website}</span>
              </span>
              {middle && <span className="col-span-3 text-[13px] text-[#39475C] max-sm:hidden">{c.importance}</span>}
              <span className={`flex ${last}`}>{c.status}</span>
            </span>
          );
          return (
            <li key={c.id} className="border-t border-[#172235]/8 first:border-t-0">
              {c.open ? (
                <button type="button" onClick={c.open} className={`${ROW} grid-cols-[minmax(0,1fr)_16px]`}>
                  {cells}
                  <ChevronRight aria-hidden="true" className="h-4 w-4 text-[#546174]" strokeWidth={1.5} />
                </button>
              ) : (
                <div className="-mx-3 grid grid-cols-[minmax(0,1fr)_16px] items-center gap-x-4 px-3 py-3">{cells}</div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

export type Step = { title: string; text: string; status?: string; done?: boolean; actions?: ReactNode };

/** What a new account does first. */
export function FirstSteps({ items, children }: { items: [Step, Step, Step]; children?: ReactNode }) {
  return (
    <Card title="Start here" hint="Three steps, in this order" size="full">
      <ol className={`${GRID} pt-3`}>
        {items.map((s, i) => (
          <li key={s.title} className="col-span-12 flex flex-col border-t border-[#172235]/12 pt-4 md:col-span-4">
            <span aria-hidden="true" className="text-[24px] font-medium leading-none tabular-nums text-[#2456A2]">{i + 1}</span>
            <h3 className="mt-3 text-[15px] font-medium text-[#172235]">{s.title}</h3>
            <p className="mt-1 text-[14px] leading-[1.5] text-[#39475C]">{s.text}</p>
            {s.status && <p className={`mt-2 text-[13px] ${s.done ? "text-[#15604D]" : "text-[#546174]"}`}>{s.status}</p>}
            {s.actions && <div className="mt-4 flex flex-wrap gap-2">{s.actions}</div>}
          </li>
        ))}
      </ol>
      {children}
    </Card>
  );
}
