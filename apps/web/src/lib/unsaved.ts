"use client";

import { useEffect, useId } from "react";

const dirtyRegistry = new Map<string, string>();

export function hasUnsavedChanges(): boolean {
  return dirtyRegistry.size > 0;
}

export function confirmLeaveIfDirty(): boolean {
  if (dirtyRegistry.size === 0) return true;
  const firstMsg = dirtyRegistry.values().next().value || "You have unsaved changes. Leave without saving?";
  if (typeof window === "undefined") return true;
  const ok = window.confirm(firstMsg);
  if (ok) dirtyRegistry.clear();
  return ok;
}

export function useUnsavedChanges(
  dirty: boolean,
  message = "You have unsaved changes. Leave this page without saving?"
) {
  const id = useId();
  useEffect(() => {
    if (!dirty) {
      dirtyRegistry.delete(id);
      return;
    }
    dirtyRegistry.set(id, message);
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = message;
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      dirtyRegistry.delete(id);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [dirty, id, message]);
}
