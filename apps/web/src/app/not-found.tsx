import Link from "next/link";
import { BrandMark } from "@/components/ui/BrandMark";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F8F9FB] px-6 text-center text-[#172235]">
      <div className="flex items-center gap-2.5 text-[16px] font-medium">
        <BrandMark size={22} />
        <span>Chainmark</span>
      </div>
      <i aria-hidden="true" className="etch lighthouse" /><p className="mt-8 font-mono text-[13px] text-[#2456A2]">404</p>
      <h1 className="mt-2 text-[28px] font-medium tracking-[-0.02em]">Page not found</h1>
      <p className="mt-3 max-w-[380px] text-[15px] leading-[1.6] text-[#39475C]">
        The workspace or link you requested does not exist or has been moved.
      </p>
      <div className="mt-8 flex gap-3">
        <Link href="/" className="inline-flex h-10 items-center rounded-[8px] bg-[#172235] px-5 text-[14px] font-medium text-white hover:bg-[#304663]">
          Home
        </Link>
        <Link href="/dashboard" className="inline-flex h-10 items-center rounded-[8px] border border-[#172235]/14 bg-[#F1F4F8] px-5 text-[14px] font-medium text-[#172235] hover:bg-[#DFE8F6]">
          Go to dashboard
        </Link>
      </div>
    </div>
  );
}
