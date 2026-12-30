"use client";

import { useEffect, useRef, useState } from "react";
import { Building2, ClipboardCheck, Users } from "lucide-react";
import { PageHeader, SectionTabs } from "@/components/ui/Controls";
import { type Group, IndustryGroups } from "./IndustryGroups";
import { type Grant, needsAnswer, ReviewRequests } from "./ReviewRequests";
import { Section, useLoad } from "./shared";
import { type CompanyGroup, Subsidiaries } from "./Subsidiaries";

type SectionKey = "groups" | "requests" | "subsidiaries";

export function Communities({
  role,
  supplier,
  targetTab,
  onOrgsChanged,
  onNotify,
}: {
  role: string;
  supplier: boolean;
  targetTab?: { tab: string; nonce: number } | null;
  onOrgsChanged: () => void;
  onNotify: (message: string) => void;
}) {
  const viewer = role === "viewer";
  const [section, setSection] = useState<SectionKey>("groups");
  const tabs = useRef<HTMLDivElement>(null);
  const groups = useLoad<{ communities: Group[] }>("/api/v1/communities");
  const requests = useLoad<{ grants: Grant[] }>("/api/v1/review-sharing/grants");
  const company = useLoad<CompanyGroup>("/api/v1/federated/overview");

  useEffect(() => {
    if (targetTab?.tab === "subsidiaries") setSection("subsidiaries");
  }, [targetTab?.nonce]);

  const grants = requests.data?.grants || [];
  const items = [
    { key: "groups" as const, label: "Industry groups", about: "Warnings from companies like yours", icon: Users },
    // Reviews are written by buyers, so a vendor has none to share.
    ...(supplier && !grants.length ? [] : [{ key: "requests" as const, label: "Review requests", about: "Who asked for your vendor reviews", icon: ClipboardCheck, count: grants.filter(needsAnswer).length }]),
    { key: "subsidiaries" as const, label: "Subsidiaries", about: "Companies your company owns", icon: Building2 },
  ];

  function show(next: SectionKey) {
    setSection(next);
    // From far down a list, the next section would otherwise open below its start.
    if ((tabs.current?.getBoundingClientRect().top ?? 0) < 0) tabs.current?.scrollIntoView({ block: "start" });
  }

  // Every section stays in the page, so half-written text is still there after a look at another one.
  return (
    <div className="space-y-6">
      <PageHeader title="Communities" description="Read security warnings from other companies in your industry, and share your own." />
      <SectionTabs ref={tabs} label="Communities" items={items} value={section} onChange={show} />
      <div hidden={section !== "groups"}>
        <Section from={groups}>{(d) => <IndustryGroups groups={d.communities} viewer={viewer} reload={groups.reload} onNotify={onNotify} />}</Section>
      </div>
      <div hidden={section !== "requests"}>
        <Section from={requests}>{(d) => <ReviewRequests grants={d.grants} viewer={viewer} reload={requests.reload} onNotify={onNotify} />}</Section>
      </div>
      <div hidden={section !== "subsidiaries"}>
        <Section from={company}>
          {(d) => <Subsidiaries group={d} admin={role === "owner" || role === "admin"} reload={company.reload} onOrgsChanged={onOrgsChanged} onNotify={onNotify} />}
        </Section>
      </div>
    </div>
  );
}
