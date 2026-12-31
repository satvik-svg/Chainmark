"use client";

import { useEffect, useRef, useState } from "react";
import {
  Bell,
  Building2,
  ChevronDown,
  Download,
  GitMerge,
  KeyRound,
  Link2,
  LogIn,
  type LucideIcon,
  MessageSquareText,
  ScanText,
  Smartphone,
  Ticket,
  Upload,
  User,
  Users,
  Webhook,
} from "lucide-react";
import { apiFetch, formatLabel } from "@/lib/api";
import { BTN_PRIMARY, BTN_QUIET, BTN_SECONDARY, CARD_CLS, CopyValue, Field, INPUT_CLS, LoadError, PageHeader } from "@/components/ui/Controls";
import { InfoTip } from "@/components/ui/InfoTip";
import { SettingsSkeleton } from "@/components/ui/Skeleton";
import { type Draft, type Message, MessageForm, Messages, NEW_DRAFT } from "./communities/shared";

const SOURCES = {
  session: "/api/v1/auth/session",
  org: "/api/v1/org",
  users: "/api/v1/org/users",
  inviteLinks: "/api/v1/invite-links",
  federated: "/api/v1/federated/overview",
  sso: "/api/v1/sso/config",
  integrations: "/api/v1/integrations",
  webhooks: "/api/v1/webhooks",
  apiKeys: "/api/v1/auth/api-keys",
  questions: "/api/v1/custom-questions",
  merges: "/api/v1/merge-requests",
} as const;
type Source = keyof typeof SOURCES;
/** Answers "not allowed" to people who are not owners or admins. That is not a failure. */
const ADMIN_ONLY: Source[] = ["inviteLinks"];
/** null means the request failed, which must not read as "nothing set up". */
type Data = Record<Source, any | null>;
type Reload = (...sources: Source[]) => Promise<void>;

type Tone = "on" | "off" | "attention" | "failed";
type Status = { label: string; tone: Tone };

const DOT: Record<Tone, string> = {
  on: "bg-[var(--positive)]",
  off: "bg-[var(--reply-none)]",
  attention: "bg-[var(--warning)]",
  failed: "bg-[var(--negative)]",
};
const FAILED: Status = { label: "Could not load", tone: "failed" };

const ROLES = [
  { value: "admin", label: "Admin", about: "can change settings and people" },
  { value: "analyst", label: "Analyst", about: "can review vendors and edit records" },
  { value: "viewer", label: "Viewer", about: "can only look" },
];
const KEY_ROLE_LABEL: Record<string, string> = { viewer: "Read only", analyst: "Read and write", admin: "Admin" };
const ROLE_RANK: Record<string, number> = { viewer: 0, analyst: 1, admin: 2, owner: 3 };

const countLabel = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** Runs one request at a time and keeps the reason when it fails. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e: any) {
      setError(e?.message || "That did not work. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

export function SettingsModule({ viewer = false, activityTick = 0, target, onNotify, onOrgsChanged }: {
  viewer?: boolean;
  /** Goes up when something new happened in the workspace. */
  activityTick?: number;
  /** A row to open, for example from a notification. */
  target?: { tab: string; nonce: number } | null;
  onNotify: (m: string) => void;
  /** The list of organisations in the sidebar is out of date. */
  onOrgsChanged: () => void;
}) {
  const [data, setData] = useState<Data | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  // A panel stays mounted after it was opened, so a half-filled form or a
  // secret that is shown once is still there when it is opened again.
  const [visited, setVisited] = useState<string[]>([]);

  const reload: Reload = async (...sources) => {
    const results = await Promise.all(sources.map((s) => apiFetch(SOURCES[s]).catch((e) => (e?.status === 403 && ADMIN_ONLY.includes(s) ? {} : null))));
    setData((prev) => ({ ...(prev as Data), ...Object.fromEntries(sources.map((s, i) => [s, results[i]])) }));
  };
  useEffect(() => { reload(...(Object.keys(SOURCES) as Source[])); }, []);

  useEffect(() => {
    if (!activityTick) return;
    // A notice from the parent company may have arrived. If this quiet check
    // fails, what is already on screen stays.
    apiFetch(SOURCES.federated)
      .then((federated) => setData((prev) => (prev ? { ...prev, federated } : prev)))
      .catch(() => {});
  }, [activityTick]);

  const ready = !!data;
  useEffect(() => {
    if (!target) return;
    setOpenId(target.tab);
    setVisited((prev) => (prev.includes(target.tab) ? prev : [...prev, target.tab]));
    if (ready) requestAnimationFrame(() => document.getElementById(`setting-row-${target.tab}`)?.scrollIntoView({ block: "start" }));
  }, [target?.nonce, ready]);

  if (!data) return <SettingsSkeleton />;

  const role: string = data.session?.active_org?.role || "";
  const isAdmin = role === "owner" || role === "admin";
  const isViewer = viewer || role === "viewer";
  const failed = (Object.keys(SOURCES) as Source[]).filter((s) => data[s] === null);

  const users: any[] = data.users?.users || [];
  const integrations: any[] = data.integrations?.integrations || [];
  const slack = integrations.find((i) => i.provider === "slack");
  const jira = integrations.find((i) => i.provider === "jira");
  const webhooks: any[] = data.webhooks?.webhooks || [];
  const failedWebhooks = webhooks.filter((w) => w.last_delivered_at && !(w.last_status_code >= 200 && w.last_status_code < 300));
  const apiKeys: any[] = data.apiKeys?.api_keys || [];
  const questions: any[] = data.questions?.custom_questions || [];
  const merges: any[] = data.merges?.merge_requests || [];
  const mergesForMe = merges.filter((m) => m.can_approve);
  const mergesPending = merges.filter((m) => m.status === "pending");
  const mfaOn = !!data.session?.user?.mfa_enabled;
  const subsidiaryCount = (data.federated?.sub_entities || []).length;
  const receivedNotices = (data.federated?.received || []).length;

  const when = (source: Source, status: Status): Status => (data[source] === null ? FAILED : status);
  const counted = (n: number, one: string, many?: string): Status => ({ label: n ? countLabel(n, one, many) : "None", tone: n ? "on" : "off" });

  const row = (id: string, icon: LucideIcon, title: string, about: string, status: Status, panel: React.ReactNode) => (
    <Row
      key={id}
      id={id}
      icon={icon}
      title={title}
      about={about}
      status={status}
      open={openId === id}
      onToggle={() => {
        setOpenId(openId === id ? null : id);
        if (!visited.includes(id)) setVisited([...visited, id]);
      }}
    >
      {visited.includes(id) && panel}
    </Row>
  );

  return (
    <div className="space-y-5">
      <PageHeader title="Settings" description="The right side shows what is on and what is not set up. Open a row to change it." />

      {failed.length > 0 && (
        <LoadError message="Some settings could not be loaded. Those rows say so." onRetry={() => reload(...failed)} />
      )}

      <Group title="Your account">
        {row(
          "account", User, "Account details", "Update your display name or change your password",
          when("session", { label: data.session?.user?.full_name || "Signed in", tone: "on" }),
          <AccountPanel user={data.session?.user} onNotify={onNotify} reload={reload} />,
        )}
        {row(
          "mfa", Smartphone, "Two-factor sign-in", "Ask for a code from your phone each time you sign in",
          when("session", mfaOn ? { label: "On", tone: "on" } : { label: "Off", tone: "attention" }),
          <MfaPanel enabled={mfaOn} onNotify={onNotify} reload={reload} />,
        )}
      </Group>

      <Group title="Organisation">
        {row(
          "org_profile", Building2, "Organisation details", "Company name, primary domain, and industry",
          when("org", { label: data.org?.name || "Configured", tone: "on" }),
          <OrgProfilePanel org={data.org} isAdmin={isAdmin} onNotify={onNotify} reload={reload} />,
        )}
        {row(
          "team", Users, "Team members & invite links", "Manage workspace members and shareable teammate invite links",
          when("users", { label: countLabel(users.length, "person", "people"), tone: "on" }),
          <TeamPanel users={users} inviteLinks={data.inviteLinks?.invite_links || []} myId={data.session?.user?.id} isAdmin={isAdmin} onNotify={onNotify} reload={reload} />,
        )}
        {row(
          "subsidiaries", GitMerge, "Subsidiaries & notices", "Companies in your group, and notices between them",
          when("federated", subsidiaryCount || !receivedNotices
            ? counted(subsidiaryCount, "subsidiary", "subsidiaries")
            : { label: countLabel(receivedNotices, "notice for you", "notices for you"), tone: "on" }),
          <SubsidiariesPanel fed={data.federated} isAdmin={isAdmin} onNotify={onNotify} reload={reload} onOrgsChanged={onOrgsChanged} />,
        )}
        {row(
          "sso", LogIn, "Single sign-on", "Details of your company login, such as Okta or Entra ID",
          when("sso", data.sso?.configured ? { label: "Details saved", tone: "on" } : { label: "Not set up", tone: "off" }),
          <SsoPanel config={data.sso} isAdmin={isAdmin} onNotify={onNotify} reload={reload} />,
        )}
        <AiRow org={data.org} isAdmin={isAdmin} onNotify={onNotify} reload={reload} />
      </Group>

      <Group title="Connected tools">
        {row(
          "slack", Bell, "Slack or Teams alerts", "Post Chainmark alerts in a channel",
          when("integrations", slack?.enabled && slack.credentials_set ? { label: slack?.config?.channel ? `Connected · ${slack.config.channel}` : "Connected", tone: "on" } : { label: "Not set up", tone: "off" }),
          <SlackPanel slack={slack} oauthReady={!!data.integrations?.oauth_enabled?.slack} isAdmin={isAdmin} onNotify={onNotify} reload={reload} />,
        )}
        {row(
          "jira", Ticket, "Jira", "Turn fixes you ask vendors for into Jira tickets",
          when("integrations", jira?.enabled && jira.credentials_set ? { label: jira?.config?.project_key ? `Connected · ${jira.config.project_key}` : "Connected", tone: "on" } : { label: "Not set up", tone: "off" }),
          <JiraPanel jira={jira} oauthReady={!!data.integrations?.oauth_enabled?.jira} isAdmin={isAdmin} onNotify={onNotify} reload={reload} />,
        )}
        {row(
          "webhooks", Webhook, "Webhooks", "Tell your own systems when something changes",
          when("webhooks", failedWebhooks.length ? { label: "Last delivery failed", tone: "attention" } : counted(webhooks.length, "webhook")),
          <WebhooksPanel webhooks={webhooks} isAdmin={isAdmin} onNotify={onNotify} reload={reload} />,
        )}
        {row(
          "keys", KeyRound, "API keys", "Let your own scripts use Chainmark",
          when("apiKeys", counted(apiKeys.length, "key")),
          <ApiKeysPanel keys={apiKeys} role={role} isViewer={isViewer} onNotify={onNotify} reload={reload} />,
        )}
      </Group>

      <Group title="Vendor data">
        {row(
          "questions", MessageSquareText, "Your own questions", "Extra questions that only your vendors are asked",
          when("questions", counted(questions.length, "question")),
          <QuestionsPanel questions={questions} isViewer={isViewer} onNotify={onNotify} reload={reload} />,
        )}
        {row(
          "merges", GitMerge, "Duplicate vendors", "Join two records of the same company",
          when(
            "merges",
            mergesForMe.length
              ? { label: `${mergesForMe.length} waiting for you`, tone: "attention" }
              : { label: mergesPending.length ? `${mergesPending.length} waiting` : "None waiting", tone: "off" },
          ),
          <MergesPanel merges={merges} myOrgId={data.session?.active_org?.id} onNotify={onNotify} reload={reload} />,
        )}
      </Group>
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-2 lg:grid-cols-[160px_minmax(0,1fr)] lg:gap-6">
      <h2 className="text-[14px] font-medium tracking-normal! text-[#172235] lg:pt-5">{title}</h2>
      <div className={`${CARD_CLS} divide-y divide-[#172235]/8 overflow-hidden`}>{children}</div>
    </section>
  );
}

const ROW_GRID = "grid w-full grid-cols-[16px_minmax(0,1fr)_auto_36px] items-center gap-x-3 px-4 py-2.5 text-left sm:px-5";

function RowText({ icon: Icon, title, about }: { icon: LucideIcon; title: string; about: string }) {
  return (
    <>
      <Icon aria-hidden="true" className="h-4 w-4 text-[#546174]" strokeWidth={1.5} />
      <span className="min-w-0">
        <span className="block text-[14px] font-medium leading-5 text-[#172235]">{title}</span>
        <span className="block text-[13px] font-normal leading-5 text-[#546174]">{about}</span>
      </span>
    </>
  );
}

function StatusText({ status }: { status: Status }) {
  return (
    <span className="flex items-center gap-2 text-[13px] font-normal text-[#39475C]">
      <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT[status.tone]}`} />
      <span className="max-w-[88px] text-left leading-4 sm:max-w-none">{status.label}</span>
    </span>
  );
}

function Row({
  id,
  icon,
  title,
  about,
  status,
  open,
  onToggle,
  children,
}: {
  id: string;
  icon: LucideIcon;
  title: string;
  about: string;
  status: Status;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div id={`setting-row-${id}`} className="scroll-mt-4">
      <h3 className="tracking-normal!">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`setting-${id}`}
          onClick={onToggle}
          className={`flat ${ROW_GRID} transition-colors duration-150 hover:bg-[#DFE8F6]/50`}
        >
          <RowText icon={icon} title={title} about={about} />
          <StatusText status={status} />
          <ChevronDown
            aria-hidden="true"
            className={`h-4 w-4 justify-self-end text-[#546174] transition-transform duration-150 ${open ? "rotate-180" : ""}`}
            strokeWidth={1.5}
          />
        </button>
      </h3>
      <div id={`setting-${id}`} hidden={!open} className="px-4 pb-5 pt-2 sm:pl-12 sm:pr-5">
        <div className="max-w-[720px] space-y-4 text-[13px] text-[#39475C]">{children}</div>
      </div>
    </div>
  );
}

const PANEL_TITLE = "text-[14px] font-medium leading-5 tracking-normal! text-[#172235]";

function AdminOnly({ show, children = "Only owners and admins can change this" }: { show: boolean; children?: React.ReactNode }) {
  return show ? <p className="text-[#546174]">{children}</p> : null;
}

function ActionError({ message }: { message: string }) {
  return message ? <p role="alert" className="text-[#B32837]">{message}</p> : null;
}

/** Asks once more before something that cannot be undone, or whose effect is easy to misjudge. */
function ConfirmButton({ label, name, confirm, note, disabled, onConfirm }: {
  label: string;
  /** What it acts on, for screen readers when the same label is on every row. */
  name?: string;
  confirm: string;
  /** What will happen, shown while asking. */
  note?: string;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return <button type="button" aria-label={name && `${label} ${name}`} disabled={disabled} onClick={() => setAsking(true)} className={BTN_QUIET}>{label}</button>;
  }
  return (
    <span className={`flex flex-wrap items-center gap-1.5 ${note ? "basis-full" : ""}`}>
      {note && <span className="mb-1 basis-full leading-[1.5] text-[#39475C]">{note}</span>}
      <button
        type="button"
        autoFocus
        disabled={disabled}
        onClick={() => { setAsking(false); onConfirm(); }}
        className={BTN_PRIMARY}
      >
        {confirm}
      </button>
      <button type="button" onClick={() => setAsking(false)} className={BTN_QUIET}>Cancel</button>
    </span>
  );
}

type PanelProps = { onNotify: (m: string) => void; reload: Reload };

function MfaPanel({ enabled, onNotify, reload }: PanelProps & { enabled: boolean }) {
  const [currentCode, setCurrentCode] = useState("");
  const [setup, setSetup] = useState<{ secret: string; otpauth_url: string } | null>(null);
  const [code, setCode] = useState("");
  const { busy, error, run } = useAction();
  const digits = (v: string) => v.replace(/\D/g, "").slice(0, 6);
  const codeInput = `w-[160px] font-mono tabular-nums ${INPUT_CLS}`;

  if (setup) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            await apiFetch("/api/v1/auth/mfa/totp/verify", { method: "POST", body: JSON.stringify({ code }) });
            onNotify("Two-factor sign-in is on. Your other devices were signed out.");
            setSetup(null);
            setCode("");
            await reload("session", "users");
          });
        }}
        className="space-y-4"
      >
        <CopyValue
          label="1. Add this key to your authenticator app"
          value={setup.secret}
          note="In Google Authenticator, Microsoft Authenticator or 1Password, choose to enter a setup key"
        />
        <a href={setup.otpauth_url} className="inline-block font-medium text-[#2456A2] hover:underline lg:hidden">On this phone? Open your authenticator app</a>
        <Field label="2. Enter the 6-digit code the app shows">
          <input required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" title="6 digits" value={code} onChange={(e) => setCode(digits(e.target.value))} className={codeInput} />
        </Field>
        <ActionError message={error} />
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={busy || code.length !== 6} className={BTN_PRIMARY}>Turn on</button>
          <button type="button" onClick={() => { setSetup(null); setCode(""); }} className={BTN_SECONDARY}>Cancel</button>
        </div>
      </form>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          const res = await apiFetch("/api/v1/auth/mfa/totp/setup", { method: "POST", body: JSON.stringify(enabled ? { current_code: currentCode } : {}) });
          setCurrentCode("");
          setSetup(res);
        });
      }}
      className="space-y-4"
    >
      {enabled ? (
        <>
          <p>Changed your phone? Enter a code from the old app, then add the new one.</p>
          <Field label="Current 6-digit code">
            <input required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" title="6 digits" value={currentCode} onChange={(e) => setCurrentCode(digits(e.target.value))} className={codeInput} />
          </Field>
        </>
      ) : (
        <p>A stolen password is then not enough to get into your account. You need an authenticator app on your phone.</p>
      )}
      <ActionError message={error} />
      <button type="submit" disabled={busy || (enabled && currentCode.length !== 6)} className={BTN_PRIMARY}>
        {enabled ? "Replace authenticator" : "Set up"}
      </button>
    </form>
  );
}

function AccountPanel({ user, onNotify, reload }: PanelProps & { user: any }) {
  const [fullName, setFullName] = useState(user?.full_name || "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const { busy, error, run } = useAction();

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (newPassword && newPassword !== confirmPassword) {
          onNotify("New passwords do not match.");
          return;
        }
        run(async () => {
          await apiFetch("/api/v1/auth/account", {
            method: "PATCH",
            body: JSON.stringify({
              full_name: fullName.trim() || undefined,
              current_password: currentPassword || undefined,
              new_password: newPassword || undefined,
            }),
          });
          setCurrentPassword("");
          setNewPassword("");
          setConfirmPassword("");
          onNotify(newPassword ? "Password changed. Your other devices were signed out." : "Account updated.");
          await reload("session");
        });
      }}
      className="space-y-4"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Full name">
          <input required value={fullName} onChange={(e) => setFullName(e.target.value)} className={INPUT_CLS} />
        </Field>
        <Field label="Email">
          <input readOnly value={user?.email || ""} className={`${INPUT_CLS} opacity-75`} />
        </Field>
      </div>
      <div className="grid gap-3 border-t border-[#172235]/8 pt-4 sm:grid-cols-3">
        <Field label="Current password" hint="Only needed if changing password">
          <input type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className={INPUT_CLS} />
        </Field>
        <Field label="New password" hint="At least 8 characters">
          <input type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className={INPUT_CLS} />
        </Field>
        <Field label="Confirm new password">
          <input type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className={INPUT_CLS} />
        </Field>
      </div>
      <ActionError message={error} />
      <button type="submit" disabled={busy} className={BTN_PRIMARY}>
        {busy ? "Saving…" : "Save account"}
      </button>
    </form>
  );
}

function OrgProfilePanel({ org, isAdmin, onNotify, reload }: PanelProps & { org: any; isAdmin: boolean }) {
  const [name, setName] = useState(org?.name || "");
  const [domain, setDomain] = useState(org?.primary_domain || "");
  const [industry, setIndustry] = useState(org?.industry || "");
  const { busy, error, run } = useAction();

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          await apiFetch("/api/v1/org", {
            method: "PATCH",
            body: JSON.stringify({
              name: name.trim(),
              primary_domain: domain.trim(),
              industry: industry.trim(),
            }),
          });
          onNotify("Organisation details saved.");
          await reload("org", "session");
        });
      }}
      className="space-y-4"
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Organisation name">
          <input required disabled={!isAdmin} value={name} onChange={(e) => setName(e.target.value)} className={INPUT_CLS} />
        </Field>
        <Field label="Primary domain">
          <input disabled={!isAdmin} value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="company.com" className={INPUT_CLS} />
        </Field>
        <Field label="Industry">
          <input disabled={!isAdmin} value={industry} onChange={(e) => setIndustry(e.target.value)} placeholder="Technology" className={INPUT_CLS} />
        </Field>
      </div>
      <ActionError message={error} />
      {isAdmin ? (
        <button type="submit" disabled={busy} className={BTN_PRIMARY}>
          {busy ? "Saving…" : "Save organisation"}
        </button>
      ) : (
        <AdminOnly show>Only owners and admins can edit organisation details</AdminOnly>
      )}
    </form>
  );
}

function SubsidiariesPanel({ fed, isAdmin, onNotify, reload, onOrgsChanged }: PanelProps & { fed: any; isAdmin: boolean; onOrgsChanged: () => void }) {
  const [subForm, setSubForm] = useState({ name: "", domain: "" });
  const [draft, setDraft] = useState<Draft>();
  const { busy, error, run } = useAction();
  const subs: any[] = fed?.sub_entities || [];
  const sent: Message[] = fed?.communications || [];
  const received: Message[] = fed?.received || [];

  return (
    <div className="space-y-4">
      {received.length > 0 && (
        <section className="border-b border-[#172235]/8 pb-5">
          <h4 className={PANEL_TITLE}>From your parent company</h4>
          <p className="mb-4 text-[#546174]">Security notices for your company</p>
          <Messages items={received} heading="h5" />
        </section>
      )}
      <p className="text-[13px] text-[#546174]">
        Link regional branches or child companies to roll up vendor totals ({fed?.rolled_up_vendors || 0} vendors · {fed?.rolled_up_risks || 0} open risks).
      </p>
      {subs.length > 0 && (
        <ul className="divide-y divide-[#172235]/8 border-y border-[#172235]/8">
          {subs.map((se: any) => (
            <li key={se.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-[13px]">
              <div className="min-w-0">
                <div className="font-medium text-[#172235] [overflow-wrap:anywhere]">{se.name}</div>
                <div className="text-[#546174]">{countLabel(se.vendor_count, "vendor")} · {countLabel(se.open_risks, "open risk")}</div>
              </div>
              {isAdmin && (
                <ConfirmButton
                  label="Remove"
                  name={se.name}
                  confirm="Remove subsidiary"
                  note={`${se.name} keeps its people, vendors and risks. You stop seeing its totals here, and it stops seeing your private threat alerts.`}
                  disabled={busy}
                  onConfirm={() => run(async () => {
                    await apiFetch(`/api/v1/federated/sub-entities/${se.id}`, { method: "DELETE" });
                    onNotify(`${se.name} is no longer a subsidiary`);
                    onOrgsChanged();
                    await reload("federated");
                  })}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {isAdmin && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await apiFetch("/api/v1/federated/sub-entities", { method: "POST", body: JSON.stringify(subForm) });
              setSubForm({ name: "", domain: "" });
              onNotify("Subsidiary linked.");
              onOrgsChanged();
              await reload("federated");
            });
          }}
          className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
        >
          <Field label="Subsidiary name">
            <input required value={subForm.name} onChange={(e) => setSubForm({ ...subForm, name: e.target.value })} placeholder="e.g. Acme Europe" className={INPUT_CLS} />
          </Field>
          <Field label="Domain">
            <input value={subForm.domain} onChange={(e) => setSubForm({ ...subForm, domain: e.target.value })} placeholder="acme.eu" className={INPUT_CLS} />
          </Field>
          <button type="submit" disabled={busy} className={BTN_PRIMARY}>{busy ? "Linking…" : "Link subsidiary"}</button>
        </form>
      )}
      <ActionError message={error} />

      {(subs.length > 0 || sent.length > 0) && (
        <section className="border-t border-[#172235]/8 pt-5">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div>
              <h4 className={PANEL_TITLE}>Notices</h4>
              <p className="text-[#546174]">Messages you send to all your subsidiaries at once</p>
            </div>
            {isAdmin && subs.length > 0 && !draft && (
              <button type="button" onClick={() => setDraft(NEW_DRAFT)} className={BTN_SECONDARY}>Write a notice</button>
            )}
          </div>
          {draft && (
            <div className="mb-5 border-b border-[#172235]/8 pb-5">
              <MessageForm
                draft={draft}
                onChange={setDraft}
                example="Turn on two-step sign-in by Friday"
                bodyLabel="What should they do?"
                readers={`Everyone in ${subs.length === 1 ? subs[0].name : `your ${subs.length} subsidiaries`} gets a notification.`}
                send="Send notice"
                onCancel={() => setDraft(undefined)}
                onSend={async () => {
                  await apiFetch("/api/v1/federated/communications", { method: "POST", body: JSON.stringify(draft) });
                  setDraft(undefined);
                  onNotify(`Notice sent to ${countLabel(subs.length, "subsidiary", "subsidiaries")}`);
                  await reload("federated");
                }}
              />
            </div>
          )}
          {sent.length > 0 ? <Messages items={sent} heading="h5" /> : !draft && <p>No notices sent yet</p>}
        </section>
      )}
      <AdminOnly show={!isAdmin}>Only owners and admins can add a subsidiary or send a notice</AdminOnly>
    </div>
  );
}

function TeamPanel({ users, inviteLinks, myId, isAdmin, onNotify, reload }: PanelProps & { users: any[]; inviteLinks: any[]; myId?: string; isAdmin: boolean }) {
  const [linkForm, setLinkForm] = useState({ target_email: "", role: "analyst", multi_use: false });
  const [createdUrl, setCreatedUrl] = useState("");
  const { busy, error, run } = useAction();
  const memberLinks = inviteLinks.filter((l) => l.purpose === "org_member");

  return (
    <>
      <ul className="divide-y divide-[#172235]/8 border-y border-[#172235]/8">
        {users.map((u) => (
          <li key={u.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-2.5 sm:grid-cols-[minmax(0,1fr)_130px_130px]">
            <div className="min-w-0">
              <div className="truncate font-medium text-[#172235]">{u.full_name}{u.id === myId ? " (you)" : ""}</div>
              <div className="truncate text-[#546174]">{u.email}</div>
            </div>
            <span className="col-start-1 row-start-2 text-[#546174] sm:col-start-auto sm:row-start-auto">Two-factor {u.mfa_enabled ? "on" : "off"}</span>
            {u.role === "owner" || !isAdmin ? (
              <span className="text-[#172235]">{formatLabel(u.role)}</span>
            ) : (
              <select
                aria-label={`Role of ${u.full_name}`}
                value={u.role}
                disabled={busy}
                onChange={(e) => {
                  const role = e.target.value;
                  run(async () => {
                    await apiFetch(`/api/v1/org/users/${u.id}/role`, { method: "PATCH", body: JSON.stringify({ role }) });
                    onNotify("Role updated.");
                    await reload("users", "session");
                  });
                }}
                className={INPUT_CLS}
              >
                {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            )}
          </li>
        ))}
      </ul>

      {isAdmin && (
        <div className="space-y-4 rounded-[12px] border border-[#172235]/8 bg-[#F8F9FB] p-4">
          <div className="flex items-center gap-2 text-[14px] font-medium text-[#172235]">
            <Link2 className="h-4 w-4 text-[#2456A2]" />
            <span>Create teammate invite link</span>
          </div>
          <p className="text-[12.5px] text-[#546174]">
            Share this link over Slack, Teams, or email. Anyone who opens it can sign up or sign in and join this workspace automatically.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                const res = await apiFetch("/api/v1/invite-links", {
                  method: "POST",
                  body: JSON.stringify({
                    purpose: "org_member",
                    target_email: linkForm.target_email.trim(),
                    role: linkForm.role,
                    multi_use: linkForm.multi_use,
                    expires_in_days: 14,
                  }),
                });
                setCreatedUrl(res.invite_url || "");
                setLinkForm({ target_email: "", role: "analyst", multi_use: false });
                onNotify("Teammate invite link created.");
                await reload("inviteLinks");
              });
            }}
            className="space-y-3"
          >
            <div className="grid items-start gap-3 sm:grid-cols-[minmax(0,1fr)_140px_auto]">
              <Field label="Lock to email (optional)" hint="Leave blank so any teammate with the link can join.">
                <input type="email" value={linkForm.target_email} onChange={(e) => setLinkForm({ ...linkForm, target_email: e.target.value })} placeholder="teammate@company.com" className={INPUT_CLS} />
              </Field>
              <Field label="Role">
                <select value={linkForm.role} onChange={(e) => setLinkForm({ ...linkForm, role: e.target.value })} className={INPUT_CLS}>
                  {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </select>
              </Field>
              <button type="submit" disabled={busy} className={`${BTN_PRIMARY} sm:mt-[26px]`}>
                {busy ? "Creating…" : "Create invite link"}
              </button>
            </div>
            <label className="inline-flex items-center gap-2 text-[12.5px] text-[#39475C]">
              <input type="checkbox" checked={linkForm.multi_use} onChange={(e) => setLinkForm({ ...linkForm, multi_use: e.target.checked })} />
              Allow multiple teammates to use this link (valid for 14 days)
            </label>
          </form>

          {createdUrl && (
            <CopyValue label="Shareable invite link" value={createdUrl} note="Share this link with your teammate. Expires in 14 days." />
          )}

          {memberLinks.length > 0 && (
            <div className="space-y-2 border-t border-[#172235]/8 pt-3">
              <div className="text-[12px] font-medium text-[#546174]">Active & recent teammate links</div>
              <ul className="divide-y divide-[#172235]/8">
                {memberLinks.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[12.5px]">
                    <div>
                      <span className="font-medium text-[#172235]">{l.target_email || "Anyone with link"}</span>
                      <span className="mx-1.5 text-[#546174]">·</span>
                      <span className="capitalize text-[#39475C]">{l.role}</span>
                      <span className="mx-1.5 text-[#546174]">·</span>
                      <span className="text-[#546174]">
                        {l.status === "active" ? `Expires ${shortDate(l.expires_at)}` : formatLabel(l.status)}
                      </span>
                    </div>
                    {l.status === "active" && (
                      <div className="flex items-center gap-2">
                        {l.invite_url && (
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(l.invite_url);
                              onNotify("Invite link copied.");
                            }}
                            className={BTN_QUIET}
                          >
                            Copy
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            run(async () => {
                              await apiFetch(`/api/v1/invite-links/${l.id}`, { method: "DELETE" });
                              onNotify("Invite link revoked.");
                              await reload("inviteLinks");
                            })
                          }
                          className={BTN_QUIET}
                        >
                          Revoke
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      <ActionError message={error} />
      <p className="text-[#546174]">{ROLES.map((r) => `${r.label} ${r.about}`).join(" · ")}</p>
      <AdminOnly show={!isAdmin}>Only owners and admins can add people or change roles</AdminOnly>
    </>
  );
}

function SsoPanel({ config, isAdmin, onNotify, reload }: PanelProps & { config: any; isAdmin: boolean }) {
  const [form, setForm] = useState({ provider: config?.provider || "oidc", issuer_or_metadata: config?.issuer_or_metadata || "" });
  const { busy, error, run } = useAction();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          await apiFetch("/api/v1/sso/config", {
            method: "PUT",
            // The saved values this form does not show are sent back unchanged.
            body: JSON.stringify({
              enforced: config?.enforced || false,
              default_role: config?.default_role || "analyst",
              client_id: config?.client_id || "",
              allowed_domains: config?.allowed_domains || [],
              ...form,
            }),
          });
          onNotify("Single sign-on details saved");
          await reload("sso");
        });
      }}
      className="space-y-4"
    >
      <p>Save the details here so they are ready. Signing in through your company login is not available yet, so people keep using their email and password.</p>
      <fieldset disabled={!isAdmin} className="grid gap-3 sm:grid-cols-[130px_minmax(0,1fr)]">
        <Field label="Type">
          <select value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })} className={INPUT_CLS}>
            <option value="oidc">OIDC</option>
            <option value="saml">SAML 2.0</option>
          </select>
        </Field>
        <Field label={form.provider === "saml" ? "Metadata address" : "Issuer address"} hint="Your identity provider shows this in its app settings">
          <input required value={form.issuer_or_metadata} onChange={(e) => setForm({ ...form, issuer_or_metadata: e.target.value })} placeholder="https://company.okta.com" className={INPUT_CLS} />
        </Field>
      </fieldset>
      <ActionError message={error} />
      {isAdmin && <button type="submit" disabled={busy} className={BTN_PRIMARY}>Save details</button>}
      <AdminOnly show={!isAdmin} />
    </form>
  );
}

/** One switch is the whole setting, so it sits on the row itself. */
function AiRow({ org, isAdmin, onNotify, reload }: PanelProps & { org: any | null; isAdmin: boolean }) {
  const { busy, error, run } = useAction();
  const on = !!org?.ai_enabled;
  return (
    <div>
      <div className={ROW_GRID}>
        <RowText
          icon={ScanText}
          title="AI features"
          about={isAdmin ? "AI reads vendor documents and drafts reviews" : "AI reads vendor documents and drafts reviews. Only owners and admins can change this."}
        />
        <StatusText status={org ? { label: on ? "On" : "Off", tone: on ? "on" : "off" } : FAILED} />
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="AI features"
          disabled={!org || !isAdmin || busy}
          onClick={() => run(async () => {
            await apiFetch("/api/v1/org", { method: "PATCH", body: JSON.stringify({ ai_enabled: !on }) });
            onNotify(`AI features are ${on ? "off" : "on"}`);
            await reload("org");
          })}
          className="flat flex h-10 w-9 items-center justify-self-end disabled:opacity-50"
        >
          <span aria-hidden="true" className={`flex h-5 w-9 items-center rounded-full p-0.5 transition-colors duration-150 ${on ? "bg-[var(--accent)]" : "bg-[#7B899D]"}`}>
            <span className={`h-4 w-4 rounded-full bg-white transition-transform duration-150 ${on ? "translate-x-4" : ""}`} />
          </span>
        </button>
      </div>
      {error && <div className="px-4 pb-3 text-[13px] sm:pl-12"><ActionError message={error} /></div>}
    </div>
  );
}

function SlackPanel({ slack, oauthReady, isAdmin, onNotify, reload }: PanelProps & { slack: any; oauthReady: boolean; isAdmin: boolean }) {
  const [url, setUrl] = useState("");
  const { busy, error, run } = useAction();
  const saved = !!slack?.credentials_set;

  const startSlackOAuth = () =>
    run(async () => {
      const res = await apiFetch("/api/v1/integrations/slack/oauth/start");
      if (res?.authorize_url) window.location.href = res.authorize_url;
    });

  const disconnect = () =>
    run(async () => {
      await apiFetch("/api/v1/integrations/slack", { method: "DELETE" });
      onNotify("Slack disconnected");
      await reload("integrations");
    });

  const sendTest = () =>
    run(async () => {
      await apiFetch("/api/v1/integrations/slack/test", { method: "POST" });
      onNotify("Test alert sent to Slack");
    });

  return (
    <div className="space-y-4">
      <p>Get instant channel alerts when a vendor is approved, a risk opens, a certificate expires, or a threat affects a vendor.</p>

      {saved && slack?.config?.team_name && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#15604D]/25 bg-[#15604D]/8 px-3.5 py-2.5 text-[13px] text-[#172235]">
          <span>
            Connected to <strong>{slack.config.team_name}</strong>
            {slack.config.channel ? ` · ${slack.config.channel}` : ""}
          </span>
          {isAdmin && (
            <div className="flex items-center gap-2">
              <button type="button" disabled={busy} onClick={sendTest} className={BTN_SECONDARY}>
                Send test alert
              </button>
              <button type="button" disabled={busy} onClick={disconnect} className={BTN_QUIET}>
                Disconnect
              </button>
            </div>
          )}
        </div>
      )}

      {isAdmin && (
        <div className="flex flex-wrap items-center gap-2.5">
          <button type="button" disabled={busy} onClick={startSlackOAuth} className={BTN_PRIMARY}>
            {saved ? "Reconnect with Slack" : "Connect with Slack"}
          </button>
          {!oauthReady && (
            <InfoTip
              align="left"
              text="One-click Slack OAuth opens Slack's Allow screen once SLACK_CLIENT_ID and SLACK_CLIENT_SECRET are set on the backend server."
            />
          )}
          {saved && !slack?.config?.team_name && (
            <>
              <button type="button" disabled={busy} onClick={sendTest} className={BTN_SECONDARY}>
                Send test alert
              </button>
              <button type="button" disabled={busy} onClick={disconnect} className={BTN_QUIET}>
                Disconnect
              </button>
            </>
          )}
        </div>
      )}

      <details className="rounded-[10px] border border-[#172235]/10 bg-[#F8F9FB] px-3.5 py-2.5">
        <summary className="cursor-pointer text-[12px] font-medium text-[#39475C]">
          Or connect manually with a Slack / Teams webhook URL
        </summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await apiFetch("/api/v1/integrations/slack", { method: "PUT", body: JSON.stringify({ config: { webhook_url: url }, enabled: true }) });
              setUrl("");
              onNotify("Alerts connected");
              await reload("integrations");
            });
          }}
          className="mt-3 space-y-3"
        >
          <fieldset disabled={!isAdmin}>
            <Field
              label={saved ? "Replace webhook address" : "Webhook address"}
              hint={saved ? "One is saved and hidden for security." : "Paste an incoming webhook URL from Slack or Microsoft Teams"}
            >
              <input required type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://hooks.slack.com/services/…" className={INPUT_CLS} />
            </Field>
          </fieldset>
          {isAdmin && <button type="submit" disabled={busy} className={BTN_SECONDARY}>{saved ? "Replace webhook" : "Save webhook"}</button>}
        </form>
      </details>

      <ActionError message={error} />
      <AdminOnly show={!isAdmin} />
    </div>
  );
}

function JiraPanel({ jira, oauthReady, isAdmin, onNotify, reload }: PanelProps & { jira: any; oauthReady: boolean; isAdmin: boolean }) {
  const [form, setForm] = useState({
    base_url: jira?.config?.base_url || "",
    project_key: jira?.config?.project_key || "",
    email: jira?.config?.email || "",
    api_token: "",
  });
  const [inbound, setInbound] = useState<any>(null);
  const { busy, error, run } = useAction();
  const isOAuth = jira?.config?.auth_method === "oauth";
  const projects: { key: string; name: string }[] = Array.isArray(jira?.config?.projects) ? jira.config.projects : [];

  const startJiraOAuth = () =>
    run(async () => {
      const res = await apiFetch("/api/v1/integrations/jira/oauth/start");
      if (res?.authorize_url) window.location.href = res.authorize_url;
    });

  const disconnect = () =>
    run(async () => {
      await apiFetch("/api/v1/integrations/jira", { method: "DELETE" });
      onNotify("Jira disconnected");
      await reload("integrations");
    });

  const createInboundSecret = () => run(async () => {
    setInbound(await apiFetch("/api/v1/integrations/jira/inbound-secret", { method: "POST" }));
    await reload("integrations");
  });

  return (
    <div className="space-y-4">
      <p>Connect your Jira Cloud workspace in one click to turn vendor remediation requests into tracked Jira tickets.</p>

      {isOAuth && jira?.config?.site_name && (
        <div className="space-y-3 rounded-[10px] border border-[#15604D]/25 bg-[#15604D]/8 p-3.5 text-[13px] text-[#172235]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Connected to <strong>{jira.config.site_name}</strong> ({jira.config.base_url})
            </span>
            {isAdmin && (
              <button type="button" disabled={busy} onClick={disconnect} className={BTN_QUIET}>
                Disconnect
              </button>
            )}
          </div>
          {isAdmin && projects.length > 0 && (
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Default Jira project">
                <select
                  value={form.project_key}
                  onChange={(e) => setForm({ ...form, project_key: e.target.value })}
                  className={INPUT_CLS}
                >
                  {projects.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.key} · {p.name}
                    </option>
                  ))}
                </select>
              </Field>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await apiFetch("/api/v1/integrations/jira", {
                      method: "PUT",
                      body: JSON.stringify({ config: { ...jira.config, project_key: form.project_key }, enabled: true }),
                    });
                    onNotify(`Jira project set to ${form.project_key}`);
                    await reload("integrations");
                  })
                }
                className={BTN_SECONDARY}
              >
                Save project
              </button>
            </div>
          )}
        </div>
      )}

      {isAdmin && (
        <div className="flex flex-wrap items-center gap-2.5">
          <button type="button" disabled={busy} onClick={startJiraOAuth} className={BTN_PRIMARY}>
            {jira?.credentials_set ? "Reconnect with Jira" : "Connect with Jira"}
          </button>
          {!oauthReady && (
            <InfoTip
              align="left"
              text="One-click Jira OAuth opens Atlassian's Accept screen once JIRA_CLIENT_ID and JIRA_CLIENT_SECRET are set on the backend server."
            />
          )}
          {jira?.credentials_set && !isOAuth && (
            <button type="button" disabled={busy} onClick={disconnect} className={BTN_QUIET}>
              Disconnect
            </button>
          )}
        </div>
      )}

      <details className="rounded-[10px] border border-[#172235]/10 bg-[#F8F9FB] px-3.5 py-2.5">
        <summary className="cursor-pointer text-[12px] font-medium text-[#39475C]">
          Or connect manually with a Jira API token
        </summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const { api_token, ...config } = form;
              await apiFetch("/api/v1/integrations/jira", { method: "PUT", body: JSON.stringify({ config, credentials: api_token, enabled: true }) });
              setForm({ ...form, api_token: "" });
              onNotify("Jira connected");
              await reload("integrations");
            });
          }}
          className="mt-3 space-y-4"
        >
          <fieldset disabled={!isAdmin} className="grid gap-3 sm:grid-cols-2">
            <Field label="Jira address">
              <input required type="url" value={form.base_url} onChange={(e) => setForm({ ...form, base_url: e.target.value })} placeholder="https://company.atlassian.net" className={INPUT_CLS} />
            </Field>
            <Field label="Project key">
              <input required value={form.project_key} onChange={(e) => setForm({ ...form, project_key: e.target.value })} placeholder="SEC" className={INPUT_CLS} />
            </Field>
            <Field label="Jira account email">
              <input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@company.com" className={INPUT_CLS} />
            </Field>
            <Field label="API token" hint={jira?.credentials_set ? "One is saved. Leave empty to keep it." : "Create one in your Atlassian account under Security"}>
              <input required={!jira?.credentials_set} type="password" autoComplete="off" value={form.api_token} onChange={(e) => setForm({ ...form, api_token: e.target.value })} className={INPUT_CLS} />
            </Field>
          </fieldset>
          {isAdmin && <button type="submit" disabled={busy} className={BTN_SECONDARY}>{jira ? "Save changes" : "Save manual connection"}</button>}
        </form>
      </details>

      {jira && (
        <div className="space-y-3 border-t border-[#172235]/8 pt-4">
          <div>
            <div className="font-medium text-[#172235]">Send updates back from Jira</div>
            <p className="mt-0.5">When a ticket is done in Jira, the fix is marked done here too. Jira needs a secret for this.</p>
          </div>
          {isAdmin && (jira.inbound_secret_set ? (
            <ConfirmButton label="Make a new secret" confirm="Replace the old secret" disabled={busy} onConfirm={createInboundSecret} />
          ) : (
            <button type="button" disabled={busy} onClick={createInboundSecret} className={BTN_SECONDARY}>Create secret</button>
          ))}
          {inbound && (
            <div className="space-y-2">
              <CopyValue label="Webhook address to add in Jira" value={inbound.webhook_url} />
              <CopyValue label={`Secret, sent as the header ${inbound.header}`} value={inbound.secret} note="Shown once, so copy it now. If Jira cannot send headers, add ?secret= and this value to the address." />
            </div>
          )}
        </div>
      )}
      <ActionError message={error} />
      <AdminOnly show={!isAdmin} />
    </div>
  );
}

function WebhooksPanel({ webhooks, isAdmin, onNotify, reload }: PanelProps & { webhooks: any[]; isAdmin: boolean }) {
  const [form, setForm] = useState({ name: "", target_url: "" });
  const [secret, setSecret] = useState("");
  const { busy, error, run } = useAction();
  return (
    <>
      <p>Chainmark calls the address when a vendor is approved or rejected, a risk opens, a certificate expires, or a vendor says a threat affects them.</p>
      {webhooks.length > 0 && (
        <ul className="divide-y divide-[#172235]/8 border-y border-[#172235]/8">
          {webhooks.map((w) => {
            const delivered = w.last_status_code >= 200 && w.last_status_code < 300;
            return (
              <li key={w.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                <div className="min-w-0 flex-1 basis-[240px]">
                  <div className="font-medium text-[#172235]">{w.name}</div>
                  <div className="break-all font-mono text-[12px] text-[#546174]">{w.target_url}</div>
                  <div className={w.last_delivered_at && !delivered ? "text-[#B32837]" : "text-[#546174]"}>
                    {!w.last_delivered_at
                      ? "Nothing sent yet"
                      : delivered
                        ? `Last sent ${shortDate(w.last_delivered_at)}`
                        : `Last delivery failed on ${shortDate(w.last_delivered_at)} (${w.last_status_code ? `the address answered ${w.last_status_code}` : "the address did not answer"})`}
                  </div>
                </div>
                {isAdmin && (
                  <ConfirmButton
                    label="Delete"
                    confirm="Delete webhook"
                    disabled={busy}
                    onConfirm={() => run(async () => {
                      await apiFetch(`/api/v1/webhooks/${w.id}`, { method: "DELETE" });
                      onNotify("Webhook deleted");
                      await reload("webhooks");
                    })}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {secret && <CopyValue label="Signing secret for the new webhook" value={secret} note="Shown once, so copy it now. Use it to check that a message really came from Chainmark." />}
      {isAdmin && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const res = await apiFetch("/api/v1/webhooks", { method: "POST", body: JSON.stringify(form) });
              setSecret(res.signing_secret);
              setForm({ name: "", target_url: "" });
              onNotify("Webhook added");
              await reload("webhooks");
            });
          }}
          className="grid items-start gap-3 sm:grid-cols-[180px_minmax(0,1fr)_auto]"
        >
          <Field label="Name">
            <input required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Procurement system" className={INPUT_CLS} />
          </Field>
          <Field label="Address to call">
            <input required type="url" value={form.target_url} onChange={(e) => setForm({ ...form, target_url: e.target.value })} placeholder="https://erp.company.com/hooks/chainmark" className={INPUT_CLS} />
          </Field>
          <button type="submit" disabled={busy} className={`${BTN_PRIMARY} sm:mt-[26px]`}>Add</button>
        </form>
      )}
      <ActionError message={error} />
      <AdminOnly show={!isAdmin} />
    </>
  );
}

function ApiKeysPanel({ keys, role, isViewer, onNotify, reload }: PanelProps & { keys: any[]; role: string; isViewer: boolean }) {
  const [name, setName] = useState("");
  const [keyRole, setKeyRole] = useState("analyst");
  const [created, setCreated] = useState("");
  const { busy, error, run } = useAction();
  // A key can never do more than the person who makes it.
  const allowed = ["viewer", "analyst", "admin"].filter((r) => ROLE_RANK[r] <= (ROLE_RANK[role] ?? 0));
  return (
    <>
      {keys.length > 0 && (
        <ul className="divide-y divide-[#172235]/8 border-y border-[#172235]/8">
          {keys.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
              <div className="min-w-0">
                <div className="font-medium text-[#172235]">{k.name} <code className="font-mono text-[12px] font-normal text-[#546174]">{k.key_prefix}…</code></div>
                <div className="text-[#546174]">
                  {[
                    KEY_ROLE_LABEL[k.role] || formatLabel(k.role),
                    k.created_by_name && `made by ${k.created_by_name}`,
                    k.last_used_at ? `last used ${shortDate(k.last_used_at)}` : "never used",
                  ].filter(Boolean).join(" · ")}
                </div>
              </div>
              {k.can_revoke && (
                <ConfirmButton
                  label="Revoke"
                  confirm="Revoke key"
                  disabled={busy}
                  onConfirm={() => run(async () => {
                    await apiFetch(`/api/v1/auth/api-keys/${k.id}`, { method: "DELETE" });
                    onNotify("API key revoked");
                    await reload("apiKeys");
                  })}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {created && <CopyValue label="Your new key" value={created} note="Shown once, so copy it now and keep it like a password" />}
      {!isViewer && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const res = await apiFetch("/api/v1/auth/api-keys", { method: "POST", body: JSON.stringify({ name, role: keyRole }) });
              setCreated(res.api_key);
              setName("");
              onNotify("API key created");
              await reload("apiKeys");
            });
          }}
          className="grid items-start gap-3 sm:grid-cols-[minmax(0,1fr)_160px_auto]"
        >
          <Field label="What is the key for?">
            <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Nightly vendor export" className={INPUT_CLS} />
          </Field>
          <Field label="What can it do?">
            <select value={keyRole} onChange={(e) => setKeyRole(e.target.value)} className={INPUT_CLS}>
              {allowed.map((r) => <option key={r} value={r}>{KEY_ROLE_LABEL[r]}</option>)}
            </select>
          </Field>
          <button type="submit" disabled={busy} className={`${BTN_PRIMARY} sm:mt-[26px]`}>Create key</button>
        </form>
      )}
      <ActionError message={error} />
      <AdminOnly show={isViewer}>Viewers cannot create keys</AdminOnly>
    </>
  );
}

type ParsedQuestion = { title: string; question_text: string };

function parseCSVLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseQuestionsFile(fileName: string, text: string): ParsedQuestion[] {
  const lower = fileName.toLowerCase();
  const trimmed = text.trim();
  if (!trimmed) return [];

  if (lower.endsWith(".json") || trimmed.startsWith("[")) {
    const raw = JSON.parse(trimmed);
    if (!Array.isArray(raw)) throw new Error("JSON file must be an array of questions");
    return raw
      .map((item: any) => {
        if (typeof item === "string") {
          const q = item.trim();
          return { title: q.split(/\s+/).slice(0, 4).join(" "), question_text: q };
        }
        const q = String(item?.question_text ?? item?.question ?? item?.text ?? "").trim();
        const t = String(item?.title ?? item?.short_name ?? item?.name ?? "").trim() || q.split(/\s+/).slice(0, 4).join(" ");
        return { title: t.slice(0, 120), question_text: q };
      })
      .filter((x) => x.title && x.question_text);
  }

  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out: ParsedQuestion[] = [];
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    let title = "";
    let question = "";
    if (lower.endsWith(".csv") || line.includes(",")) {
      const cols = parseCSVLine(line);
      if (
        idx === 0 &&
        cols.length >= 2 &&
        /^(short[_\s-]?name|title|name)$/i.test(cols[0]) &&
        /^(question|question[_\s-]?text|prompt)$/i.test(cols[1])
      ) {
        continue;
      }
      title = cols[0] || "";
      question = cols.slice(1).join(", ").trim();
    } else if (line.includes("|")) {
      const parts = line.split("|");
      title = (parts[0] || "").trim();
      question = parts.slice(1).join("|").trim();
    } else {
      question = line;
      title = line.split(/\s+/).slice(0, 4).join(" ");
    }
    if (!question && title) {
      question = title;
      title = title.split(/\s+/).slice(0, 4).join(" ");
    }
    if (title && question) {
      out.push({ title: title.slice(0, 120), question_text: question });
    }
  }
  return out;
}

function QuestionsPanel({ questions, isViewer, onNotify, reload }: PanelProps & { questions: any[]; isViewer: boolean }) {
  const [form, setForm] = useState({ title: "", question_text: "" });
  const [staged, setStaged] = useState<ParsedQuestion[]>([]);
  const [stagedFile, setStagedFile] = useState("");
  const [parseErr, setParseErr] = useState("");
  const [importProgress, setImportProgress] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);
  const { busy, error, run } = useAction();

  function downloadSampleCSV() {
    const csv = [
      "Short name,Question",
      '"UK staff only","Is our data handled only by staff located in the UK?"',
      '"Sub-processor notice","Do you give at least 30 days advance notice before adding a new sub-processor?"',
      '"Zero AI training","Is our customer data excluded from training any AI or LLM models?"',
    ].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "chainmark-custom-questions-sample.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function onPickFile(file: File | null) {
    setParseErr("");
    if (!file) return;
    try {
      const content = await file.text();
      const parsed = parseQuestionsFile(file.name, content);
      if (parsed.length === 0) {
        setParseErr("No valid questions found in that file. Check the format tooltip and try again.");
        setStaged([]);
        setStagedFile("");
        return;
      }
      if (parsed.length > 100) {
        setParseErr("Please import up to 100 questions per file.");
        return;
      }
      setStaged(parsed);
      setStagedFile(file.name);
    } catch (err: any) {
      setParseErr(err?.message || "Could not read file");
      setStaged([]);
      setStagedFile("");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function confirmImport() {
    if (staged.length === 0) return;
    await run(async () => {
      let added = 0;
      for (let i = 0; i < staged.length; i++) {
        setImportProgress(`Importing ${i + 1} / ${staged.length}…`);
        await apiFetch("/api/v1/custom-questions", {
          method: "POST",
          body: JSON.stringify({ ...staged[i], control_type: "yes_compliant", required: true }),
        });
        added++;
      }
      setImportProgress("");
      setStaged([]);
      setStagedFile("");
      onNotify(`Imported ${added} custom ${added === 1 ? "question" : "questions"}`);
      await reload("questions");
    });
    setImportProgress("");
  }

  return (
    <>
      <p>They appear on each of your vendors under Custom questions, where you or the vendor can answer. Other clients never see them.</p>
      {questions.length > 0 && (
        <ul className="divide-y divide-[#172235]/8 border-y border-[#172235]/8">
          {questions.map((q) => (
            <li key={q.id} className="py-2.5">
              <div className="font-medium text-[#172235]">{q.title}</div>
              <div className="text-[#546174]">{q.question_text}</div>
            </li>
          ))}
        </ul>
      )}
      {!isViewer && (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                await apiFetch("/api/v1/custom-questions", { method: "POST", body: JSON.stringify({ ...form, control_type: "yes_compliant", required: true }) });
                setForm({ title: "", question_text: "" });
                onNotify("Question added");
                await reload("questions");
              });
            }}
            className="grid items-start gap-3 sm:grid-cols-[180px_minmax(0,1fr)_auto]"
          >
            <Field label="Short name">
              <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="UK staff only" className={INPUT_CLS} />
            </Field>
            <Field label="Question" hint="Ask it so that yes is the good answer">
              <input required value={form.question_text} onChange={(e) => setForm({ ...form, question_text: e.target.value })} placeholder="Is our data handled only by staff in the UK?" className={INPUT_CLS} />
            </Field>
            <button type="submit" disabled={busy} className={`${BTN_PRIMARY} sm:mt-[26px]`}>Add</button>
          </form>

          {/* Bulk file import */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#172235]/8 pt-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <input
                ref={fileRef}
                type="file"
                accept=".csv,.json,.txt,text/csv,application/json,text/plain"
                className="hidden"
                onChange={(e) => onPickFile(e.target.files?.[0] || null)}
              />
              <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className={BTN_SECONDARY}>
                <Upload className="h-3.5 w-3.5" strokeWidth={1.6} />
                Import from file
              </button>
              <InfoTip
                align="left"
                text="Accepted formats: CSV (Short name, Question), JSON array ([{ title, question }]), or TXT (Short name | Question, or one question per line). Max 100 per file."
              />
              <button
                type="button"
                onClick={downloadSampleCSV}
                className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#2456A2] hover:underline"
              >
                <Download className="h-3.5 w-3.5" strokeWidth={1.6} />
                Sample CSV
              </button>
            </div>
            <span className="text-[12px] text-[#546174]">Supports .csv, .json, .txt</span>
          </div>

          {parseErr && <ActionError message={parseErr} />}

          {staged.length > 0 && (
            <div className="rounded-[10px] border border-[#2456A2]/25 bg-[#F8F9FB] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[13px] font-medium text-[#172235]">
                  Ready to import {staged.length} {staged.length === 1 ? "question" : "questions"} from{" "}
                  <span className="font-mono text-[12px] text-[#2456A2]">{stagedFile}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setStaged([]);
                      setStagedFile("");
                    }}
                    className={BTN_QUIET}
                  >
                    Cancel
                  </button>
                  <button type="button" disabled={busy} onClick={confirmImport} className={BTN_PRIMARY}>
                    {importProgress || `Import ${staged.length}`}
                  </button>
                </div>
              </div>
              <ul className="max-h-40 divide-y divide-[#172235]/8 overflow-y-auto rounded-[8px] border border-[#172235]/8 bg-[#FFFFFF] px-3 text-[12px]">
                {staged.slice(0, 8).map((item, idx) => (
                  <li key={idx} className="py-2">
                    <span className="font-medium text-[#172235]">{item.title}</span>
                    <span className="mx-1.5 text-[#546174]">·</span>
                    <span className="text-[#39475C]">{item.question_text}</span>
                  </li>
                ))}
                {staged.length > 8 && (
                  <li className="py-2 text-[#546174]">+ {staged.length - 8} more questions…</li>
                )}
              </ul>
            </div>
          )}
        </>
      )}
      <ActionError message={error} />
      <AdminOnly show={isViewer}>Viewers cannot add questions</AdminOnly>
    </>
  );
}

function MergesPanel({ merges, myOrgId, onNotify, reload }: PanelProps & { merges: any[]; myOrgId?: string }) {
  const { busy, error, run } = useAction();
  const resolve = (id: string, decision: "approved" | "rejected", done: (res: any) => string) => run(async () => {
    const res = await apiFetch(`/api/v1/merge-requests/${id}/resolve`, { method: "POST", body: JSON.stringify({ decision }) });
    onNotify(done(res));
    await reload("merges");
  });
  return (
    <>
      <p>When the same company has two records, someone can ask to join them. Nothing is joined until the company that keeps the record says yes.</p>
      {merges.length === 0 && <p className="text-[#546174]">No requests so far</p>}
      {merges.length > 0 && (
        <ul className="divide-y divide-[#172235]/8 border-y border-[#172235]/8">
          {merges.map((m) => {
            const mine = m.requesting_org_id === myOrgId;
            return (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
                <div className="min-w-0 flex-1 basis-[240px]">
                  <div className="font-medium text-[#172235]">Join {m.source_org_name} into {m.target_org_name}</div>
                  <div className="text-[#546174]">
                    {[
                      m.detection_reason,
                      m.requesting_org_name && `asked by ${mine ? "you" : m.requesting_org_name}`,
                      m.status === "approved" && `${countLabel(m.moved_connections, "connection")} moved`,
                    ].filter(Boolean).join(" · ")}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {m.can_approve && (
                    <ConfirmButton
                      label="Approve"
                      confirm="Join the records"
                      disabled={busy}
                      onConfirm={() => resolve(m.id, "approved", (res) => `Records joined, ${countLabel(res.moved_connections, "connection")} moved`)}
                    />
                  )}
                  {m.can_reject && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => resolve(m.id, "rejected", () => (mine ? "Request withdrawn" : "Request rejected"))}
                      className={BTN_QUIET}
                    >
                      {mine ? "Withdraw" : "Reject"}
                    </button>
                  )}
                  {!m.can_approve && <span className="text-[#39475C]">{m.status === "pending" ? "Waiting" : formatLabel(m.status)}</span>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <ActionError message={error} />
    </>
  );
}
