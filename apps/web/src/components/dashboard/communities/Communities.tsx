"use client";

import { useEffect, useRef, useState } from "react";
import { ClipboardCheck, Users } from "lucide-react";
import { PageHeader, SectionTabs } from "@/components/ui/Controls";
import { type Group, IndustryGroups } from "./IndustryGroups";
import { Section, useLoad } from "./shared";
import { needsAnswer, type ReviewSharing, SharedReviews } from "./SharedReviews";

type SectionKey = "groups" | "reviews";

export function Communities({
  role,
  supplier,
  activityTick,
  targetTab,
  onChanged,
  onNotify,
}: {
  role: string;
  supplier: boolean;
  activityTick: number;
  targetTab?: { tab: string; nonce: number } | null;
  /** The menu, its counts or the list of organisations are out of date. */
  onChanged: () => void;
  onNotify: (message: string) => void;
}) {
  const viewer = role === "viewer";
  const [section, setSection] = useState<SectionKey>("groups");
  const tabs = useRef<HTMLDivElement>(null);
  const groups = useLoad<{ communities: Group[] }>("/api/v1/communities");
  const reviews = useLoad<ReviewSharing>("/api/v1/review-sharing/grants", activityTick);

  useEffect(() => {
    if (targetTab?.tab === "reviews") setSection("reviews");
  }, [targetTab?.nonce]);

  const grants = reviews.data?.grants || [];
  const items = [
    { key: "groups" as const, label: "Industry groups", about: "Warnings from companies like yours", icon: Users },
    // Buyers review vendors, so a vendor has none to share or to ask for.
    ...(supplier && !grants.length ? [] : [{ key: "reviews" as const, label: "Shared reviews", about: "How others rated your vendors", icon: ClipboardCheck, count: grants.filter(needsAnswer).length }]),
  ];

  async function membershipChanged() {
    await Promise.all([groups.reload(), reviews.reload()]);
    onChanged();
  }

  function show(next: SectionKey) {
    setSection(next);
    // From far down a list, the next section would otherwise open below its start.
    if ((tabs.current?.getBoundingClientRect().top ?? 0) < 0) tabs.current?.scrollIntoView({ block: "start" });
  }

  // Every section stays in the page, so half-written text is still there after a look at another one.
  return (
    <div className="space-y-6">
      <PageHeader title="Communities" description="Read security warnings from other companies in your industry, and share your own." />
      {items.length > 1 && <SectionTabs ref={tabs} label="Communities" items={items} value={section} onChange={show} />}
      <div hidden={section !== "groups"}>
        <Section from={groups}>
          {(d) => (
            <IndustryGroups
              groups={d.communities}
              viewer={viewer}
              sharesReviews={grants.some((g) => g.is_owner && g.status === "approved")}
              reload={groups.reload}
              onMembership={membershipChanged}
              onNotify={onNotify}
            />
          )}
        </Section>
      </div>
      <div hidden={section !== "reviews"}>
        <Section from={reviews}>
          {(d) => (
            <SharedReviews
              data={d}
              viewer={viewer}
              inGroup={!groups.data || groups.data.communities.some((g) => g.is_member)}
              reload={reviews.reload}
              onChanged={onChanged}
              onChooseGroup={() => show("groups")}
              onNotify={onNotify}
            />
          )}
        </Section>
      </div>
    </div>
  );
}
