"use client";

import { useEffect, useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowRight, AlertTriangle, Eye, EyeOff } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { VendorFields } from "@/components/dashboard/VendorFields";
import { BrandMark } from "@/components/ui/BrandMark";
import { AuthPageSkeleton } from "@/components/ui/Skeleton";

function LoginForm() {
  const router = useRouter();
  useEffect(() => { router.prefetch("/dashboard"); }, [router]);
  const params = useSearchParams();
  const [mode, setMode] = useState<"login" | "register">(
    params.get("mode") === "register" ? "register" : "login"
  );
  const [orgType, setOrgType] = useState("client");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState("");
  const [orgName, setOrgName] = useState("");
  const [domain, setDomain] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [mfaRequired, setMfaRequired] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    if (mode === "register") {
      const common = new Set(["password", "password123", "12345678", "123456789", "qwerty123", "welcome1", "letmein1", "admin123"]);
      if (common.has(password.toLowerCase())) {
        setError("That password is too common. Please choose a stronger password.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
    }
    setLoading(true);
    try {
      if (mode === "register") {
        const form = new FormData(e.currentTarget);
        await apiFetch("/api/v1/auth/register", {
          method: "POST",
          body: JSON.stringify({
            email,
            password,
            full_name: fullName,
            org_name: orgName,
            domain,
            org_type: orgType, industry: form.get("industry"),
            vendor_profile: orgType === "client" ? undefined : {
              description: form.get("description"), category: form.get("category"),
              country: form.get("country"), size_band: form.get("size_band"), regions: form.get("regions"),
            },
          }),
        });
      } else {
        const res = await apiFetch("/api/v1/auth/login", {
          method: "POST",
          body: JSON.stringify({ email, password, totp_code: totpCode.trim() || undefined }),
        });
        if (res?.user?.is_platform_admin && !res?.active_org_id) {
          router.push("/admin");
          return;
        }
      }
      router.push("/dashboard");
    } catch (err: any) {
      // The server answers 401 with mfa_required when the account has MFA on
      // and the code is missing or wrong: reveal the code step.
      if (mode === "login" && err?.data?.mfa_required) {
        setMfaRequired(true);
        setTotpCode("");
      }
      setError(err.message || "Authentication failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="access grid min-h-screen w-full overflow-x-hidden bg-[#F8F9FB] text-[#172235] lg:grid-cols-12">
      <div className="sticky top-0 h-dvh hidden flex-col overflow-hidden border-r border-[#172235]/8 p-12 lg:col-span-5 lg:flex">
        <div aria-hidden="true" className="quayside pointer-events-none absolute inset-0" />

        <Link href="/" className="relative z-10 flex items-center gap-2.5 text-[16px] font-medium text-[#172235]">
          <BrandMark size={20} />
          <span>Chainmark</span>
        </Link>

        <div className="relative z-10 mt-20 max-w-md space-y-4">
          <h1 className="text-[28px] font-medium leading-[1.2] tracking-[-0.02em] text-[#172235]">
            Know who’s behind every supplier.
          </h1>
          <p className="text-[14px] leading-[1.6] text-[#39475C] text-balance">
            Review vendor security evidence and trace dependencies across your supply chain.
          </p>
        </div>
      </div>

      <div className="flex flex-col items-center justify-center px-5 py-12 lg:col-span-7">
        <div className={mode === "register" ? "registration w-full max-w-[600px]" : "w-full max-w-[400px]"}>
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
              onClick={() => { setMode("login"); setError(""); setMfaRequired(false); }}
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
              onClick={() => { setMode("register"); setError(""); setMfaRequired(false); }}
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
                  <label className="block text-[13px] text-[#39475C]" htmlFor="full-name">Full name</label>
                  <input id="full-name" required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Alex Morgan" className="mt-1.5 h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F1F4F8] px-3 text-[14px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/60 focus:outline-none" />
                </div>
                <label className="block text-[13px] text-[#39475C]">How will you use Chainmark?
                  <select className="mt-1.5 w-full px-3" value={orgType} onChange={e=>setOrgType(e.target.value)}>
                    <option value="client">I buy from vendors (Client)</option>
                    <option value="supplier">I sell to clients (Vendor)</option>
                    <option value="both">Both (Client and vendor)</option>
                  </select>
                </label>
                <label className="block text-[13px] text-[#39475C]">Industry
                  <input name="industry" placeholder="e.g. Technology" maxLength={80} className="mt-1.5 block w-full px-3"/>
                </label>
                <div>
                  <label className="block text-[13px] text-[#39475C]" htmlFor="org">Organisation</label>
                  <input id="org" required value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="Meridian Bank" className="mt-1.5 h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F1F4F8] px-3 text-[14px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/60 focus:outline-none" />
                </div>
                <div className="col-span-full">
                  <label className="block text-[13px] text-[#39475C]" htmlFor="domain">Primary domain</label>
                  <input id="domain" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="meridianbank.com" className="mt-1.5 h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F1F4F8] px-3 text-[14px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/60 focus:outline-none" />
                </div>
              </>
            )}

            <div>
              <label className="block text-[13px] text-[#39475C]" htmlFor="email">Work email</label>
              <input id="email" type="email" required value={email} onChange={(e) => { setEmail(e.target.value); setMfaRequired(false); }} placeholder="name@company.com" className="mt-1.5 h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F1F4F8] px-3 text-[14px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/60 focus:outline-none" />
            </div>

            <div>
              <label className="block text-[13px] text-[#39475C]" htmlFor="password">Password</label>
              <div className="relative mt-1.5">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={8}
                  maxLength={128}
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === "login" ? "Your password" : "8+ characters, not a common password"}
                  className="h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F1F4F8] px-3 pr-10 text-[14px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/60 focus:outline-none"
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[#546174] hover:text-[#172235]"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {mode === "login" && (
                <Link href="/reset-password" className="mt-1.5 inline-block text-[12px] text-[#2456A2] hover:underline">
                  Forgot password?
                </Link>
              )}
            </div>

            {mode === "register" && (
              <div>
                <label className="block text-[13px] text-[#39475C]" htmlFor="confirm-password">Confirm password</label>
                <input
                  id="confirm-password"
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={8}
                  maxLength={128}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter your password"
                  className="mt-1.5 h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F1F4F8] px-3 text-[14px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/60 focus:outline-none"
                />
              </div>
            )}

            {mode === "login" && mfaRequired && (
              <div>
                <label className="block text-[13px] text-[#39475C]" htmlFor="totp">
                  Authenticator code
                </label>
                <input id="totp" autoFocus inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={totpCode} onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ""))} placeholder="6-digit code" className="mt-1.5 h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F1F4F8] px-3 font-mono text-[14px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/60 focus:outline-none" />
              </div>
            )}

            {mode === "register" && orgType !== "client" && (
              <fieldset className="vendor-setup">
                <legend>Your vendor profile</legend>
                <p>These answers create a private listing. You choose when to share it with clients.</p>
                <VendorFields setup />
              </fieldset>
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
              {loading ? (mode === "register" ? "Creating workspace…" : "Signing in…") : mode === "register" ? "Create workspace" : "Sign in"}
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
    <Suspense fallback={<AuthPageSkeleton />}>
      <LoginForm />
    </Suspense>
  );
}
