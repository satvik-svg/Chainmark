"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { Eye, EyeOff, AlertTriangle, CheckCircle2, ArrowRight } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { BrandMark } from "@/components/ui/BrandMark";
import { AuthPageSkeleton } from "@/components/ui/Skeleton";

const COMMON_PASSWORDS = new Set([
  "password", "password123", "12345678", "123456789", "1234567890",
  "qwerty123", "letmein", "welcome", "admin123", "chainmark123",
]);

export default function InviteAcceptPage() {
  const params = useParams();
  const router = useRouter();
  const token = String(params?.token || "");

  const [invite, setInvite] = useState<any>(null);
  const [inviteError, setInviteError] = useState("");
  const [session, setSession] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const [mode, setMode] = useState<"register" | "login">("register");
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [orgName, setOrgName] = useState("");
  const [domain, setDomain] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [mfaRequired, setMfaRequired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!token) return;
    Promise.all([
      apiFetch(`/api/v1/public/invites/${encodeURIComponent(token)}`).catch((err) => ({ __err: err?.message || "This invite link is invalid." })),
      apiFetch("/api/v1/public/session").catch(() => null),
    ])
      .then(([inv, sess]) => {
        if (inv?.__err) {
          setInviteError(inv.__err);
        } else {
          setInvite(inv);
          if (inv?.target_email) setEmail(inv.target_email);
        }
        setSession(sess);
      })
      .finally(() => setLoading(false));
  }, [token]);

  async function redeemAndGo() {
    const res = await apiFetch(`/api/v1/invites/${encodeURIComponent(token)}/accept`, { method: "POST" });
    const msg = res.message || "Invite accepted.";
    try {
      sessionStorage.setItem("cm_flash_notice", msg);
    } catch {}
    router.push(res.redirect || "/dashboard");
  }

  async function switchAccount() {
    setBusy(true);
    setError("");
    try {
      await apiFetch("/api/v1/auth/logout", { method: "POST" });
      setSession(null);
      setMode("login");
    } catch (err: any) {
      setError(err?.message || "Could not sign you out. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAcceptSignedIn() {
    setBusy(true);
    setError("");
    try {
      await redeemAndGo();
    } catch (err: any) {
      setError(err?.message || "Could not accept this invite.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (mode === "register") {
      if (password.length < 8) {
        setError("Password must be at least 8 characters.");
        return;
      }
      if (COMMON_PASSWORDS.has(password.toLowerCase())) {
        setError("This password is too common. Please choose a stronger password.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
    }
    setBusy(true);
    let signedIn = false;
    try {
      if (mode === "register") {
        const isVendor = invite.purpose === "vendor_connect";
        await apiFetch("/api/v1/auth/register", {
          method: "POST",
          body: JSON.stringify({
            email: email.trim(),
            password,
            full_name: fullName.trim(),
            org_name: isVendor ? orgName.trim() : "",
            domain: isVendor ? domain.trim() : "",
            org_type: isVendor ? "supplier" : "client",
            invite_token: token,
          }),
        });
      } else {
        await apiFetch("/api/v1/auth/login", {
          method: "POST",
          body: JSON.stringify({ email: email.trim(), password, totp_code: totpCode || undefined }),
        });
      }
      signedIn = true;
      await redeemAndGo();
    } catch (err: any) {
      if (signedIn) {
        // The account is fine, only the invite was not accepted: offer that again
        // instead of asking to sign up twice.
        setSession(await apiFetch("/api/v1/public/session").catch(() => null));
      } else if (mode === "login" && err?.data?.mfa_required) {
        setMfaRequired(true);
        setTotpCode("");
      }
      setError(err?.message || "Authentication failed.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <AuthPageSkeleton />;

  if (inviteError || !invite) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8F9FB] p-6 text-[#172235]">
        <div className="w-full max-w-[440px] rounded-[16px] border border-[#172235]/10 bg-white p-8 text-center space-y-4 shadow-sm">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#B32837]/12 text-[#B32837]">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <h1 className="text-[20px] font-semibold text-[#172235]">Invite link unavailable</h1>
          <p className="text-[14px] leading-[1.6] text-[#546174]">
            {inviteError || "This invite link is no longer valid."}
          </p>
          <div className="pt-2">
            <Link
              href="/login"
              className="inline-flex h-10 items-center justify-center rounded-[8px] bg-[#172235] px-5 text-[13px] font-medium text-white hover:bg-[#304663]"
            >
              Go to sign in
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const isVendor = invite.purpose === "vendor_connect";

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8F9FB] p-6 text-[#172235]">
      <div className="w-full max-w-[460px] rounded-[16px] border border-[#172235]/10 bg-white p-8 shadow-sm space-y-5">
        <div className="flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2 text-[16px] font-semibold text-[#172235]">
            <BrandMark size={20} />
            <span>Chainmark</span>
          </Link>
          <span className="rounded-full bg-[#2456A2]/12 px-2.5 py-0.5 text-[11px] font-medium text-[#2456A2]">
            {isVendor ? "Vendor invite" : `Team invite · ${invite.role}`}
          </span>
        </div>

        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#172235]">
            {isVendor ? `Connect with ${invite.org_name}` : `Join ${invite.org_name}`}
          </h1>
          <p className="mt-1 text-[13.5px] leading-[1.55] text-[#546174]">
            {isVendor
              ? `${invite.org_name} invited you to share your security profile on Chainmark. Your connection will be approved automatically.`
              : `You've been invited to join ${invite.org_name} as ${invite.role}.`}
          </p>
        </div>

        {error && (
          <div role="alert" className="rounded-[8px] border border-[#B32837]/30 bg-[#B32837]/8 px-3.5 py-2.5 text-[13px] text-[#9E2230]">
            {error}
          </div>
        )}

        {session?.user ? (
          <div className="space-y-4">
            <div className="rounded-[10px] border border-[#172235]/10 bg-[#F8F9FB] p-4 text-[13px]">
              <div className="text-[#546174]">Signed in as</div>
              <div className="mt-0.5 font-medium text-[#172235] [overflow-wrap:anywhere]">{session.user.full_name} ({session.user.email})</div>
              {isVendor && session.org_name && (
                <div className="mt-2 text-[#546174] [overflow-wrap:anywhere]">
                  Company that will be connected: <span className="font-medium text-[#172235]">{session.org_name}</span>
                </div>
              )}
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleAcceptSignedIn}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[8px] bg-[#172235] px-4 text-[14px] font-medium text-white hover:bg-[#304663] disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              {busy ? "Accepting invite…" : isVendor ? `Connect to ${invite.org_name}` : `Join ${invite.org_name}`}
            </button>
            <div className="text-center text-[13px]">
              <button type="button" disabled={busy} onClick={switchAccount} className="font-medium text-[#2456A2] hover:underline disabled:opacity-50">
                Use another account
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleAuthSubmit} className="space-y-3.5">
            {mode === "register" && (
              <div>
                <label htmlFor="invite-name" className="mb-1 block text-[13px] font-medium text-[#39475C]">Full name</label>
                <input
                  required
                  id="invite-name"
                  autoComplete="name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Alex Morgan"
                  className="h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F8F9FB] px-3 text-[13.5px] text-[#172235] focus:border-[#2456A2] focus:outline-none"
                />
              </div>
            )}

            {mode === "register" && isVendor && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="invite-company" className="mb-1 block text-[13px] font-medium text-[#39475C]">Company name</label>
                  <input
                    required
                  id="invite-company"
                  autoComplete="organization"
                  value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    placeholder="Acme Cloud Ltd"
                    className="h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F8F9FB] px-3 text-[13.5px] text-[#172235] focus:border-[#2456A2] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="invite-domain" className="mb-1 block text-[13px] font-medium text-[#39475C]">Primary domain</label>
                  <input
                  id="invite-domain"
                  value={domain}
                    onChange={(e) => setDomain(e.target.value)}
                    placeholder="acmecloud.com"
                    className="h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F8F9FB] px-3 text-[13.5px] text-[#172235] focus:border-[#2456A2] focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="invite-email" className="mb-1 block text-[13px] font-medium text-[#39475C]">Work email</label>
              <input
                required
                type="email"
                readOnly={Boolean(invite.target_email)}
                  id="invite-email"
                  autoComplete="username"
                  value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                className="h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F8F9FB] px-3 text-[13.5px] text-[#172235] read-only:opacity-75 focus:border-[#2456A2] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="invite-password" className="mb-1 block text-[13px] font-medium text-[#39475C]">Password</label>
              <div className="relative">
                <input
                  required
                  type={showPw ? "text" : "password"}
                  id="invite-password"
                  autoComplete={mode === "register" ? "new-password" : "current-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === "register" ? "At least 8 characters" : "Enter your password"}
                  className="h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F8F9FB] px-3 pr-10 text-[13.5px] text-[#172235] focus:border-[#2456A2] focus:outline-none"
                />
                <button
                  type="button"
                  aria-label={showPw ? "Hide password" : "Show password"}
                  onClick={() => setShowPw((v) => !v)}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[#546174] hover:text-[#172235]"
                >
                  {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {mode === "login" && mfaRequired && (
              <div>
                <label htmlFor="invite-code" className="mb-1 block text-[13px] font-medium text-[#39475C]">Code from your authenticator app</label>
                <input
                  id="invite-code"
                  required
                  autoFocus
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="6-digit code"
                  className="h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F8F9FB] px-3 text-[13.5px] text-[#172235] focus:border-[#2456A2] focus:outline-none"
                />
              </div>
            )}

            {mode === "register" && (
              <div>
                <label htmlFor="invite-confirm" className="mb-1 block text-[13px] font-medium text-[#39475C]">Confirm password</label>
                <input
                  required
                  type={showPw ? "text" : "password"}
                  id="invite-confirm"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F8F9FB] px-3 text-[13.5px] text-[#172235] focus:border-[#2456A2] focus:outline-none"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[8px] bg-[#172235] px-4 text-[14px] font-medium text-white hover:bg-[#304663] disabled:opacity-50"
            >
              <span>{busy ? "Please wait…" : mode === "register" ? "Create account & accept" : "Sign in & accept"}</span>
              <ArrowRight className="h-4 w-4" />
            </button>

            <div className="pt-1 text-center text-[13px] text-[#546174]">
              {mode === "register" ? (
                <>
                  Already have an account?{" "}
                  <button type="button" onClick={() => { setMode("login"); setError(""); setMfaRequired(false); }} className="font-medium text-[#2456A2] hover:underline">
                    Log in
                  </button>
                </>
              ) : (
                <>
                  New to Chainmark?{" "}
                  <button type="button" onClick={() => { setMode("register"); setError(""); }} className="font-medium text-[#2456A2] hover:underline">
                    Create account
                  </button>
                </>
              )}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
