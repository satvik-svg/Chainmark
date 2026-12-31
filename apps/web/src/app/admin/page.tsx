"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  LayoutGrid,
  Flame,
  Building2,
  ShieldCheck,
  ScrollText,
  LogOut,
  Plus,
  Trash2,
  Search,
  ArrowLeft,
  X,
  CheckCircle2,
  XCircle,
  Lock,
  Menu,
} from "lucide-react";
import { apiFetch } from "@/lib/api";
import { BrandMark, StatusIndicator } from "@/components/ui/BrandMark";
import { AuthPageSkeleton, Skeleton, TableRowsSkeleton } from "@/components/ui/Skeleton";

type AdminTab = "overview" | "threats" | "orgs" | "admins" | "audit";

const INPUT_CLS =
  "h-10 rounded-[8px] border border-[#172235]/12 bg-[#FFFFFF] px-3 text-[13px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/60 focus:outline-none";

const BTN_PRIMARY =
  "inline-flex min-h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-[8px] bg-[#172235] px-4 text-[13px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#304663] active:scale-[0.98] disabled:opacity-50";

const BTN_SECONDARY =
  "inline-flex min-h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[#172235]/12 bg-[#E1E9F7] px-3.5 text-[13px] font-medium text-[#172235] transition-[background-color,transform] duration-150 hover:bg-[#CCD7E8] active:scale-[0.98] disabled:opacity-50";

export default function PlatformAdminPage() {
  const [session, setSession] = useState<any>(null);
  const [checking, setChecking] = useState(true);
  const [tab, setTab] = useState<AdminTab>("overview");
  const [toast, setToast] = useState("");

  // Login form state
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaRequired, setMfaRequired] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authErr, setAuthErr] = useState("");

  // Console data
  const [overview, setOverview] = useState<any>(null);
  const [threats, setThreats] = useState<any[]>([]);
  const [orgs, setOrgs] = useState<any[]>([]);
  const [orgQuery, setOrgQuery] = useState("");
  const [admins, setAdmins] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [tabLoading, setTabLoading] = useState(false);

  // Forms / modals
  const [threatForm, setThreatForm] = useState({ title: "", cve: "", severity: "high", description: "" });
  const [publishing, setPublishing] = useState(false);
  const [addAdminOpen, setAddAdminOpen] = useState(false);
  const [adminForm, setAdminForm] = useState({ email: "", full_name: "", password: "" });
  const [savingAdmin, setSavingAdmin] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    body: string;
    confirmLabel: string;
    danger?: boolean;
    run: () => Promise<void>;
  } | null>(null);

  useEffect(() => {
    if (!addAdminOpen && !confirmAction && !mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (confirmAction && !confirmBusy) setConfirmAction(null);
      else if (addAdminOpen) setAddAdminOpen(false);
      else if (mobileNavOpen) setMobileNavOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addAdminOpen, confirmAction, confirmBusy, mobileNavOpen]);

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 4500);
  }

  async function checkSession() {
    setChecking(true);
    try {
      const s = await apiFetch("/api/v1/auth/session");
      setSession(s);
    } catch {
      setSession(null);
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    checkSession();
  }, []);

  async function loadTab(target: AdminTab, searchQ = orgQuery) {
    if (!session?.user?.is_platform_admin) return;
    setTabLoading(true);
    try {
      if (target === "overview") {
        const [ov, th, al] = await Promise.all([
          apiFetch("/api/v1/admin/overview"),
          apiFetch("/api/v1/admin/threats").catch(() => ({ threats: [] })),
          apiFetch("/api/v1/admin/audit-logs").catch(() => ({ audit_logs: [] })),
        ]);
        setOverview(ov.metrics || {});
        setThreats(th.threats || []);
        setAuditLogs(al.audit_logs || []);
      } else if (target === "threats") {
        const res = await apiFetch("/api/v1/admin/threats");
        setThreats(res.threats || []);
      } else if (target === "orgs") {
        const qs = searchQ.trim() ? `?q=${encodeURIComponent(searchQ.trim())}` : "";
        const res = await apiFetch(`/api/v1/admin/orgs${qs}`);
        setOrgs(res.organisations || []);
      } else if (target === "admins") {
        const res = await apiFetch("/api/v1/admin/admins");
        setAdmins(res.admins || []);
      } else if (target === "audit") {
        const res = await apiFetch("/api/v1/admin/audit-logs");
        setAuditLogs(res.audit_logs || []);
      }
    } catch (err: any) {
      notify(err.message || "Failed to load admin data");
    } finally {
      setTabLoading(false);
    }
  }

  useEffect(() => {
    if (session?.user?.is_platform_admin) {
      loadTab(tab);
    }
  }, [session?.user?.is_platform_admin, tab]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthErr("");
    try {
      if (mfaRequired) {
        await apiFetch("/api/v1/auth/mfa/challenge", {
          method: "POST",
          body: JSON.stringify({ code: mfaCode.trim() }),
        });
        setMfaRequired(false);
        setMfaCode("");
        await checkSession();
        return;
      }
      const res = await apiFetch("/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: email.trim(), password }),
      });
      if (res?.mfa_required) {
        setMfaRequired(true);
        return;
      }
      setPassword("");
      await checkSession();
    } catch (err: any) {
      setAuthErr(err.message || "Sign-in failed");
    } finally {
      setAuthBusy(false);
    }
  }

  async function logout() {
    await apiFetch("/api/v1/auth/logout", { method: "POST" }).catch(() => {});
    setSession(null);
    setMfaRequired(false);
  }

  async function executePublishGlobalThreat() {
    setPublishing(true);
    try {
      const cves = threatForm.cve
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);
      await apiFetch("/api/v1/admin/threats", {
        method: "POST",
        body: JSON.stringify({
          title: threatForm.title,
          cve_ids: cves,
          severity: threatForm.severity,
          description: threatForm.description,
        }),
      });
      setThreatForm({ title: "", cve: "", severity: "high", description: "" });
      notify("Global network advisory published");
      await loadTab("threats");
    } catch (err: any) {
      notify(err.message || "Could not publish advisory");
    } finally {
      setPublishing(false);
    }
  }

  function publishGlobalThreat(e: React.FormEvent) {
    e.preventDefault();
    if (!threatForm.title.trim() || !threatForm.description.trim()) return;
    setConfirmAction({
      title: "Broadcast global advisory?",
      body: `This will publish "${threatForm.title.trim()}" (${threatForm.severity.toUpperCase()}) to every organisation on the network and trigger alerts.`,
      confirmLabel: "Publish to network",
      danger: threatForm.severity === "critical",
      run: executePublishGlobalThreat,
    });
  }

  function deleteThreat(id: string, title: string) {
    setConfirmAction({
      title: "Remove threat advisory?",
      body: `Remove "${title}" from the network? Vendors and clients will no longer see this advisory.`,
      confirmLabel: "Remove advisory",
      danger: true,
      run: async () => {
        try {
          await apiFetch(`/api/v1/admin/threats/${id}`, { method: "DELETE" });
          notify("Threat advisory removed");
          await loadTab("threats");
        } catch (err: any) {
          notify(err.message || "Could not remove advisory");
        }
      },
    });
  }

  function toggleOrgFlag(org: any, field: "is_verified_client" | "ai_enabled", nextVal: boolean) {
    const label = field === "is_verified_client"
      ? (nextVal ? "Verify organisation" : "Unverify organisation")
      : (nextVal ? "Enable AI features" : "Disable AI features");
    setConfirmAction({
      title: `${label}?`,
      body:
        field === "is_verified_client"
          ? `${nextVal ? "Allow" : "Block"} ${org.name} ${nextVal ? "to send" : "from sending"} vendor network invites.`
          : `${nextVal ? "Turn on" : "Turn off"} AI document mapping and review features for ${org.name}.`,
      confirmLabel: label,
      danger: !nextVal,
      run: async () => {
        try {
          await apiFetch(`/api/v1/admin/orgs/${org.id}`, {
            method: "PATCH",
            body: JSON.stringify({ [field]: nextVal }),
          });
          setOrgs((prev) => prev.map((o) => (o.id === org.id ? { ...o, [field]: nextVal } : o)));
          notify("Organisation updated");
        } catch (err: any) {
          notify(err.message || "Could not update organisation");
        }
      },
    });
  }

  async function addAdmin(e: React.FormEvent) {
    e.preventDefault();
    setSavingAdmin(true);
    try {
      const res = await apiFetch("/api/v1/admin/admins", {
        method: "POST",
        body: JSON.stringify(adminForm),
      });
      setAddAdminOpen(false);
      setAdminForm({ email: "", full_name: "", password: "" });
      notify(res.status === "promoted" ? `${res.email} promoted to Platform Admin` : `Platform Admin created for ${res.email}`);
      await loadTab("admins");
    } catch (err: any) {
      notify(err.message || "Could not add platform admin");
    } finally {
      setSavingAdmin(false);
    }
  }

  function revokeAdmin(id: string, targetEmail: string) {
    setConfirmAction({
      title: "Revoke platform admin access?",
      body: `${targetEmail} will immediately lose access to the Platform Admin console.`,
      confirmLabel: "Revoke access",
      danger: true,
      run: async () => {
        try {
          await apiFetch(`/api/v1/admin/admins/${id}`, { method: "DELETE" });
          notify(`Revoked platform admin access for ${targetEmail}`);
          await loadTab("admins");
        } catch (err: any) {
          notify(err.message || "Could not revoke admin");
        }
      },
    });
  }

  if (checking) return <AuthPageSkeleton />;

  // Gate 1: Not signed in -> clean Platform Admin sign-in
  if (!session) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8F9FB] p-6 text-[#172235]">
        <div className="w-full max-w-[420px] rounded-[16px] border border-[#172235]/10 bg-[#F1F4F8] p-8 space-y-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <BrandMark size={22} />
              <span className="text-[17px] font-semibold tracking-tight text-[#172235]">Chainmark</span>
            </div>
            <span className="rounded-full bg-[#2456A2]/12 px-2.5 py-0.5 font-mono text-[11px] font-medium text-[#2456A2]">
              Platform Admin
            </span>
          </div>

          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#172235]">
              {mfaRequired ? "Two-factor verification" : "Operator sign in"}
            </h1>
            <p className="mt-1 text-[13px] text-[#546174]">
              {mfaRequired
                ? "Enter the 6-digit code from your authenticator app."
                : "Sign in with a Platform Admin account to manage global advisories, organisations, and operators."}
            </p>
          </div>

          {authErr && (
            <div role="alert" className="rounded-[8px] border border-[#B32837]/35 bg-[#B32837]/10 px-3.5 py-2.5 text-[13px] text-[#9E2230]">
              {authErr}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            {!mfaRequired ? (
              <>
                <div className="space-y-1.5">
                  <label className="block text-[13px] font-medium text-[#39475C]">Admin email</label>
                  <input
                    required
                    type="email"
                    autoFocus
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@chainmark.io"
                    className={`w-full ${INPUT_CLS}`}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-[13px] font-medium text-[#39475C]">Password</label>
                  <input
                    required
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className={`w-full ${INPUT_CLS}`}
                  />
                </div>
              </>
            ) : (
              <div className="space-y-1.5">
                <label className="block text-[13px] font-medium text-[#39475C]">6-digit code</label>
                <input
                  required
                  autoFocus
                  inputMode="numeric"
                  maxLength={6}
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="000000"
                  className={`w-full font-mono tracking-widest ${INPUT_CLS}`}
                />
              </div>
            )}

            <button disabled={authBusy} type="submit" className={`w-full h-10 ${BTN_PRIMARY}`}>
              {authBusy ? "Signing in…" : mfaRequired ? "Verify code" : "Sign in to Admin Console"}
            </button>
          </form>

          <div className="border-t border-[#172235]/8 pt-4 text-center text-[13px] text-[#546174]">
            <Link href="/dashboard" className="text-[#2456A2] hover:underline">
              Back to workspace
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // Gate 2: Signed in, but NOT a Platform Admin
  if (!session.user?.is_platform_admin) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8F9FB] p-6 text-[#172235]">
        <div className="w-full max-w-[440px] rounded-[16px] border border-[#172235]/10 bg-[#F1F4F8] p-8 text-center space-y-4">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#B32837]/12 text-[#B32837]">
            <Lock className="h-5 w-5" strokeWidth={1.6} />
          </div>
          <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[#172235]">Platform Admin access required</h1>
          <p className="text-[13px] leading-[1.6] text-[#546174]">
            Signed in as <span className="font-medium text-[#172235]">{session.user?.email}</span>, which does not have Platform Admin privileges.
          </p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <Link href="/dashboard" className={BTN_PRIMARY}>
              Go to workspace
            </Link>
            <button type="button" onClick={logout} className={BTN_SECONDARY}>
              Switch account
            </button>
          </div>
        </div>
      </div>
    );
  }

  const navItems: { id: AdminTab; label: string; icon: any }[] = [
    { id: "overview", label: "Overview", icon: LayoutGrid },
    { id: "threats", label: "Global threats", icon: Flame },
    { id: "orgs", label: "Organisations", icon: Building2 },
    { id: "admins", label: "Platform admins", icon: ShieldCheck },
    { id: "audit", label: "Audit log", icon: ScrollText },
  ];

  const initials = (session.user?.full_name || session.user?.email || "PA")
    .split(/\s+/)
    .slice(0, 2)
    .map((p: string) => p[0]?.toUpperCase() || "")
    .join("");

  const hasWorkspaceOrg = Boolean(session.active_org?.id || (session.organisations || []).length > 0);

  return (
    <div className="workspace flex h-screen overflow-hidden bg-[#F8F9FB] text-[#172235]">
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/45 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}
      {/* Left Rail */}
      <aside
        className={`workspace-sidebar fixed inset-y-0 left-0 z-40 flex w-[240px] shrink-0 flex-col border-r border-[#172235]/8 bg-white transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileNavOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-[#172235]/8 px-4">
          <div className="flex items-center gap-2.5">
            <BrandMark size={22} />
            <span className="text-[17px] font-semibold tracking-tight text-[#172235]">Chainmark</span>
          </div>
          <span className="rounded-full bg-[#2456A2]/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#2456A2]">
            ADMIN
          </span>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          <div className="mb-2 px-2.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#546174]">
            Operator Console
          </div>
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => {
                  setTab(item.id);
                  setMobileNavOpen(false);
                }}
                className={`flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-[13.5px] transition-colors ${
                  active
                    ? "bg-[#DFE8F6] font-medium text-[#172235]"
                    : "text-[#39475C] hover:bg-[#F1F4F8] hover:text-[#172235]"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" strokeWidth={1.6} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[#172235]/8 p-3 space-y-2">
          {hasWorkspaceOrg && (
            <Link
              href="/dashboard"
              className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-[13px] text-[#39475C] transition-colors hover:bg-[#F1F4F8] hover:text-[#172235]"
            >
              <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.6} />
              <span>Back to workspace</span>
            </Link>
          )}
          <div className="workspace-user-card flex items-center justify-between gap-2 rounded-[10px] border border-[#172235]/8 bg-[#F8F9FB] px-2.5 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#2456A2]/14 font-mono text-[11px] font-semibold text-[#2456A2]">
                {initials}
              </span>
              <div className="min-w-0">
                <div className="truncate text-[12px] font-medium text-[#172235]">{session.user?.full_name || "Admin"}</div>
                <div className="truncate text-[11px] text-[#546174]">{session.user?.email}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={logout}
              title="Sign out"
              aria-label="Sign out"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[#546174] hover:bg-[#F1F4F8] hover:text-[#172235]"
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-[#172235]/8 bg-[#FFFFFF]/95 px-4 sm:px-6 lg:px-10">
          <div className="flex items-center gap-2.5 text-[13px]">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open menu"
              className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#39475C] hover:bg-[#F1F4F8] lg:hidden"
            >
              <Menu className="h-4 w-4" strokeWidth={1.7} />
            </button>
            <span className="font-medium text-[#172235]">{navItems.find((n) => n.id === tab)?.label}</span>
            <span className="hidden text-[#546174] sm:inline">·</span>
            <span className="hidden text-[#546174] sm:inline">Chainmark Platform Admin</span>
          </div>
          {tab === "admins" && (
            <button type="button" onClick={() => setAddAdminOpen(true)} className={BTN_PRIMARY}>
              <Plus className="h-3.5 w-3.5" strokeWidth={1.6} />
              Add platform admin
            </button>
          )}
        </header>

        <div className="workspace-scroll min-h-0 flex-1 overflow-y-auto">
          <main className="mx-auto w-full max-w-[1320px] p-6 lg:p-8 space-y-6">
            {toast && (
              <div role="status" className="workspace-notice flex items-center justify-between gap-3 rounded-[10px] border border-[#2456A2]/30 bg-[#F1F4F8] px-4 py-3 text-[13px] text-[#172235]">
                <span>{toast}</span>
                <button type="button" onClick={() => setToast("")} className="text-[12px] text-[#546174] hover:text-[#172235]">
                  Dismiss
                </button>
              </div>
            )}

            {/* OVERVIEW */}
            {tab === "overview" && (
              <div className="space-y-6">
                <div>
                  <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-[#172235]">Platform overview</h1>
                  <p className="mt-1 text-[14px] text-[#546174]">Network health, global advisories, and operator controls.</p>
                </div>

                {tabLoading && !overview ? (
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <div key={i} className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5 space-y-2.5">
                        <Skeleton className="h-3.5 w-28" />
                        <Skeleton className="h-8 w-16" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {[
                      { label: "Network organisations", value: overview?.network_orgs ?? 0, sub: `${overview?.private_orgs ?? 0} private records` },
                      { label: "Registered users", value: overview?.total_users ?? 0, sub: `${overview?.platform_admins ?? 0} platform ${(overview?.platform_admins ?? 0) === 1 ? "admin" : "admins"}` },
                      { label: "Active connections", value: overview?.active_connections ?? 0, sub: `${overview?.open_risks ?? 0} open risks` },
                      { label: "Global advisories", value: overview?.global_threats ?? 0, sub: "Network-wide alerts" },
                    ].map((card) => (
                      <div key={card.label} className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5">
                        <div className="text-[12px] text-[#546174]">{card.label}</div>
                        <div className="mt-2 font-mono text-[28px] font-semibold tabular-nums text-[#172235]">{card.value}</div>
                        <div className="mt-1 text-[12px] text-[#546174]">{card.sub}</div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid gap-4 md:grid-cols-3">
                  <button
                    type="button"
                    onClick={() => setTab("threats")}
                    className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5 text-left transition-colors hover:border-[#2456A2]/40"
                  >
                    <div className="text-[15px] font-medium text-[#172235]">Publish global advisory</div>
                    <p className="mt-1 text-[13px] text-[#546174]">Broadcast a verified CVE or outage across the entire network.</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab("orgs")}
                    className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5 text-left transition-colors hover:border-[#2456A2]/40"
                  >
                    <div className="text-[15px] font-medium text-[#172235]">Verify organisations</div>
                    <p className="mt-1 text-[13px] text-[#546174]">Manage verified status and AI access across network companies.</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTab("admins");
                      setAddAdminOpen(true);
                    }}
                    className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5 text-left transition-colors hover:border-[#2456A2]/40"
                  >
                    <div className="text-[15px] font-medium text-[#172235]">Add another admin</div>
                    <p className="mt-1 text-[13px] text-[#546174]">Create a new operator account or promote an existing user.</p>
                  </button>
                </div>

                <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="text-[15px] font-medium text-[#172235]">Recent platform activity</div>
                    <button type="button" onClick={() => setTab("audit")} className="text-[12px] font-medium text-[#2456A2] hover:underline">
                      View all
                    </button>
                  </div>
                  <div className="divide-y divide-[#172235]/6 text-[13px]">
                    {auditLogs.slice(0, 6).map((al) => (
                      <div key={al.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                        <div>
                          <span className="font-mono text-[12px] text-[#2456A2]">{al.action}</span>
                          <span className="mx-2 text-[#546174]">·</span>
                          <span className="text-[#172235]">{al.actor_label}</span>
                          <span className="ml-2 text-[12px] text-[#546174]">({al.org_name})</span>
                        </div>
                        <span className="font-mono text-[11px] text-[#546174]">{new Date(al.created_at).toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* GLOBAL THREATS */}
            {tab === "threats" && (
              <div className="space-y-6">
                <div>
                  <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-[#172235]">Global threat advisories</h1>
                  <p className="mt-1 text-[14px] text-[#546174]">
                    Publish network-wide CVE or outage advisories. Vendors respond once and every connected client sees their live status.
                  </p>
                </div>

                <form onSubmit={publishGlobalThreat} className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 space-y-3">
                  <div className="text-[15px] font-medium text-[#172235]">Publish new global advisory</div>
                  <div className="grid gap-3 sm:grid-cols-4">
                    <input
                      required
                      value={threatForm.title}
                      onChange={(e) => setThreatForm({ ...threatForm, title: e.target.value })}
                      placeholder="Advisory title (e.g. Critical OpenSSL zero-day)"
                      className={`sm:col-span-2 ${INPUT_CLS}`}
                    />
                    <input
                      value={threatForm.cve}
                      onChange={(e) => setThreatForm({ ...threatForm, cve: e.target.value })}
                      placeholder="CVE IDs (comma separated)"
                      className={`font-mono ${INPUT_CLS}`}
                    />
                    <select
                      value={threatForm.severity}
                      onChange={(e) => setThreatForm({ ...threatForm, severity: e.target.value })}
                      className={INPUT_CLS}
                    >
                      <option value="critical">Critical</option>
                      <option value="high">High</option>
                      <option value="medium">Medium</option>
                      <option value="low">Low</option>
                    </select>
                  </div>
                  <textarea
                    required
                    rows={2}
                    value={threatForm.description}
                    onChange={(e) => setThreatForm({ ...threatForm, description: e.target.value })}
                    placeholder="Impact summary and what vendors need to confirm"
                    className="w-full rounded-[8px] border border-[#172235]/12 bg-[#FFFFFF] p-3 text-[13px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/60 focus:outline-none"
                  />
                  <button disabled={publishing} type="submit" className={BTN_PRIMARY}>
                    {publishing ? "Publishing…" : "Publish global advisory"}
                  </button>
                </form>

                {tabLoading && threats.length === 0 ? (
                  <TableRowsSkeleton rows={4} cols={4} />
                ) : (
                  <div className="space-y-3">
                    {threats.map((t) => (
                      <div key={t.id} className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-4">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2.5">
                              <StatusIndicator status={t.severity} mono />
                              <span className="text-[15px] font-medium text-[#172235]">{t.title}</span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                  t.is_global
                                    ? "bg-[#2456A2]/12 text-[#2456A2]"
                                    : "border border-[#172235]/12 bg-[#FFFFFF] text-[#546174]"
                                }`}
                              >
                                {t.is_global ? "Global advisory" : `Private · ${t.publisher_name}`}
                              </span>
                              {(t.cve_ids || []).map((c: string) => (
                                <span key={c} className="font-mono text-[12px] text-[#546174]">{c}</span>
                              ))}
                            </div>
                            <p className="text-[13px] text-[#39475C]">{t.description}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => deleteThreat(t.id, t.title)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[#B32837]/30 bg-[#B32837]/10 px-3 text-[12px] font-medium text-[#9E2230] hover:bg-[#B32837]/20"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
                            Remove
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-5 border-t border-[#172235]/6 pt-3 font-mono text-[12px]">
                          <span className="text-[#B32837]">Affected: {t.affected_count}</span>
                          <span className="text-[#8B5100]">Investigating: {t.investigating_count}</span>
                          <span className="text-[#15604D]">Fixed: {t.fixed_count}</span>
                          <span className="text-[#546174]">Not affected: {t.not_affected_count}</span>
                          <span className="ml-auto text-[#546174]">{new Date(t.published_at).toLocaleDateString()}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* ORGANISATIONS */}
            {tab === "orgs" && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-[#172235]">Organisations</h1>
                    <p className="mt-1 text-[14px] text-[#546174]">Verify companies on the network and manage feature access.</p>
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      loadTab("orgs", orgQuery);
                    }}
                    className="flex items-center gap-2"
                  >
                    <div className="relative">
                      <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#546174]" />
                      <input
                        value={orgQuery}
                        onChange={(e) => setOrgQuery(e.target.value)}
                        placeholder="Search by name or domain"
                        className={`w-full pl-9 sm:w-64 ${INPUT_CLS}`}
                      />
                    </div>
                    <button type="submit" className={BTN_SECONDARY}>Search</button>
                  </form>
                </div>

                {tabLoading && orgs.length === 0 ? (
                  <TableRowsSkeleton rows={5} cols={5} />
                ) : (
                  <div className="w-full overflow-x-auto rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8]">
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-[#172235]/8 text-[12px] text-[#546174]">
                          <th className="px-5 py-3.5 font-normal">Organisation</th>
                          <th className="px-5 py-3.5 font-normal">Type</th>
                          <th className="px-5 py-3.5 font-normal">Members / Links</th>
                          <th className="px-5 py-3.5 font-normal">Verified</th>
                          <th className="px-5 py-3.5 font-normal">AI features</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#172235]/6 text-[13px]">
                        {orgs.map((o) => (
                          <tr key={o.id}>
                            <td className="px-5 py-3.5">
                              <div className="font-medium text-[#172235]">{o.name}</div>
                              <div className="font-mono text-[12px] text-[#546174]">{o.primary_domain || "No domain"}</div>
                            </td>
                            <td className="px-5 py-3.5 capitalize text-[#39475C]">{String(o.org_type || "").replace(/_/g, " ")}</td>
                            <td className="px-5 py-3.5 font-mono text-[12px] text-[#546174]">
                              {o.member_count} {o.member_count === 1 ? "user" : "users"} · {o.connection_count} {o.connection_count === 1 ? "link" : "links"}
                            </td>
                            <td className="px-5 py-3.5">
                              <button
                                type="button"
                                onClick={() => toggleOrgFlag(o, "is_verified_client", !o.is_verified_client)}
                                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium ${
                                  o.is_verified_client
                                    ? "bg-[#15604D]/14 text-[#15604D]"
                                    : "border border-[#172235]/12 bg-[#FFFFFF] text-[#546174]"
                                }`}
                              >
                                {o.is_verified_client ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                                {o.is_verified_client ? "Verified" : "Unverified"}
                              </button>
                            </td>
                            <td className="px-5 py-3.5">
                              <button
                                type="button"
                                onClick={() => toggleOrgFlag(o, "ai_enabled", !o.ai_enabled)}
                                className={`rounded-full px-3 py-1 font-mono text-[12px] font-medium ${
                                  o.ai_enabled
                                    ? "bg-[#2456A2]/14 text-[#2456A2]"
                                    : "border border-[#172235]/12 bg-[#FFFFFF] text-[#546174]"
                                }`}
                              >
                                {o.ai_enabled ? "AI On" : "AI Off"}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* PLATFORM ADMINS */}
            {tab === "admins" && (
              <div className="space-y-6">
                <div>
                  <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-[#172235]">Platform admins</h1>
                  <p className="mt-1 text-[14px] text-[#546174]">Manage operator accounts with access to this console.</p>
                </div>

                {tabLoading && admins.length === 0 ? (
                  <TableRowsSkeleton rows={3} cols={4} />
                ) : (
                  <div className="w-full overflow-x-auto rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8]">
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-[#172235]/8 text-[12px] text-[#546174]">
                          <th className="px-5 py-3.5 font-normal">Operator</th>
                          <th className="px-5 py-3.5 font-normal">MFA</th>
                          <th className="px-5 py-3.5 font-normal">Source</th>
                          <th className="px-5 py-3.5 text-right font-normal">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#172235]/6 text-[13px]">
                        {admins.map((a) => (
                          <tr key={a.id}>
                            <td className="px-5 py-3.5">
                              <div className="font-medium text-[#172235]">
                                {a.full_name} {a.is_self && <span className="ml-1 font-mono text-[11px] text-[#2456A2]">(you)</span>}
                              </div>
                              <div className="font-mono text-[12px] text-[#546174]">{a.email}</div>
                            </td>
                            <td className="px-5 py-3.5 font-mono text-[12px] text-[#546174]">
                              {a.mfa_enabled ? "Enabled" : "Not set"}
                            </td>
                            <td className="px-5 py-3.5 font-mono text-[12px] text-[#546174]">
                              {a.via_env ? "Env config" : "Database"}
                            </td>
                            <td className="px-5 py-3.5 text-right">
                              {!a.is_self && !a.via_env && !a.is_primary ? (
                                <button
                                  type="button"
                                  onClick={() => revokeAdmin(a.id, a.email)}
                                  className="h-8 rounded-[6px] border border-[#B32837]/30 bg-[#B32837]/10 px-3 text-[12px] font-medium text-[#9E2230] hover:bg-[#B32837]/20"
                                >
                                  Revoke
                                </button>
                              ) : (
                                <span className="text-[12px] text-[#546174]">{a.is_primary ? "Primary" : "Protected"}</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* AUDIT LOG */}
            {tab === "audit" && (
              <div className="space-y-6">
                <div>
                  <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-[#172235]">Platform audit log</h1>
                  <p className="mt-1 text-[14px] text-[#546174]">Latest 100 security and operator events across all organisations.</p>
                </div>

                {tabLoading && auditLogs.length === 0 ? (
                  <TableRowsSkeleton rows={6} cols={4} />
                ) : (
                  <div className="w-full overflow-x-auto rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8]">
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-[#172235]/8 text-[12px] text-[#546174]">
                          <th className="px-5 py-3 font-normal">Timestamp (UTC)</th>
                          <th className="px-5 py-3 font-normal">Organisation</th>
                          <th className="px-5 py-3 font-normal">Actor</th>
                          <th className="px-5 py-3 font-normal">Action</th>
                          <th className="px-5 py-3 font-normal">Target</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#172235]/6 text-[13px]">
                        {auditLogs.map((al) => (
                          <tr key={al.id}>
                            <td className="px-5 py-2.5 font-mono text-[12px] tabular-nums text-[#546174]">
                              {new Date(al.created_at).toISOString()}
                            </td>
                            <td className="px-5 py-2.5 text-[#39475C]">{al.org_name}</td>
                            <td className="px-5 py-2.5 text-[#172235]">{al.actor_label}</td>
                            <td className="px-5 py-2.5 font-mono text-[12px] text-[#2456A2]">{al.action}</td>
                            <td className="px-5 py-2.5 text-[#546174]">{al.detail || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </main>
        </div>
      </div>

      {/* Confirm Dangerous Action Modal */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/55 backdrop-blur-sm" onClick={() => !confirmBusy && setConfirmAction(null)} />
          <div
            role="dialog"
            aria-modal="true"
            className="vendor-modal relative z-10 w-full max-w-[440px] rounded-[16px] border border-[#172235]/12 bg-[#FFFFFF] p-6 shadow-[0_24px_64px_rgba(0,0,0,0.45)]"
          >
            <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-[#172235]">{confirmAction.title}</h2>
            <p className="mt-2 text-[13.5px] leading-[1.55] text-[#39475C]">{confirmAction.body}</p>
            <div className="mt-6 flex items-center justify-end gap-2.5 border-t border-[#172235]/8 pt-4">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmAction(null)}
                className={BTN_SECONDARY}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={async () => {
                  setConfirmBusy(true);
                  try {
                    await confirmAction.run();
                  } finally {
                    setConfirmBusy(false);
                    setConfirmAction(null);
                  }
                }}
                className={
                  confirmAction.danger
                    ? "inline-flex min-h-9 items-center justify-center rounded-[8px] bg-[#B32837] px-4 text-[13px] font-medium text-white hover:bg-[#9E2230] disabled:opacity-50"
                    : BTN_PRIMARY
                }
              >
                {confirmBusy ? "Working…" : confirmAction.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Platform Admin Modal */}
      {addAdminOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/55 backdrop-blur-sm" onClick={() => setAddAdminOpen(false)} />
          <div
            role="dialog"
            aria-modal="true"
            className="vendor-modal relative z-10 w-full max-w-[460px] rounded-[16px] border border-[#172235]/12 bg-[#FFFFFF] p-6 shadow-[0_24px_64px_rgba(0,0,0,0.45)]"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-[19px] font-semibold tracking-[-0.02em] text-[#172235]">Add platform admin</h2>
                <p className="mt-1 text-[13px] text-[#546174]">
                  Enter an existing user&apos;s email to promote them, or provide a password to create a new operator account.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddAdminOpen(false)}
                aria-label="Close modal"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[#546174] hover:bg-[#F1F4F8] hover:text-[#172235]"
              >
                <X className="h-4 w-4" strokeWidth={1.6} />
              </button>
            </div>

            <form onSubmit={addAdmin} className="mt-5 space-y-4">
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-[#39475C]">Email address</label>
                <input
                  required
                  type="email"
                  autoFocus
                  value={adminForm.email}
                  onChange={(e) => setAdminForm({ ...adminForm, email: e.target.value })}
                  placeholder="operator@chainmark.io"
                  className={`w-full ${INPUT_CLS}`}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-[#39475C]">Full name</label>
                <input
                  value={adminForm.full_name}
                  onChange={(e) => setAdminForm({ ...adminForm, full_name: e.target.value })}
                  placeholder="Required only for new accounts"
                  className={`w-full ${INPUT_CLS}`}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-[#39475C]">Initial password (min 10 chars)</label>
                <input
                  type="password"
                  value={adminForm.password}
                  onChange={(e) => setAdminForm({ ...adminForm, password: e.target.value })}
                  placeholder="Leave blank if promoting an existing user"
                  className={`w-full ${INPUT_CLS}`}
                />
              </div>
              <div className="flex items-center justify-end gap-2.5 border-t border-[#172235]/8 pt-4">
                <button type="button" onClick={() => setAddAdminOpen(false)} className={BTN_SECONDARY}>
                  Cancel
                </button>
                <button disabled={savingAdmin} type="submit" className={BTN_PRIMARY}>
                  {savingAdmin ? "Saving…" : "Save platform admin"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
