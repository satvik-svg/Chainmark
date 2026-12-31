"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { confirmLeaveIfDirty } from "@/lib/unsaved";
import {
  House,
  ListTodo,
  Building2,
  ClipboardCheck,
  Sliders,
  AlertTriangle,
  Network,
  Flame,
  Users,
  Compass,
  FileClock,
  Globe,
  Settings,
  LogOut,
  Plus,
  Menu,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronsUpDown,
  Check,
  Shield,
} from "lucide-react";
import { apiFetch } from "@/lib/api";
import { BrandMark } from "@/components/ui/BrandMark";
import {
  CardsGridSkeleton,
  DirectorySkeleton,
  ProfileSkeleton,
  SettingsSkeleton,
  SupplyMapSkeleton,
  TableRowsSkeleton,
  WorkspaceShellSkeleton,
} from "@/components/ui/Skeleton";
import { Notifications, type Activity } from "@/components/dashboard/Notifications";
import { BuyerHome } from "@/components/dashboard/home/BuyerHome";
import { VendorHome } from "@/components/dashboard/home/VendorHome";
import { TodoPage } from "@/components/dashboard/home/TodoPage";
import { buildTodo } from "@/components/dashboard/home/todo";
import type { NavKey, NavOptions } from "@/components/dashboard/nav";
import type { VendorDetailTab, VendorTarget } from "@/components/dashboard/VendorsModule";

// Each section's code loads on its own, so opening the workspace does not wait
// for every other section. preloadSections fetches the rest once it is idle,
// which keeps switching between sections instant.
const loadDirectory = () => import("@/components/dashboard/Directory");
const loadVendors = () => import("@/components/dashboard/VendorsModule");
const loadProfile = () => import("@/components/dashboard/ProfilePoliciesModule");
const loadPolicies = () => import("@/components/dashboard/PoliciesModule");
const loadRisks = () => import("@/components/dashboard/RisksNetworkThreatsModule");
const loadThreats = () => import("@/components/dashboard/ThreatsModule");
const loadSettings = () => import("@/components/dashboard/SettingsModule");
const loadCommunities = () => import("@/components/dashboard/communities/Communities");
const loadInsights = () => import("@/components/dashboard/CommunitiesInsightsSettingsModule");

const Directory = dynamic(() => loadDirectory().then((m) => m.Directory), { loading: () => <DirectorySkeleton /> });
const VendorsModule = dynamic(() => loadVendors().then((m) => m.VendorsModule), { loading: () => <TableRowsSkeleton /> });
const MyProfileModule = dynamic(() => loadProfile().then((m) => m.MyProfileModule), { loading: () => <ProfileSkeleton /> });
const PoliciesModule = dynamic(() => loadPolicies().then((m) => m.PoliciesModule), { loading: () => <TableRowsSkeleton rows={4} cols={3} /> });
const RiskRegisterModule = dynamic(() => loadRisks().then((m) => m.RiskRegisterModule), { loading: () => <TableRowsSkeleton /> });
const SupplyChainMapModule = dynamic(() => loadRisks().then((m) => m.SupplyChainMapModule), { loading: () => <SupplyMapSkeleton /> });
const EmergingThreatsModule = dynamic(() => loadThreats().then((m) => m.EmergingThreatsModule), { loading: () => <CardsGridSkeleton /> });
const Communities = dynamic(() => loadCommunities().then((m) => m.Communities), { loading: () => <TableRowsSkeleton rows={4} cols={2} /> });
const InsightsAuditModule = dynamic(() => loadInsights().then((m) => m.InsightsAuditModule), { loading: () => <TableRowsSkeleton /> });
const SettingsModule = dynamic(() => loadSettings().then((m) => m.SettingsModule), { loading: () => <SettingsSkeleton /> });

function preloadSections() {
  // A failed preload is retried when the section is opened.
  for (const load of [loadVendors, loadDirectory, loadProfile, loadPolicies, loadRisks, loadThreats, loadCommunities, loadInsights, loadSettings]) load().catch(() => {});
}

type OrgNode = { org: any; children: OrgNode[] };

function hasListedParent(o: any, byId: Map<string, any>) {
  return Boolean(o.parent_org_id) && o.parent_org_id !== o.id && byId.has(o.parent_org_id);
}

// Nests each subsidiary under its federated parent when the parent is also in
// the list. Anything a top-level organisation does not reach (a cycle) is
// listed at the top level, so every organisation is always shown once.
function buildOrgTree(orgs: any[]): OrgNode[] {
  const byId = new Map(orgs.map((o) => [o.id, o]));
  const children = new Map<string, any[]>();
  for (const o of orgs) {
    if (hasListedParent(o, byId)) children.set(o.parent_org_id, [...(children.get(o.parent_org_id) || []), o]);
  }
  const seen = new Set<string>();
  const build = (o: any): OrgNode => {
    seen.add(o.id);
    const node: OrgNode = { org: o, children: [] };
    for (const c of children.get(o.id) || []) if (!seen.has(c.id)) node.children.push(build(c));
    return node;
  };
  const roots = orgs.filter((o) => !hasListedParent(o, byId)).map(build);
  for (const o of orgs) if (!seen.has(o.id)) roots.push(build(o));
  return roots;
}

function initialsOf(name: string) {
  return (name || "C")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() || "")
    .join("");
}

const VALID_NAVS = new Set<NavKey>([
  "directory",
  "overview",
  "action_centre",
  "vendors",
  "profile",
  "policies",
  "risks",
  "network",
  "threats",
  "communities",
  "insights",
  "settings",
]);
const VALID_VENDOR_TABS = new Set<VendorDetailTab>(["compliance", "docs", "scanner", "remediations", "custom", "approval", "subsuppliers"]);

function readUrlState() {
  if (typeof window === "undefined") {
    return { nav: "overview" as NavKey, mode: null as null | "client" | "vendor", conn: "", tab: undefined as VendorDetailTab | undefined };
  }
  const sp = new URLSearchParams(window.location.search);
  const rawNav = sp.get("nav") as NavKey | null;
  const nav: NavKey = rawNav && VALID_NAVS.has(rawNav) ? rawNav : sp.has("listing") ? "directory" : "overview";
  const rawMode = sp.get("mode");
  const mode = rawMode === "vendor" || rawMode === "client" ? rawMode : null;
  const conn = sp.get("conn") || "";
  const rawTab = sp.get("tab") as VendorDetailTab | null;
  const tab = rawTab && VALID_VENDOR_TABS.has(rawTab) ? rawTab : undefined;
  return { nav, mode, conn, tab };
}

function modeStorageKey(userId?: string, orgId?: string) {
  return userId && orgId ? `cm_mode:${userId}:${orgId}` : "";
}

export default function DashboardPage() {
  const router = useRouter();
  const initialUrl = readUrlState();
  const [nav, setNav] = useState<NavKey>(initialUrl.nav);
  const [selling, setSelling] = useState<boolean>(initialUrl.mode === "vendor");
  const [vendorTarget, setVendorTarget] = useState<VendorTarget | null>(() =>
    initialUrl.conn ? { connectionId: initialUrl.conn, tab: initialUrl.tab, nonce: 1 } : null
  );
  const [dirTargetTab, setDirTargetTab] = useState<{ tab: string; nonce: number } | null>(null);
  const [activityTick, setActivityTick] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [vendorModalTrigger, setVendorModalTrigger] = useState<number>(0);
  const [session, setSession] = useState<any>(null);
  const [orgs, setOrgs] = useState<any[]>([]);
  const [reporting, setReporting] = useState<any>(null);
  const [actionCentre, setActionCentre] = useState<any>(null);
  const [connections, setConnections] = useState<any[] | null>(null);
  const [toast, setToast] = useState("");
  const [newOrgOpen, setNewOrgOpen] = useState(false);
  const [newOrgName, setNewOrgName] = useState("");
  const [newOrgDomain, setNewOrgDomain] = useState("");
  const [newOrgType, setNewOrgType] = useState<"both" | "client" | "supplier">("both");
  const [seeding, setSeeding] = useState(false);
  const restoredModeOrgRef = useRef<string>("");

  function closeNewOrgModal() {
    setNewOrgOpen(false);
    setNewOrgName("");
    setNewOrgDomain("");
    setNewOrgType("both");
  }

  function pushUrlState(nextNav: NavKey, nextSelling: boolean, conn?: string | null, tab?: VendorDetailTab, replace = false) {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    if (nextNav === "overview") sp.delete("nav");
    else sp.set("nav", nextNav);
    sp.set("mode", nextSelling ? "vendor" : "client");
    if (nextNav === "vendors" && conn) {
      sp.set("conn", conn);
      if (tab) sp.set("tab", tab);
      else sp.delete("tab");
    } else {
      sp.delete("conn");
      sp.delete("tab");
    }
    if (nextNav !== "directory") sp.delete("listing");
    const qs = sp.toString();
    const url = qs ? `/dashboard?${qs}` : "/dashboard";
    if (url !== window.location.pathname + window.location.search) {
      window.history[replace ? "replaceState" : "pushState"](null, "", url);
    }
  }

  function navigateTo(nextNav: NavKey, opts?: NavOptions) {
    if (nextNav !== nav && !confirmLeaveIfDirty()) return;
    const resolvedSelling = opts?.nextSelling ?? selling;
    if (opts?.nextSelling !== undefined) {
      setSelling(opts.nextSelling);
      const key = modeStorageKey(session?.user?.id, session?.active_org?.id);
      if (key) {
        try { localStorage.setItem(key, opts.nextSelling ? "vendor" : "client"); } catch {}
      }
    }
    setNav(nextNav);
    setMobileMenuOpen(false);
    if (opts?.openAddVendor) {
      setVendorTarget(null);
      setVendorModalTrigger((n) => n + 1);
    } else if (nextNav === "vendors") {
      if (opts && ("conn" in opts || "tab" in opts || "taskId" in opts)) {
        setVendorTarget(opts.conn ? { connectionId: opts.conn, tab: opts.tab, taskId: opts.taskId, nonce: Date.now() } : { connectionId: undefined, nonce: Date.now() });
      } else {
        setVendorTarget({ connectionId: undefined, nonce: Date.now() });
      }
    }
    setDirTargetTab(opts?.dirTab ? { tab: opts.dirTab, nonce: Date.now() } : null);
    pushUrlState(nextNav, resolvedSelling, opts?.conn, opts?.tab, Boolean(opts?.replace));
  }

  useEffect(() => {
    const onPopState = () => {
      const s = readUrlState();
      setNav(s.nav);
      if (s.mode) setSelling(s.mode === "vendor");
      setVendorTarget(s.conn ? { connectionId: s.conn, tab: s.tab, nonce: Date.now() } : { connectionId: undefined, nonce: Date.now() });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => { setToast(""); }, [nav, selling]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const connected = sp.get("connected");
    const oauthErr = sp.get("oauth_error");
    if (connected || oauthErr) {
      if (connected === "slack") notify("Slack connected! You can send a test alert below.");
      else if (connected === "jira") notify("Jira connected! Choose your default project below.");
      else if (oauthErr) notify(oauthErr);
      sp.delete("connected");
      sp.delete("oauth_error");
      const qs = sp.toString();
      window.history.replaceState(null, "", qs ? `/dashboard?${qs}` : "/dashboard");
    }
  }, []);

  useEffect(() => {
    if (!newOrgOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeNewOrgModal(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [newOrgOpen]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const desktop = window.matchMedia("(min-width: 1024px)");
    const closeDrawer = () => setMobileMenuOpen(false);
    desktop.addEventListener("change", closeDrawer);
    return () => desktop.removeEventListener("change", closeDrawer);
  }, [mobileMenuOpen]);

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 4500);
  }

  const [loadError, setLoadError] = useState("");
  const [coreLoading, setCoreLoading] = useState(true);
  async function loadCore(silent = false) {
    if (!silent) setCoreLoading(true);
    try {
      setLoadError("");
      const unavailable: string[] = [];
      async function panel(path: string, name: string) {
        try {
          return await apiFetch("/api/v1/" + path);
        } catch (err: any) {
          if (err.status === 401) throw err;
          unavailable.push(name);
          return null;
        }
      }
      // Everything is requested at once: the cookie already names the active
      // organisation, so nothing here depends on an earlier answer.
      const sessionRequest = apiFetch("/api/v1/auth/session");
      const orgsRequest = panel("auth/available-orgs", "your organisations");
      const panelsRequest = Promise.all([
        panel("reporting/executive", "your numbers"),
        panel("action-centre", "your to-do list"),
        panel("connections", "your vendors"),
      ]);
      // If the session fails first, or this person belongs on another page, the
      // others have no reader left.
      orgsRequest.catch(() => {});
      panelsRequest.catch(() => {});
      const sRes = await sessionRequest;
      if (sRes?.user?.is_platform_admin && !sRes?.active_org?.id) {
        router.replace("/admin");
        return;
      }
      const oRes = await orgsRequest;
      setSession(sRes);
      setOrgs(oRes?.organisations || (sRes?.active_org?.id ? [sRes.active_org] : []));
      if (sRes?.active_org?.id) {
        const orgKey = `${sRes.user?.id || ""}:${sRes.active_org.id}`;
        if (restoredModeOrgRef.current !== orgKey) {
          restoredModeOrgRef.current = orgKey;
          const urlNow = readUrlState();
          let nextSelling = sRes.active_org.org_type === "supplier";
          if (sRes.active_org.org_type === "both") {
            if (urlNow.mode) {
              nextSelling = urlNow.mode === "vendor";
            } else {
              try {
                nextSelling = localStorage.getItem(modeStorageKey(sRes.user?.id, sRes.active_org.id)) === "vendor";
              } catch {}
            }
          }
          setSelling(nextSelling);
          setNav(urlNow.nav);
          if (urlNow.conn) {
            setVendorTarget({ connectionId: urlNow.conn, tab: urlNow.tab, nonce: Date.now() });
          }
          pushUrlState(urlNow.nav, nextSelling, urlNow.conn, urlNow.tab, true);
        }
      }
      if (!sRes?.active_org?.id) {
        setReporting(null);
        setActionCentre(null);
        setConnections(null);
        return;
      }
      const [rRes, aRes, cRes] = await panelsRequest;
      setReporting(rRes);
      setActionCentre(aRes);
      setConnections(cRes ? cRes.connections || [] : null);
      if (unavailable.length) setLoadError("Could not load " + unavailable.join(" and ") + ". Please try again.");
    } catch (err: any) {
      if (err.status === 401) router.push("/login");
      else setLoadError(err?.message || "Workspace unavailable. Please try again.");
    } finally {
      if (!silent) setCoreLoading(false);
    }
  }

  useEffect(() => {
    if (typeof window === "undefined" || !session) return;
    let flashNotice = "";
    try {
      flashNotice = sessionStorage.getItem("cm_flash_notice") || "";
      if (flashNotice) sessionStorage.removeItem("cm_flash_notice");
    } catch {}
    if (flashNotice) notify(flashNotice);
  }, [session]);

  useEffect(() => {
    loadCore();
  }, [nav]);

  // Keep Client Home executive metrics (including live average compliance score) fresh while Home is open
  useEffect(() => {
    if (!session?.active_org?.id || nav !== "overview" || selling) return;
    let alive = true;
    const refreshHome = () => {
      if (document.hidden) return;
      apiFetch("/api/v1/reporting/executive")
        .then((r) => { if (alive && r) setReporting(r); })
        .catch(() => {});
    };
    const timer = window.setInterval(refreshHome, 15000);
    window.addEventListener("focus", refreshHome);
    document.addEventListener("visibilitychange", refreshHome);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshHome);
      document.removeEventListener("visibilitychange", refreshHome);
    };
  }, [session?.active_org?.id, nav, selling]);

  const ready = Boolean(session);
  useEffect(() => {
    if (!ready) return;
    if (typeof window.requestIdleCallback !== "function") {
      const timer = window.setTimeout(preloadSections, 1000);
      return () => window.clearTimeout(timer);
    }
    const handle = window.requestIdleCallback(preloadSections, { timeout: 3000 });
    return () => window.cancelIdleCallback(handle);
  }, [ready]);

  const handleLiveRefresh = useCallback(() => {
    setActivityTick((n) => n + 1);
    void loadCore(true);
  }, []);

  const handleAddTriggerHandled = useCallback(() => {
    setVendorModalTrigger(0);
  }, []);

  const handleSelectConnection = useCallback((id: string | null, tab?: VendorDetailTab) => {
    pushUrlState("vendors", selling, id, tab);
  }, [selling]);

  function handleNotificationNavigate(item: Activity) {
    const activeOrgType = session?.active_org?.org_type;
    const nextSelling = activeOrgType === "both" ? item.supplier : activeOrgType === "supplier";
    switch (item.destination) {
      case "remediations":
      case "due":
      case "overdue":
        navigateTo("vendors", { nextSelling, conn: item.connection_id, tab: "remediations", taskId: item.task_id });
        break;
      case "docs":
        navigateTo("vendors", { nextSelling, conn: item.connection_id, tab: "docs" });
        break;
      case "approval":
        navigateTo("vendors", { nextSelling, conn: item.connection_id, tab: "approval" });
        break;
      case "connections":
        navigateTo("vendors", { nextSelling, conn: item.connection_id, tab: nextSelling ? "remediations" : "compliance" });
        break;
      case "requests":
        navigateTo("vendors", { nextSelling: true, conn: null });
        break;
      case "enquiries":
        navigateTo("directory", { nextSelling, dirTab: "Enquiries" });
        break;
      case "threats":
        navigateTo("threats", { nextSelling });
        break;
      case "reviews":
        navigateTo("communities", { nextSelling, dirTab: "reviews" });
        break;
      case "announcements":
        navigateTo("settings", { nextSelling, dirTab: "subsidiaries" });
        break;
      default:
        navigateTo("action_centre", { nextSelling });
    }
  }

  async function switchOrg(orgId: string) {

 await apiFetch("/api/v1/auth/switch-org", { method: "POST", body: JSON.stringify({ org_id: orgId }) });
    window.location.replace("/dashboard");
  }

  async function createOrg(e: React.FormEvent) {
    e.preventDefault();
    if (!newOrgName.trim()) return;
    const res = await apiFetch("/api/v1/orgs", {
      method: "POST",
      body: JSON.stringify({ name: newOrgName.trim(), domain: newOrgDomain.trim(), org_type: newOrgType }),
    });
    setNewOrgName("");
    setNewOrgDomain("");
    setNewOrgType("both");
    setNewOrgOpen(false);
    await switchOrg(res.id);
  }

  async function seedSampleSupplyChain() {
    setSeeding(true);
    try {
      const [v1, v2, v3] = await Promise.all([
        apiFetch("/api/v1/vendors/private", {
          method: "POST",
          body: JSON.stringify({ name: "Northstar Payroll", domain: "github.com", criticality: "critical" }),
        }),
        apiFetch("/api/v1/vendors/private", {
          method: "POST",
          body: JSON.stringify({ name: "Stratos Analytics", domain: "example.com", criticality: "high" }),
        }),
        apiFetch("/api/v1/vendors/private", {
          method: "POST",
          body: JSON.stringify({ name: "Harbourline Cloud", domain: "stripe.com", criticality: "medium" }),
        }),
      ]);

      await Promise.all([
        apiFetch("/api/v1/documents/upload", {
          method: "POST",
          body: JSON.stringify({
            connection_id: v1.connection_id,
            file_name: "Northstar-SOC2-2026.txt",
            doc_category: "soc2",
            expires_at: "2027-11-30",
            content_text:
              "Northstar Payroll holds ISO 27001 valid until 2027-11-30 and SOC 2 Type II. All production admins enforce MFA, customer data is encrypted with AES-256, annual penetration tests are performed, SPF and DMARC are enforced, and AI models do not train on customer data.",
          }),
        }),
        apiFetch("/api/v1/own-critical-suppliers", {
          method: "POST",
          body: JSON.stringify({ org_id: v1.supplier_org_id, supplier_name: "Amazon Web Services", supplier_domain: "aws.amazon.com", service_description: "Primary cloud hosting", criticality: "critical" }),
        }),
        apiFetch("/api/v1/own-critical-suppliers", {
          method: "POST",
          body: JSON.stringify({ org_id: v2.supplier_org_id, supplier_name: "Amazon Web Services", supplier_domain: "aws.amazon.com", service_description: "Data warehouse", criticality: "critical" }),
        }),
        apiFetch("/api/v1/own-critical-suppliers", {
          method: "POST",
          body: JSON.stringify({ org_id: v3.supplier_org_id, supplier_name: "Cloudflare Edge", supplier_domain: "cloudflare.com", service_description: "Edge DNS & WAF", criticality: "high" }),
        }),
        apiFetch("/api/v1/risks", {
          method: "POST",
          body: JSON.stringify({
            connection_id: v2.connection_id,
            name: "Missing HTTP security headers on Stratos Analytics",
            description: "Live scan flagged missing HSTS and CSP headers on public portal.",
            likelihood: 4,
            impact: 4,
          }),
        }),
        apiFetch("/api/v1/remediations", {
          method: "POST",
          body: JSON.stringify({
            connection_id: v2.connection_id,
            title: "Enable HSTS and CSP headers",
            description: "Configure Strict-Transport-Security and Content-Security-Policy on production.",
            priority: "high",
            due_date: "2027-02-01",
          }),
        }),
      ]);

      await apiFetch(`/api/v1/connections/${v1.connection_id}/ai/mapping-runs`, { method: "POST" });
      await apiFetch(`/api/v1/connections/${v1.connection_id}/reviews`, {
        method: "POST",
        body: JSON.stringify({ status: "reviewed_approved", summary_notes: "Initial baseline cleared" }),
      });

      notify("Sample supply chain loaded");
      await loadCore();
    } catch (e: any) {
      notify(e.message || "Failed to populate sample data");
    } finally {
      setSeeding(false);
    }
  }

  async function logout() {
    setSession(null);
    await apiFetch("/api/v1/auth/logout", { method: "POST" }).catch(() => {});
    window.location.replace("/login");
  }

  if (!session) {
    if (loadError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F8F9FB] p-6">
          <div role="alert" className="flex max-w-[440px] flex-col items-center gap-4 rounded-[14px] border border-[#B32837]/30 bg-[#FFFFFF] p-6 text-center text-[14px] text-[#172235] shadow-sm">
            <p>{loadError}</p>
            <button
              type="button"
              onClick={() => loadCore()}
              className="inline-flex h-9 items-center rounded-[8px] bg-[#172235] px-4 text-[13px] font-medium text-white hover:bg-[#304663]"
            >
              Retry
            </button>
          </div>
        </div>
      );
    }
    return <WorkspaceShellSkeleton />;
  }

  if (!session.active_org?.id) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8F9FB] p-6 text-[#172235]">
        <div className="w-full max-w-[440px] rounded-[16px] border border-[#172235]/10 bg-[#F1F4F8] p-8">
          <div className="flex items-center gap-2.5">
            <BrandMark size={20} />
            <span className="text-[16px] font-medium">Chainmark</span>
          </div>
          <h1 className="mt-6 text-[22px] font-medium tracking-[-0.02em]">
            {session.user?.is_platform_admin ? "Platform operator account" : "Create an organisation"}
          </h1>
          <p className="mt-2 text-[14px] leading-[1.6] text-[#39475C]">
            Signed in as <span className="text-[#172235]">{session.user?.email}</span>.{" "}
            {session.user?.is_platform_admin
              ? "Open the Platform Admin console below, or create a workspace organisation if you also need tenant access."
              : "You do not belong to any active organisation yet—create one below to open your workspace."}
          </p>
          {session.user?.is_platform_admin && (
            <div className="mt-5">
              <Link
                href="/admin"
                className="inline-flex h-10 w-full items-center justify-center rounded-[8px] bg-[#2456A2] px-4 text-[14px] font-medium text-white hover:bg-[#183F80]"
              >
                Open Admin Console
              </Link>
            </div>
          )}
          <form onSubmit={createOrg} className="mt-6 space-y-4">
            <input
              required
              maxLength={120}
              value={newOrgName}
              onChange={(e) => setNewOrgName(e.target.value)}
              placeholder="Organisation name (e.g. Meridian Bank)"
              className="h-11 w-full rounded-[8px] border border-[#172235]/12 bg-[#F8F9FB] px-3.5 text-[14px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/60 focus:outline-none"
            />
            <div className="flex items-center gap-3">
              <button type="submit" className="h-10 flex-1 rounded-[8px] bg-[#172235] px-4 text-[14px] font-medium text-white hover:bg-[#304663]">
                Create workspace
              </button>
              <button type="button" onClick={logout} className="h-10 rounded-[8px] border border-[#172235]/12 bg-[#E1E9F7] px-4 text-[14px] text-[#39475C] hover:text-[#172235]">
                Sign out
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  const org=session.active_org;
  const supplier=org.org_type==="supplier" || (org.org_type==="both"&&selling);
  const viewer=org.role==="viewer";
  const todo = actionCentre ? buildTodo({ actionCentre, reporting, connections, supplier }) : null;
  const navGroups: { label?: string; items: { key: NavKey; label: string; icon: any; count?: number }[] }[] = [
    {
      items: [
        { key: "overview", label: "Home", icon: House },
        { key: "action_centre", label: "To do", icon: ListTodo, count: todo?.needed.length },
      ],
    },
    supplier
      ? {
          label: "Your clients",
          items: [
            { key: "vendors", label: "Clients", icon: Building2 },
            { key: "directory", label: "Public profile", icon: Globe },
          ],
        }
      : {
          label: "Your vendors",
          items: [
            { key: "vendors", label: "Vendors", icon: Building2, count: reporting?.total_vendors },
            { key: "directory", label: "Discover vendors", icon: Compass },
            { key: "network", label: "Supply map", icon: Network },
          ],
        },
    supplier
      ? {
          label: "Your security",
          items: [
            { key: "profile", label: "Security profile", icon: ClipboardCheck },
            { key: "threats", label: "Threats", icon: Flame },
            { key: "network", label: "Supply map", icon: Network },
          ],
        }
      : {
          label: "Security",
          items: [
            { key: "threats", label: "Threats", icon: Flame },
            { key: "risks", label: "Risks", icon: AlertTriangle, count: reporting?.open_risks },
            { key: "policies", label: "Policies", icon: Sliders },
          ],
        },
    {
      label: "More",
      items: [
        { key: "communities", label: "Communities", icon: Users },
        ...(!supplier ? [{ key: "insights" as const, label: "Reports and history", icon: FileClock }] : []),
      ],
    },
  ];

  const activeTitle =
    nav === "settings"
      ? "Settings"
      : navGroups.flatMap((g) => g.items).find((i) => i.key === nav)?.label || "Home";

  const userInitials = (session.user?.full_name || session.user?.email || "U")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s: string) => s[0]?.toUpperCase() || "")
    .join("");

  const orgInitials = initialsOf(session.active_org?.name);
  const orgTree = buildOrgTree(orgs);
  const activeParentId = orgs.find((o) => o.id === session.active_org?.id)?.parent_org_id;
  const activeParent = activeParentId ? orgs.find((o) => o.id === activeParentId) : undefined;
  const workspaceLabel = activeParent ? `Subsidiary of ${activeParent.name}` : supplier ? "Vendor workspace" : "Client workspace";

  const renderOrgNode = (node: OrgNode, depth: number): ReactNode => {
    const o = node.org;
    const isCurrent = o.id === session.active_org?.id;
    const count = node.children.length;
    return (
      <div key={o.id}>
        <button
          type="button"
          title={o.name}
          aria-current={isCurrent ? "true" : undefined}
          onClick={() => {
            setSwitcherOpen(false);
            if (!isCurrent) switchOrg(o.id);
          }}
          className={`flex w-full items-center gap-2.5 rounded-[8px] text-left text-[13px] transition-colors ${depth === 0 ? "px-2 py-1.5" : "px-2.5 py-2"} ${
            isCurrent ? "bg-[#DFE8F6] font-medium text-[#172235]" : "text-[#39475C] hover:bg-[#F1F4F8]"
          }`}
        >
          {depth === 0 && (
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] bg-[#2456A2]/12 font-mono text-[11px] font-semibold text-[#2456A2]">
              {initialsOf(o.name)}
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 break-words">{o.name}</span>
            {count > 0 && (
              <span className="block text-[11px] font-normal text-[#546174]">
                {count} {count === 1 ? "subsidiary" : "subsidiaries"}
              </span>
            )}
          </span>
          {isCurrent && <Check className="h-3.5 w-3.5 shrink-0 text-[#2456A2]" strokeWidth={2} />}
        </button>
        {count > 0 && (
          <div
            role="group"
            aria-label={`Subsidiaries of ${o.name}`}
            className={`mt-0.5 space-y-0.5 border-l border-[#172235]/12 pl-2 ${depth === 0 ? "ml-[22px]" : "ml-3"}`}
          >
            {node.children.map((c) => renderOrgNode(c, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  const renderSidebar = (isMobile = false) => {
    const collapsed = !isMobile && sidebarCollapsed;
    return (
      <div className="workspace-sidebar flex h-full flex-col bg-white">
        {/* Brand + Collapse Toggle */}
        <div className={`flex h-16 shrink-0 items-center border-b border-[#172235]/8 ${collapsed ? "justify-center px-2" : "justify-between px-4"}`}>
          {!collapsed && (
            <div className="flex min-w-0 items-center gap-2.5">
              <BrandMark size={22} />
              <span className="truncate text-[17px] font-semibold tracking-tight text-[#172235]">Chainmark</span>
            </div>
          )}
          {isMobile ? (
            <button
              onClick={() => setMobileMenuOpen(false)}
              className="rounded-[8px] p-1.5 text-[#546174] hover:bg-[#F1F4F8] hover:text-[#172235]"
              aria-label="Close navigation"
            >
              <X className="h-5 w-5" strokeWidth={1.5} />
            </button>
          ) : (
            <button
              onClick={() => {
                setSidebarCollapsed((v) => !v);
                setSwitcherOpen(false);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#546174] transition-colors hover:bg-[#F1F4F8] hover:text-[#172235]"
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {collapsed ? <PanelLeftOpen className="h-4 w-4" strokeWidth={1.6} /> : <PanelLeftClose className="h-4 w-4" strokeWidth={1.6} />}
            </button>
          )}
        </div>

        {/* Custom Workspace & Organisation Switcher */}
        <div className={`relative border-b border-[#172235]/8 ${collapsed ? "p-2.5" : "p-3"}`}>
          <button
            type="button"
            onClick={() => {
              if (collapsed) {
                setSidebarCollapsed(false);
                setSwitcherOpen(true);
              } else {
                setSwitcherOpen((v) => !v);
              }
            }}
            title={`${session.active_org?.name} · ${workspaceLabel}`}
            className={`workspace-switcher-btn flex w-full items-center rounded-[10px] border border-[#172235]/10 bg-[#F8F9FB] text-left transition-colors hover:border-[#2456A2]/40 ${
              collapsed ? "justify-center p-2" : "justify-between gap-2.5 px-3 py-2.5"
            }`}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[#2456A2]/12 font-mono text-[12px] font-semibold text-[#2456A2]">
                {orgInitials}
              </span>
              {!collapsed && (
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold text-[#172235]">{session.active_org?.name}</div>
                  <div className="truncate text-[11px] text-[#546174]">
                    {workspaceLabel}
                    {viewer ? " · Read only" : ""}
                  </div>
                </div>
              )}
            </div>
            {!collapsed && <ChevronsUpDown className="h-4 w-4 shrink-0 text-[#546174]" strokeWidth={1.6} />}
          </button>

          {switcherOpen && !collapsed && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setSwitcherOpen(false)} />
              <div className="workspace-popover absolute top-[calc(100%-2px)] inset-x-3 z-40 rounded-[12px] border border-[#172235]/12 bg-[#FFFFFF] p-2.5 shadow-[0_14px_36px_rgba(15,23,42,0.16)]">
                {org.org_type === "both" && (
                  <div className="mb-3">
                    <div className="mb-2 px-1 text-[12px] text-[#546174]">You are working as</div>
                    <div className="grid grid-cols-2 gap-1 rounded-[9px] border border-[#172235]/8 bg-[#F1F4F8] p-1">
                      <button
                        type="button"
                        onClick={() => {
                          setSwitcherOpen(false);
                          navigateTo("overview", { nextSelling: false });
                        }}
                        className={`h-8 rounded-[7px] text-[12px] font-medium transition-all duration-150 ${
                          !supplier
                            ? "bg-[#FFFFFF] text-[#172235] shadow-xs ring-1 ring-[#172235]/8"
                            : "text-[#546174] hover:bg-[#E1E9F7]/70 hover:text-[#172235]"
                        }`}
                      >
                        Client
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSwitcherOpen(false);
                          navigateTo("overview", { nextSelling: true });
                        }}
                        className={`h-8 rounded-[7px] text-[12px] font-medium transition-all duration-150 ${
                          supplier
                            ? "bg-[#FFFFFF] text-[#172235] shadow-xs ring-1 ring-[#172235]/8"
                            : "text-[#546174] hover:bg-[#E1E9F7]/70 hover:text-[#172235]"
                        }`}
                      >
                        Vendor
                      </button>
                    </div>
                  </div>
                )}

                <div className="mb-2 px-1 text-[12px] text-[#546174]">Organisations</div>
                <div className="max-h-64 space-y-0.5 overflow-y-auto pr-0.5">{orgTree.map((node) => renderOrgNode(node, 0))}</div>

                <div className="mt-2.5 border-t border-[#172235]/8 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSwitcherOpen(false);
                      setNewOrgOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-[13px] font-medium text-[#2456A2] transition-colors hover:bg-[#F1F4F8]"
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={1.8} />
                    New organisation
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Navigation */}
        <nav className={`min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4 ${collapsed ? "px-2" : "px-3"}`}>
          {navGroups.map((group, gIdx) => (
            <div key={group.label || "start"} className={gIdx === 0 ? "mt-4" : collapsed ? "mt-3 border-t border-[#172235]/8 pt-3" : "mt-6"}>
              {!collapsed && group.label && <div className="mb-2 px-2.5 text-[12px] text-[#546174]">{group.label}</div>}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = nav === item.key;
                  return (
                    <button
                      key={item.key}
                      title={collapsed ? item.label : undefined}
                      aria-current={active ? "page" : undefined}
                      onClick={() => navigateTo(item.key)}
                      className={`flex h-9 w-full items-center rounded-[8px] text-[14px] transition-colors duration-150 ${
                        collapsed ? "justify-center px-0" : "justify-between px-2.5"
                      } ${
                        active
                          ? "bg-[#DFE8F6] font-medium text-[#172235]"
                          : "text-[#39475C] hover:bg-[#F1F4F8] hover:text-[#172235]"
                      }`}
                    >
                      <span className={`flex items-center ${collapsed ? "" : "gap-2.5"}`}>
                        <span className="flex h-4 w-4 items-center justify-center">
                          <Icon className={`h-4 w-4 ${active ? "text-[#2456A2]" : "text-[#546174]"}`} strokeWidth={1.6} />
                        </span>
                        {!collapsed && <span>{item.label}</span>}
                      </span>
                      {!collapsed && typeof item.count === "number" && item.count > 0 && (
                        <span className="font-mono text-[12px] tabular-nums text-[#546174]">{item.count}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Pinned Settings + Clean User Profile Footer */}
        <div className={`border-t border-[#172235]/8 ${collapsed ? "p-2.5" : "p-3"} space-y-2`}>
          {session.user?.is_platform_admin && (
            <a
              href="/admin"
              title={collapsed ? "Platform Admin" : undefined}
              className={`flex h-9 w-full items-center rounded-[8px] text-[14px] text-[#2456A2] transition-colors duration-150 hover:bg-[#F1F4F8] ${
                collapsed ? "justify-center px-0" : "gap-2.5 px-2.5"
              }`}
            >
              <Shield className="h-4 w-4 shrink-0" strokeWidth={1.6} />
              {!collapsed && <span className="font-medium">Platform Admin</span>}
            </a>
          )}
          <button
            title={collapsed ? "Settings" : undefined}
            aria-current={nav === "settings" ? "page" : undefined}
            onClick={() => navigateTo("settings")}
            className={`flex h-9 w-full items-center rounded-[8px] text-[14px] transition-colors duration-150 ${
              collapsed ? "justify-center px-0" : "gap-2.5 px-2.5"
            } ${
              nav === "settings"
                ? "bg-[#DFE8F6] font-medium text-[#172235]"
                : "text-[#39475C] hover:bg-[#F1F4F8] hover:text-[#172235]"
            }`}
          >
            <Settings className={`h-4 w-4 ${nav === "settings" ? "text-[#2456A2]" : "text-[#546174]"}`} strokeWidth={1.6} />
            {!collapsed && <span>Settings</span>}
          </button>
          {collapsed ? (
            <div className="flex flex-col items-center gap-2">
              <span
                title={`${session.user?.full_name} (${session.user?.email})`}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[#2456A2]/14 font-mono text-[11px] font-semibold text-[#2456A2]"
              >
                {userInitials}
              </span>
              <button
                onClick={logout}
                title="Sign out"
                aria-label="Sign out"
                className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#546174] transition-colors hover:bg-[#F1F4F8] hover:text-[#172235]"
              >
                <LogOut className="h-4 w-4" strokeWidth={1.6} />
              </button>
            </div>
          ) : (
            <div className="workspace-user-card flex items-center justify-between gap-2.5 rounded-[10px] border border-[#172235]/8 bg-[#F8F9FB] p-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#2456A2]/14 font-mono text-[11px] font-semibold text-[#2456A2]">
                  {userInitials}
                </span>
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold leading-tight text-[#172235]">{session.user?.full_name}</div>
                  <div className="mt-0.5 truncate text-[11px] leading-tight text-[#546174]">{session.user?.email}</div>
                </div>
              </div>
              <button
                onClick={logout}
                title="Sign out"
                aria-label="Sign out"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[#546174] transition-colors hover:bg-[#DFE8F6] hover:text-[#172235]"
              >
                <LogOut className="h-4 w-4" strokeWidth={1.6} />
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="workspace flex h-dvh w-full overflow-hidden bg-[#FFFFFF] text-[#172235]">
      {/* Desktop Sidebar (>= lg) */}
      <aside className={`hidden shrink-0 border-r border-[#172235]/8 transition-[width] duration-200 lg:block ${sidebarCollapsed ? "w-[72px]" : "w-[256px]"}`}>
        <div className="h-full">{renderSidebar(false)}</div>
      </aside>

      {/* Mobile Drawer Sidebar (< lg) */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/70 backdrop-blur-[2px]" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative z-10 w-[264px] max-w-[82vw] border-r border-[#172235]/10">
            {renderSidebar(true)}
          </div>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center border-b border-[#172235]/8 bg-[#FFFFFF]/95 backdrop-blur">
          <div className="mx-auto flex w-full max-w-[1440px] items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-[6px] p-1.5 text-[#39475C] hover:bg-[#DFE8F6] hover:text-[#172235] lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" strokeWidth={1.5} />
            </button>
            <span className="truncate text-[14px] font-medium text-[#172235]">{activeTitle}</span>
            <span className="hidden h-3.5 w-px bg-[#172235]/12 sm:block" />
            <span className="hidden truncate font-mono text-[12px] text-[#546174] sm:block">
              {session.active_org?.name}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <Notifications
              org={org.id}
              email={Boolean(session.email_delivery_enabled && session.user?.email_verified)}
              navigate={handleNotificationNavigate}
              refresh={handleLiveRefresh}
            />
            {!supplier && !viewer && ((nav === "overview" && connections?.length !== 0) || nav === "directory") && (
              <button
                onClick={() => navigateTo("vendors", { openAddVendor: true })}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] bg-[#172235] px-3.5 text-[13px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#304663] active:scale-[0.98]"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={1.6} />
                Add vendor
              </button>
            )}
          </div>
          </div>
        </header>

        <div key={org.id + String(supplier) + nav} className="workspace-scroll min-h-0 flex-1 overflow-y-auto" inert={mobileMenuOpen}>
        <main data-page={nav} className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6 lg:p-8">
          {toast && (
            <div role="status" className="workspace-notice mb-6 flex items-center justify-between gap-3 rounded-[10px] border border-[#2456A2]/30 bg-[#F1F4F8] px-4 py-3 text-[13px] text-[#172235]">
              <span className="flex items-center gap-2.5">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#2456A2]" />
                {toast}
              </span>
              <button onClick={() => setToast("")} className="shrink-0 text-[12px] text-[#546174] hover:text-[#172235]">
                Dismiss
              </button>
            </div>
          )}

          {loadError && (
            <div role="alert" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#B32837]/30 bg-[#FFF4F4] px-4 py-3 text-[13px] text-[#9E2230]">
              <span>{loadError}</span>
              <button
                type="button"
                onClick={() => loadCore()}
                className="inline-flex h-8 items-center rounded-[8px] bg-[#172235] px-3 text-[12px] font-medium text-white hover:bg-[#304663]"
              >
                Retry
              </button>
            </div>
          )}
          {session.email_delivery_enabled && session.user?.email_verified === false && (
            <div role="status" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#8B5100]/30 bg-[#8B5100]/8 px-4 py-3 text-[13px] text-[#172235]">
              <span>
                Confirm your email address ({session.user?.email}) using the link we sent.{" "}
                {supplier
                  ? "Requests that clients sent to this address appear here once it is confirmed."
                  : "Vendors can only be matched to your organisation by email once it is confirmed."}
              </span>
              <button
                onClick={async () => {
                  try {
                    await apiFetch("/api/v1/auth/email/resend-verification", { method: "POST" });
                    notify("Verification email sent");
                  } catch (err: any) {
                    notify(err.message || "Could not send the verification email");
                  }
                }}
                className="shrink-0 text-[12px] font-medium text-[#2456A2] hover:underline"
              >
                Resend link
              </button>
            </div>
          )}
          {nav === "overview" && (supplier ? (
            <VendorHome key={org.id} org={org} loading={coreLoading} todo={todo} activityTick={activityTick} go={navigateTo} />
          ) : (
            <BuyerHome
              loading={coreLoading}
              reporting={reporting}
              todo={todo}
              connections={connections}
              viewer={viewer}
              seeding={seeding}
              onLoadSample={seedSampleSupplyChain}
              go={navigateTo}
            />
          ))}
          {nav === "action_centre" && <TodoPage supplier={supplier} loading={coreLoading} todo={todo} go={navigateTo} />}
          {nav === "directory" && <Directory supplier={supplier} org={org} activityTick={activityTick} targetTab={dirTargetTab} onNotify={notify} />}
          {nav === "vendors" && (
            <VendorsModule
              supplier={supplier}
              viewer={viewer}
              admin={org.role === "owner" || org.role === "admin"}
              aiEnabled={!!session.active_org?.ai_enabled}
              activeOrgId={session.active_org?.id}
              openAddTrigger={vendorModalTrigger}
              onAddTriggerHandled={handleAddTriggerHandled}
              target={vendorTarget}
              onSelectConnection={handleSelectConnection}
              activityTick={activityTick}
              onNotify={notify}
            />
          )}
          {nav === "profile" && <MyProfileModule onNotify={notify} />}
          {nav === "policies" && <PoliciesModule viewer={viewer} onNotify={notify} />}
          {nav === "risks" && <RiskRegisterModule viewer={viewer} onNotify={notify} />}
          {nav === "network" && <SupplyChainMapModule supplier={supplier} viewer={viewer} onNotify={notify} />}
          {nav === "threats" && <EmergingThreatsModule supplier={supplier} viewer={viewer} isPlatformAdmin={!!session.user?.is_platform_admin} activityTick={activityTick} onNotify={notify} />}
          {nav === "communities" && <Communities role={org.role} supplier={supplier} activityTick={activityTick} targetTab={dirTargetTab} onChanged={() => loadCore(true)} onNotify={notify} />}
          {nav === "insights" && <InsightsAuditModule onNotify={notify} />}
          {nav === "settings" && <SettingsModule viewer={viewer} activityTick={activityTick} target={dirTargetTab} onNotify={notify} onOrgsChanged={() => loadCore(true)} />}
        </main>
        </div>
      </div>

      {/* Create Organisation Modal */}
      {newOrgOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/55 backdrop-blur-sm" onClick={closeNewOrgModal} />
          <div
            role="dialog"
            aria-modal="true"
            className="vendor-modal relative z-10 w-full max-w-[460px] rounded-[16px] border border-[#172235]/12 bg-[#FFFFFF] p-6 shadow-[0_24px_64px_rgba(0,0,0,0.45)]"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-[19px] font-semibold tracking-[-0.02em] text-[#172235]">Create organisation</h2>
                <p className="mt-1 text-[13px] text-[#546174]">Set up a new workspace and switch into it immediately.</p>
              </div>
              <button
                type="button"
                onClick={closeNewOrgModal}
                aria-label="Close modal"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[#546174] hover:bg-[#F1F4F8] hover:text-[#172235]"
              >
                <X className="h-4 w-4" strokeWidth={1.6} />
              </button>
            </div>

            <form onSubmit={createOrg} className="mt-5 space-y-4">
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-[#39475C]">Organisation name</label>
                <input
                  required
                  autoFocus
                  maxLength={120}
                  value={newOrgName}
                  onChange={(e) => setNewOrgName(e.target.value)}
                  placeholder="e.g. Meridian Bank"
                  className="h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#FFFFFF] px-3 text-[13px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/50 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-[#39475C]">Primary domain (optional)</label>
                <input
                  value={newOrgDomain}
                  onChange={(e) => setNewOrgDomain(e.target.value)}
                  placeholder="e.g. meridianbank.com"
                  className="h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#FFFFFF] px-3 text-[13px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/50 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-[#39475C]">Workspace type</label>
                <div className="grid grid-cols-3 gap-1.5 rounded-[10px] bg-[#F1F4F8] p-1">
                  {[
                    { id: "both", label: "Client & Vendor" },
                    { id: "client", label: "Client" },
                    { id: "supplier", label: "Vendor" },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setNewOrgType(opt.id as any)}
                      className={`h-8 rounded-[7px] text-[12px] font-medium transition-colors ${
                        newOrgType === opt.id ? "bg-[#FFFFFF] text-[#172235] shadow-sm" : "text-[#546174] hover:text-[#172235]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 border-t border-[#172235]/8 pt-4">
                <button
                  type="button"
                  onClick={closeNewOrgModal}
                  className="inline-flex h-9 items-center rounded-[8px] border border-[#172235]/12 bg-[#E1E9F7] px-3.5 text-[13px] font-medium text-[#172235] hover:bg-[#CCD7E8]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex h-9 items-center rounded-[8px] bg-[#172235] px-4 text-[13px] font-medium text-white hover:bg-[#304663]"
                >
                  Create organisation
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
