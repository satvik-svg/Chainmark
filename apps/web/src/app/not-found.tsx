import Link from "next/link";
import { BrandMark } from "@/components/ui/BrandMark";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#0B0D12] px-6 text-center text-[#F1F3F7]">
      <div className="flex items-center gap-2.5 text-[16px] font-medium">
        <BrandMark size={22} />
        <span>Chainmark</span>
      </div>
      <p className="mt-8 font-mono text-[13px] text-[#2DD4BF]">404</p>
      <h1 className="mt-2 text-[28px] font-medium tracking-[-0.02em]">Page not found</h1>
      <p className="mt-3 max-w-[380px] text-[15px] leading-[1.6] text-[#B2BAC9]">
        The workspace or link you requested does not exist or has been moved.
      </p>
      <div className="mt-8 flex gap-3">
        <Link href="/" className="inline-flex h-10 items-center rounded-[8px] bg-[#F1F3F7] px-5 text-[14px] font-medium text-[#0B0D12] hover:bg-white">
          Home
        </Link>
        <Link href="/dashboard" className="inline-flex h-10 items-center rounded-[8px] border border-[#F1F3F7]/14 bg-[#151922] px-5 text-[14px] font-medium text-[#F1F3F7] hover:bg-[#1C212E]">
          Open console
        </Link>
      </div>
    </div>
  );
}
