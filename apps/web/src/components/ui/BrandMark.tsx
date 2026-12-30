import { statusDotColor, formatLabel } from "@/lib/api";

// Interlocking supplier links
export function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className="brand-mark shrink-0"
    >
      <g strokeWidth="4.5" strokeLinecap="round">
        <path stroke="#154fc1" d="M17 9 14 6A7 7 0 0 0 4 16l5 5a7 7 0 0 0 10-1"/>
        <path stroke="#172235" d="m15 23 3 3a7 7 0 0 0 10-10l-5-5a7 7 0 0 0-10 1"/>
      </g>
    </svg>
  );
}

export function StatusIndicator({
  status,
  label,
  mono = false,
}: {
  status?: string | null;
  label?: string;
  mono?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center gap-2 whitespace-nowrap text-[#39475C] ${
        mono ? "font-mono text-[12px]" : "text-[13px]"
      }`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotColor(status)}`} />
      <span>{label ?? formatLabel(status)}</span>
    </span>
  );
}
