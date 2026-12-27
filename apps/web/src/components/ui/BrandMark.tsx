import { statusDotColor, formatLabel } from "@/lib/api";

// Chainmark Plimsoll verification emblem — flat geometric mark, zero gradients
export function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M16 5C9.92487 5 5 9.92487 5 16C5 22.0751 9.92487 27 16 27C20.2 27 23.85 24.64 25.7 21.18"
        stroke="#F1F3F7"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path
        d="M27 16C27 9.92487 22.0751 5 16 5"
        stroke="#2DD4BF"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <line x1="9.5" y1="16" x2="22.5" y2="16" stroke="#F1F3F7" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="22.5" cy="16" r="2.4" fill="#2DD4BF" />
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
      className={`inline-flex items-center gap-2 whitespace-nowrap text-[#B2BAC9] ${
        mono ? "font-mono text-[12px]" : "text-[13px]"
      }`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotColor(status)}`} />
      <span>{label ?? formatLabel(status)}</span>
    </span>
  );
}
