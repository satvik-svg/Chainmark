"use client";

import { useState } from "react";
import Link from "next/link";
import { Search, ArrowRight, AlertTriangle, Check, Shield, Globe, Lock, Bell } from "lucide-react";
import { apiFetch, gradeTextClass } from "@/lib/api";
import { BrandMark, StatusIndicator } from "@/components/ui/BrandMark";

const PREVIEW_VENDORS = [
  { name: "Northstar Payroll", mode: "network_connected", dmarc: "A", score: "94%" },
  { name: "Stratos Analytics", mode: "private_only", dmarc: "F", score: "78%" },
  { name: "Harbourline Cloud", mode: "network_connected", dmarc: "B", score: "88%" },
  { name: "Meridian Vault", mode: "network_invited", dmarc: "A", score: "91%" },
];

const UPSTREAM_NODES = [
  { name: "Amazon Web Services", share: 82, count: "14 suppliers" },
  { name: "Cloudflare Edge", share: 54, count: "9 suppliers" },
  { name: "Okta Identity", share: 31, count: "5 suppliers" },
];

export default function HomePage() {
  const [domain, setDomain] = useState("");
  const [scanning, setScanning] = useState(false);
  const [scanResult, setScanResult] = useState<any>(null);
  const [error, setError] = useState("");

  async function runQuickScan(e: React.FormEvent) {
    e.preventDefault();
    const clean = domain.trim();
    if (!clean) return;
    setScanning(true);
    setError("");
    try {
      const res = await apiFetch("/api/v1/public/quick-scan", {
        method: "POST",
        body: JSON.stringify({ domain: clean }),
      });
      setScanResult(res.scan);
    } catch (err: any) {
      setError(err.message || "Scan failed");
    } finally {
      setScanning(false);
    }
  }

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-[#0B0D12] text-[#F1F3F7]">
      {/* Navigation */}
      <header className="relative z-20 border-b border-[#F1F3F7]/8 bg-[#0B0D12]/90 backdrop-blur-sm">
        <div className="mx-auto flex h-20 max-w-[1160px] items-center justify-between px-6 lg:px-8">
          <div className="flex items-center gap-10">
            <Link href="/" className="flex items-center gap-2.5 text-[16px] font-medium tracking-tight text-[#F1F3F7]">
              <BrandMark size={20} />
              <span>Chainmark</span>
            </Link>
            <nav className="hidden items-center gap-8 text-[14px] text-[#B2BAC9] md:flex">
              <a href="#scanner" className="transition-colors duration-150 hover:text-[#F1F3F7]">Scanner</a>
              <a href="#workflow" className="transition-colors duration-150 hover:text-[#F1F3F7]">How it works</a>
              <a href="#ledger" className="transition-colors duration-150 hover:text-[#F1F3F7]">Verification</a>
              <a href="#privacy" className="transition-colors duration-150 hover:text-[#F1F3F7]">Privacy</a>
            </nav>
          </div>

          <div className="flex items-center gap-6">
            <Link
              href="/login"
              className="text-[14px] text-[#B2BAC9] transition-colors duration-150 hover:text-[#F1F3F7]"
            >
              Log in
            </Link>
            <Link
              href="/login?mode=register"
              className="inline-flex h-10 shrink-0 items-center whitespace-nowrap rounded-[8px] bg-[#F1F3F7] px-4 text-[14px] font-medium text-[#0B0D12] transition-[background-color,transform] duration-150 hover:bg-white active:scale-[0.98]"
            >
              Create workspace
            </Link>
          </div>
        </div>
      </header>

      {/* Hero — Spacious Scene with Calm Left Space */}
      <section className="relative overflow-hidden border-b border-[#F1F3F7]/8">
        <div className="pointer-events-none absolute inset-0 z-0">
          <img
            src="/images/hero-vessel.jpg"
            alt="Container vessel crossing a dark midnight sea"
            className="h-full w-full object-cover object-right opacity-80"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(90deg, #0B0D12 0%, rgba(11,13,18,0.94) 42%, rgba(11,13,18,0.52) 72%, rgba(11,13,18,0.22) 100%)",
            }}
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(180deg, rgba(11,13,18,0.35) 0%, rgba(11,13,18,0.12) 45%, #0B0D12 100%)",
            }}
          />
        </div>

        <div className="relative z-10 mx-auto flex min-h-[580px] max-w-[1160px] items-center px-6 py-24 lg:min-h-[640px] lg:px-8 lg:py-32">
          <div className="max-w-[580px]">
            <h1 className="text-[40px] font-medium leading-[1.08] tracking-[-0.03em] text-[#F1F3F7] sm:text-[56px]">
              Verify every vendor once. Map the entire chain
            </h1>
            <p className="mt-6 max-w-[480px] text-[17px] leading-[1.65] text-[#B2BAC9] sm:text-[18px]">
              One shared supplier profile, cited evidence checks, live outside-in domain scans, and fourth-party visibility in a single workspace.
            </p>
            <div className="mt-10 flex flex-wrap items-center gap-4">
              <Link
                href="/login?mode=register"
                className="inline-flex h-12 items-center gap-2 whitespace-nowrap rounded-[8px] bg-[#F1F3F7] px-6 text-[14px] font-medium text-[#0B0D12] transition-[background-color,transform] duration-150 hover:bg-white active:scale-[0.98]"
              >
                Create workspace
                <ArrowRight className="h-4 w-4" strokeWidth={1.5} />
              </Link>
              <a
                href="#scanner"
                className="inline-flex h-12 items-center whitespace-nowrap rounded-[8px] border border-[#F1F3F7]/16 bg-[#151922]/90 px-6 text-[14px] font-medium text-[#F1F3F7] transition-[background-color,transform] duration-150 hover:bg-[#1C212E] active:scale-[0.98]"
              >
                Try live scanner
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Section 1: Dedicated Live Outside-In Scanner */}
      <section id="scanner" className="mx-auto max-w-[1160px] px-6 py-24 lg:px-8 lg:py-28">
        <div className="max-w-[600px]">
          <p className="font-mono text-[13px] text-[#2DD4BF]">Outside-in verification</p>
          <h2 className="mt-3 text-[28px] font-medium leading-[1.18] tracking-[-0.02em] text-[#F1F3F7] sm:text-[36px]">
            Inspect any vendor domain live
          </h2>
          <p className="mt-4 text-[16px] leading-[1.65] text-[#B2BAC9]">
            Run a real-time check on TLS certificates, HTTP security headers, email DMARC records, and exposed ports before trusting a questionnaire.
          </p>
        </div>

        <div className="mt-10 rounded-[16px] border border-[#F1F3F7]/10 bg-[#10131A] p-6 sm:p-8">
          <form onSubmit={runQuickScan} className="flex flex-col gap-3 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-[#858E9F]" strokeWidth={1.5} />
              <input
                type="text"
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="Enter any public domain, e.g. github.com"
                className="h-12 w-full rounded-[8px] border border-[#F1F3F7]/12 bg-[#0B0D12] pr-4 pl-11 text-[14px] text-[#F1F3F7] placeholder-[#858E9F] focus:border-[#2DD4BF]/60 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={scanning}
              className="inline-flex h-12 shrink-0 items-center justify-center rounded-[8px] bg-[#2DD4BF] px-6 text-[14px] font-medium text-[#071A17] transition-[background-color,transform] duration-150 hover:bg-[#5EEAD4] active:scale-[0.98] disabled:opacity-50"
            >
              {scanning ? "Scanning..." : "Run live scan"}
            </button>
          </form>

          {error && (
            <div className="mt-4 flex items-center gap-2 text-[14px] text-[#F38B8E]">
              <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={1.5} />
              <span>{error}</span>
            </div>
          )}

          {scanResult ? (
            <div className="mt-8 space-y-6">
              <div className="flex flex-wrap items-baseline justify-between gap-3 border-t border-[#F1F3F7]/8 pt-6">
                <div>
                  <span className="text-[13px] text-[#858E9F]">Scanned domain</span>
                  <div className="mt-1 font-mono text-[20px] font-medium text-[#F1F3F7]">{scanResult.domain}</div>
                </div>
                <StatusIndicator status="Compliant" label="Verified live" mono />
              </div>
              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  { code: "F.1", label: "TLS certificate", grade: scanResult.tls?.grade, detail: `${scanResult.tls?.findings?.tls_version || "Error"} · ${scanResult.tls?.findings?.days_until_expiry ?? 0}d left` },
                  { code: "F.3", label: "HTTP headers", grade: scanResult.http_headers?.grade, detail: `${scanResult.http_headers?.findings?.headers_score || "0/5"} enforced` },
                  { code: "F.2", label: "Email DMARC", grade: scanResult.dns_email?.grade, detail: `Policy: ${scanResult.dns_email?.findings?.dmarc_policy || "missing"}` },
                  { code: "F.4", label: "Exposed ports", grade: scanResult.ports?.grade, detail: `${scanResult.ports?.open_ports_count ?? 0} exposed` },
                ].map((c) => (
                  <div key={c.code} className="rounded-[12px] border border-[#F1F3F7]/8 bg-[#151922] p-6">
                    <div className="flex items-center justify-between text-[13px] text-[#B2BAC9]">
                      <span>{c.label}</span>
                      <span className="font-mono text-[12px] text-[#858E9F]">{c.code}</span>
                    </div>
                    <div className={`mt-4 font-mono text-[32px] font-medium leading-none ${gradeTextClass(c.grade)}`}>
                      {c.grade || "-"}
                    </div>
                    <div className="mt-4 text-[13px] text-[#858E9F]">{c.detail}</div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="mt-8 grid gap-5 border-t border-[#F1F3F7]/8 pt-8 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { code: "F.1", label: "TLS certificate", desc: "Checks protocol version, chain validity, and days until expiry." },
                { code: "F.2", label: "Email DMARC", desc: "Verifies SPF, DMARC enforcement policy, and spoofing protection." },
                { code: "F.3", label: "HTTP headers", desc: "Inspects HSTS, CSP, frame protection, and content-type headers." },
                { code: "F.4", label: "Exposed ports", desc: "Scans sensitive administrative ports like SSH, RDP, and databases." },
              ].map((item) => (
                <div key={item.code} className="rounded-[12px] border border-[#F1F3F7]/8 bg-[#151922] p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-[14px] font-medium text-[#F1F3F7]">{item.label}</span>
                    <span className="font-mono text-[12px] text-[#858E9F]">{item.code}</span>
                  </div>
                  <p className="mt-3 text-[13px] leading-[1.6] text-[#858E9F]">{item.desc}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Section 2: How It Works (Clean 3-Step Rhythm) */}
      <section id="workflow" className="border-t border-[#F1F3F7]/8">
        <div className="mx-auto max-w-[1160px] px-6 py-24 lg:px-8 lg:py-28">
          <div className="max-w-[560px]">
            <p className="font-mono text-[13px] text-[#858E9F]">Workflow</p>
            <h2 className="mt-3 text-[28px] font-medium leading-[1.18] tracking-[-0.02em] text-[#F1F3F7] sm:text-[36px]">
              Clear vendors in hours instead of chasing spreadsheets
            </h2>
          </div>

          <div className="mt-14 grid gap-12 md:grid-cols-3">
            {[
              {
                num: "01",
                title: "Add privately or invite",
                body: "Start with a silent private vendor page that sends zero emails, or invite suppliers into the shared network to maintain one profile.",
              },
              {
                num: "02",
                title: "Map evidence and scan",
                body: "Upload SOC 2 or ISO certificates to auto-fill controls with page quotes, then verify claims automatically with live domain scans.",
              },
              {
                num: "03",
                title: "Remediate and sign off",
                body: "Assign fixes with due dates, send no-login approval links to business owners, and keep an append-only audit trail for regulators.",
              },
            ].map((step) => (
              <div key={step.num} className="border-t border-[#F1F3F7]/12 pt-6">
                <span className="font-mono text-[13px] text-[#2DD4BF]">{step.num}</span>
                <h3 className="mt-4 text-[19px] font-medium text-[#F1F3F7]">{step.title}</h3>
                <p className="mt-3 text-[15px] leading-[1.65] text-[#B2BAC9]">{step.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Section 3: Asymmetric Split — Supplier Ledger & Contradictions */}
      <section id="ledger" className="border-t border-[#F1F3F7]/8">
        <div className="mx-auto max-w-[1160px] px-6 py-24 lg:px-8 lg:py-28">
          <div className="grid items-center gap-12 lg:grid-cols-12 lg:gap-16">
            <div className="lg:col-span-5">
              <p className="font-mono text-[13px] text-[#E5484D]">Contradiction detection</p>
              <h2 className="mt-3 text-[28px] font-medium leading-[1.18] tracking-[-0.02em] text-[#F1F3F7] sm:text-[34px]">
                Catch gaps between claims and reality
              </h2>
              <p className="mt-5 text-[16px] leading-[1.65] text-[#B2BAC9]">
                Self-reported questionnaires miss expired certificates and misconfigured email records. Chainmark grades every supplier against your own policy thresholds and flags live contradictions automatically.
              </p>
              <ul className="mt-8 space-y-3.5 text-[14px] text-[#B2BAC9]">
                {[
                  "34 standardized controls across 14 security domains",
                  "Custom client policies with strict pass/fail thresholds",
                  "Exact document quotes cited on every AI-mapped answer",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-3">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#2DD4BF]" strokeWidth={1.5} />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="lg:col-span-7">
              <div className="overflow-hidden rounded-[16px] border border-[#F1F3F7]/10 bg-[#10131A]">
                <div className="flex items-center justify-between border-b border-[#F1F3F7]/8 px-6 py-4">
                  <span className="text-[14px] font-medium text-[#F1F3F7]">Supplier ledger</span>
                  <span className="font-mono text-[12px] text-[#858E9F]">Policy: Financial Tier 1</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="border-b border-[#F1F3F7]/8 text-[13px] text-[#858E9F]">
                        <th className="px-6 py-3.5 font-normal">Supplier</th>
                        <th className="px-6 py-3.5 font-normal">Status</th>
                        <th className="px-6 py-3.5 font-normal">DMARC</th>
                        <th className="px-6 py-3.5 text-right font-normal">Score</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F3F7]/6 text-[14px]">
                      {PREVIEW_VENDORS.map((v) => (
                        <tr key={v.name} className="transition-colors duration-150 hover:bg-[#151922]">
                          <td className="px-6 py-4 font-medium text-[#F1F3F7]">{v.name}</td>
                          <td className="px-6 py-4"><StatusIndicator status={v.mode} /></td>
                          <td className="px-6 py-4">
                            <span className={`font-mono text-[14px] font-medium ${gradeTextClass(v.dmarc)}`}>{v.dmarc}</span>
                          </td>
                          <td className="px-6 py-4 text-right font-mono tabular-nums text-[#F1F3F7]">{v.score}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 4: Asymmetric Split — Fourth-Party Depth & Two-Layer Privacy */}
      <section id="privacy" className="border-t border-[#F1F3F7]/8">
        <div className="mx-auto max-w-[1160px] px-6 py-24 lg:px-8 lg:py-28">
          <div className="grid items-center gap-12 lg:grid-cols-12 lg:gap-16">
            <div className="order-2 lg:order-1 lg:col-span-6">
              <div className="rounded-[16px] border border-[#F1F3F7]/10 bg-[#10131A] p-7 sm:p-8">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[15px] font-medium text-[#F1F3F7]">Fourth-party concentration</span>
                  <StatusIndicator status="critical" label="3 shared dependencies" mono />
                </div>
                <p className="mt-2 text-[13px] text-[#858E9F]">
                  Hidden infrastructure shared across your direct suppliers
                </p>

                <div className="mt-8 space-y-6">
                  {UPSTREAM_NODES.map((row, idx) => (
                    <div key={row.name}>
                      <div className="flex items-baseline justify-between text-[14px]">
                        <span className="font-medium text-[#F1F3F7]">{row.name}</span>
                        <span className="font-mono text-[13px] tabular-nums text-[#858E9F]">{row.count}</span>
                      </div>
                      <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[#1C212E]">
                        <div
                          className={`h-full rounded-full ${idx === 0 ? "bg-[#2DD4BF]" : "bg-[#858E9F]/60"}`}
                          style={{ width: `${row.share}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="order-1 lg:order-2 lg:col-span-6">
              <p className="font-mono text-[13px] text-[#858E9F]">Two-layer architecture</p>
              <h2 className="mt-3 text-[28px] font-medium leading-[1.18] tracking-[-0.02em] text-[#F1F3F7] sm:text-[34px]">
                Shared supplier facts. Strictly private client workspace
              </h2>
              <p className="mt-5 text-[16px] leading-[1.65] text-[#B2BAC9]">
                Suppliers maintain one official company profile and product overrides. Everything your security team uploads—private PDFs, risk scores, discussions, and executive sign-offs—stays completely isolated inside your own organisation.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 5: Built for Security Teams (Spacious 2x2 Open Grid) */}
      <section className="border-t border-[#F1F3F7]/8">
        <div className="mx-auto max-w-[1160px] px-6 py-24 lg:px-8 lg:py-28">
          <div className="max-w-[540px]">
            <p className="font-mono text-[13px] text-[#858E9F]">Platform capabilities</p>
            <h2 className="mt-3 text-[28px] font-medium leading-[1.18] tracking-[-0.02em] text-[#F1F3F7] sm:text-[34px]">
              Everything needed for ongoing vendor assurance
            </h2>
          </div>

          <div className="mt-14 grid gap-x-16 gap-y-12 md:grid-cols-2">
            {[
              {
                icon: Shield,
                title: "Two-sided remediation & discussions",
                body: "Open fixes with deadlines, discuss individual controls directly with suppliers, and verify closure without messy email threads.",
              },
              {
                icon: Lock,
                title: "No-login executive risk approvals",
                body: "Generate a single-use approval link so a business owner can review open risks and record a permanent sign-off without an account.",
              },
              {
                icon: Bell,
                title: "Org-isolated emerging threat alerts",
                body: "Publish an incident alert to your connected suppliers and collect live status updates on who is affected and who is patched.",
              },
              {
                icon: Globe,
                title: "Slack, Jira, and signed webhooks",
                body: "Send alerts to Slack, sync fixes two-way with Jira, and push HMAC-signed lifecycle events directly into your procurement tools.",
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.title} className="flex items-start gap-4">
                  <div className="mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-[#F1F3F7]/10 bg-[#151922] text-[#B2BAC9]">
                    <Icon className="h-4 w-4" strokeWidth={1.5} />
                  </div>
                  <div>
                    <h3 className="text-[17px] font-medium text-[#F1F3F7]">{item.title}</h3>
                    <p className="mt-2.5 text-[15px] leading-[1.65] text-[#B2BAC9]">{item.body}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Section 6: Quiet Closing CTA */}
      <section className="border-t border-[#F1F3F7]/8 bg-[#0E1118]">
        <div className="mx-auto max-w-[1160px] px-6 py-24 text-center lg:px-8 lg:py-28">
          <h2 className="text-[30px] font-medium tracking-[-0.02em] text-[#F1F3F7] sm:text-[38px]">
            Start verifying your supply chain
          </h2>
          <p className="mx-auto mt-4 max-w-[460px] text-[16px] leading-[1.65] text-[#B2BAC9]">
            Create a workspace in under a minute, add your first supplier privately, and run live domain checks right away.
          </p>
          <div className="mt-9 flex flex-wrap items-center justify-center gap-4">
            <Link
              href="/login?mode=register"
              className="inline-flex h-12 items-center gap-2 whitespace-nowrap rounded-[8px] bg-[#F1F3F7] px-6 text-[14px] font-medium text-[#0B0D12] transition-[background-color,transform] duration-150 hover:bg-white active:scale-[0.98]"
            >
              Create workspace
              <ArrowRight className="h-4 w-4" strokeWidth={1.5} />
            </Link>
            <Link
              href="/login"
              className="inline-flex h-12 items-center whitespace-nowrap rounded-[8px] border border-[#F1F3F7]/14 bg-[#151922] px-6 text-[14px] font-medium text-[#F1F3F7] transition-[background-color,transform] duration-150 hover:bg-[#1C212E] active:scale-[0.98]"
            >
              Log in
            </Link>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-[#F1F3F7]/8">
        <div className="mx-auto flex max-w-[1160px] flex-wrap items-center justify-between gap-4 px-6 py-10 text-[14px] text-[#858E9F] lg:px-8">
          <div className="flex items-center gap-2.5 text-[#B2BAC9]">
            <BrandMark size={18} />
            <span>Chainmark</span>
          </div>
          <div className="flex items-center gap-8">
            <Link href="/login" className="transition-colors hover:text-[#F1F3F7]">Log in</Link>
            <Link href="/dashboard" className="transition-colors hover:text-[#F1F3F7]">Console</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
