"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Check, X, AlertTriangle } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { BrandMark, StatusIndicator } from "@/components/ui/BrandMark";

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
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#0B0D12] px-4 py-12 text-[#F1F3F7]">
      <div className="w-full max-w-[560px] rounded-[16px] border border-[#F1F3F7]/12 bg-[#151922] p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F1F3F7]/8 pb-5">
          <div className="flex items-center gap-3">
            <BrandMark size={20} />
            <div>
              <h1 className="text-[18px] font-medium text-[#F1F3F7]">Executive risk approval</h1>
              <p className="text-[13px] text-[#858E9F]">Chainmark · No login required</p>
            </div>
          </div>
          {data && <StatusIndicator status={data.status} />}
        </div>

        {error && (
          <div className="mt-5 flex items-center gap-2 rounded-[8px] border border-[#E5484D]/35 bg-[#E5484D]/12 p-3 text-[13px] text-[#F38B8E]">
            <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={1.5} />
            <span>{error}</span>
          </div>
        )}

        {data && (
          <div className="mt-6 space-y-6">
            <div>
              <div className="text-[13px] text-[#858E9F]">Supplier</div>
              <div className="mt-1 text-[24px] font-medium tracking-[-0.02em] text-[#F1F3F7]">
                {data.context?.supplier_name}
              </div>
              <div className="mt-1 text-[13px] text-[#B2BAC9]">Policy: {data.context?.policy_name}</div>

              <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-[12px] border border-[#F1F3F7]/8 bg-[#10131A] p-4">
                  <div className="text-[13px] text-[#858E9F]">Compliance</div>
                  <div className="mt-2 font-mono text-[24px] font-medium tabular-nums text-[#F1F3F7]">
                    {data.context?.compliance_score ?? 0}%
                  </div>
                </div>
                <div className="rounded-[12px] border border-[#F1F3F7]/8 bg-[#10131A] p-4">
                  <div className="text-[13px] text-[#858E9F]">Failing controls</div>
                  <div className="mt-2 font-mono text-[24px] font-medium tabular-nums text-[#E5484D]">
                    {data.context?.non_compliant_count ?? 0}
                  </div>
                </div>
                <div className="rounded-[12px] border border-[#F1F3F7]/8 bg-[#10131A] p-4">
                  <div className="text-[13px] text-[#858E9F]">Open risks</div>
                  <div className="mt-2 font-mono text-[24px] font-medium tabular-nums text-[#D99B26]">
                    {data.context?.open_risks_count ?? 0}
                  </div>
                </div>
              </div>
            </div>

            <div className="border-t border-[#F1F3F7]/8 pt-4 text-[13px] text-[#B2BAC9]">
              Requested from <span className="font-medium text-[#F1F3F7]">{data.approver_name}</span> ({data.approver_email})
            </div>

            {data.status === "pending" ? (
              <div className="space-y-4">
                <div>
                  <label className="block text-[13px] text-[#B2BAC9]">Decision rationale</label>
                  <textarea
                    rows={3}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="Add conditions or business rationale"
                    className="mt-1.5 w-full rounded-[8px] border border-[#F1F3F7]/12 bg-[#10131A] px-3 py-2.5 text-[14px] text-[#F1F3F7] placeholder-[#858E9F] focus:border-[#2DD4BF]/60 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <button
                    disabled={submitting}
                    onClick={() => decide("approved")}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-[8px] bg-[#F1F3F7] px-4 text-[14px] font-medium text-[#0B0D12] transition-[background-color,transform] duration-150 hover:bg-white active:scale-[0.98] disabled:opacity-50"
                  >
                    <Check className="h-4 w-4" strokeWidth={1.5} />
                    Approve
                  </button>
                  <button
                    disabled={submitting}
                    onClick={() => decide("rejected")}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-[8px] border border-[#E5484D]/40 bg-[#E5484D]/12 px-4 text-[14px] font-medium text-[#F38B8E] transition-[background-color,transform] duration-150 hover:bg-[#E5484D]/20 active:scale-[0.98] disabled:opacity-50"
                  >
                    <X className="h-4 w-4" strokeWidth={1.5} />
                    Reject
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-[12px] border border-[#F1F3F7]/10 bg-[#10131A] p-4">
                <StatusIndicator status={data.status} label={`Decision: ${data.status}`} />
                {data.decision_comment && (
                  <p className="mt-2 text-[14px] text-[#B2BAC9]">{data.decision_comment}</p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
