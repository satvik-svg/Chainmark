"use client";

import { useEffect, useRef, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, ArrowRight, CheckCircle2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { BrandMark } from "@/components/ui/BrandMark";

function VerifyEmail() {
  const params = useSearchParams();
  const token = params.get("token") || "";
  const [state, setState] = useState<"working" | "done" | "error">(token ? "working" : "error");
  const [message, setMessage] = useState(token ? "" : "This link is missing its token. Request a new one from your dashboard.");
  const sent = useRef(false);

  useEffect(() => {
    // Tokens are single-use; guard against the dev-mode double effect.
    if (!token || sent.current) return;
    sent.current = true;
    apiFetch("/api/v1/auth/email/verify", { method: "POST", body: JSON.stringify({ token }) })
      .then(() => setState("done"))
      .catch((err: any) => {
        setState("error");
        setMessage(err.message || "This verification link is invalid or has expired.");
      });
  }, [token]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8F9FB] px-5 py-12 text-[#172235]">
      <div className="w-full max-w-[400px]">
        <Link href="/" className="mb-8 flex items-center gap-2.5 text-[16px] font-medium">
          <BrandMark size={20} />
          <span>Chainmark</span>
        </Link>
        <h1 className="text-[26px] font-medium tracking-[-0.02em]">Confirm your email</h1>
        <div className="mt-6">
          {state === "working" && <p className="text-[14px] text-[#39475C]">Confirming…</p>}
          {state === "done" && (
            <div className="flex items-start gap-2 rounded-[8px] border border-[#15604D]/30 bg-[#15604D]/10 p-3 text-[13px] text-[#15604D]">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
              <span>Your email address is confirmed.</span>
            </div>
          )}
          {state === "error" && (
            <div className="flex items-start gap-2 rounded-[8px] border border-[#B32837]/35 bg-[#B32837]/12 p-3 text-[13px] text-[#9E2230]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
              <span>{message}</span>
            </div>
          )}
          <Link
            href="/dashboard"
            className="mt-6 flex h-11 w-full items-center justify-center gap-2 rounded-[8px] bg-[#172235] px-4 text-[14px] font-medium text-white hover:bg-[#304663]"
          >
            Go to dashboard
            <ArrowRight className="h-4 w-4" strokeWidth={1.5} />
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-[#F8F9FB] text-[14px] text-[#546174]">Loading</div>}>
      <VerifyEmail />
    </Suspense>
  );
}
