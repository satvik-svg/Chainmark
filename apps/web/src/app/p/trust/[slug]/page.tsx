"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ShieldCheck, Globe, Building2, CheckCircle2, ExternalLink } from "lucide-react";
import { BrandMark } from "@/components/ui/BrandMark";
import { Skeleton } from "@/components/ui/Skeleton";

export default function PublicTrustProfilePage() {
  const params = useParams();
  const slug = String(params?.slug || "");
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!slug) return;
    fetch(`/api/v1/public/trust/${encodeURIComponent(slug)}`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body?.error || "Public trust profile not found");
        setData(body);
      })
      .catch((err) => setError(err?.message || "Could not load trust profile"))
      .finally(() => setLoading(false));
  }, [slug]);

  return (
    <div className="min-h-screen bg-[#F8F9FB] text-[#172235]">
      <header className="border-b border-[#172235]/8 bg-white">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-6">
          <Link href="/" className="flex items-center gap-2.5 text-[16px] font-semibold text-[#172235]">
            <BrandMark size={20} />
            <span>Chainmark</span>
          </Link>
          <Link
            href="/login"
            className="inline-flex h-9 items-center rounded-[8px] bg-[#172235] px-4 text-[13px] font-medium text-white hover:bg-[#304663]"
          >
            Sign in to connect
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-6 py-10 space-y-8">
        {loading && (
          <div className="space-y-4">
            <Skeleton className="h-9 w-72 max-w-full" />
            <Skeleton className="h-24 w-full rounded-[14px]" />
            <div className="grid gap-4 sm:grid-cols-3">
              <Skeleton className="h-24 rounded-[12px]" />
              <Skeleton className="h-24 rounded-[12px]" />
              <Skeleton className="h-24 rounded-[12px]" />
            </div>
          </div>
        )}

        {!loading && error && (
          <div className="rounded-[16px] border border-[#172235]/10 bg-white p-10 text-center space-y-3">
            <h1 className="text-[20px] font-semibold text-[#172235]">Trust profile unavailable</h1>
            <p className="text-[14px] text-[#546174]">{error}</p>
            <div className="pt-2">
              <Link href="/" className="text-[13px] font-medium text-[#2456A2] hover:underline">
                Return to Chainmark
              </Link>
            </div>
          </div>
        )}

        {!loading && data && (
          <>
            <section className="rounded-[16px] border border-[#172235]/10 bg-white p-7 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-[#15604D]/12 px-2.5 py-0.5 text-[11px] font-medium text-[#15604D]">
                    <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.7} />
                    Chainmark Public Trust Profile
                  </div>
                  <h1 className="mt-3 text-[30px] font-semibold tracking-[-0.02em] text-[#172235]">
                    {data.organisation.name}
                  </h1>
                  <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[13px] text-[#546174]">
                    {data.organisation.primary_domain && (
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Globe className="h-3.5 w-3.5" />
                        {data.organisation.primary_domain}
                      </span>
                    )}
                    {data.organisation.category && (
                      <span className="inline-flex items-center gap-1">
                        <Building2 className="h-3.5 w-3.5" />
                        {data.organisation.category}
                      </span>
                    )}
                    {data.organisation.country && <span>{data.organisation.country}</span>}
                    {data.organisation.regions && <span>Hosting: {data.organisation.regions}</span>}
                  </div>
                </div>
                {data.organisation.trust_centre_url && (
                  <a
                    href={data.organisation.trust_centre_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[#172235]/12 bg-[#F1F4F8] px-3.5 text-[13px] font-medium text-[#172235] hover:bg-[#DFE8F6]"
                  >
                    Trust centre
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
              {data.organisation.description && (
                <p className="text-[14px] leading-[1.6] text-[#39475C]">{data.organisation.description}</p>
              )}
            </section>

            <section className="grid gap-4 sm:grid-cols-3">
              <div className="rounded-[12px] border border-[#172235]/10 bg-white p-5">
                <div className="text-[12px] text-[#546174]">Security profile coverage</div>
                <div className="mt-2 font-mono text-[26px] font-semibold text-[#2456A2]">
                  {data.summary.answered_controls} / {data.summary.total_controls}
                </div>
                <div className="mt-1 text-[12px] text-[#546174]">Framework controls answered</div>
              </div>
              <div className="rounded-[12px] border border-[#172235]/10 bg-white p-5">
                <div className="text-[12px] text-[#546174]">Website security (HTTPS) rating</div>
                <div className="mt-2 font-mono text-[26px] font-semibold text-[#15604D]">
                  {data.summary.latest_tls_grade || "Pending"}
                </div>
                <div className="mt-1 text-[12px] text-[#546174]">Live outside-in domain scan</div>
              </div>
              <div className="rounded-[12px] border border-[#172235]/10 bg-white p-5">
                <div className="text-[12px] text-[#546174]">Products listed</div>
                <div className="mt-2 font-mono text-[26px] font-semibold text-[#172235]">
                  {(data.products || []).length}
                </div>
                <div className="mt-1 text-[12px] text-[#546174]">Inherits company security baseline</div>
              </div>
            </section>

            {(data.summary.highlights || []).length > 0 && (
              <section className="rounded-[14px] border border-[#172235]/10 bg-white p-6 space-y-3">
                <div>
                  <h2 className="text-[16px] font-semibold text-[#172235]">Key security highlights</h2>
                  <p className="mt-0.5 text-[12.5px] text-[#546174]">
                    Showing core governance, certification, MFA, and encryption controls attested by this vendor. Sign in to view all {data.summary.total_controls} controls.
                  </p>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {data.summary.highlights.map((h: any) => (
                    <div key={h.code} className="flex items-center gap-2.5 rounded-[10px] border border-[#172235]/8 bg-[#F8F9FB] px-3.5 py-2.5 text-[13px]">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15604D]" strokeWidth={1.7} />
                      <span className="font-mono text-[12px] text-[#2456A2]">{h.code}</span>
                      <span className="text-[#172235]">{h.title}</span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {(data.products || []).length > 0 && (
              <section className="rounded-[14px] border border-[#172235]/10 bg-white p-6 space-y-3">
                <h2 className="text-[16px] font-semibold text-[#172235]">Products</h2>
                <div className="divide-y divide-[#172235]/8">
                  {data.products.map((p: any) => (
                    <div key={p.id} className="py-3 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[14px] font-medium text-[#172235]">{p.name}</span>
                        <span className="font-mono text-[12px] text-[#546174]">
                          {p.category}{p.hosting_regions?.length ? ` · ${p.hosting_regions.join(", ")}` : ""}
                        </span>
                      </div>
                      {p.description && <p className="mt-1 text-[13px] text-[#546174]">{p.description}</p>}
                    </div>
                  ))}
                </div>
              </section>
            )}

            <div className="rounded-[14px] border border-[#2456A2]/20 bg-[#EDF3FC] p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="text-[13px] text-[#172235]">
                Need full control answers, evidence certificates, and continuous monitoring for <strong>{data.organisation.name}</strong>?
              </div>
              <Link
                href="/login?mode=register"
                className="inline-flex h-9 items-center rounded-[8px] bg-[#172235] px-4 text-[13px] font-medium text-white hover:bg-[#304663]"
              >
                Request full access on Chainmark
              </Link>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
