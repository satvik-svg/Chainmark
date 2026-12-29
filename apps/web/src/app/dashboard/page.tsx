"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Inbox,
  Building2,
  ClipboardCheck,
  Sliders,
  AlertTriangle,
  Network,
  Flame,
  Users,
  Compass,
  BarChart3,
  Search,
  Settings,
  LogOut,
  Plus,
  ArrowUpRight,
  Menu,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronsUpDown,
  Check,
} from "lucide-react";
import { apiFetch, formatLabel } from "@/lib/api";
import { BrandMark, StatusIndicator } from "@/components/ui/BrandMark";
import { CardsGridSkeleton, Skeleton, TableRowsSkeleton, WorkspaceShellSkeleton } from "@/components/ui/Skeleton";
import { Directory } from "@/components/dashboard/Directory";
import { VendorsModule } from "@/components/dashboard/VendorsModule";
import { MyProfileModule, PoliciesModule } from "@/components/dashboard/ProfilePoliciesModule";
import { RiskRegisterModule, SupplyChainMapModule, EmergingThreatsModule } from "@/components/dashboard/RisksNetworkThreatsModule";
import { CommunitiesFederatedModule, InsightsAuditModule, SettingsIntegrationsModule } from "@/components/dashboard/CommunitiesInsightsSettingsModule";

type NavKey =
  | "directory"
  | "overview"
  | "action_centre"
  | "vendors"
  | "profile"
  | "policies"
  | "risks"
  | "network"
  | "threats"
  | "communities"
  | "insights"
  | "settings";

export default function DashboardPage() {
  const router = useRouter();
  const [nav,setNav]=useState<NavKey>(()=>typeof window!=="undefined" && new URLSearchParams(window.location.search).has("listing")?"directory":"overview");
 const [selling,setSelling]=useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [vendorModalTrigger, setVendorModalTrigger] = useState<number>(0);
  const [session, setSession] = useState<any>(null);
  const [orgs, setOrgs] = useState<any[]>([]);
  const [reporting, setReporting] = useState<any>(null);
  const [actionCentre, setActionCentre] = useState<any>(null);
  const [connections, setConnections] = useState<any[]>([]);
  const [toast, setToast] = useState("");
  const [newOrgOpen, setNewOrgOpen] = useState(false);
  const [newOrgName, setNewOrgName] = useState("");
  const [newOrgDomain, setNewOrgDomain] = useState("");
  const [newOrgType, setNewOrgType] = useState<"both" | "client" | "supplier">("both");
  const [seeding, setSeeding] = useState(false);

  useEffect(() => { setToast(""); }, [nav, selling]);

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
  async function loadCore() {
    setCoreLoading(true);
    try {
      setLoadError("");
      const sRes = await apiFetch("/api/v1/auth/session");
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
      const oRes = await panel("auth/available-orgs", "Organisation list");
      setSession(sRes);
      setOrgs(oRes?.organisations || (sRes?.active_org?.id ? [sRes.active_org] : []));
      if (!sRes?.active_org?.id) {
        setReporting(null);
        setActionCentre(null);
        setConnections([]);
        return;
      }
      const [rRes, aRes, cRes] = await Promise.all([
        panel("reporting/executive", "Reporting"),
        panel("action-centre", "Action centre"),
        panel("connections", "Connections"),
      ]);
      setReporting(rRes);
      setActionCentre(aRes);
      setConnections(cRes?.connections || []);
      if (unavailable.length) setLoadError("Temporarily unavailable — " + unavailable.join(", "));
    } catch (err: any) {
      if (err.status === 401) router.push("/login");
      else setLoadError("Workspace unavailable. Please reload to retry.");
    } finally {
      setCoreLoading(false);
    }
  }

  useEffect(() => {
    loadCore();
  }, [nav]);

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
    await apiFetch("/api/v1/auth/logout", { method: "POST" }).catch(() => {});
    router.push("/login");
  }

  if (!session) {
    if (loadError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F8F9FB] text-[14px] text-[#546174]">
          {loadError}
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
          <h1 className="mt-6 text-[22px] font-medium tracking-[-0.02em]">Create an organisation</h1>
          <p className="mt-2 text-[14px] leading-[1.6] text-[#39475C]">
            Signed in as <span className="text-[#172235]">{session.user?.email}</span>. You do not belong to any active organisation yet—create one below to open your workspace.
          </p>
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

  const inboxCount =
    (actionCentre?.remediations?.length || 0) +
    (actionCentre?.pending_connections?.length || 0) +
    (actionCentre?.merge_requests?.length || 0);

  const org=session.active_org;
const supplier=org.org_type==="supplier" || (org.org_type==="both"&&selling);
const viewer=org.role==="viewer";
const navGroups: { label: string; items: { key: NavKey; label: string; icon: any; count?: number }[] }[] = [
    {
      label: "Workspace",
      items: [
        { key: "overview", label: supplier ? "My listing" : "Overview", icon: LayoutDashboard },
        { key: "action_centre", label: "Action centre", icon: Inbox, count: inboxCount },
        { key: "vendors", label: supplier ? "Clients" : "Vendors", icon: Building2, count: supplier ? undefined : reporting?.total_vendors },
        ...(!supplier ? [{ key: "directory" as const, label: "Discover", icon: Compass }] : []),
        { key: "threats", label: "Threats", icon: Flame },
      ],
    },
    {
      label: "Assurance",
      items: [
        { key: "profile", label: "Security profile", icon: ClipboardCheck },
        { key: "policies", label: "Policies", icon: Sliders },
        { key: "risks", label: "Risks", icon: AlertTriangle, count: reporting?.open_risks },
        { key: "network", label: "Supply map", icon: Network },
        { key: "communities", label: "Communities", icon: Users },
        { key: "insights", label: "Insights & audit", icon: BarChart3 },
      ],
    },
  ];

  const activeTitle =
    nav === "settings"
      ? "Settings"
      : navGroups.flatMap((g) => g.items).find((i) => i.key === nav)?.label || "Overview";

  // Live criticality breakdown bars for real populated data
  const critCounts = {
    critical: connections.filter((c) => c.criticality === "critical").length,
    high: connections.filter((c) => c.criticality === "high").length,
    medium: connections.filter((c) => c.criticality === "medium").length,
    low: connections.filter((c) => c.criticality === "low").length,
  };
  const maxCrit = Math.max(1, critCounts.critical, critCounts.high, critCounts.medium, critCounts.low);

  const userInitials = (session.user?.full_name || session.user?.email || "U")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s: string) => s[0]?.toUpperCase() || "")
    .join("");

  const orgInitials = (session.active_org?.name || "C")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s: string) => s[0]?.toUpperCase() || "")
    .join("");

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
            title={collapsed ? `${session.active_org?.name} (${supplier ? "Vendor" : "Client"})` : undefined}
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
                    {supplier ? "Vendor workspace" : "Client workspace"}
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
              <div className="workspace-popover absolute top-[calc(100%-4px)] right-3 left-3 z-40 rounded-[12px] border border-[#172235]/12 bg-[#FFFFFF] p-2.5 shadow-[0_16px_40px_rgba(15,23,42,0.18)]">
                {org.org_type === "both" && (
                  <div className="mb-2.5">
                    <div className="mb-1.5 px-1 text-[10px] font-semibold tracking-wider text-[#546174] uppercase">Mode</div>
                    <div className="grid grid-cols-2 gap-1 rounded-[8px] bg-[#F1F4F8] p-1">
                      <button
                        type="button"
                        onClick={() => {
                          setSelling(false);
                          setNav("overview");
                          setSwitcherOpen(false);
                        }}
                        className={`h-8 rounded-[6px] text-[12px] font-medium transition-colors ${
                          !supplier ? "bg-[#FFFFFF] text-[#172235] shadow-sm" : "text-[#546174] hover:text-[#172235]"
                        }`}
                      >
                        Client
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelling(true);
                          setNav("overview");
                          setSwitcherOpen(false);
                        }}
                        className={`h-8 rounded-[6px] text-[12px] font-medium transition-colors ${
                          supplier ? "bg-[#FFFFFF] text-[#172235] shadow-sm" : "text-[#546174] hover:text-[#172235]"
                        }`}
                      >
                        Vendor
                      </button>
                    </div>
                  </div>
                )}

                <div className="mb-1 px-1 text-[10px] font-semibold tracking-wider text-[#546174] uppercase">Organisations</div>
                <div className="max-h-40 space-y-0.5 overflow-y-auto">
                  {orgs.map((o) => {
                    const isCurrent = o.id === session.active_org?.id;
                    return (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => {
                          setSwitcherOpen(false);
                          if (!isCurrent) switchOrg(o.id);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-[8px] px-2.5 py-2 text-left text-[13px] transition-colors ${
                          isCurrent ? "bg-[#DFE8F6] font-medium text-[#172235]" : "text-[#39475C] hover:bg-[#F1F4F8]"
                        }`}
                      >
                        <span className="truncate">{o.name}</span>
                        {isCurrent && <Check className="h-3.5 w-3.5 shrink-0 text-[#2456A2]" strokeWidth={2} />}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-2 border-t border-[#172235]/8 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSwitcherOpen(false);
                      setNewOrgOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-[13px] font-medium text-[#2456A2] hover:bg-[#F1F4F8]"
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
            <div key={group.label} className={gIdx === 0 ? "mt-4" : "mt-5"}>
              {!collapsed && <div className="mb-2 px-2.5 text-[11px] text-[#546174]">{group.label}</div>}
              <div className="space-y-0.5">
                {group.items.filter(item=>supplier?!["policies","risks","insights"].includes(item.key):item.key!=="profile").map((item) => {
                  const Icon = item.icon;
                  const active = nav === item.key;
                  return (
                    <button
                      key={item.key}
                      title={collapsed ? item.label : undefined}
                      aria-current={active ? "page" : undefined}
                      onClick={() => { setNav(item.key); setMobileMenuOpen(false); }}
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
          <button
            title={collapsed ? "Settings" : undefined}
            aria-current={nav === "settings" ? "page" : undefined}
            onClick={() => { setNav("settings"); setMobileMenuOpen(false); }}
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

          <div className="flex shrink-0 items-center gap-3">
            {!supplier && !viewer && (nav === "overview" || nav === "directory") && (
              <button
                onClick={() => { setNav("vendors"); setVendorModalTrigger((n) => n + 1); }}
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

          {loadError && <p role="alert">{loadError}</p>}
          {session.email_delivery_enabled && session.user?.email_verified === false && (
            <div role="status" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#8B5100]/30 bg-[#8B5100]/8 px-4 py-3 text-[13px] text-[#172235]">
              <span>
                Confirm your email address ({session.user?.email}) using the link we sent. Vendors can only be matched to your
                organisation by email once it is confirmed.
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
          {((supplier&&nav==="overview")||nav==="directory")&&<Directory supplier={supplier} org={org} onNotify={notify}/>}
 {nav === "overview" && !supplier && (
            <div className="space-y-6">
              <div className="overview-banner flex flex-wrap items-baseline justify-between gap-3">
                <div>
                  <h1 className="text-[26px] font-medium leading-[1.15] tracking-[-0.02em] text-[#172235] sm:text-[30px]">
                    {session.active_org?.name}
                  </h1>
                  <p className="mt-1 text-[14px] text-[#39475C]">
                    Vendor security, open risks and shared dependencies
                  </p>
                </div>
                <i aria-hidden="true" className="etch lighthouse" />
              </div>

              {/* 4 Pure Stat Cards */}
              {coreLoading && !reporting ? (
                <div className="space-y-6">
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <div key={i} className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5 space-y-3">
                        <Skeleton className="h-3.5 w-24" />
                        <Skeleton className="h-8 w-16" />
                        <Skeleton className="h-3 w-32" />
                      </div>
                    ))}
                  </div>
                  <TableRowsSkeleton rows={4} />
                </div>
              ) : (
                <>
              <div className="readings grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {[
                  {
                    label: "Managed vendors",
                    value: String(reporting?.total_vendors ?? 0),
                    meta: `${reporting?.private_vendors ?? 0} private · ${reporting?.network_vendors ?? 0} network`,
                  },
                  {
                    label: "Reviewed score",
                    value: `${reporting?.avg_compliance_score ?? 0}%`,
                    meta: `${reporting?.completed_scans ?? 0} live domain scans`,
                    accent: true,
                  },
                  {
                    label: "Open risks",
                    value: String(reporting?.open_risks ?? 0),
                    meta: `${reporting?.critical_high_risks ?? 0} critical or high`,
                  },
                  {
                    label: "Open fixes",
                    value: String(reporting?.open_remediations ?? 0),
                    meta: `${reporting?.expiring_documents ?? 0} certs expiring in 30d`,
                  },
                ].map((kpi) => (
                  <div key={kpi.label} className="rounded-[12px] border border-[#172235]/8 bg-[#F1F4F8] p-5">
                    <div className="text-[13px] text-[#39475C]">{kpi.label}</div>
                    <div className={`mt-3 font-mono text-[30px] font-medium leading-none tabular-nums ${kpi.accent ? "text-[#2456A2]" : "text-[#172235]"}`}>
                      {reporting ? kpi.value : "—"}
                    </div>
                    <div className="mt-3 text-[13px] text-[#546174]">{reporting && kpi.meta}</div>
                  </div>
                ))}
              </div>

              {/* Honest Empty Onboarding State OR Live Populated Chart + Watchlist */}
              {loadError.includes("Connections") ? null : connections.length === 0 ? (
                <div className="welcome-clean rounded-[16px] border border-[#172235]/10 bg-[#FFFFFF] p-7 sm:p-9">
                  <div className="flex flex-wrap items-center justify-between gap-6">
                    <div className="max-w-[540px]">
                      <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-[#172235]">Start monitoring your supply chain</h2>
                      <p className="mt-2 text-[14px] leading-[1.65] text-[#39475C]">
                        Discover suppliers in the verified directory, add a silent private vendor record to upload evidence and run live scans, or load three sample vendors to explore the workspace.
                      </p>
                      <div className="mt-6 flex flex-wrap gap-3">
                        <button
                          onClick={() => setNav("directory")}
                          className="inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-[8px] bg-[#172235] px-4 text-[14px] font-medium text-white hover:bg-[#304663]"
                        >
                          <Search className="h-4 w-4" strokeWidth={1.6} />
                          Discover vendors
                        </button>
                        {!viewer && (
                          <button
                            onClick={() => { setNav("vendors"); setVendorModalTrigger((n) => n + 1); }}
                            className="inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-[8px] border border-[#172235]/14 bg-[#F1F4F8] px-4 text-[14px] font-medium text-[#172235] hover:bg-[#DFE8F6]"
                          >
                            <Plus className="h-4 w-4" strokeWidth={1.6} />
                            Add private vendor
                          </button>
                        )}
                        <button
                          disabled={viewer || seeding}
                          onClick={seedSampleSupplyChain}
                          className="inline-flex h-10 items-center whitespace-nowrap rounded-[8px] border border-[#172235]/14 bg-[#DFE8F6] px-4 text-[14px] font-medium text-[#172235] hover:bg-[#CAD6E9] disabled:opacity-50"
                        >
                          {seeding ? "Populating..." : "Load sample supply chain"}
                        </button>
                      </div>
                    </div>
                    <i aria-hidden="true" className="etch step-01 hidden sm:block" />
                  </div>
                </div>
              ) : (
                <div className="grid gap-6 lg:grid-cols-12">
                  {/* Live Vendor Criticality & Posture Breakdown (8 cols) */}
                  <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 lg:col-span-8">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <div className="text-[15px] font-medium text-[#172235]">Portfolio exposure by tier</div>
                        <div className="mt-0.5 text-[13px] text-[#546174]">Live vendor count grouped by assigned criticality</div>
                      </div>
                      <span className="font-mono text-[12px] text-[#2456A2]">{connections.length} total</span>
                    </div>

                    <div className="mt-8 space-y-5">
                      {[
                        { label: "Critical tier", count: critCounts.critical, color: "bg-[#B32837]" },
                        { label: "High tier", count: critCounts.high, color: "bg-[#8B5100]" },
                        { label: "Medium tier", count: critCounts.medium, color: "bg-[#2456A2]" },
                        { label: "Low tier", count: critCounts.low, color: "bg-[#546174]" },
                      ].map((row) => (
                        <div key={row.label}>
                          <div className="flex items-baseline justify-between text-[14px]">
                            <span className="text-[#172235]">{row.label}</span>
                            <span className="font-mono text-[13px] tabular-nums text-[#39475C]">{row.count}</span>
                          </div>
                          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#FFFFFF]">
                            <div
                              className={`h-full rounded-full ${row.color}`}
                              style={{ width: `${row.count === 0 ? 0 : Math.max(8, Math.round((row.count / maxCrit) * 100))}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Active Vendors Watchlist (4 cols) */}
                  <div className="flex flex-col justify-between rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6 lg:col-span-4">
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-[15px] font-medium text-[#172235]">Recent vendors</span>
                        <button
                          onClick={() => setNav("vendors")}
                          className="inline-flex items-center gap-1 text-[13px] text-[#39475C] hover:text-[#172235]"
                        >
                          View all <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                        </button>
                      </div>
                      <div className="mt-4 divide-y divide-[#172235]/6">
                        {connections.slice(0, 5).map((c) => (
                          <button
                            key={c.id}
                            onClick={() => setNav("vendors")}
                            className="flex w-full items-center justify-between gap-2 py-3 text-left"
                          >
                            <div className="min-w-0">
                              <div className="truncate text-[14px] font-medium text-[#172235]">{c.supplier_name}</div>
                              <div className="truncate font-mono text-[12px] text-[#546174]">{c.domain || "No domain"}</div>
                            </div>
                            <StatusIndicator status={c.mode} />
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="mt-5 grid grid-cols-2 gap-2 border-t border-[#172235]/8 pt-4">
                      <button
                        onClick={() => setNav("network")}
                        className="rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] px-3 py-2 text-left text-[13px] text-[#39475C] hover:bg-[#DFE8F6] hover:text-[#172235]"
                      >
                        4th-party map
                      </button>
                      <button
                        onClick={() => setNav("insights")}
                        className="rounded-[8px] border border-[#172235]/10 bg-[#FFFFFF] px-3 py-2 text-left text-[13px] text-[#39475C] hover:bg-[#DFE8F6] hover:text-[#172235]"
                      >
                        Audit export
                      </button>
                    </div>
                  </div>
                </div>
              )}
                </>
              )}
            </div>
          )}

          {nav === "action_centre" && (
            <div className="space-y-6">
              <div>
                <h1 className="text-[26px] font-medium tracking-[-0.02em] text-[#172235] sm:text-[30px]">Action centre</h1>
                <p className="mt-1 text-[14px] text-[#39475C]">Items awaiting your team across all vendors</p>
              </div>
              {coreLoading && !actionCentre ? (
                <CardsGridSkeleton count={2} cols="lg:grid-cols-2" />
              ) : (
              <div className="grid gap-6 lg:grid-cols-2">
                <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6">
                  <div className="flex items-center justify-between">
                    <span className="text-[15px] font-medium text-[#172235]">Open remediations</span>
                    <span className="font-mono text-[12px] text-[#546174]">{actionCentre?.remediations?.length || 0}</span>
                  </div>
                  <div className="mt-4 divide-y divide-[#172235]/6">
                    {(actionCentre?.remediations || []).length === 0 && (
                      <p className="py-4 text-[14px] text-[#546174]">No open remediation tasks</p>
                    )}
                    {(actionCentre?.remediations || []).map((r: any) => (
                      <button
                        key={r.id}
                        onClick={() => setNav("vendors")}
                        className="flex w-full items-center justify-between gap-3 py-3 text-left transition-colors hover:bg-[#E1E9F7]/40"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-[14px] font-medium text-[#172235]">{r.title}</div>
                          <div className="mt-0.5 font-mono text-[12px] text-[#546174]">
                            {r.supplier_name} · Due {r.due_date || "Unscheduled"}
                          </div>
                        </div>
                        <StatusIndicator status={r.priority} label={formatLabel(r.priority)} />
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-6">
                  <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6">
                    <div className="flex items-center justify-between">
                      <span className="text-[15px] font-medium text-[#172235]">Incoming requests</span>
                      <span className="font-mono text-[12px] text-[#546174]">{actionCentre?.pending_connections?.length || 0}</span>
                    </div>
                    <div className="mt-4 divide-y divide-[#172235]/6">
                      {(actionCentre?.pending_connections || []).length === 0 && (
                        <p className="py-3 text-[14px] text-[#546174]">No pending profile requests</p>
                      )}
                      {(actionCentre?.pending_connections || []).map((p: any) => (
                        <div key={p.connection_id} className="flex items-center justify-between py-3">
                          <span className="text-[14px] font-medium text-[#172235]">{p.client_name}</span>
                          <button onClick={() => setNav("vendors")} className="h-8 rounded-[6px] border border-[#172235]/14 bg-[#DFE8F6] px-3 text-[13px] font-medium text-[#172235]">
                            Review
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-6">
                    <div className="flex items-center justify-between">
                      <span className="text-[15px] font-medium text-[#172235]">Expiring documents</span>
                      <span className="font-mono text-[12px] text-[#546174]">{actionCentre?.expiring_documents?.length || 0}</span>
                    </div>
                    <div className="mt-4 divide-y divide-[#172235]/6">
                      {(actionCentre?.expiring_documents || []).length === 0 && (
                        <p className="py-3 text-[14px] text-[#546174]">All documents are current</p>
                      )}
                      {(actionCentre?.expiring_documents || []).map((d: any) => (
                        <div key={d.id} className="flex items-center justify-between py-3">
                          <span className="truncate text-[14px] text-[#172235]">{d.file_name}</span>
                          <span className="shrink-0 font-mono text-[12px] text-[#8B5100]">{d.expires_at}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
              )}
            </div>
          )}

          {nav === "vendors" && <VendorsModule supplier={supplier} viewer={viewer} activeOrgId={session.active_org?.id} openAddTrigger={vendorModalTrigger} onNotify={notify} />}
          {nav === "profile" && <MyProfileModule onNotify={notify} />}
          {nav === "policies" && <PoliciesModule onNotify={notify} />}
          {nav === "risks" && <RiskRegisterModule onNotify={notify} />}
          {nav === "network" && <SupplyChainMapModule onNotify={notify} />}
          {nav === "threats" && <EmergingThreatsModule onNotify={notify} />}
          {nav === "communities" && <CommunitiesFederatedModule onNotify={notify} />}
          {nav === "insights" && <InsightsAuditModule onNotify={notify} />}
          {nav === "settings" && <SettingsIntegrationsModule onNotify={notify} />}
        </main>
        </div>
      </div>

      {/* Create Organisation Modal */}
      {newOrgOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/55 backdrop-blur-sm" onClick={() => setNewOrgOpen(false)} />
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
                onClick={() => setNewOrgOpen(false)}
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
                  onClick={() => setNewOrgOpen(false)}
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
