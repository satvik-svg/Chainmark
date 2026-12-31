"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Minus, Plus } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { confirmLeaveIfDirty, useUnsavedChanges } from "@/lib/unsaved";
import { BTN_PRIMARY, BTN_QUIET, BTN_SECONDARY, CARD_CLS, Field, INPUT_CLS, LoadError, PageHeader, SearchInput, Segmented } from "@/components/ui/Controls";
import { InfoTip } from "@/components/ui/InfoTip";
import { TableRowsSkeleton } from "@/components/ui/Skeleton";

type Control = {
  id: string;
  code: string;
  title: string;
  question_text: string;
  domain_code: string;
  domain_name: string;
  framework_mappings: string[] | null;
};
type Rule = { control_id: string; is_required: boolean; threshold: Record<string, any> | null; severity: string };
type Policy = {
  id: string;
  name: string;
  description: string;
  is_default: boolean;
  vendor_count: number;
  rules: Rule[];
};
type Area = { code: string; name: string; controls: Control[] };

const PATCH_CONTROL = "D.3";
const RECOVERY_CONTROL = "H.2";
const DEFAULT_PATCH_DAYS = 7;
const DEFAULT_RECOVERY_HOURS = 12;

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** Every word must appear; "iso 27001" also finds "ISO27001". */
function matchesText(text: string, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = text.toLowerCase();
  return words.every((w) => haystack.includes(w)) || (squash(query) !== "" && squash(text).includes(squash(query)));
}

function controlText(c: Control): string {
  return [c.code, c.title, c.question_text, c.domain_name, ...(c.framework_mappings || [])].join(" ");
}

function groupByArea(controls: Control[]): Area[] {
  const areas = new Map<string, Area>();
  for (const c of controls) {
    const area = areas.get(c.domain_code) || { code: c.domain_code, name: c.domain_name, controls: [] };
    area.controls.push(c);
    areas.set(c.domain_code, area);
  }
  return [...areas.values()];
}

/** A control without a rule counts as required, the same as in scoring. */
function requiredIds(policy: Policy, controls: Control[]): Set<string> {
  const optional = new Set(policy.rules.filter((r) => !r.is_required).map((r) => r.control_id));
  return new Set(controls.filter((c) => !optional.has(c.id)).map((c) => c.id));
}

export function PoliciesModule({ viewer = false, onNotify }: { viewer?: boolean; onNotify: (m: string) => void }) {
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [controls, setControls] = useState<Control[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [builder, setBuilder] = useState<{ template: Policy | null } | null>(null);

  async function load() {
    try {
      const [pRes, fRes] = await Promise.all([apiFetch("/api/v1/policies"), apiFetch("/api/v1/framework/active")]);
      setPolicies(pRes.policies || []);
      setControls(fRes.controls || []);
      setError("");
    } catch (e: any) {
      setError(e?.message || "Policies could not be loaded");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { load(); }, []);

  if (builder) {
    return (
      <PolicyBuilder
        controls={controls}
        template={builder.template}
        onNotify={onNotify}
        onClose={() => setBuilder(null)}
        onCreated={async () => {
          setBuilder(null);
          setQuery("");
          await load();
        }}
      />
    );
  }

  const shown = policies.filter((p) => matchesText(`${p.name} ${p.description}`, query));

  function buildStandardTemplate(key: "iso27001" | "soc2" | "nist"): Policy {
    const specs = {
      iso27001: {
        name: "ISO 27001 Baseline",
        description: "Pre-filled baseline aligned to ISO/IEC 27001 controls, annual audits, MFA, and 14-day critical patching.",
        domains: new Set(["A", "B", "C", "D", "E", "F", "G", "H", "I"]),
        patchDays: 14,
        recoveryHours: 24,
      },
      soc2: {
        name: "SOC 2 Type II Ready",
        description: "Trust Services Criteria baseline focusing on governance, identity, software security, and availability.",
        domains: new Set(["A", "B", "C", "D", "E", "F", "H", "I", "J"]),
        patchDays: 30,
        recoveryHours: 24,
      },
      nist: {
        name: "NIST CSF Essential",
        description: "Core cyber hygiene policy covering MFA, encryption, patching, backups, and incident response.",
        domains: new Set(["A", "D", "E", "F", "H"]),
        patchDays: 30,
        recoveryHours: 48,
      },
    }[key];
    const rules = controls
      .filter((c) => specs.domains.has(String(c.code || "").split(".")[0]))
      .map((c) => ({
        control_id: c.id,
        is_required: true,
        severity: "high",
        threshold:
          c.code === PATCH_CONTROL
            ? { max_value: specs.patchDays }
            : c.code === RECOVERY_CONTROL
            ? { max_value: specs.recoveryHours }
            : null,
      }));
    return {
      id: `tpl-${key}`,
      name: specs.name,
      description: specs.description,
      is_default: false,
      vendor_count: 0,
      rules,
    };
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Client policies"
        description="A policy is the list of security controls a vendor must pass. Use a strict one for critical vendors and a lighter one for the rest."
      >
        {!viewer && (
          <button type="button" disabled={!controls.length} onClick={() => setBuilder({ template: null })} className={BTN_PRIMARY}>
            <Plus className="h-4 w-4" strokeWidth={1.5} />
            New policy
          </button>
        )}
      </PageHeader>

      {error && <LoadError message={error} onRetry={load} />}
      {loading && <TableRowsSkeleton rows={4} cols={3} />}

      {!loading && !error && (
        <>
          {!viewer && controls.length > 0 && (
            <div className={`${CARD_CLS} p-4`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[13px] font-semibold text-[#172235]">Ready-made templates</div>
                  <p className="text-[12px] text-[#546174]">Start from a standard framework baseline and customise any rule.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ["iso27001", "ISO 27001 Baseline"],
                      ["soc2", "SOC 2 Type II Ready"],
                      ["nist", "NIST CSF Essential"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setBuilder({ template: buildStandardTemplate(key) })}
                      className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[#172235]/12 bg-[#FFFFFF] px-3 text-[12px] font-medium text-[#172235] transition-colors hover:border-[#2456A2]/40 hover:bg-[#DFE8F6]"
                    >
                      <Plus className="h-3.5 w-3.5 text-[#2456A2]" strokeWidth={1.6} />
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13px] text-[#546174]">
              {query ? `${shown.length} of ${policies.length} policies` : policies.length === 1 ? "1 policy" : `${policies.length} policies`}
            </p>
            <SearchInput label="Search policies" value={query} onChange={setQuery} className="w-full sm:w-[320px]" />
          </div>

          <div className={`${CARD_CLS} overflow-hidden`}>
            <div aria-hidden="true" className="hidden grid-cols-[minmax(0,1fr)_180px_120px_150px] gap-4 border-b border-[#172235]/8 py-3 pl-[52px] pr-5 text-[12px] text-[#546174] md:grid">
              <span>Policy</span>
              <span>Required controls</span>
              <span>Used by</span>
              <span />
            </div>
            {shown.length === 0 && (
              <div className="px-5 py-10 text-center text-[13px] text-[#546174]">
                <p>No policy matches “{query}”</p>
                <button type="button" onClick={() => setQuery("")} className={`mt-2 ${BTN_QUIET}`}>Clear search</button>
              </div>
            )}
            <ul className="divide-y divide-[#172235]/6">
              {shown.map((p) => (
                <PolicyRow
                  key={p.id}
                  policy={p}
                  controls={controls}
                  open={openId === p.id}
                  onToggle={() => setOpenId(openId === p.id ? null : p.id)}
                  onUseAsTemplate={viewer ? undefined : () => setBuilder({ template: p })}
                />
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}

function PolicyRow({
  policy,
  controls,
  open,
  onToggle,
  onUseAsTemplate,
}: {
  policy: Policy;
  controls: Control[];
  open: boolean;
  onToggle: () => void;
  onUseAsTemplate?: () => void;
}) {
  const panelId = useId();
  const required = useMemo(() => requiredIds(policy, controls), [policy, controls]);
  const limit = (code: string) => {
    const control = controls.find((c) => c.code === code);
    return policy.rules.find((r) => r.control_id === control?.id)?.threshold?.max_value;
  };
  const patchDays = limit(PATCH_CONTROL);
  const recoveryHours = limit(RECOVERY_CONTROL);

  return (
    <li>
      <div className="grid items-center gap-x-4 gap-y-2 px-5 py-4 md:grid-cols-[minmax(0,1fr)_180px_120px_150px]">
        <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={panelId} className="flat flex min-w-0 items-start gap-4 text-left">
          <ChevronDown aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 text-[#546174] transition-transform duration-150 ${open ? "" : "-rotate-90"}`} strokeWidth={1.5} />
          <span className="min-w-0">
            <span className="flex flex-wrap items-baseline gap-x-2 text-[15px] font-medium text-[#172235]">
              {policy.name}
              {policy.is_default && <span className="text-[12px] font-normal text-[#2456A2]">Default</span>}
            </span>
            {policy.description && <span className="mt-0.5 block text-[13px] text-[#546174]">{policy.description}</span>}
          </span>
        </button>
        <span className="pl-8 text-[13px] tabular-nums text-[#39475C] md:pl-0">
          {required.size === controls.length ? `All ${controls.length}` : `${required.size} of ${controls.length}`}
          <span className="md:hidden"> controls required</span>
        </span>
        <span className="pl-8 text-[13px] tabular-nums text-[#39475C] md:pl-0">
          {policy.vendor_count === 1 ? "1 vendor" : `${policy.vendor_count} vendors`}
        </span>
        <span className="pl-6 md:pl-0 md:text-right">
          {onUseAsTemplate && (
            <button type="button" onClick={onUseAsTemplate} className={BTN_QUIET}>
              Copy and edit
            </button>
          )}
        </span>
      </div>

      {open && (
        <div id={panelId} className="border-t border-[#172235]/6 py-5 pl-[52px] pr-5">
          <div className="mb-5 flex flex-wrap gap-x-6 gap-y-1.5 text-[13px] text-[#546174]">
            <span className="flex items-center gap-2"><Check aria-hidden="true" className="h-4 w-4 text-[#15604D]" strokeWidth={1.5} />Required</span>
            <span className="flex items-center gap-2"><Minus aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />Not required</span>
            {patchDays !== undefined && <span>Critical patches within {patchDays} days</span>}
            {recoveryHours !== undefined && <span>Service back within {recoveryHours} hours</span>}
          </div>
          <div className="gap-8 md:columns-2 xl:columns-3">
            {groupByArea(controls).map((area) => (
              <div key={area.code} className="mb-5 break-inside-avoid">
                <h3 className="text-[13px] font-medium tracking-normal! text-[#172235]">{area.name}</h3>
                <ul className="mt-1.5 space-y-1.5">
                  {area.controls.map((c) => {
                    const on = required.has(c.id);
                    const Icon = on ? Check : Minus;
                    return (
                      <li key={c.id} className={`flex gap-2 text-[13px] leading-[1.45] ${on ? "text-[#39475C]" : "text-[#546174]"}`}>
                        <Icon aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 ${on ? "text-[#15604D]" : "text-[#546174]"}`} strokeWidth={1.5} />
                        <span>
                          {c.title}
                          {!on && <span className="sr-only"> (not required)</span>}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}
    </li>
  );
}

function PolicyBuilder({
  controls,
  template,
  onNotify,
  onClose,
  onCreated,
}: {
  controls: Control[];
  template: Policy | null;
  onNotify: (m: string) => void;
  onClose: () => void;
  onCreated: () => Promise<void>;
}) {
  const templateRules = useMemo(() => new Map((template?.rules || []).map((r) => [r.control_id, r])), [template]);
  const templateLimit = (code: string, fallback: number) => {
    const control = controls.find((c) => c.code === code);
    return Number((control && templateRules.get(control.id)?.threshold?.max_value) ?? fallback);
  };
  const [name, setName] = useState(template ? `${template.name} (copy)` : "");
  const [description, setDescription] = useState(template?.description || "");
  const [patchDays, setPatchDays] = useState(() => templateLimit(PATCH_CONTROL, DEFAULT_PATCH_DAYS));
  const [recoveryHours, setRecoveryHours] = useState(() => templateLimit(RECOVERY_CONTROL, DEFAULT_RECOVERY_HOURS));
  const [required, setRequired] = useState<Set<string>>(() => (template ? requiredIds(template, controls) : new Set(controls.map((c) => c.id))));
  const [saving, setSaving] = useState(false);
  const initialName = template ? `${template.name} (copy)` : "";
  const initialDesc = template?.description || "";
  const isDirty = !saving && (name !== initialName || description !== initialDesc || Boolean(name.trim()));
  useUnsavedChanges(isDirty, "You have unsaved policy changes. Leave without creating this policy?");

  async function createPolicy(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || required.size === 0) return;
    if ([patchDays, recoveryHours].some((n) => !(n >= 1 && n <= 3650))) {
      onNotify("Limits must be between 1 and 3650");
      return;
    }
    setSaving(true);
    try {
      const rules = controls.map((c) => {
        const source = templateRules.get(c.id);
        const threshold: Record<string, any> = { ...source?.threshold };
        if (c.code === PATCH_CONTROL) threshold.max_value = patchDays;
        if (c.code === RECOVERY_CONTROL) threshold.max_value = recoveryHours;
        return {
          control_id: c.id,
          is_required: required.has(c.id),
          threshold,
          severity: source?.severity || (c.code.startsWith("F") || c.code === "D.1" ? "critical" : "medium"),
        };
      });
      await apiFetch("/api/v1/policies", { method: "POST", body: JSON.stringify({ name, description, rules }) });
      onNotify("Policy created");
      await onCreated();
    } catch (err: any) {
      onNotify(err.message || "Failed to create policy");
      setSaving(false);
    }
  }

  return (
    <form onSubmit={createPolicy} className="space-y-6">
      <PageHeader
        title="New policy"
        description={template ? `Copied from ${template.name}. Change what you need, then create it.` : "Name it, set the limits, then choose which controls a vendor must pass."}
      />

      <div className={`${CARD_CLS} grid gap-x-5 gap-y-4 p-6 md:grid-cols-2`}>
        <Field label="Policy name">
          <input autoFocus required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="Tier 1 banking" className={INPUT_CLS} />
        </Field>
        <Field label="Description (optional)">
          <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Which vendors is this for?" className={INPUT_CLS} />
        </Field>
        <Field label="Critical patches installed within" hint="Limit for control D.3">
          <span className="flex items-center gap-2 font-normal text-[#39475C]">
            <input type="number" min={1} max={3650} value={patchDays} onChange={(e) => setPatchDays(Number(e.target.value))} className={`w-24 tabular-nums ${INPUT_CLS}`} />
            days
            <InfoTip align="left" text="Maximum days allowed for a vendor to fix critical security flaws (lower = stricter, e.g. 7 days)." />
          </span>
        </Field>
        <Field label="Service back online after an outage within" hint="Limit for control H.2">
          <span className="flex items-center gap-2 font-normal text-[#39475C]">
            <input type="number" min={1} max={3650} value={recoveryHours} onChange={(e) => setRecoveryHours(Number(e.target.value))} className={`w-24 tabular-nums ${INPUT_CLS}`} />
            hours
            <InfoTip align="right" text="Recovery Time Objective (RTO): maximum hours a vendor can be offline before restoring service." />
          </span>
        </Field>
      </div>

      <ControlPicker controls={controls} required={required} onChange={setRequired} />

      <div className="sticky bottom-4 z-10 rounded-[14px] border border-[#172235]/12 bg-[#FFFFFF] px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p aria-live="polite" className="text-[14px] tabular-nums text-[#39475C]">
            <strong className="font-semibold text-[#172235]">{required.size}</strong> of {controls.length} controls required
            {required.size === 0 && ". Choose at least one"}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                if (!confirmLeaveIfDirty()) return;
                onClose();
              }}
              className={BTN_SECONDARY}
            >
              Cancel
            </button>
            <button type="submit" disabled={saving || !name.trim() || required.size === 0} className={BTN_PRIMARY}>
              {saving ? "Creating…" : "Create policy"}
            </button>
          </div>
        </div>
      </div>
    </form>
  );
}

type Shown = "all" | "required" | "optional";

function ControlPicker({ controls, required, onChange }: { controls: Control[]; required: Set<string>; onChange: (next: Set<string>) => void }) {
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState<Shown>("all");
  const [openAreas, setOpenAreas] = useState<Set<string>>(new Set());

  const areas = useMemo(() => groupByArea(controls), [controls]);
  const filtering = query.trim() !== "" || shown !== "all";
  const visibleAreas = areas
    .map((a) => ({
      ...a,
      controls: a.controls.filter((c) => (shown === "all" || required.has(c.id) === (shown === "required")) && matchesText(controlText(c), query)),
    }))
    .filter((a) => a.controls.length > 0);
  const visible = visibleAreas.flatMap((a) => a.controls);
  const allOpen = areas.every((a) => openAreas.has(a.code));

  function setMany(items: Control[], on: boolean) {
    const next = new Set(required);
    for (const c of items) {
      if (on) next.add(c.id);
      else next.delete(c.id);
    }
    onChange(next);
  }

  function toggleArea(code: string) {
    const next = new Set(openAreas);
    if (!next.delete(code)) next.add(code);
    setOpenAreas(next);
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-[20px] font-medium text-[#172235]">Required controls</h2>
        <p className="mt-0.5 text-[13px] text-[#546174]">Tick a topic to require everything in it, or open it to choose one by one.</p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput label="Search by name, code or standard" value={query} onChange={setQuery} className="w-full sm:min-w-[240px] sm:flex-1" />
        <Segmented<Shown>
          label="Show controls"
          value={shown}
          onChange={setShown}
          options={[
            { value: "all", label: `All ${controls.length}` },
            { value: "required", label: `Required ${required.size}` },
            { value: "optional", label: `Not required ${controls.length - required.size}` },
          ]}
        />
      </div>

      <div className={`${CARD_CLS} overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-[#172235]/8 py-2 pl-5 pr-3">
          <span aria-live="polite" className="text-[13px] text-[#546174]">
            {filtering ? (visible.length === 1 ? "1 control shown" : `${visible.length} controls shown`) : `${areas.length} topics`}
          </span>
          <span className="flex flex-wrap">
            <button type="button" disabled={!visible.some((c) => !required.has(c.id))} onClick={() => setMany(visible, true)} className={BTN_QUIET}>
              {filtering ? "Require all shown" : "Require all"}
            </button>
            <button type="button" disabled={!visible.some((c) => required.has(c.id))} onClick={() => setMany(visible, false)} className={BTN_QUIET}>
              {filtering ? "Clear all shown" : "Clear all"}
            </button>
            {!filtering && (
              <button type="button" onClick={() => setOpenAreas(allOpen ? new Set() : new Set(areas.map((a) => a.code)))} className={BTN_QUIET}>
                {allOpen ? "Close all topics" : "Open all topics"}
              </button>
            )}
          </span>
        </div>

        {visible.length === 0 && (
          <p className="px-5 py-10 text-center text-[13px] text-[#546174]">
            {query.trim() ? `No control matches “${query.trim()}”` : shown === "required" ? "No control is required yet" : "Every control is required"}
          </p>
        )}

        <ul className="divide-y divide-[#172235]/6">
          {visibleAreas.map((area) => (
            <AreaGroup
              key={area.code}
              area={area}
              required={required}
              open={filtering || openAreas.has(area.code)}
              onToggleOpen={filtering ? undefined : () => toggleArea(area.code)}
              onSet={setMany}
            />
          ))}
        </ul>
      </div>
    </div>
  );
}

function AreaGroup({
  area,
  required,
  open,
  onToggleOpen,
  onSet,
}: {
  area: Area;
  required: Set<string>;
  open: boolean;
  /** Missing while a filter is on: matching topics then stay open. */
  onToggleOpen?: () => void;
  onSet: (items: Control[], on: boolean) => void;
}) {
  const panelId = useId();
  const box = useRef<HTMLInputElement>(null);
  const count = area.controls.filter((c) => required.has(c.id)).length;
  const all = count === area.controls.length;
  useEffect(() => {
    if (box.current) box.current.indeterminate = count > 0 && !all;
  }, [count, all]);

  return (
    <li>
      <div className="flex items-center gap-4 pl-5 pr-3">
        <input
          ref={box}
          type="checkbox"
          checked={all}
          onChange={() => onSet(area.controls, !all)}
          aria-label={`Require all shown in ${area.name}`}
          className="h-4 w-4 shrink-0 accent-[#2456A2]"
        />
        <button
          type="button"
          onClick={onToggleOpen}
          disabled={!onToggleOpen}
          aria-expanded={open}
          aria-controls={panelId}
          className="flat flex min-h-12 min-w-0 flex-1 items-center justify-between gap-4 text-left"
        >
          <span className="min-w-0 text-[14px] font-medium text-[#172235]">{area.name}</span>
          <span className="flex shrink-0 items-center gap-3 text-[13px] tabular-nums text-[#546174]">
            {count} of {area.controls.length}
            <ChevronDown aria-hidden="true" className={`h-4 w-4 transition-transform duration-150 ${open ? "" : "-rotate-90"} ${onToggleOpen ? "" : "invisible"}`} strokeWidth={1.5} />
          </span>
        </button>
      </div>
      {open && (
        <ul id={panelId} className="pb-3">
          {area.controls.map((c) => (
            <li key={c.id}>
              <label className="flex cursor-pointer items-start gap-4 py-2 pl-[52px] pr-5 hover:bg-[#E1E9F7]/60">
                <input
                  type="checkbox"
                  checked={required.has(c.id)}
                  onChange={(e) => onSet([c], e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#2456A2]"
                />
                <span className="min-w-0">
                  <span className="block text-[13px] text-[#172235]">
                    <span className="mr-2 tabular-nums text-[#546174]">{c.code}</span>
                    {c.title}
                  </span>
                  <span className="block text-[12px] leading-[1.45] text-[#546174]">{c.question_text}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
