"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import { BTN_PRIMARY, BTN_QUIET, BTN_SECONDARY, CARD_CLS, LoadError } from "@/components/ui/Controls";
import { Skeleton } from "@/components/ui/Skeleton";
import { Card, GRID } from "../home/shared";
import { plural } from "../home/todo";
import { dayLabel, type Draft, errorText, type Message, MessageForm, Messages, NEW_DRAFT } from "./shared";

export type Group = {
  id: string;
  name: string;
  sector: string;
  description: string;
  member_count: number;
  is_member: boolean;
  last_post_at?: string | null;
};
type Post = Message & { author_name: string; org_name: string };

// The server sends this many posts and no more.
const LATEST = 30;

const members = (g: Group) => (g.member_count ? plural(g.member_count, "company", "companies") : "No companies yet");
const activity = (g: Group) => (g.last_post_at ? `Last post ${dayLabel(g.last_post_at)}` : "No posts yet");

export function IndustryGroups({
  groups,
  viewer,
  sharesReviews,
  reload,
  onMembership,
  onNotify,
}: {
  groups: Group[];
  viewer: boolean;
  /** Another company can read a review of this organisation. */
  sharesReviews: boolean;
  reload: () => Promise<void>;
  /** The organisation joined or left a group, which also decides who can ask it for reviews. */
  onMembership: () => Promise<void>;
  onNotify: (message: string) => void;
}) {
  const [openId, setOpenId] = useState("");
  const [joining, setJoining] = useState("");
  /** The group to leave, once that is confirmed. */
  const [leaving, setLeaving] = useState("");
  const [busy, setBusy] = useState(false);
  const [posts, setPosts] = useState<Record<string, Post[]>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  // One unfinished post per group, so looking at another group does not lose it.
  const [drafts, setDrafts] = useState<Record<string, Draft | undefined>>({});
  const feed = useRef<HTMLDivElement>(null);

  // The group with the newest post comes first and is the one that opens.
  const joined = groups.filter((g) => g.is_member).sort((a, b) => (b.last_post_at || "").localeCompare(a.last_post_at || ""));
  const others = groups.filter((g) => !g.is_member);
  const open = groups.find((g) => g.id === openId) || joined[0];
  const readable = open?.is_member ? open.id : "";

  async function loadPosts(id: string) {
    setFailed((now) => ({ ...now, [id]: "" }));
    try {
      const res = await apiFetch(`/api/v1/communities/${id}/posts`);
      setPosts((now) => ({ ...now, [id]: res.posts || [] }));
    } catch (e) {
      setFailed((now) => ({ ...now, [id]: errorText(e) }));
    }
  }
  useEffect(() => { if (readable) loadPosts(readable); }, [readable]);

  function show(id: string) {
    setOpenId(id);
    // On a small screen the posts are below the list of groups.
    requestAnimationFrame(() => {
      if ((feed.current?.getBoundingClientRect().top ?? 0) > window.innerHeight / 2) feed.current?.scrollIntoView({ block: "start" });
    });
  }

  async function join(g: Group) {
    setJoining(g.id);
    try {
      await apiFetch(`/api/v1/communities/${g.id}/join`, { method: "POST" });
      await onMembership();
      setOpenId(g.id);
      onNotify(`You joined ${g.name}`);
    } catch (e) {
      onNotify(errorText(e));
    } finally {
      setJoining("");
    }
  }

  async function leave(g: Group) {
    setBusy(true);
    try {
      await apiFetch(`/api/v1/communities/${g.id}/leave`, { method: "POST" });
      await onMembership();
      setLeaving("");
      // Another group may have been opened in the meantime.
      setOpenId((now) => (now === g.id ? "" : now));
      onNotify(`You left ${g.name}`);
    } catch (e) {
      onNotify(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <Card
        title="Choose a group that fits your company"
        hint={viewer ? "Your account can only view. Ask a colleague with edit rights to join a group." : "In a group you read warnings from other companies and write your own. You can join more than one."}
        size="full"
      >
        <ul>
          {groups.map((g) => (
            <li key={g.id} className="grid grid-cols-12 items-center gap-x-4 gap-y-2 border-t border-[#172235]/8 py-4 first:border-t-0">
              <div className="col-span-12 sm:col-span-7">
                <h3 className="text-[15px] font-medium tracking-normal! text-[#172235]">{g.name}</h3>
                <p className="mt-0.5 text-[13px] leading-[1.45] text-[#546174]">{g.description}</p>
              </div>
              <p className="col-span-7 text-[13px] leading-[1.45] text-[#39475C] sm:col-span-3">
                <span className="block">{members(g)}</span>
                <span className="block text-[#546174]">{activity(g)}</span>
              </p>
              {!viewer && (
                <div className="col-span-5 flex justify-end sm:col-span-2">
                  <button type="button" disabled={!!joining} aria-label={`Join ${g.name}`} onClick={() => join(g)} className={BTN_SECONDARY}>Join group</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </Card>
    );
  }

  const draft = drafts[open.id];
  const setDraft = (next?: Draft) => setDrafts((now) => ({ ...now, [open.id]: next }));
  const shown = posts[open.id];

  return (
    <div className={GRID}>
      <div role="navigation" aria-label="Industry groups" className={`${CARD_CLS} col-span-12 self-start p-3 lg:sticky lg:top-0 lg:col-span-4`}>
        {([["Your groups", joined], ["Groups you can join", others]] as const).map(([title, list]) => list.length > 0 && (
          <div key={title} className="mt-4 first:mt-0">
            <h2 className="px-3 pb-1 pt-2 text-[13px] font-normal tracking-normal! text-[#546174]">{title}</h2>
            <ul className="space-y-0.5">
              {list.map((g) => (
                <li key={g.id}>
                  <button
                    type="button"
                    aria-current={g.id === open.id ? "true" : undefined}
                    onClick={() => show(g.id)}
                    className={`flat w-full rounded-[8px] px-3 py-2 text-left transition-colors duration-150 ${g.id === open.id ? "bg-[#DFE8F6]" : "hover:bg-[#DFE8F6]"}`}
                  >
                    <span className="block text-[14px] font-medium leading-[1.4] text-[#172235]">{g.name}</span>
                    <span className="mt-0.5 block text-[13px] text-[#546174]">{g.is_member ? activity(g) : members(g)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div ref={feed} role="region" aria-label={open.name} className={`${CARD_CLS} col-span-12 scroll-mt-4 self-start p-4 sm:p-6 lg:col-span-8`}>
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
          <div className="min-w-0 max-w-[560px] flex-1 basis-[240px]">
            <h2 className="text-[18px] font-medium text-[#172235]">{open.name}</h2>
            <p className="mt-1 text-[13px] leading-[1.45] text-[#546174]">{open.description}</p>
            <p className="mt-1 text-[13px] text-[#546174]">{members(open)}</p>
          </div>
          {!viewer && open.is_member && !draft && leaving !== open.id && (
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setDraft(NEW_DRAFT)} className={BTN_PRIMARY}>Write a post</button>
              <button type="button" onClick={() => setLeaving(open.id)} className={BTN_QUIET}>Leave group</button>
            </div>
          )}
        </div>

        {leaving === open.id && open.is_member && (
          <div role="group" aria-label={`Leave ${open.name}`} className="mt-4 rounded-[10px] border border-[#172235]/12 p-4">
            <p className="text-[14px] font-medium text-[#172235]">Leave this group?</p>
            <p className="mt-1 max-w-[560px] text-[14px] leading-[1.5] text-[#39475C]">
              Everyone at your company stops seeing its posts. Posts your company wrote stay in the group.
              {sharesReviews && " Reviews you share stay shared until you stop sharing them."} You can join again at any time.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" autoFocus disabled={busy} onClick={() => leave(open)} className={BTN_PRIMARY}>Leave group</button>
              <button type="button" disabled={busy} onClick={() => setLeaving("")} className={BTN_SECONDARY}>Cancel</button>
            </div>
          </div>
        )}

        <div className="mt-4 border-t border-[#172235]/8 pt-4">
          {!open.is_member ? (
            <>
              <p className="max-w-[560px] text-[14px] leading-[1.5] text-[#39475C]">
                Join to read the posts and write your own. Your name and your company name show on every post you write.
              </p>
              {viewer ? (
                <p className="mt-3 text-[13px] text-[#546174]">Your account can only view. Ask a colleague with edit rights to join.</p>
              ) : (
                <button type="button" disabled={!!joining} onClick={() => join(open)} className={`mt-4 ${BTN_PRIMARY}`}>Join group</button>
              )}
            </>
          ) : (
            <>
              {draft && (
                <div className="mb-4 border-b border-[#172235]/8 pb-6">
                  <MessageForm
                    key={open.id}
                    draft={draft}
                    onChange={setDraft}
                    example="Fake payroll emails"
                    bodyLabel="What happened, and what should others do?"
                    readers="Every company in this group can read it. Your name and your company name show on it."
                    send="Post to group"
                    onCancel={() => setDraft()}
                    onSend={async () => {
                      await apiFetch(`/api/v1/communities/${open.id}/posts`, { method: "POST", body: JSON.stringify(draft) });
                      setOpenId(open.id);
                      setDraft();
                      onNotify(`Posted to ${open.name}`);
                      await Promise.all([loadPosts(open.id), reload()]);
                    }}
                  />
                </div>
              )}
              {failed[open.id] ? (
                <LoadError message={failed[open.id]} onRetry={() => loadPosts(open.id)} />
              ) : !shown ? (
                <div className="space-y-3"><Skeleton className="h-16 w-full" /><Skeleton className="h-16 w-full" /></div>
              ) : shown.length === 0 ? (
                <div className="py-4">
                  <p className="text-[14px] font-medium text-[#172235]">No posts yet</p>
                  <p className="mt-1 text-[14px] text-[#546174]">Be the first to share a warning, a question or a tip.</p>
                </div>
              ) : (
                <>
                  <Messages items={shown.map((p) => ({ ...p, from: `${p.author_name}, ${p.org_name}` }))} />
                  {shown.length === LATEST && <p className="mt-4 text-[13px] text-[#546174]">These are the {LATEST} newest posts</p>}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
