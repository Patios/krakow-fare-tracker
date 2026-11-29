import { useSyncExternalStore } from "react";

const STORAGE_KEY = "krk-fare-tracker.collapsed-routes.v1";

/** Route ids whose details are hidden. Anything unreadable means every card is expanded. */
export function parseCollapsedRoutes(raw: string | null): Set<string> {
  if (!raw) return new Set();
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return new Set();
    return new Set(value.filter((id): id is string => typeof id === "string" && id.length > 0));
  } catch {
    return new Set();
  }
}

export function withCollapsedRoutes(current: Set<string>, ids: string[], collapsed: boolean): Set<string> {
  const next = new Set(current);
  for (const id of ids) {
    if (collapsed) next.add(id);
    else next.delete(id);
  }
  return next;
}

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function getSnapshot(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function getServerSnapshot(): string {
  return "";
}

export function setRoutesCollapsed(ids: string[], collapsed: boolean) {
  if (typeof localStorage === "undefined") return;
  const next = withCollapsedRoutes(parseCollapsedRoutes(getSnapshot()), ids, collapsed);
  try {
    if (next.size === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
  } catch {
    return;
  }
  for (const listener of listeners) listener();
}

export function useCollapsedRoutes(): Set<string> {
  return parseCollapsedRoutes(useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot));
}
