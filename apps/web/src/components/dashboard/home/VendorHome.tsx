"use client";

import { useEffect, useState } from "react";
import { ClipboardCheck, Flame, Globe, Network, Users } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { controlsInScope, isControlAnswered } from "@/lib/profile";
import { StatusIndicator } from "@/components/ui/BrandMark";
import { BTN_PRIMARY, BTN_SECONDARY } from "@/components/ui/Controls";
import { HomeSkeleton } from "@/components/ui/Skeleton";
import type { Go } from "../nav";
import { useDirectory } from "../useDirectory";
import { attentionTitle, Banner, Card, CommonTasks, CompanyList, FirstSteps, GRID, Stats, TodoList } from "./shared";
import { plural, type Todo } from "./todo";

const SHOWN = 5;

const TASKS = [
  { icon: ClipboardCheck, label: "Answer security questions", page: "Security profile", nav: "profile" as const },
  { icon: Globe, label: "Change what buyers see", page: "Public profile", nav: "directory" as const },
  { icon: Flame, label: "Answer security alerts", page: "Threats", nav: "threats" as const },
  { icon: Network, label: "List the companies you depend on", page: "Supply map", nav: "network" as const },
  { icon: Users, label: "Add a teammate", page: "Settings", nav: "settings" as const },
];

const FOUND_BY: Record<string, { title: string; text: string }> = {
  listed: { title: "Buyers can find you", text: "Your company shows up when buyers search for vendors." },
  limited: { title: "Buyers can find you", text: "Buyers must ask before they see your security results." },
  unlisted: { title: "Only people with your link can find you", text: "You do not show up when buyers search for vendors." },
  private: { title: "Buyers cannot find you yet", text: "Choose who can find you to start getting questions from buyers." },
};

export function VendorHome({
  org,
  loading,
  todo,
  activityTick,
  go,
}: {
  org: { id: string };
  loading: boolean;
  /** null when the to-do list could not be loaded. */
  todo: Todo | null;
  activityTick: number;
  go: Go;
}) {
  const { data: directory, error: directoryError } = useDirectory({ orgId: org.id, workspace: "supplier", activityTick });
  // undefined while loading, null when it could not be loaded.
  const [clients, setClients] = useState<any[] | null>();
  const [answers, setAnswers] = useState<{ done: number; total: number } | null>();

  useEffect(() => {
    let current = true;
    apiFetch("/api/v1/connections?side=supplier").then(
      (r) => { if (current) setClients(r.connections || []); },
      () => { if (current) setClients((known) => known ?? null); },
    );
    Promise.all([apiFetch("/api/v1/framework/active"), apiFetch("/api/v1/assessments/official")]).then(
      ([framework, profile]) => {
        if (!current) return;
        const controls = controlsInScope(framework.controls || [], profile.scoping || {});
        setAnswers({ done: controls.filter((c) => isControlAnswered(c, profile.answers?.[c.id])).length, total: controls.length });
      },
      () => { if (current) setAnswers((known) => known ?? null); },
    );
    return () => { current = false; };
  }, [org.id, activityTick]);

  if ((loading && !todo) || clients === undefined || answers === undefined || (!directory && !directoryError)) return <HomeSkeleton />;

  const questions = directory?.enquiries.filter((e) => e.supplier_id === org.id);
  const openQuestions = questions?.filter((e) => e.status === "pending").length ?? 0;
  const visibility = directory?.listing?.visibility || "private";
  const found = FOUND_BY[visibility] || FOUND_BY.private;
  const views = directory?.listing?.views ?? 0;
  const connected = clients?.filter((c) => c.mode === "network_connected").length ?? 0;
  const asking = clients?.filter((c) => c.mode === "network_invited").length ?? 0;
  const fixes = todo?.needed.filter((i) => i.id.startsWith("fix-")) ?? [];
  const lateFixes = fixes.filter((i) => i.late).length;
  const percent = answers?.total ? Math.round((answers.done / answers.total) * 100) : 0;
  const answered = answers ? `${answers.done} of ${answers.total} answered` : "";

  const todoCard = (size: "wide" | "full") => (
    <Card
      title="To do"
      size={size}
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
  );

  if (clients?.length === 0 && questions?.length === 0) {
    const started = (answers?.done ?? 0) > 0;
    const finished = Boolean(answers && answers.total > 0 && answers.done === answers.total);
    const visible = visibility !== "private";
    return (
      <div className={GRID}>
        <Banner
          art="step-01"
          title="Get ready for your first client"
          text="Clients use Chainmark to check that your company is safe to buy from. Answer their questions once, and share the same answers with everyone."
        />
        <FirstSteps
          items={[
            {
              title: "Answer the security questions",
              text: "Every client you approve sees these answers, so you only do this once.",
              status: answered,
              done: finished,
              actions: (
                <button type="button" onClick={() => go("profile")} className={finished ? BTN_SECONDARY : BTN_PRIMARY}>
                  {finished ? "See your answers" : started ? "Continue" : "Start answering"}
                </button>
              ),
            },
            {
              title: "Let buyers find you",
              text: "Say what your company does and choose who can find it.",
              status: directory ? found.title : undefined,
              done: visible,
              actions: (
                <button type="button" onClick={() => go("directory")} className={finished && !visible ? BTN_PRIMARY : BTN_SECONDARY}>Open public profile</button>
              ),
            },
            { title: "Say yes to clients", text: "When a client asks to connect, it shows up here. They see your answers only after you approve." },
          ]}
        />
        {todo && todo.needed.length > 0 && todoCard("full")}
      </div>
    );
  }

  return (
    <div className={GRID}>
      <Banner
        art="step-01"
        title={todo ? attentionTitle(todo.needed.length) : "Your clients"}
        text={!todo ? "Your to-do list could not be loaded right now." : todo.needed.length ? "Start at the top of the list below. The most urgent one comes first." : "You are up to date with your clients. New work will show up here."}
      />

      <Stats
        go={go}
        items={[
          {
            icon: "clients",
            label: "Clients",
            value: clients ? String(connected) : null,
            meta: asking ? `${asking} waiting for your answer` : "No new requests",
            nav: "vendors",
          },
          {
            icon: "inbox",
            label: "Buyer questions",
            value: questions ? String(openQuestions) : null,
            meta: openQuestions ? "Waiting for your reply" : "All answered",
            nav: "directory",
            opts: { dirTab: "Enquiries" },
          },
          {
            icon: "fixes",
            label: "Fixes to finish",
            value: todo ? String(fixes.length) : null,
            meta: lateFixes ? `${lateFixes} late` : "None are late",
            alert: lateFixes > 0,
            nav: "action_centre",
          },
          { icon: "shield", label: "Security questions", value: answers ? `${percent}%` : null, meta: answered, nav: "profile" },
        ]}
      />

      {todoCard("wide")}

      <CommonTasks items={TASKS} go={go} />

      {clients && clients.length > 0 && (
        <Card
          title="Newest clients"
          size="wide"
          action={{ label: clients.length > SHOWN ? `See all ${clients.length}` : "Open clients", onClick: () => go("vendors") }}
        >
          <CompanyList
            head={["Client", "Status"]}
            rows={clients.slice(0, SHOWN).map((c) => ({
              id: c.id,
              name: c.product_name ? `${c.client_name}, ${c.product_name}` : c.client_name,
              website: c.domain || "No website added",
              status: <StatusIndicator status={c.mode} label={c.mode === "network_invited" ? "Waiting for you" : undefined} />,
              // A client's page opens once you have approved the connection.
              open: c.mode === "network_connected" ? () => go("vendors", { conn: c.id, tab: "remediations" }) : c.mode === "network_invited" ? () => go("vendors", { conn: null }) : undefined,
            }))}
          />
        </Card>
      )}

      {directory && (
        <Card title={found.title} hint={found.text} size="side">
          <p className="border-t border-[#172235]/8 py-3 text-[14px] text-[#39475C]">
            {views ? `${plural(views, "buyer")} looked at your public profile` : "No buyer has looked at your public profile yet"}
          </p>
          <button type="button" onClick={() => go("directory")} className={BTN_SECONDARY}>Open public profile</button>
        </Card>
      )}
    </div>
  );
}
