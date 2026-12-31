"use client";

import { Compass, FileClock, Flame, Network, Sliders } from "lucide-react";
import { formatLabel } from "@/lib/api";
import { StatusIndicator } from "@/components/ui/BrandMark";
import { BTN_PRIMARY, BTN_SECONDARY } from "@/components/ui/Controls";
import { HomeSkeleton } from "@/components/ui/Skeleton";
import type { Go } from "../nav";
import { attentionTitle, Banner, Card, CommonTasks, CompanyList, FirstSteps, GRID, Stats, TodoList } from "./shared";
import type { Todo } from "./todo";

const SHOWN = 5;

const TASKS = [
  { icon: Compass, label: "Find a new vendor", page: "Discover vendors", nav: "directory" as const },
  { icon: Flame, label: "Ask every vendor about a new threat", page: "Threats", nav: "threats" as const },
  { icon: Sliders, label: "Set the rules vendors must meet", page: "Policies", nav: "policies" as const },
  { icon: Network, label: "See who your vendors depend on", page: "Supply map", nav: "network" as const },
  { icon: FileClock, label: "Download a record of all activity", page: "Reports and history", nav: "insights" as const },
];

export function BuyerHome({
  loading,
  reporting,
  todo,
  connections,
  viewer,
  seeding,
  onLoadSample,
  go,
}: {
  loading: boolean;
  reporting: any;
  /** null when the to-do list could not be loaded. */
  todo: Todo | null;
  /** null when the vendors could not be loaded. */
  connections: any[] | null;
  viewer: boolean;
  seeding: boolean;
  onLoadSample: () => void;
  go: Go;
}) {
  if (loading && !reporting && !todo && !connections) return <HomeSkeleton />;

  if (connections?.length === 0) {
    return (
      <div className={GRID}>
        <Banner
          art="lighthouse"
          title={viewer ? "No vendors yet" : "Add your first vendor"}
          text="A vendor is any company you buy from. Chainmark helps you check that each one is safe to work with."
        />
        <FirstSteps
          items={[
            {
              title: "Add a vendor",
              text: "Search the companies already on Chainmark, or type in one yourself.",
              actions: (
                <>
                  <button type="button" onClick={() => go("directory")} className={BTN_PRIMARY}>Find a vendor</button>
                  {!viewer && <button type="button" onClick={() => go("vendors", { openAddVendor: true })} className={BTN_SECONDARY}>Type one in</button>}
                </>
              ),
            },
            { title: "Check their security", text: "See their website check, documents and answers in one place, with a score against your rules." },
            { title: "Ask for fixes", text: "When something is missing, ask the vendor to fix it and follow the work here." },
          ]}
        >
          {!viewer && (
            <p className="mt-6 border-t border-[#172235]/8 pt-4 text-[14px] text-[#39475C]">
              Just looking around?{" "}
              <button type="button" disabled={seeding} onClick={onLoadSample} className="flat min-h-0! font-medium text-[#2456A2] hover:underline disabled:opacity-60">
                {seeding ? "Adding sample vendors…" : "Add three sample vendors"}
              </button>
            </p>
          )}
        </FirstSteps>
        {todo && todo.needed.length > 0 && (
          <Card title="To do" size="full" action={todo.needed.length > SHOWN ? { label: `See all ${todo.needed.length}`, onClick: () => go("action_centre") } : undefined}>
            <TodoList items={todo.needed.slice(0, SHOWN)} go={go} />
          </Card>
        )}
      </div>
    );
  }

  // An invited vendor has nothing to review until it accepts.
  const reviewable = (reporting?.private_vendors ?? 0) + (reporting?.network_vendors ?? 0);
  const invitedCount = Math.max(0, (reporting?.total_vendors ?? 0) - reviewable);
  const reviewed = reviewable - (reporting?.unreviewed_vendors ?? 0);
  const byMode = new Map<string, number>();
  for (const c of connections || []) byMode.set(c.mode, (byMode.get(c.mode) || 0) + 1);
  const fixes = [...(todo?.needed || []), ...(todo?.waiting || [])].filter((i) => i.id.startsWith("fix-"));
  const lateFixes = fixes.filter((i) => i.late).length;
  const importance = ["critical", "high", "medium", "low"].map((level) => ({ level, count: (connections || []).filter((c) => c.criticality === level).length }));
  const most = Math.max(1, ...importance.map((i) => i.count));

  return (
    <div className={GRID}>
      <Banner
        art="lighthouse"
        title={todo ? attentionTitle(todo.needed.length) : "Your vendors"}
        text={!todo ? "Your to-do list could not be loaded right now." : todo.needed.length ? "Start at the top of the list below. The most urgent one comes first." : "You are up to date. New work will show up here."}
      />

      <Stats
        go={go}
        items={[
          {
            icon: "vendors",
            label: "Vendors",
            value: reporting ? String(reporting.total_vendors) : null,
            meta: connections ? [...byMode].map(([mode, n]) => `${n} ${formatLabel(mode).toLowerCase()}`).join(", ") : "Companies you work with",
            nav: "vendors",
          },
          {
            icon: "shield",
            label: "Vendors reviewed",
            value: reporting?.unreviewed_vendors === undefined ? null : `${reviewed} of ${reviewable}`,
            meta: [
              reporting?.avg_compliance_score > 0 ? `Avg ${reporting.avg_compliance_score}%` : "No scores yet",
              invitedCount > 0 ? `${invitedCount} invited (awaiting acceptance)` : null,
            ].filter(Boolean).join(" · "),
            nav: "vendors",
          },
          {
            icon: "risk",
            label: "Open risks",
            value: reporting ? String(reporting.open_risks) : null,
            meta: reporting?.critical_high_risks ? `${reporting.critical_high_risks} serious` : "None are serious",
            alert: reporting?.critical_high_risks > 0,
            nav: "risks",
          },
          {
            icon: "fixes",
            label: "Fixes you asked for",
            value: todo ? String(fixes.length) : null,
            meta: lateFixes ? `${lateFixes} late` : "None are late",
            alert: lateFixes > 0,
            nav: "action_centre",
          },
        ]}
      />

      <Card
        title="To do"
        size="wide"
        action={todo && (todo.needed.length > SHOWN || todo.waiting.length > 0) ? { label: todo.needed.length > SHOWN ? `See all ${todo.needed.length}` : "See the full list", onClick: () => go("action_centre") } : undefined}
      >
        {!todo ? (
          <p className="py-3 text-[14px] text-[#546174]">Your to-do list could not be loaded</p>
        ) : todo.needed.length ? (
          <TodoList items={todo.needed.slice(0, SHOWN)} go={go} />
        ) : (
          <p className="py-3 text-[14px] text-[#546174]">
            {todo.waiting.length ? `Nothing for you to do. Waiting for others: ${todo.waiting.length}` : "Nothing for you to do"}
          </p>
        )}
      </Card>

      <CommonTasks items={TASKS} go={go} />

      {connections && (
        <>
          <Card
            title="Newest vendors"
            size="wide"
            action={{ label: connections.length > SHOWN ? `See all ${connections.length}` : "Open vendors", onClick: () => go("vendors") }}
          >
            <CompanyList
              head={["Vendor", "Importance", "Status"]}
              rows={connections.slice(0, SHOWN).map((c) => ({
                id: c.id,
                name: c.product_name ? `${c.supplier_name}, ${c.product_name}` : c.supplier_name,
                website: c.domain || "No website added",
                importance: formatLabel(c.criticality),
                status: <StatusIndicator status={c.mode} />,
                open: () => go("vendors", { conn: c.id, tab: "compliance" }),
              }))}
            />
          </Card>

          <Card title="Vendors by importance" hint="How much your business depends on them" size="side">
            <dl className="flex h-full flex-col justify-between gap-4 pt-1">
              {importance.map(({ level, count }) => (
                <div key={level}>
                  <div className="flex items-baseline justify-between gap-4 text-[14px]">
                    <dt className="text-[#172235]">{formatLabel(level)}</dt>
                    <dd className="font-mono text-[13px] tabular-nums text-[#39475C]">{count}</dd>
                  </div>
                  <div aria-hidden="true" className="mt-2 h-2 overflow-hidden rounded-full bg-[#E1E9F7]">
                    <div className={`h-full rounded-full ${level === "critical" ? "bg-[#2456A2]" : "bg-[#8A9BB6]"}`} style={{ width: `${(count / most) * 100}%` }} />
                  </div>
                </div>
              ))}
            </dl>
          </Card>
        </>
      )}
    </div>
  );
}
