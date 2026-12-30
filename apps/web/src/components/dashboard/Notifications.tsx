"use client";

import { useEffect, useRef, useState } from "react";
import { Bell } from "lucide-react";
import { apiFetch } from "@/lib/api";

export type Activity = {
  id: number;
  title: string;
  supplier: boolean;
  destination: string;
  connection_id?: string;
  task_id?: string;
  created_at: string;
  read_at: string | null;
};
type Inbox = { org: string; unread: number; items: Activity[]; digest: boolean };

export function Notifications({ org, email, navigate, refresh }: {
  org: string;
  email: boolean;
  navigate: (item: Activity) => void;
  refresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Inbox>();
  const [error, setError] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const latest = useRef<number | undefined>(undefined);
  const sequence = useRef(0);
  const onActivity = useRef(refresh);
  useEffect(() => { onActivity.current = refresh; }, [refresh]);

  async function load() {
    const request = ++sequence.current;
    try {
      const inbox = await apiFetch<Inbox>("/api/v1/notifications");
      if (request !== sequence.current) return;
      if (inbox.org !== org) { window.location.replace("/dashboard"); return; }
      const first = inbox.items[0]?.id ?? 0;
      if (latest.current !== undefined && first > latest.current) onActivity.current();
      latest.current = first;
      setData(inbox);
      setError(false);
    } catch {
      if (request === sequence.current) setError(true);
    }
  }

  useEffect(() => {
    const poll = () => { if (!document.hidden) void load(); };
    void load();
    const timer = window.setInterval(poll, 15000);
    window.addEventListener("focus", poll);
    window.addEventListener("online", poll);
    document.addEventListener("visibilitychange", poll);
    return () => {
      sequence.current++;
      clearInterval(timer);
      window.removeEventListener("focus", poll);
      window.removeEventListener("online", poll);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [org]);

  useEffect(() => {
    if (!open) return;
    function dismiss(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  async function update(change: object) {
    try {
      await apiFetch("/api/v1/notifications", { method: "POST", body: JSON.stringify(change) });
      await load();
    } catch { setError(true); }
  }

  return (
    <div ref={root} className="relative" onKeyDown={e => { if (e.key === "Escape") setOpen(false); }}>
      <button type="button" aria-label={"Notifications, " + (data?.unread ?? 0) + " unread"} aria-expanded={open}
        className="relative grid size-9 place-items-center rounded-lg text-[#172235] hover:bg-[#E1E9F7]"
        onClick={() => { if (!open) void load(); setOpen(!open); }}>
        <Bell size={18} />
        {!!data?.unread && <span className="absolute -right-1 -top-1 rounded-full bg-[#2456A2] px-1.5 text-[11px] text-white">{data.unread > 99 ? "99+" : data.unread}</span>}
      </button>
      {open && <section aria-label="Notifications" className="workspace-popover absolute right-0 top-full z-40 mt-2 w-[min(24rem,92vw)] rounded-xl border border-[#172235]/12 bg-[#FFFFFF] text-sm text-[#172235] shadow-xl">
        <div className="flex items-center justify-between p-4">
          <strong>Notifications</strong>
          {!!data?.unread && <button className="underline" onClick={() => update({ through: data.items[0].id })}>Mark all as read</button>}
        </div>
        {error && <p role="alert" className="px-4 pb-3">Couldn’t sync. <button className="underline" onClick={load}>Retry</button></p>}
        <div className="max-h-[55dvh] overflow-y-auto">
          {!error && !data?.items.length && <p className="px-4 pb-4">{data ? "No notifications yet" : "Loading…"}</p>}
          {data?.items.map(item => (
            <button key={item.id} className={"block w-full border-t border-[#172235]/10 px-4 py-3 text-left break-words hover:bg-[#E1E9F7] " + (item.read_at ? "" : "bg-[#F1F4F8] font-semibold")}
              onClick={() => { if (!item.read_at) void update({ id: item.id }); setOpen(false); navigate(item); }}>
              {!item.read_at && <span aria-label="Unread" className="mr-2 inline-block size-2 rounded-full bg-[#2456A2]" />}
              {item.title}
              <span className="mt-1 block text-xs font-normal text-[#546174]">{item.supplier ? "Vendor" : "Client"} · {new Date(item.created_at).toLocaleString()}</span>
            </button>
          ))}
        </div>
        {email && data && <label className="flex items-center gap-2 border-t border-[#172235]/10 p-4">
          <input type="checkbox" checked={data.digest} onChange={e => update({ digest: e.target.checked })} />
          Email me a daily summary of unread updates
        </label>}
      </section>}
    </div>
  );
}
