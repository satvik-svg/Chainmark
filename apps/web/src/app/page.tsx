"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Moon, Sun, Radar, Search, ArrowRight, AlertTriangle, Check, Shield, Globe, Lock, Bell } from "lucide-react";
import { apiFetch, gradeTextClass } from "@/lib/api";
import { BrandMark, StatusIndicator } from "@/components/ui/BrandMark";
import harbour from "./images/harbour.webp";

function toggleTheme() {
  const root = document.documentElement;
  const theme = root.dataset.theme === "dark" ? "light" : "dark";
  root.dataset.theme = theme;
  try {
    localStorage.setItem("chainmark-theme", theme);
  } catch {
    // The theme still works in this tab when storage is unavailable.
  }
}

const PREVIEW_VENDORS = [
  { name: "Northstar Payroll", mode: "network_connected", dmarc: "A", score: "94%", finding: "Email authentication passed. The next review is due when the supplier’s certificate expires." },
  { name: "Stratos Analytics", mode: "private_only", dmarc: "F", score: "78%", finding: "The supplier reported an enforced email policy, but the domain check found no DMARC record." },
  { name: "Harbourline Cloud", mode: "network_connected", dmarc: "B", score: "88%", finding: "The domain has a DMARC record. Its monitoring policy still allows suspicious mail through." },
  { name: "Meridian Vault", mode: "network_invited", dmarc: "A", score: "91%", finding: "Email authentication passed. The vendor has yet to confirm its official security profile." },
];

// A subdomain without its own DMARC record is covered by its parent domain's
// policy, so say where the policy came from, and flag a missing SPF record.
function dmarcDetail(findings: any): string {
  const parts = [`Policy: ${findings?.dmarc_policy || "missing"}`];
  if (findings?.dmarc_inherited && findings?.dmarc_source_domain) parts.push(`from ${findings.dmarc_source_domain}`);
  if (findings && !findings.spf_present) parts.push("no SPF");
  return parts.join(" · ");
}

const UPSTREAM_NODES = [
  { name: "Amazon Web Services", share: 82, count: "14 suppliers" },
  { name: "Cloudflare Edge", share: 54, count: "9 suppliers" },
  { name: "Okta Identity", share: 31, count: "5 suppliers" },
];

export default function HomePage() {
  const [preview, setPreview] = useState(PREVIEW_VENDORS[1]);
  const [domain, setDomain] = useState("");
  const [scanning, setScanning] = useState(false);
  const [scanResult, setScanResult] = useState<any>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const observer = new IntersectionObserver(entries => {
      for (const item of entries) {
        if (!item.isIntersecting) continue;
        item.target.classList.add("arrived");
        observer.unobserve(item.target);
      }
    }, { threshold: 0.08 });
    document.querySelectorAll(".landing section[id], .landing .features").forEach(el => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  async function runQuickScan(e: React.FormEvent) {
    e.preventDefault();
    const clean = domain.trim();
    if (!clean) return;
    setScanResult(null);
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
    <div className="landing">
      <div className="ocean" onPointerMove={e => {
        if (e.pointerType !== "mouse" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const {width,left} = e.currentTarget.getBoundingClientRect();
        e.currentTarget.style.setProperty("--wind", ((e.clientX-left)/width - .5)*34+"px");
      }}>
        <header>
          <div className="frame topbar">
            <Link href="/" className="wordmark"><BrandMark size={34} />Chainmark</Link>
            <nav>
              <a href="#scanner">Scanner</a>
              <a href="#workflow">How it works</a>
              <a href="#ledger">Verification</a>
              <a href="#privacy">Privacy</a>
              <button className="theme-toggle" type="button" onClick={toggleTheme}>
                <span title="Switch to dark mode">
                  <Moon size={18} aria-hidden="true" />
                  <span className="sr-only">Switch to dark mode</span>
                </span>
                <span title="Switch to light mode">
                  <Sun size={18} aria-hidden="true" />
                  <span className="sr-only">Switch to light mode</span>
                </span>
              </button>
            </nav>
            <div className="account">
              <Link href="/login">Log in</Link>
              <Link href="/login?mode=register" className="join">Create workspace</Link>
            </div>
          </div>
        </header>
        <section className="frame intro">
          <h1>Verify every vendor.<br />Map the <em>entire chain.<svg viewBox="0 0 350 20" aria-hidden="true" preserveAspectRatio="none"><path d="M3 15 Q145 -3 346 10 Q188 5 85 17" /></svg></em></h1>
          <p>Discover suppliers, verify their security, and see who they depend on. All in one workspace.</p>
          <div className="actions">
            <Link href="/login?mode=register">Create workspace <ArrowRight size={18}/></Link>
            <a href="#scanner"><Radar size={19}/>Try live scanner</a>
          </div>
        </section>
        <div className="harbour" aria-hidden="true">
          <img className="port" src={harbour.src} alt="" fetchPriority="high" />
          <div className="flight">
            <svg viewBox="0 0 300 100" preserveAspectRatio="none">
              <path d="M-10 94 Q83 93 122 54 C161 15 104 22 120 52 S198 49 245 19"/>
            </svg>
            <i className="etch plane" />
          </div>
        </div>
      </div>

      {/* Section 1: Dedicated Live Outside-In Scanner */}
      <section id="scanner" className="mx-auto max-w-[1280px] px-6 py-24 lg:px-8 lg:py-28">
        <div className="max-w-[600px]">
          <p className="font-mono text-[13px] text-[#2456A2]">Outside-in verification</p>
          <h2 className="mt-3 text-[28px] font-medium leading-[1.18] tracking-[-0.02em] text-[#172235] sm:text-[36px]">
            Check a vendor’s domain
          </h2>
          <p className="mt-4 text-[16px] leading-[1.65] text-[#39475C]">
            Check TLS certificates, security headers, email authentication and exposed ports.
          </p>
        </div>

        <div className="mt-10 rounded-[16px] border border-[#172235]/10 bg-[#FFFFFF] p-6 sm:p-8">
          <form aria-busy={scanning} onSubmit={runQuickScan} className="flex flex-col gap-3 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-[#546174]" strokeWidth={1.5} />
              <input
                required aria-label="Public vendor domain" type="text"
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="example.com"
                className="h-12 w-full rounded-[8px] border border-[#172235]/12 bg-[#F8F9FB] pr-4 pl-11 text-[14px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/60 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={scanning}
              className="inline-flex h-12 shrink-0 items-center justify-center rounded-[8px] bg-[#2456A2] px-6 text-[14px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#183F80] active:scale-[0.98] disabled:opacity-50"
            >
              {scanning ? "Scanning..." : "Run live scan"}
            </button>
          </form>

          {error && (
            <div role="alert" className="mt-4 flex items-center gap-2 text-[14px] text-[#9E2230]">
              <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={1.5} />
              <span>{error}</span>
            </div>
          )}

          {scanResult ? (
            <div className="mt-8 space-y-6">
              <div className="flex flex-wrap items-baseline justify-between gap-3 border-t border-[#172235]/8 pt-6">
                <div>
                  <span className="text-[13px] text-[#546174]">Scanned domain</span>
                  <div className="mt-1 font-mono text-[20px] font-medium text-[#172235]">{scanResult.domain}</div>
                </div>
                <StatusIndicator status="Compliant" label="Verified live" mono />
              </div>
              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  { code: "F.1", label: "TLS certificate", grade: scanResult.tls?.grade, detail: `${scanResult.tls?.findings?.tls_version || "Error"} · ${scanResult.tls?.findings?.days_until_expiry ?? 0}d left` },
                  { code: "F.3", label: "HTTP headers", grade: scanResult.http_headers?.grade, detail: `${scanResult.http_headers?.findings?.headers_score || "0/5"} enforced` },
                  { code: "F.2", label: "Email DMARC", grade: scanResult.dns_email?.grade, detail: dmarcDetail(scanResult.dns_email?.findings) },
                  { code: "F.4", label: "Exposed ports", grade: scanResult.ports?.grade, detail: `${scanResult.ports?.open_ports_count ?? 0} exposed` },
                ].map((c) => (
                  <div key={c.code} className="rounded-[12px] border border-[#172235]/8 bg-[#F1F4F8] p-6">
                    <div className="flex items-center justify-between text-[13px] text-[#39475C]">
                      <span>{c.label}</span>
                      <span className="font-mono text-[12px] text-[#546174]">{c.code}</span>
                    </div>
                    <div className={`mt-4 font-mono text-[32px] font-medium leading-none ${gradeTextClass(c.grade)}`}>
                      {c.grade || "-"}
                    </div>
                    <div className="mt-4 text-[13px] text-[#546174]">{c.detail}</div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="mt-8 grid gap-5 border-t border-[#172235]/8 pt-8 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { code: "F.1", label: "TLS certificate", desc: "Checks protocol version, chain validity, and days until expiry." },
                { code: "F.2", label: "Email DMARC", desc: "Verifies SPF, DMARC enforcement policy, and spoofing protection." },
                { code: "F.3", label: "HTTP headers", desc: "Inspects HSTS, CSP, frame protection, and content-type headers." },
                { code: "F.4", label: "Exposed ports", desc: "Scans sensitive administrative ports like SSH, RDP, and databases." },
              ].map((item) => (
                <div key={item.code}>
                  <div className="flex items-center justify-between">
                    <span className="text-[14px] font-medium text-[#172235]">{item.label}</span>
                    <span className="font-mono text-[12px]">{item.code}</span>
                  </div>
                  <p className="mt-3 text-[13px] leading-[1.6]">{item.desc}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Section 2: How It Works (Clean 3-Step Rhythm) */}
      <section id="workflow" className="border-t border-[#172235]/8">
        <div className="mx-auto max-w-[1280px] px-6 py-24 lg:px-8 lg:py-28">
          <div className="max-w-[560px]">
            <p className="font-mono text-[13px] text-[#546174]">Workflow</p>
            <h2 className="mt-3 text-[28px] font-medium leading-[1.18] tracking-[-0.02em] text-[#172235] sm:text-[36px]">
              From first review to final approval
            </h2>
          </div>

          <div className="mt-14 grid gap-12 md:grid-cols-3">
            {[
              {
                num: "01",
                title: "Add privately or invite",
                body: "Find suppliers in the directory, add a vendor privately, or invite them to share a security profile.",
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
              <div key={step.num} className="border-t border-[#172235]/12 pt-6">
                <i aria-hidden="true" className={`etch step-${step.num}`}/>
                <span className="font-mono text-[13px] text-[#2456A2]">{step.num}</span>
                <h3 className="mt-4 text-[19px] font-medium text-[#172235]">{step.title}</h3>
                <p className="mt-3 text-[15px] leading-[1.65] text-[#39475C]">{step.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Section 3: Asymmetric Split — Supplier Ledger & Contradictions */}
      <section id="ledger" className="border-t border-[#172235]/8">
        <div className="mx-auto max-w-[1280px] px-6 py-24 lg:px-8 lg:py-28">
          <div className="grid items-center gap-12 lg:grid-cols-12 lg:gap-16">
            <div className="lg:col-span-5">
              <p className="font-mono text-[13px] text-[#B32837]">Contradiction detection</p>
              <h2 className="mt-3 text-[28px] font-medium leading-[1.18] tracking-[-0.02em] text-[#172235] sm:text-[34px]">
                Catch gaps between claims and reality
              </h2>
              <p className="mt-5 text-[16px] leading-[1.65] text-[#39475C]">
                Self-reported questionnaires miss expired certificates and misconfigured email records. Chainmark grades every supplier against your own policy thresholds and flags live contradictions automatically.
              </p>
              <ul className="mt-8 space-y-3.5 text-[14px] text-[#39475C]">
                {[
                  "34 standardized controls across 14 security domains",
                  "Custom client policies with strict pass/fail thresholds",
                  "Source citations for document matches",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-3">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#2456A2]" strokeWidth={1.5} />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="lg:col-span-7">
              <div className="overflow-hidden rounded-[16px] border border-[#172235]/10 bg-[#FFFFFF]">
                <div className="flex items-center justify-between border-b border-[#172235]/8 px-6 py-4">
                  <span className="text-[14px] font-medium text-[#172235]">Sample supplier ledger</span>
                  <span className="font-mono text-[12px] text-[#546174]">Example · Financial Tier 1</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="border-b border-[#172235]/8 text-[13px] text-[#546174]">
                        <th className="px-6 py-3.5 font-normal">Supplier</th>
                        <th className="px-6 py-3.5 font-normal">Status</th>
                        <th className="px-6 py-3.5 font-normal">DMARC</th>
                        <th className="px-6 py-3.5 text-right font-normal">Score</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#172235]/6 text-[14px]">
                      {PREVIEW_VENDORS.map((v) => (
                        <tr key={v.name} tabIndex={0} aria-current={preview === v ? "true" : undefined}
                            onFocus={() => setPreview(v)} onPointerEnter={() => setPreview(v)}
                            onClick={() => setPreview(v)} className="transition-colors duration-150 hover:bg-[#F1F4F8]">
                          <td className="px-6 py-4 font-medium text-[#172235]">{v.name}</td>
                          <td className="px-6 py-4"><StatusIndicator status={v.mode} /></td>
                          <td className="px-6 py-4">
                            <span className={`font-mono text-[14px] font-medium ${gradeTextClass(v.dmarc)}`}>{v.dmarc}</span>
                          </td>
                          <td className="px-6 py-4 text-right font-mono tabular-nums text-[#172235]">{v.score}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="finding" aria-live="polite">
                  <b>{preview.name} · DMARC {preview.dmarc}</b>
                  <p key={preview.name}>{preview.finding}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 4: Asymmetric Split — Fourth-Party Depth & Two-Layer Privacy */}
      <section id="privacy" className="border-t border-[#172235]/8">
        <div className="mx-auto max-w-[1280px] px-6 py-24 lg:px-8 lg:py-28">
          <div className="grid items-center gap-12 lg:grid-cols-12 lg:gap-16">
            <div className="order-2 lg:order-1 lg:col-span-6">
              <div className="rounded-[16px] border border-[#172235]/10 bg-[#FFFFFF] p-7 sm:p-8">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[15px] font-medium text-[#172235]">Fourth-party concentration</span>
                  <StatusIndicator status="critical" label="3 shared dependencies" mono />
                </div>
                <p className="mt-2 text-[13px] text-[#546174]">
                  Hidden infrastructure shared across your direct suppliers
                </p>

                <div className="mt-8 space-y-6">
                  {UPSTREAM_NODES.map((row, idx) => (
                    <div key={row.name}>
                      <div className="flex items-baseline justify-between text-[14px]">
                        <span className="font-medium text-[#172235]">{row.name}</span>
                        <span className="font-mono text-[13px] tabular-nums text-[#546174]">{row.count}</span>
                      </div>
                      <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[#DFE8F6]">
                        <div
                          className={`h-full rounded-full ${idx === 0 ? "bg-[#2456A2]" : "bg-[#546174]/60"}`}
                          style={{ width: `${row.share}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="order-1 lg:order-2 lg:col-span-6">
              <p className="font-mono text-[13px] text-[#546174]">Data privacy</p>
              <h2 className="mt-3 text-[28px] font-medium leading-[1.18] tracking-[-0.02em] text-[#172235] sm:text-[34px]">
                Share a profile. Keep your review private.
              </h2>
              <p className="mt-5 text-[16px] leading-[1.65] text-[#39475C]">
                Suppliers can reuse one security profile across clients. Your team keeps its own evidence, risk scores and approval decisions in a private workspace.</p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 5: Built for Security Teams */}
      <section className="features border-t border-[#172235]/8">
        <div className="mx-auto max-w-[1280px] px-6 py-24 lg:px-8 lg:py-28">
          <div className="max-w-[540px]">
            <p className="font-mono text-[13px] text-[#546174]">Platform capabilities</p>
            <h2 className="mt-3 text-[28px] font-medium leading-[1.18] tracking-[-0.02em] text-[#172235] sm:text-[34px]">
              Keep up with changes after approval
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
                  <div className="mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-[#172235]/10 bg-[#F1F4F8] text-[#39475C]">
                    <Icon className="h-4 w-4" strokeWidth={1.5} />
                  </div>
                  <div>
                    <h3 className="text-[17px] font-medium text-[#172235]">{item.title}</h3>
                    <p className="mt-2.5 text-[15px] leading-[1.65] text-[#39475C]">{item.body}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Section 6: Quiet Closing CTA */}
      <section className="border-t border-[#172235]/8 bg-[#FFFFFF]">
        <div className="mx-auto max-w-[1280px] px-6 py-24 text-center lg:px-8 lg:py-28">
          <h2 className="text-[30px] font-medium tracking-[-0.02em] text-[#172235] sm:text-[38px]">
            <i className="etch tug" aria-hidden="true" />Start verifying your supply chain
          </h2>
          <p className="mx-auto mt-4 max-w-[460px] text-[16px] leading-[1.65] text-[#39475C]">
            Create a workspace in under a minute, add your first supplier privately, and run live domain checks right away.
          </p>
          <div className="mt-9 flex flex-wrap items-center justify-center gap-4">
            <Link
              href="/login?mode=register"
              className="inline-flex h-12 items-center gap-2 whitespace-nowrap rounded-[8px] bg-[#172235] px-6 text-[14px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#304663] active:scale-[0.98]"
            >
              Create workspace
              <ArrowRight className="h-4 w-4" strokeWidth={1.5} />
            </Link>
            <Link
              href="/login"
              className="inline-flex h-12 items-center whitespace-nowrap rounded-[8px] border border-[#172235]/14 bg-[#F1F4F8] px-6 text-[14px] font-medium text-[#172235] transition-[background-color,transform] duration-150 hover:bg-[#DFE8F6] active:scale-[0.98]"
            >
              Log in
            </Link>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-[#172235]/8">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-4 px-6 py-10 text-[14px] text-[#546174] lg:px-8">
          <div className="flex items-center gap-2.5 text-[#39475C]">
            <BrandMark size={18} />
            <span>Chainmark</span>
          </div>
          <div className="flex items-center gap-8">
            <Link href="/login" className="transition-colors hover:text-[#172235]">Log in</Link>
            <Link href="/dashboard" className="transition-colors hover:text-[#172235]">Console</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
