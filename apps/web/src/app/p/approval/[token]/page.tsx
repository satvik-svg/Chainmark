"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Check, X, AlertTriangle } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { BrandMark, StatusIndicator } from "@/components/ui/BrandMark";
import { Skeleton } from "@/components/ui/Skeleton";

export default function PublicBossApprovalPage() {
  const { token } = useParams<{ token: string }>();
  const [data, setData] = useState<any>(null);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!token) return;
    apiFetch(`/api/v1/public/approvals/${token}`)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [token]);

  async function decide(decision: "approved" | "rejected") {
    setSubmitting(true);
    setError("");
    try {
      const res = await apiFetch(`/api/v1/public/approvals/${token}/decide`, {
        method: "POST",
        body: JSON.stringify({ decision, comment }),
      });
      setData((prev: any) => ({ ...prev, status: res.status, decision_comment: comment, decided_at: res.decided_at }));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F8F9FB] px-4 py-12 text-[#172235]">
      <div className="w-full max-w-[560px] rounded-[16px] border border-[#172235]/12 bg-[#F1F4F8] p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#172235]/8 pb-5">
          <div className="flex items-center gap-3">
            <BrandMark size={20} />
            <div>
              <h1 className="text-[18px] font-medium text-[#172235]">Executive risk approval</h1>
              <p className="text-[13px] text-[#546174]">Chainmark · No login required</p>
            </div>
          </div>
          {data && <StatusIndicator status={data.status} />}
        </div>

        {error && (
          <div className="mt-5 flex items-center gap-2 rounded-[8px] border border-[#B32837]/35 bg-[#B32837]/12 p-3 text-[13px] text-[#9E2230]">
            <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={1.5} />
            <span>{error}</span>
          </div>
        )}

        {!data && !error && (
          <div className="mt-6 space-y-5">
            <div className="space-y-2">
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-7 w-52" />
              <Skeleton className="h-3.5 w-40" />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="rounded-[12px] border border-[#172235]/8 bg-[#FFFFFF] p-4 space-y-2">
                  <Skeleton className="h-3.5 w-20" />
                  <Skeleton className="h-7 w-14" />
                </div>
              ))}
            </div>
            <Skeleton className="h-20 w-full" />
            <div className="grid grid-cols-2 gap-3">
              <Skeleton className="h-11 w-full" />
              <Skeleton className="h-11 w-full" />
            </div>
          </div>
        )}

        {data && (
          <div className="mt-6 space-y-6">
            <div>
              <div className="text-[13px] text-[#546174]">Supplier</div>
              <div className="mt-1 text-[24px] font-medium tracking-[-0.02em] text-[#172235]">
                {data.context?.supplier_name}
              </div>
              <div className="mt-1 text-[13px] text-[#39475C]">Policy: {data.context?.policy_name}</div>

              <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-[12px] border border-[#172235]/8 bg-[#FFFFFF] p-4">
                  <div className="text-[13px] text-[#546174]">Compliance</div>
                  <div className="mt-2 font-mono text-[24px] font-medium tabular-nums text-[#172235]">
                    {data.context?.compliance_score ?? 0}%
                  </div>
                </div>
                <div className="rounded-[12px] border border-[#172235]/8 bg-[#FFFFFF] p-4">
                  <div className="text-[13px] text-[#546174]">Failing controls</div>
                  <div className="mt-2 font-mono text-[24px] font-medium tabular-nums text-[#B32837]">
                    {data.context?.non_compliant_count ?? 0}
                  </div>
                </div>
                <div className="rounded-[12px] border border-[#172235]/8 bg-[#FFFFFF] p-4">
                  <div className="text-[13px] text-[#546174]">Open risks</div>
                  <div className="mt-2 font-mono text-[24px] font-medium tabular-nums text-[#8B5100]">
                    {data.context?.open_risks_count ?? 0}
                  </div>
                </div>
              </div>
            </div>

            <div className="border-t border-[#172235]/8 pt-4 text-[13px] text-[#39475C]">
              Requested from <span className="font-medium text-[#172235]">{data.approver_name}</span> ({data.approver_email})
            </div>

            {data.status === "pending" ? (
              <div className="space-y-4">
                <div>
                  <label className="block text-[13px] text-[#39475C]">Decision rationale</label>
                  <textarea
                    rows={3}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="Add conditions or business rationale"
                    className="mt-1.5 w-full rounded-[8px] border border-[#172235]/12 bg-[#FFFFFF] px-3 py-2.5 text-[14px] text-[#172235] placeholder-[#546174] focus:border-[#2456A2]/60 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <button
                    disabled={submitting}
                    onClick={() => decide("approved")}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-[8px] bg-[#172235] px-4 text-[14px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#304663] active:scale-[0.98] disabled:opacity-50"
                  >
                    <Check className="h-4 w-4" strokeWidth={1.5} />
                    Approve
                  </button>
                  <button
                    disabled={submitting}
                    onClick={() => decide("rejected")}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-[8px] border border-[#B32837]/40 bg-[#B32837]/12 px-4 text-[14px] font-medium text-[#9E2230] transition-[background-color,transform] duration-150 hover:bg-[#B32837]/20 active:scale-[0.98] disabled:opacity-50"
                  >
                    <X className="h-4 w-4" strokeWidth={1.5} />
                    Reject
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-[12px] border border-[#172235]/10 bg-[#FFFFFF] p-4">
                <StatusIndicator status={data.status} label={`Decision: ${data.status}`} />
                {data.decision_comment && (
                  <p className="mt-2 text-[14px] text-[#39475C]">{data.decision_comment}</p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
