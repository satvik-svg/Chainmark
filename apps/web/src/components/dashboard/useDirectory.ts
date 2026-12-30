"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";

export type Match = {
  Score: number;
  Coverage: number;
  Failed: number;
  Unknown: number;
  Required: number;
  Results: Record<string, string>;
};
export type Product = { id: string; name: string; category: string; description: string; mode?: string; regions: string[] };
export type Listing = {
  description: string;
  category: string;
  country: string;
  size_band: string;
  regions: string;
  visibility: string;
  updated_at: string;
  views: number;
  clients: number;
};
export type Vendor = {
  ID: string;
  Name: string;
  Industry: string;
  Domain: string;
  Details: Listing;
  Mode: string;
  Collection: string;
  Products: Product[];
};
export type Enquiry = {
  id: string;
  company: string;
  supplier_id: string;
  buyer_id: string;
  message: string;
  reply: string;
  kind: string;
  status: string;
  created_at: string;
};
export type DirectoryData = { listing?: Listing; enquiries: Enquiry[]; vendors?: Vendor[]; matches?: Record<string, Match> };

/**
 * Loads the directory and keeps it fresh. The last result stays available while
 * a new one loads, so saving something never blanks the page.
 */
export function useDirectory({
  orgId,
  workspace,
  policy = "",
  direct = "",
  activityTick,
}: {
  orgId: string;
  workspace: "buyer" | "supplier";
  policy?: string;
  direct?: string;
  activityTick: number;
}) {
  const key = [orgId, workspace, policy, direct].join("|");
  const [result, setResult] = useState<{ key: string; orgId: string; policy: string; data: DirectoryData }>();
  const [failure, setFailure] = useState<{ key: string; message: string }>();
  const wanted = useRef({ key, orgId, workspace, policy, direct });
  wanted.current = { key, orgId, workspace, policy, direct };
  const sent = useRef(0);
  const shown = useRef(0);

  const reload = useCallback(async () => {
    const request = wanted.current;
    const number = ++sent.current;
    // An answer to an earlier question must not replace the current one.
    const outdated = () => wanted.current.key !== request.key || number < shown.current;
    try {
      const data = await apiFetch<DirectoryData>(
        "/api/v1/directory?" + new URLSearchParams({ workspace: request.workspace, policy: request.policy, id: request.direct }),
      );
      if (outdated()) return;
      shown.current = number;
      setResult({ key: request.key, orgId: request.orgId, policy: request.policy, data });
      setFailure(undefined);
    } catch (e: any) {
      if (!outdated()) setFailure({ key: request.key, message: e?.message || "Vendors could not be loaded" });
    }
  }, []);

  useEffect(() => { reload(); }, [key, reload]);
  useEffect(() => { if (activityTick > 0) reload(); }, [activityTick, reload]);
  useEffect(() => {
    const poll = () => { if (!document.hidden) reload(); };
    const timer = window.setInterval(poll, 30000);
    window.addEventListener("focus", poll);
    window.addEventListener("online", poll);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", poll);
      window.removeEventListener("online", poll);
    };
  }, [reload]);

  const current = result?.key === key;
  return {
    data: result?.orgId === orgId ? result.data : undefined,
    /** The policy the shown matches were worked out with. */
    shownPolicy: result?.policy ?? policy,
    /** The shown data belongs to the previous choice while the new one loads. */
    updating: !current,
    /** A failed background refresh is not an error while current data is on screen. */
    error: !current && failure?.key === key ? failure.message : "",
    reload,
  };
}
