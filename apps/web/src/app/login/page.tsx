"use client";

import { useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowRight, AlertTriangle } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { BrandMark } from "@/components/ui/BrandMark";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [mode, setMode] = useState<"login" | "register">(
    params.get("mode") === "register" ? "register" : "login"
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [orgName, setOrgName] = useState("");
  const [domain, setDomain] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      if (mode === "register") {
        await apiFetch("/api/v1/auth/register", {
          method: "POST",
          body: JSON.stringify({
            email,
            password,
            full_name: fullName,
            org_name: orgName,
            domain,
            org_type: "both",
          }),
        });
      } else {
        await apiFetch("/api/v1/auth/login", {
          method: "POST",
          body: JSON.stringify({ email, password, totp_code: totpCode || undefined }),
        });
      }
      router.push("/dashboard");
    } catch (err: any) {
      setError(err.message || "Authentication failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid min-h-screen w-full overflow-x-hidden bg-[#0B0D12] text-[#F1F3F7] lg:grid-cols-12">
      <div className="relative hidden flex-col justify-between overflow-hidden border-r border-[#F1F3F7]/8 p-12 lg:col-span-5 lg:flex">
        <div className="pointer-events-none absolute inset-0">
          <img src="/images/hero-vessel.jpg" alt="" className="h-full w-full object-cover object-center opacity-40" />
          <div
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(180deg, rgba(11,13,18,0.88) 0%, rgba(11,13,18,0.52) 50%, rgba(11,13,18,0.96) 100%)",
            }}
          />
        </div>

        <Link href="/" className="relative z-10 flex items-center gap-2.5 text-[16px] font-medium text-[#F1F3F7]">
          <BrandMark size={20} />
          <span>Chainmark</span>
        </Link>

        <div className="relative z-10 max-w-sm space-y-3">
          <h1 className="text-[28px] font-medium leading-[1.2] tracking-[-0.02em] text-[#F1F3F7]">
            One security profile per supplier, verified continuously
          </h1>
          <p className="text-[14px] leading-[1.6] text-[#B2BAC9]">
            Review vendor evidence, run live domain checks, map fourth-party bottlenecks, and record executive approvals.
          </p>
        </div>

        <div className="relative z-10 font-mono text-[12px] text-[#858E9F]">
          Argon2id · AES-256-GCM · Append-only audit log
        </div>
      </div>

      <div className="flex flex-col items-center justify-center px-5 py-12 lg:col-span-7">
        <div className="w-full max-w-[400px]">
          <Link href="/" className="mb-8 flex items-center gap-2.5 text-[16px] font-medium text-[#F1F3F7] lg:hidden">
            <BrandMark size={20} />
            <span>Chainmark</span>
          </Link>

          <h2 className="text-[26px] font-medium tracking-[-0.02em] text-[#F1F3F7]">
            {mode === "login" ? "Sign in" : "Create workspace"}
          </h2>
          <p className="mt-1.5 text-[14px] text-[#B2BAC9]">
            {mode === "login" ? "Enter your work credentials to continue" : "Set up your organisation account"}
          </p>

          <div className="mt-6 grid grid-cols-2 gap-1 rounded-[10px] border border-[#F1F3F7]/10 bg-[#10131A] p-1">
            <button
              type="button"
              onClick={() => { setMode("login"); setError(""); }}
              className={`h-9 rounded-[6px] text-[13px] font-medium transition-colors duration-150 ${
                mode === "login"
                  ? "bg-[#1C212E] text-[#F1F3F7] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                  : "text-[#858E9F] hover:text-[#F1F3F7]"
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => { setMode("register"); setError(""); }}
              className={`h-9 rounded-[6px] text-[13px] font-medium transition-colors duration-150 ${
                mode === "register"
                  ? "bg-[#1C212E] text-[#F1F3F7] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                  : "text-[#858E9F] hover:text-[#F1F3F7]"
              }`}
            >
              Create account
            </button>
          </div>

          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            {mode === "register" && (
              <>
                <div>
                  <label className="block text-[13px] text-[#B2BAC9]">Full name</label>
                  <input required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Alex Morgan" className="mt-1.5 h-10 w-full rounded-[8px] border border-[#F1F3F7]/12 bg-[#151922] px-3 text-[14px] text-[#F1F3F7] placeholder-[#858E9F] focus:border-[#2DD4BF]/60 focus:outline-none" />
                </div>
                <div>
                  <label className="block text-[13px] text-[#B2BAC9]">Organisation</label>
                  <input required value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="Meridian Bank" className="mt-1.5 h-10 w-full rounded-[8px] border border-[#F1F3F7]/12 bg-[#151922] px-3 text-[14px] text-[#F1F3F7] placeholder-[#858E9F] focus:border-[#2DD4BF]/60 focus:outline-none" />
                </div>
                <div>
                  <label className="block text-[13px] text-[#B2BAC9]">Primary domain</label>
                  <input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="meridianbank.com" className="mt-1.5 h-10 w-full rounded-[8px] border border-[#F1F3F7]/12 bg-[#151922] px-3 text-[14px] text-[#F1F3F7] placeholder-[#858E9F] focus:border-[#2DD4BF]/60 focus:outline-none" />
                </div>
              </>
            )}

            <div>
              <label className="block text-[13px] text-[#B2BAC9]">Work email</label>
              <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" className="mt-1.5 h-10 w-full rounded-[8px] border border-[#F1F3F7]/12 bg-[#151922] px-3 text-[14px] text-[#F1F3F7] placeholder-[#858E9F] focus:border-[#2DD4BF]/60 focus:outline-none" />
            </div>

            <div>
              <label className="block text-[13px] text-[#B2BAC9]">Password</label>
              <input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Minimum 8 characters" className="mt-1.5 h-10 w-full rounded-[8px] border border-[#F1F3F7]/12 bg-[#151922] px-3 text-[14px] text-[#F1F3F7] placeholder-[#858E9F] focus:border-[#2DD4BF]/60 focus:outline-none" />
            </div>

            {mode === "login" && (
              <div>
                <label className="block text-[13px] text-[#B2BAC9]">
                  Authenticator code <span className="text-[#858E9F]">(optional)</span>
                </label>
                <input value={totpCode} onChange={(e) => setTotpCode(e.target.value)} placeholder="6-digit code" className="mt-1.5 h-10 w-full rounded-[8px] border border-[#F1F3F7]/12 bg-[#151922] px-3 font-mono text-[14px] text-[#F1F3F7] placeholder-[#858E9F] focus:border-[#2DD4BF]/60 focus:outline-none" />
              </div>
            )}

            {error && (
              <div className="flex items-start gap-2 rounded-[8px] border border-[#E5484D]/35 bg-[#E5484D]/12 p-3 text-[13px] text-[#F38B8E]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-[8px] bg-[#F1F3F7] px-4 text-[14px] font-medium text-[#0B0D12] transition-[background-color,transform] duration-150 hover:bg-white active:scale-[0.98] disabled:opacity-50"
            >
              {loading ? "Signing in..." : mode === "register" ? "Create workspace" : "Sign in"}
              <ArrowRight className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-[#0B0D12] text-[14px] text-[#858E9F]">Loading</div>}>
      <LoginForm />
    </Suspense>
  );
}
