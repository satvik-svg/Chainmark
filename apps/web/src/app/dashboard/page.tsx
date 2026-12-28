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
  Search,
  Settings,
  LogOut,
  Plus,
  ArrowUpRight,
  Menu,
  X,
} from "lucide-react";
import { apiFetch, formatLabel } from "@/lib/api";
import { BrandMark, StatusIndicator } from "@/components/ui/BrandMark";
import { VendorsModule } from "@/components/dashboard/VendorsModule";
import { MyProfileModule, PoliciesModule } from "@/components/dashboard/ProfilePoliciesModule";
import { RiskRegisterModule, SupplyChainMapModule, EmergingThreatsModule } from "@/components/dashboard/RisksNetworkThreatsModule";
import { CommunitiesFederatedModule, InsightsAuditModule, SettingsIntegrationsModule } from "@/components/dashboard/CommunitiesInsightsSettingsModule";

type NavKey =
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
  const [nav, setNav] = useState<NavKey>("overview");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [session, setSession] = useState<any>(null);
  const [orgs, setOrgs] = useState<any[]>([]);
  const [reporting, setReporting] = useState<any>(null);
  const [actionCentre, setActionCentre] = useState<any>(null);
  const [connections, setConnections] = useState<any[]>([]);
  const [toast, setToast] = useState("");
  const [newOrgOpen, setNewOrgOpen] = useState(false);
  const [newOrgName, setNewOrgName] = useState("");
  const [seeding, setSeeding] = useState(false);

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 4500);
  }

  async function loadCore() {
    try {
      const [sRes, oRes] = await Promise.all([
        apiFetch("/api/v1/auth/session"),
        apiFetch("/api/v1/auth/available-orgs"),
      ]);
      setSession(sRes);
      setOrgs(oRes.organisations || []);
      if (!sRes?.active_org?.id) {
        setReporting(null);
        setActionCentre(null);
        setConnections([]);
        return;
      }
      const [rRes, aRes, cRes] = await Promise.all([
        apiFetch("/api/v1/reporting/executive"),
        apiFetch("/api/v1/action-centre"),
        apiFetch("/api/v1/connections"),
      ]);
      setReporting(rRes);
      setActionCentre(aRes);
      setConnections(cRes.connections || []);
    } catch {
      router.push("/login");
    }
  }

  useEffect(() => {
    loadCore();
  }, [nav]);

  async function switchOrg(orgId: string) {
    await apiFetch("/api/v1/auth/switch-org", { method: "POST", body: JSON.stringify({ org_id: orgId }) });
    notify("Switched organisation");
    await loadCore();
  }

  async function createOrg(e: React.FormEvent) {
    e.preventDefault();
    if (!newOrgName.trim()) return;
    const res = await apiFetch("/api/v1/orgs", { method: "POST", body: JSON.stringify({ name: newOrgName.trim(), org_type: "both" }) });
    setNewOrgName("");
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
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0B0D12] text-[14px] text-[#858E9F]">
        Loading workspace
      </div>
    );
  }

  if (!session.active_org?.id) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0B0D12] p-6 text-[#F1F3F7]">
        <div className="w-full max-w-[440px] rounded-[16px] border border-[#F1F3F7]/10 bg-[#151922] p-8">
          <div className="flex items-center gap-2.5">
            <BrandMark size={20} />
            <span className="text-[16px] font-medium">Chainmark</span>
          </div>
          <h1 className="mt-6 text-[22px] font-medium tracking-[-0.02em]">Create an organisation</h1>
          <p className="mt-2 text-[14px] leading-[1.6] text-[#B2BAC9]">
            Signed in as <span className="text-[#F1F3F7]">{session.user?.email}</span>. You do not belong to any active organisation yet—create one below to open your workspace.
          </p>
          <form onSubmit={createOrg} className="mt-6 space-y-4">
            <input
              required
              maxLength={120}
              value={newOrgName}
              onChange={(e) => setNewOrgName(e.target.value)}
              placeholder="Organisation name (e.g. Meridian Bank)"
              className="h-11 w-full rounded-[8px] border border-[#F1F3F7]/12 bg-[#0B0D12] px-3.5 text-[14px] text-[#F1F3F7] placeholder-[#858E9F] focus:border-[#2DD4BF]/60 focus:outline-none"
            />
            <div className="flex items-center gap-3">
              <button type="submit" className="h-10 flex-1 rounded-[8px] bg-[#F1F3F7] px-4 text-[14px] font-medium text-[#0B0D12] hover:bg-white">
                Create workspace
              </button>
              <button type="button" onClick={logout} className="h-10 rounded-[8px] border border-[#F1F3F7]/12 bg-[#1C212D] px-4 text-[14px] text-[#B2BAC9] hover:text-[#F1F3F7]">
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

  const navGroups: { label: string; items: { key: NavKey; label: string; icon: any; count?: number }[] }[] = [
    {
      label: "Operations",
      items: [
        { key: "overview", label: "Overview", icon: LayoutDashboard },
        { key: "action_centre", label: "Action centre", icon: Inbox, count: inboxCount },
        { key: "vendors", label: "Vendors", icon: Building2, count: reporting?.total_vendors },
        { key: "threats", label: "Emerging threats", icon: Flame },
      ],
    },
    {
      label: "Assurance",
      items: [
        { key: "profile", label: "Security profile", icon: ClipboardCheck },
        { key: "policies", label: "Client policies", icon: Sliders },
        { key: "risks", label: "Risk register", icon: AlertTriangle, count: reporting?.open_risks },
        { key: "network", label: "Supply chain map", icon: Network },
      ],
    },
    {
      label: "Ecosystem",
      items: [
        { key: "communities", label: "Communities", icon: Users },
        { key: "insights", label: "Insights & audit", icon: Search },
        { key: "settings", label: "Settings", icon: Settings },
      ],
    },
  ];

  const activeTitle =
    navGroups.flatMap((g) => g.items).find((i) => i.key === nav)?.label || "Overview";

  // Live criticality breakdown bars for real populated data
  const critCounts = {
    critical: connections.filter((c) => c.criticality === "critical").length,
    high: connections.filter((c) => c.criticality === "high").length,
    medium: connections.filter((c) => c.criticality === "medium").length,
    low: connections.filter((c) => c.criticality === "low").length,
  };
  const maxCrit = Math.max(1, critCounts.critical, critCounts.high, critCounts.medium, critCounts.low);

  const SidebarContent = (
    <div className="flex h-full flex-col bg-[#0B0D12]">
      <div className="flex h-14 items-center justify-between border-b border-[#F1F3F7]/8 px-4">
        <div className="flex items-center gap-2.5">
          <BrandMark size={19} />
          <span className="text-[15px] font-medium tracking-tight text-[#F1F3F7]">Chainmark</span>
        </div>
        <button
          onClick={() => setMobileMenuOpen(false)}
          className="rounded-[6px] p-1 text-[#858E9F] hover:text-[#F1F3F7] lg:hidden"
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" strokeWidth={1.5} />
        </button>
      </div>

      {/* Organisation Switcher */}
      <div className="border-b border-[#F1F3F7]/8 p-4">
        <select
          value={session.active_org?.id || ""}
          onChange={(e) => switchOrg(e.target.value)}
          className="h-9 w-full rounded-[8px] border border-[#F1F3F7]/12 bg-[#151922] px-2.5 text-[13px] font-medium text-[#F1F3F7] focus:border-[#2DD4BF]/60 focus:outline-none"
        >
          {orgs.map((o) => (
            <option key={o.id} value={o.id} className="bg-[#151922] text-[#F1F3F7]">
              {o.name}
            </option>
          ))}
        </select>
        {!newOrgOpen ? (
          <button
            onClick={() => setNewOrgOpen(true)}
            className="mt-2.5 inline-flex items-center gap-1.5 text-[12px] text-[#858E9F] transition-colors hover:text-[#F1F3F7]"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
            New organisation
          </button>
        ) : (
          <form onSubmit={createOrg} className="mt-2.5 flex gap-1.5">
            <input
              maxLength={120}
              value={newOrgName}
              onChange={(e) => setNewOrgName(e.target.value)}
              placeholder="Name"
              className="h-8 w-full rounded-[6px] border border-[#F1F3F7]/12 bg-[#151922] px-2 text-[12px] text-[#F1F3F7] placeholder-[#858E9F] focus:border-[#2DD4BF]/60 focus:outline-none"
            />
            <button type="submit" className="h-8 rounded-[6px] bg-[#F1F3F7] px-2.5 text-[12px] font-medium text-[#0B0D12]">
              Add
            </button>
          </form>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 pb-4">
        {navGroups.map((group, gIdx) => (
          <div key={group.label} className={gIdx === 0 ? "mt-4" : "mt-6"}>
            <div className="mb-2 px-2.5 text-[12px] text-[#858E9F]">{group.label}</div>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = nav === item.key;
                return (
                  <button
                    key={item.key}
                    onClick={() => { setNav(item.key); setMobileMenuOpen(false); }}
                    className={`flex h-9 w-full items-center justify-between rounded-[8px] px-2.5 text-[14px] transition-colors duration-150 ${
                      active
                        ? "bg-[#1C212E] font-medium text-[#F1F3F7] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
