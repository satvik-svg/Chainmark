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
  const [orgType,setOrgType]=useState("both");
 const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [orgName, setOrgName] = useState("");
  const [domain, setDomain] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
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
            org_type: orgType, industry: String(new FormData(e.currentTarget).get("industry") || ""),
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
    <div className="access grid min-h-screen w-full overflow-x-hidden bg-[#F8F9FB] text-[#172235] lg:grid-cols-12">
      <div className="relative hidden flex-col overflow-hidden border-r border-[#172235]/8 p-12 lg:col-span-5 lg:flex">
        <div aria-hidden="true" className="quayside pointer-events-none absolute inset-0" />

        <Link href="/" className="relative z-10 flex items-center gap-2.5 text-[16px] font-medium text-[#172235]">
          <BrandMark size={20} />
          <span>Chainmark</span>
        </Link>

        <div className="relative z-10 mt-20 max-w-md space-y-4">
          <h1 className="text-[28px] font-medium leading-[1.2] tracking-[-0.02em] text-[#172235]">
            Know who’s behind every supplier.
          </h1>
          <p className="text-[14px] leading-[1.6] text-[#39475C]">
            Review security evidence and trace dependencies across your supply chain.
          </p>
        </div>
      </div>

      <div className="flex flex-col items-center justify-center px-5 py-12 lg:col-span-7">
        <div className="w-full max-w-[400px]">
          <Link href="/" className="mb-8 flex items-center gap-2.5 text-[16px] font-medium text-[#172235] lg:hidden">
            <BrandMark size={20} />
            <span>Chainmark</span>
          </Link>

          <h2 className="text-[26px] font-medium tracking-[-0.02em] text-[#172235]">
            {mode === "login" ? "Sign in" : "Create workspace"}
          </h2>
          <p className="mt-1.5 text-[14px] text-[#39475C]">
            {mode === "login" ? "Enter your work credentials to continue" : "Set up your organisation account"}
          </p>

          <div className="mt-6 grid grid-cols-2 gap-1 rounded-[10px] border border-[#172235]/10 bg-[#FFFFFF] p-1">
            <button
              type="button"
              onClick={() => { setMode("login"); setError(""); }}
              className={`h-9 rounded-[6px] text-[13px] font-medium transition-colors duration-150 ${
                mode === "login"
                  ? "bg-[#DFE8F6] text-[#172235] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                  : "text-[#546174] hover:text-[#172235]"
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => { setMode("register"); setError(""); }}
              className={`h-9 rounded-[6px] text-[13px] font-medium transition-colors duration-150 ${
                mode === "register"
                  ? "bg-[#DFE8F6] text-[#172235] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                  : "text-[#546174] hover:text-[#172235]"
              }`}
            >
              Create account
            </button>
          </div>

          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            {mode === "register" && (
              <>
                <div>
                  <label className="block text-[13px] text-[#39475C]">Full name</label>
                  <input required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Alex Morgan" className="mt-1.5 h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F1F4F8] px-3 text-[14px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/60 focus:outline-none" />
                </div>
                <div>
                  <label className="block text-sm">Workspace type<select className="mt-1 w-full rounded-lg border bg-white p-2" value={orgType} onChange={e=>setOrgType(e.target.value)}><option value="both">Buyer and vendor</option><option value="client">Buyer</option><option value="supplier">Vendor</option></select></label>
<label className="my-3 block text-sm">Industry<input name="industry" maxLength={80} className="mt-1 block w-full rounded-lg border bg-white px-3"/></label>
<label className="block text-[13px] text-[#39475C]">Organisation</label>
                  <input required value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="Meridian Bank" className="mt-1.5 h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F1F4F8] px-3 text-[14px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/60 focus:outline-none" />
                </div>
                <div>
                  <label className="block text-[13px] text-[#39475C]">Primary domain</label>
                  <input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="meridianbank.com" className="mt-1.5 h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F1F4F8] px-3 text-[14px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/60 focus:outline-none" />
                </div>
              </>
            )}

            <div>
              <label className="block text-[13px] text-[#39475C]">Work email</label>
              <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" className="mt-1.5 h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F1F4F8] px-3 text-[14px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/60 focus:outline-none" />
            </div>

            <div>
              <label className="block text-[13px] text-[#39475C]">Password</label>
              <input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Minimum 8 characters" className="mt-1.5 h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F1F4F8] px-3 text-[14px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/60 focus:outline-none" />
            </div>

            {mode === "login" && (
              <div>
                <label className="block text-[13px] text-[#39475C]">
                  Authenticator code <span className="text-[#546174]">(optional)</span>
                </label>
                <input value={totpCode} onChange={(e) => setTotpCode(e.target.value)} placeholder="6-digit code" className="mt-1.5 h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F1F4F8] px-3 font-mono text-[14px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/60 focus:outline-none" />
              </div>
            )}

            {error && (
              <div className="flex items-start gap-2 rounded-[8px] border border-[#B32837]/35 bg-[#B32837]/12 p-3 text-[13px] text-[#9E2230]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-[8px] bg-[#172235] px-4 text-[14px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#304663] active:scale-[0.98] disabled:opacity-50"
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
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-[#F8F9FB] text-[14px] text-[#546174]">Loading</div>}>
      <LoginForm />
    </Suspense>
  );
}
