"use client";

import { useState } from "react";

export function InfoTip({
  text,
  align = "center",
}: {
  text: string;
  align?: "center" | "left" | "right";
}) {
  const [open, setOpen] = useState(false);

  const posCls =
    align === "left"
      ? "left-0"
      : align === "right"
      ? "right-0"
      : "left-1/2 -translate-x-1/2";

  const arrowPosCls =
    align === "left"
      ? "left-2"
      : align === "right"
      ? "right-2"
      : "left-1/2 -translate-x-1/2";

  return (
    <span
      className="relative inline-flex items-center align-middle"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      {/* Not a <button>: inside a <label> that would become the labelled control
          instead of the field next to it. */}
      <span
        role="button"
        tabIndex={0}
        aria-label={text}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
        className="cm-infotip-btn inline-flex h-[17px] w-[17px] shrink-0 cursor-pointer items-center justify-center rounded-full border border-[#172235]/20 bg-transparent font-serif text-[11px] font-semibold leading-none text-[#546174] transition-colors duration-150 hover:border-[#2456A2] hover:bg-[#2456A2]/10 hover:text-[#2456A2] focus-visible:outline-none"
      >
        i
      </span>
      <span
        role="tooltip"
        className={`cm-infotip-pop pointer-events-none absolute bottom-[calc(100%+8px)] z-50 w-max max-w-[min(240px,calc(100vw-32px))] rounded-[9px] px-3 py-2 text-left font-sans text-[12px] font-normal leading-[1.45] shadow-[0_10px_28px_rgba(11,16,27,0.28)] transition-all duration-150 ease-out ${posCls} ${
          open ? "translate-y-0 scale-100 opacity-100" : "translate-y-1 scale-[0.97] opacity-0"
        }`}
      >
        {text}
        <span
          aria-hidden="true"
          className={`cm-infotip-arrow absolute top-full -mt-[4px] h-2 w-2 rotate-45 ${arrowPosCls}`}
        />
      </span>
    </span>
  );
}
