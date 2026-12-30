export function isControlAnswered(c: any, ans: any): boolean {
  if (!ans) return false;
  const v = ans.value || {};
  if (c.control_type === "at_least" || c.control_type === "at_max") {
    return v.number !== undefined && v.number !== null && v.number !== "";
  }
  if (c.control_type === "multiselect_at_max") {
    return Array.isArray(v.selected) && v.selected.length > 0;
  }
  return typeof v.bool === "boolean";
}

/** The questions that apply to a company, given what it said it does and does not do. */
export function controlsInScope(controls: any[], scoping: Record<string, boolean>): any[] {
  return controls.filter((c) => {
    const needs = c.scoping_rule?.requires_scoping;
    return !(needs && scoping[needs] === false);
  });
}
