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
