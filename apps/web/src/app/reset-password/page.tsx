"use client";

import { useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, ArrowRight, CheckCircle2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { BrandMark } from "@/components/ui/BrandMark";

const INPUT =
  "mt-1.5 h-10 w-full rounded-[8px] border border-[#172235]/12 bg-[#F1F4F8] px-3 text-[14px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/60 focus:outline-none";
const BUTTON =
  "mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-[8px] bg-[#172235] px-4 text-[14px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#304663] active:scale-[0.98] disabled:opacity-50";

function ResetPasswordForm() {
  const params = useSearchParams();
  const token = params.get("token") || "";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  async function requestLink(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await apiFetch("/api/v1/auth/password/forgot", { method: "POST", body: JSON.stringify({ email }) });
      setDone(res?.message || "If an account exists for that email, a reset link is on its way.");
    } catch (err: any) {
      setError(err.message || "Could not send the reset link");
    } finally {
      setLoading(false);
    }
  }

  async function setNewPassword(e: React.FormEvent) {
    e.preventDefault();
    if (password !== confirm) {
      setError("The two passwords do not match");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await apiFetch("/api/v1/auth/password/reset", { method: "POST", body: JSON.stringify({ token, password }) });
      setDone(res?.message || "Password updated. Sign in with your new password.");
    } catch (err: any) {
      setError(err.message || "Could not reset the password");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8F9FB] px-5 py-12 text-[#172235]">
      <div className="w-full max-w-[400px]">
        <Link href="/" className="mb-8 flex items-center gap-2.5 text-[16px] font-medium text-[#172235]">
          <BrandMark size={20} />
          <span>Chainmark</span>
        </Link>
        <h1 className="text-[26px] font-medium tracking-[-0.02em]">{token ? "Choose a new password" : "Reset your password"}</h1>
        <p className="mt-1.5 text-[14px] text-[#39475C]">
          {token
            ? "Resetting signs you out on every device."
            : "Enter your work email and we'll send a link that works once and expires in an hour."}
        </p>

        {done ? (
          <div className="mt-6 space-y-4">
            <div className="flex items-start gap-2 rounded-[8px] border border-[#15604D]/30 bg-[#15604D]/10 p-3 text-[13px] text-[#15604D]">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
              <span>{done}</span>
            </div>
            <Link href="/login" className={BUTTON}>
              Back to sign in
              <ArrowRight className="h-4 w-4" strokeWidth={1.5} />
            </Link>
          </div>
        ) : (
          <form onSubmit={token ? setNewPassword : requestLink} className="mt-6 space-y-4">
            {token ? (
              <>
                <div>
                  <label className="block text-[13px] text-[#39475C]" htmlFor="new-password">New password</label>
                  <input id="new-password" type="password" required minLength={8} maxLength={128} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="8+ characters, not a common password" className={INPUT} />
                </div>
                <div>
                  <label className="block text-[13px] text-[#39475C]" htmlFor="confirm-password">Confirm new password</label>
                  <input id="confirm-password" type="password" required minLength={8} maxLength={128} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={INPUT} />
                </div>
              </>
            ) : (
              <div>
                <label className="block text-[13px] text-[#39475C]" htmlFor="email">Work email</label>
                <input id="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" className={INPUT} />
              </div>
            )}

            {error && (
              <div className="flex items-start gap-2 rounded-[8px] border border-[#B32837]/35 bg-[#B32837]/12 p-3 text-[13px] text-[#9E2230]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
                <span>{error}</span>
              </div>
            )}

            <button type="submit" disabled={loading} className={BUTTON}>
              {loading ? "Working…" : token ? "Set new password" : "Send reset link"}
              <ArrowRight className="h-4 w-4" strokeWidth={1.5} />
            </button>
            <Link href="/login" className="block text-center text-[13px] text-[#2456A2] hover:underline">
              Back to sign in
            </Link>
          </form>
        )}
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-[#F8F9FB] text-[14px] text-[#546174]">Loading</div>}>
      <ResetPasswordForm />
    </Suspense>
  );
}
