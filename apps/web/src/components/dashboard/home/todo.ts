import type { NavKey, NavOptions } from "../nav";

export type TodoItem = {
  id: string;
  /** What to do, starting with a verb. */
  title: string;
  /** What it is about. */
  detail: string;
  when?: string;
  late?: boolean;
  /** Where the work is done. */
  nav: NavKey;
  opts?: NavOptions;
};

export type Todo = {
  /** Your organisation has to act, most urgent first. */
  needed: TodoItem[];
  /** Someone else has to act. */
  waiting: TodoItem[];
};

/** Days from today to a calendar date, negative once it has passed. */
export function daysUntil(date: string, today = new Date()): number {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86_400_000);
}

export function shortDate(date: string): string {
  // A bare calendar date has no time zone, so it must not shift by one.
  const value = date.length === 10 ? new Date(`${date}T00:00:00`) : new Date(date);
  const sameYear = value.getFullYear() === new Date().getFullYear();
  return value.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: sameYear ? undefined : "numeric" });
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function due(date?: string): Pick<TodoItem, "when" | "late"> {
  if (!date) return { when: "No due date" };
  const days = daysUntil(date);
  if (days < 0) return { when: `${plural(-days, "day")} late`, late: true };
  return { when: days === 0 ? "Due today" : `Due ${shortDate(date)}` };
}

const isLate = (fix: any) => Boolean(fix.due_date) && daysUntil(fix.due_date) < 0;

/**
 * Turns everything that is open into one list. The menu count, the home page
 * and the to-do page all read this list, so they always agree.
 */
export function buildTodo({
  actionCentre,
  reporting,
  connections,
  supplier,
}: {
  actionCentre: any;
  reporting: any;
  connections: any[] | null;
  supplier: boolean;
}): Todo {
  const fixes: any[] = (actionCentre?.remediations || []).filter((r: any) => (r.perspective === "supplier") === supplier);
  const openFix = (r: any) => ({ nav: "vendors" as const, opts: { conn: r.connection_id, tab: "remediations" as const, taskId: r.id } });

  const alerts: any[] = actionCentre?.emerging_threats || [];
  // All alerts are answered on one page, so they are one thing to do.
  const unanswered = alerts.filter((t) => !t.is_publisher && t.my_status === "unanswered");
  const alertsToAnswer: TodoItem[] = unanswered.length
    ? [{
        id: "alerts",
        title: unanswered.length === 1 ? "Say if a security alert affects you" : `Say if ${unanswered.length} security alerts affect you`,
        detail: unanswered.map((t) => t.title).join(", "),
        when: `Sent ${shortDate(unanswered[0].published_at)}`,
        nav: "threats",
      }]
    : [];

  // An organisation can be both client and vendor. Each side lists its own files:
  // a file without a connection is evidence from the vendor's security profile.
  const clientSide = new Set((connections || []).map((c) => c.id));
  const documents: TodoItem[] = (actionCentre?.expiring_documents || [])
    .filter((d: any) => clientSide.has(d.connection_id) !== supplier)
    .map((d: any) => {
      const expired = daysUntil(d.expires_at) < 0;
      return {
        id: `document-${d.id}`,
        title: expired ? "Replace an expired document" : "Replace a document that runs out soon",
        detail: d.file_name,
        when: `${expired ? "Expired" : "Expires"} ${shortDate(d.expires_at)}`,
        late: expired,
        nav: d.connection_id ? "vendors" : "profile",
        opts: d.connection_id ? { conn: d.connection_id, tab: "docs" } : undefined,
      };
    });

  const duplicates: TodoItem[] = (actionCentre?.merge_requests || [])
    .filter((m: any) => m.can_approve)
    .map((m: any) => ({
      id: `duplicate-${m.id}`,
      title: "Decide if two records are the same company",
      detail: `${m.source_org_name} and ${m.target_org_name}`,
      nav: "settings",
    }));

  if (supplier) {
    const requests: TodoItem[] = (actionCentre?.pending_connections || []).map((p: any) => ({
      id: `request-${p.connection_id}`,
      title: `Answer ${p.client_name}`,
      detail: "They want to connect and see your security answers",
      when: p.invited_at ? `Asked ${shortDate(p.invited_at)}` : undefined,
      nav: "vendors",
      opts: { conn: null },
    }));
    const questions: TodoItem[] = (actionCentre?.pending_enquiries || []).map((e: any) => ({
      id: `question-${e.id}`,
      title: `Reply to ${e.company}`,
      detail: e.kind === "access" ? "A buyer asked to see your security results" : "A buyer sent you a question",
      when: `Asked ${shortDate(e.created_at)}`,
      nav: "directory",
      opts: { dirTab: "Enquiries" },
    }));
    const toFix = fixes.filter((r) => r.status !== "submitted");
    const fixItem = (r: any): TodoItem => ({
      id: `fix-${r.id}`,
      title: r.status === "rejected" ? `Redo a fix for ${r.supplier_name}` : `Finish a fix for ${r.supplier_name}`,
      detail: r.title,
      ...due(r.due_date),
      ...openFix(r),
    });
    return {
      needed: [
        ...requests,
        ...toFix.filter(isLate).map(fixItem),
        ...alertsToAnswer,
        ...questions,
        ...toFix.filter((r) => !isLate(r)).map(fixItem),
        ...documents,
        ...duplicates,
      ],
      waiting: fixes
        .filter((r) => r.status === "submitted")
        .map((r) => ({ id: `fix-${r.id}`, title: `${r.supplier_name} is checking your fix`, detail: r.title, ...openFix(r) })),
    };
  }

  const reviewRequests: TodoItem[] = (actionCentre?.review_requests || []).map((q: any) => ({
    id: `review-request-${q.id}`,
    title: `Answer ${q.company}`,
    detail: `They ask for your review of ${q.supplier_name}`,
    when: `Asked ${shortDate(q.created_at)}`,
    nav: "communities",
    opts: { dirTab: "reviews" },
  }));

  const inProgress = fixes.filter((r) => r.status !== "submitted");
  const serious = reporting?.critical_high_risks || 0;
  const unreviewed = reporting?.unreviewed_vendors || 0;
  return {
    needed: [
      ...inProgress.filter(isLate).map((r) => ({
        id: `fix-${r.id}`,
        title: `Ask ${r.supplier_name} about a late fix`,
        detail: r.title,
        ...due(r.due_date),
        ...openFix(r),
      })),
      ...(serious > 0
        ? [{ id: "risks", title: `Look at ${plural(serious, "serious risk")}`, detail: serious === 1 ? "Rated high for how likely it is and how much harm it could do" : "Rated high for how likely they are and how much harm they could do", nav: "risks" as const }]
        : []),
      ...fixes.filter((r) => r.status === "submitted").map((r) => ({
        id: `fix-${r.id}`,
        title: `Check a fix from ${r.supplier_name}`,
        detail: r.title,
        when: "Ready to check",
        ...openFix(r),
      })),
      ...alertsToAnswer,
      ...reviewRequests,
      ...documents,
      ...duplicates,
      ...(unreviewed > 0
        ? [{ id: "reviews", title: `Review ${plural(unreviewed, "vendor")}`, detail: "Open a vendor, check their answers, then approve or reject them", nav: "vendors" as const }]
        : []),
    ],
    waiting: [
      ...inProgress.filter((r) => !isLate(r)).map((r) => ({
        id: `fix-${r.id}`,
        title: `${r.supplier_name} ${r.status === "rejected" ? "has to redo a fix" : r.status === "open" ? "has not started a fix" : "is working on a fix"}`,
        detail: r.title,
        ...due(r.due_date),
        ...openFix(r),
      })),
      ...alerts
        .filter((t) => t.is_publisher && t.waiting_vendors > 0)
        .map((t) => ({
          id: `alert-${t.id}`,
          title: `${plural(t.waiting_vendors, "vendor has", "vendors have")} not answered your alert`,
          detail: t.title,
          when: `Sent ${shortDate(t.published_at)}`,
          nav: "threats" as const,
        })),
      ...(connections || [])
        .filter((c) => c.mode === "network_invited")
        .map((c) => ({
          id: `invite-${c.id}`,
          title: `${c.supplier_name} has not accepted your invitation`,
          detail: c.invite_email ? `Sent to ${c.invite_email}` : "Sent on Chainmark",
          nav: "vendors" as const,
          opts: { conn: c.id, tab: "compliance" as const },
        })),
    ],
  };
}
