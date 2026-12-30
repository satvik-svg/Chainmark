"use client";

import { Bookmark } from "lucide-react";
import { BTN_QUIET } from "@/components/ui/Controls";
import type { Vendor } from "../useDirectory";
import { DEFAULT_FOLDER, Empty, LinkButton, MAX_COMPARE, plural, type RowActions, VendorList } from "./shared";

/** Saved vendors, folder by folder. */
export function Shortlist({
  vendors,
  orgName,
  onFind,
  onCompareAll,
  ...actions
}: RowActions & { vendors: Vendor[]; orgName: string; onFind: () => void; onCompareAll: (ids: string[]) => void }) {
  const saved = vendors.filter((v) => v.Collection);
  if (!saved.length) {
    return (
      <Empty
        title="Nothing saved yet"
        text={<>Press the bookmark <Bookmark aria-hidden="true" className="inline h-4 w-4 align-[-3px] text-[#2456A2]" strokeWidth={1.5} /> next to a vendor to keep it here. Only people at {orgName} see this list.</>}
      >
        <LinkButton onClick={onFind}>Find vendors</LinkButton>
      </Empty>
    );
  }
  const folders = [...new Set(saved.map((v) => v.Collection))].sort((a, b) =>
    Number(b === DEFAULT_FOLDER) - Number(a === DEFAULT_FOLDER) || a.localeCompare(b),
  );
  return (
    <VendorList
      groups={folders.map((folder) => {
        const items = saved
          .filter((v) => v.Collection === folder)
          .sort((a, b) => (actions.matchOf(b)?.Score ?? -1) - (actions.matchOf(a)?.Score ?? -1) || a.Name.localeCompare(b.Name));
        return {
          title: folder,
          note: plural(items.length, "vendor"),
          items,
          action: items.length > 1 && items.length <= MAX_COMPARE && (
            <button type="button" onClick={() => onCompareAll(items.map((v) => v.ID))} className={BTN_QUIET}>Compare these {items.length}</button>
          ),
        };
      })}
      {...actions}
    />
  );
}
