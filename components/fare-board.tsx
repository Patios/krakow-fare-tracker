"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronsDownUp, ChevronsUpDown, MapPinned, Plus, RefreshCw, Search, Ticket } from "lucide-react";
import { AccountDialog } from "@/components/account-dialog";
import { ThemeToggle } from "@/components/theme-toggle";
import { AirlineMark } from "@/components/airline-mark";
import { AddRouteDialog } from "@/components/add-route-dialog";
import { EditRouteDialog } from "@/components/edit-route-dialog";
import { FareCalendarDialog } from "@/components/fare-calendar-dialog";
import { RouteFinderDialog } from "@/components/route-finder-dialog";
import { CheckFareDialog } from "@/components/check-fare-dialog";
import { LogPriceDialog } from "@/components/log-price-dialog";
import { RouteCard } from "@/components/route-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AIRLINE_HOME_URL, AIRLINE_LABEL, destinationByIata } from "@/lib/airports";
import { lookupDestination } from "@/lib/network-refresh";
import {
  getCloudServerSnapshot,
  getCloudSnapshot,
  queuePersist,
  refreshCloud,
  startCloudSync,
  subscribeCloud,
} from "@/lib/cloud";
import {
  AUTO_INTERVAL_HOURS,
  currentDayFlights,
  currentNoFare,
  dueRouteIds,
  getAutoRefreshServerSnapshot,
  getAutoRefreshSnapshot,
  nextCheckAt,
  parseAutoRefresh,
  readAutoRefresh,
  recordChecks,
  recordDayFlights,
  recordNoFare,
  setAutoInterval,
  subscribeAutoRefresh,
} from "@/lib/auto-refresh";
import { applyPickedFlights, type PickedLeg } from "@/lib/fare-calendar";
import { noFareText, refreshRyanairPrice, type RefreshOutcome } from "@/lib/fare-refresh";
import { formatDate, formatPln, todayIso } from "@/lib/format";
import {
  getRyanairServerSnapshot,
  getRyanairSnapshot,
  liveRyanairFare,
  subscribeRyanair,
} from "@/lib/ryanair-data";
import { lowestLoggedPrice, matchesRouteFilter, orderedLogs, priceDrop, reorderRoutes, sortRoutes, tripEnded } from "@/lib/routes";
import {
  clearStore,
  getServerSnapshot,
  getSnapshot,
  interpretSnapshot,
  refreshStore,
  saveStore,
  subscribe,
} from "@/lib/storage";
import { setRoutesCollapsed, useCollapsedRoutes } from "@/lib/route-collapse";
import { foundRouteLog, type FoundRoute } from "@/lib/route-finder";
import type { Airline, PriceDraft, PriceLog, SearchTrip, StoreData, WatchedRoute } from "@/lib/types";
import {
  estimateWizz,
  getWizzServerSnapshot,
  getWizzSnapshot,
  quoteWizz,
  readWizz,
  subscribeWizz,
  type WizzOutcome,
} from "@/lib/wizz-data";

export function FareBoard({ initialDestinationIata }: { initialDestinationIata?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const cloud = useSyncExternalStore(subscribeCloud, getCloudSnapshot, getCloudServerSnapshot);
  const autoSettings = parseAutoRefresh(
    useSyncExternalStore(subscribeAutoRefresh, getAutoRefreshSnapshot, getAutoRefreshServerSnapshot),
  );
  const wizz = useSyncExternalStore(subscribeWizz, getWizzSnapshot, getWizzServerSnapshot);
  const ryanair = useSyncExternalStore(subscribeRyanair, getRyanairSnapshot, getRyanairServerSnapshot);
  const inFlight = useRef(new Set<string>());
  const view = interpretSnapshot(snapshot);
  const signedIn = cloud.auth.status === "signed-in";
  const initialDestination = destinationByIata.has(initialDestinationIata ?? "") ? initialDestinationIata : undefined;
  const [addOpen, setAddOpen] = useState(initialDestination != null);
  const [addKey, setAddKey] = useState(0);
  const [addDestinationIata, setAddDestinationIata] = useState<string | undefined>(initialDestination);
  const seenDestination = useRef(initialDestination);

  useEffect(() => {
    if (initialDestination === seenDestination.current) return;
    seenDestination.current = initialDestination;
    if (!initialDestination) return;
    setAddDestinationIata(initialDestination);
    setAddKey((value) => value + 1);
    setAddOpen(true);
  }, [initialDestination]);

  useEffect(() => {
    if (!initialDestinationIata || destinationByIata.has(initialDestinationIata)) return;
    if (!lookupDestination(initialDestinationIata)) return;
    if (seenDestination.current === initialDestinationIata) return;
    seenDestination.current = initialDestinationIata;
    setAddDestinationIata(initialDestinationIata);
    setAddKey((value) => value + 1);
    setAddOpen(true);
  }, [initialDestinationIata]);
  const [logRouteId, setLogRouteId] = useState<string | null>(null);
  const [editRouteId, setEditRouteId] = useState<string | null>(null);
  const [editKey, setEditKey] = useState(0);
  const [calendarRouteId, setCalendarRouteId] = useState<string | null>(null);
  const [calendarKey, setCalendarKey] = useState(0);
  const [finderOpen, setFinderOpen] = useState(false);
  const [finderKey, setFinderKey] = useState(0);
  const [logKey, setLogKey] = useState(0);
  const [check, setCheck] = useState<{
    routeId: string;
    airline: Airline;
    href: string;
    blocked: boolean;
  } | null>(null);
  const [checkKey, setCheckKey] = useState(0);
  const [deleteRouteId, setDeleteRouteId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [freshRouteId, setFreshRouteId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [airlines, setAirlines] = useState<Airline[]>(["ryanair", "wizzair"]);
  const [dropsOnly, setDropsOnly] = useState(false);
  const [refreshing, setRefreshing] = useState<ReadonlySet<string>>(new Set());
  const [refreshNotes, setRefreshNotes] = useState<Record<string, string>>({});
  const [refreshSummary, setRefreshSummary] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const ready = view.status === "ready" ? view.data : null;
  const sorted = ready ? sortRoutes(ready.routes, ready.logs, todayIso()) : [];
  const filtered = sorted.filter((route) =>
    matchesRouteFilter(route, ready?.logs ?? [], { query, airlines, dropsOnly }),
  );
  const filterActive = query.trim() !== "" || airlines.length < 2 || dropsOnly;
  const collapsedRoutes = useCollapsedRoutes();
  const allCollapsed = filtered.length > 0 && filtered.every((route) => collapsedRoutes.has(route.id));
  const priced = filtered
    .map((route) => lowestLoggedPrice(orderedLogs(ready?.logs ?? [], route.id)))
    .filter((price): price is number => price != null);
  const drops = filtered.filter((route) => priceDrop(orderedLogs(ready?.logs ?? [], route.id))).length;
  const logRoute = ready?.routes.find((route) => route.id === logRouteId) ?? null;
  const logDestination = logRoute ? lookupDestination(logRoute.destinationIata) : undefined;
  const checkRoute = ready?.routes.find((route) => route.id === check?.routeId) ?? null;
  const checkDestination = checkRoute ? lookupDestination(checkRoute.destinationIata) : undefined;
  const deleteRoute = ready?.routes.find((route) => route.id === deleteRouteId) ?? null;
  const editRoute = ready?.routes.find((route) => route.id === editRouteId) ?? null;
  const calendarRoute = ready?.routes.find((route) => route.id === calendarRouteId) ?? null;
  const ryanairRouteIds = filtered
    .filter(
      (route) =>
        lookupDestination(route.destinationIata)?.airlines.includes("ryanair") || wizz?.fares[route.destinationIata],
    )
    .map((route) => route.id);
  const autoCount = ready?.routes.filter((route) => route.autoRefresh === true).length ?? 0;
  const ryanairUpdatedAt =
    [
      ryanair?.checkedAt,
      ...Object.values(autoSettings.lastChecked),
      ...(ready?.logs ?? []).filter((log) => log.airline === "ryanair" && log.autoFlights).map((log) => log.createdAt),
    ].filter((value): value is string => typeof value === "string").sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
  const refreshingAll = ryanairRouteIds.length > 0 && ryanairRouteIds.every((id) => refreshing.has(id));

  useEffect(() => startCloudSync(), []);

  const runDueRef = useRef<() => void>(() => {});
  useEffect(() => {
    runDueRef.current = () => {
      if (document.visibilityState === "hidden") return;
      const current = interpretSnapshot(getSnapshot());
      if (current.status !== "ready") return;
      const due = dueRouteIds(current.data.routes, readAutoRefresh(), todayIso());
      if (due.length > 0) void refreshPrices(due, { auto: true });
    };
  });

  useEffect(() => {
    const run = () => runDueRef.current();
    const first = window.setTimeout(run, 1500);
    const timer = window.setInterval(run, 60_000);
    document.addEventListener("visibilitychange", run);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, []);

  function toggleAutoRefresh(routeId: string, enabled: boolean) {
    const current = interpretSnapshot(getSnapshot());
    if (current.status !== "ready") return;
    const next = {
      routes: current.data.routes.map((route) =>
        route.id === routeId ? { ...route, autoRefresh: enabled } : route,
      ),
      logs: current.data.logs,
    };
    try {
      saveStore(next);
      queuePersist(current.data, next);
      setSaveError(null);
      if (enabled) window.setTimeout(() => runDueRef.current(), 0);
    } catch {
      setSaveError("Nie udało się zapisać w tej przeglądarce.");
    }
  }

  useEffect(() => {
    if (!freshRouteId) return;
    document.getElementById(`route-${freshRouteId}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    setFreshRouteId(null);
  }, [freshRouteId, sorted]);

  function moveRoute(fromId: string, toId: string) {
    if (!ready || fromId === toId) return;
    const today = todayIso();
    const next = reorderRoutes(sorted, fromId, toId, today);
    if (!next) return;
    commit({ routes: next, logs: ready.logs });
  }

  function commit(next: StoreData) {
    if (!ready) return false;
    try {
      saveStore(next);
      queuePersist(ready, next);
      setSaveError(null);
      return true;
    } catch {
      setSaveError("Nie udało się zapisać w tej przeglądarce.");
      return false;
    }
  }

  function addFoundRoute(trip: SearchTrip & { destinationIata: string }, found: FoundRoute | null) {
    const current = interpretSnapshot(getSnapshot());
    if (current.status !== "ready") return false;
    const id = crypto.randomUUID();
    const route: WatchedRoute = {
      id,
      destinationIata: trip.destinationIata,
      outboundFrom: trip.outboundFrom,
      outboundTo: trip.outboundTo,
      returnDate: trip.returnDate,
      createdAt: new Date().toISOString(),
    };
    const next = {
      routes: [...current.data.routes, route],
      logs: found ? [foundRouteLog(found, id, todayIso()), ...current.data.logs] : current.data.logs,
    };
    try {
      saveStore(next);
      queuePersist(current.data, next);
      setSaveError(null);
      return true;
    } catch {
      return false;
    }
  }

  function pickFlights(routeId: string, outbound: PickedLeg, inbound: PickedLeg | null) {
    const current = interpretSnapshot(getSnapshot());
    if (current.status !== "ready") return false;
    const route = current.data.routes.find((item) => item.id === routeId);
    if (!route) return false;
    const picked = applyPickedFlights(route, outbound, inbound, todayIso());
    const next = {
      routes: current.data.routes.map((item) => (item.id === routeId ? picked.route : item)),
      logs: [picked.log, ...current.data.logs],
    };
    try {
      saveStore(next);
      queuePersist(current.data, next);
      setSaveError(null);
      setRefreshNotes((notes) => ({ ...notes, [routeId]: `Wybrano lot z kalendarza: ${formatPln(picked.log.amount)}.` }));
      return true;
    } catch {
      return false;
    }
  }

  async function refreshPrices(routeIds: string[], { auto = false }: { auto?: boolean } = {}) {
    const queue = routeIds.filter((id) => !inFlight.current.has(id));
    if (queue.length === 0) return;
    for (const id of queue) inFlight.current.add(id);
    setRefreshing((current) => new Set([...current, ...queue]));
    setRefreshNotes((current) => {
      const next = { ...current };
      for (const id of queue) delete next[id];
      return next;
    });
    if (queue.length > 1) setRefreshSummary(null);

    const today = todayIso();
    const tally = { saved: 0, unchanged: 0, noFare: 0, past: 0, failed: 0 };
    const wizzTally = { saved: 0, unchanged: 0, noFare: 0 };
    const pending = [...queue];

    async function worker() {
      for (let id = pending.shift(); id != null; id = pending.shift()) {
        const latest = interpretSnapshot(getSnapshot());
        const route = latest.status === "ready" ? latest.data.routes.find((item) => item.id === id) : undefined;
        if (!route || latest.status !== "ready") {
          inFlight.current.delete(id);
          setRefreshing((current) => {
            const next = new Set(current);
            next.delete(id);
            return next;
          });
          continue;
        }
        const notes: string[] = [];
        const newLogs: PriceLog[] = [];
        let ryanairFailed = false;
        const servedByRyanair = lookupDestination(route.destinationIata)?.airlines.includes("ryanair") ?? false;
        if (servedByRyanair) {
          try {
            const outcome = await refreshRyanairPrice(route, latest.data.logs, today);
            ryanairFailed = outcome.status === "failed";
            notes.push(refreshNote(outcome, route.destinationIata));
            if (outcome.status === "no-fare") recordNoFare(route, outcome);
            else if (outcome.status === "saved" || outcome.status === "unchanged") recordNoFare(route, null);
            if (outcome.status === "no-fare" || outcome.status === "saved" || outcome.status === "unchanged") {
              recordDayFlights(route, outcome.dayFlights);
            }
            if (outcome.status === "saved") {
              newLogs.push(outcome.log);
              tally.saved += 1;
            } else if (outcome.status === "unchanged") tally.unchanged += 1;
            else if (outcome.status === "no-fare") tally.noFare += 1;
            else if (outcome.status === "past") tally.past += 1;
            else if (outcome.status === "failed") tally.failed += 1;
          } catch {
            ryanairFailed = true;
            notes.push("Nie udało się pobrać ceny z Ryanair.");
            tally.failed += 1;
          }
        }
        if (!ryanairFailed) recordChecks([id]);
        const wizzOutcome = quoteWizz(route, latest.data.logs, readWizz(), today);
        const wizzText = wizzNote(wizzOutcome, route.destinationIata, servedByRyanair);
        if (wizzText) notes.push(wizzText);
        if (wizzOutcome.status === "saved") {
          newLogs.push(wizzOutcome.log);
          wizzTally.saved += 1;
        } else if (wizzOutcome.status === "unchanged") wizzTally.unchanged += 1;
        else if (wizzOutcome.status === "no-fare") wizzTally.noFare += 1;

        let note = notes.join(" ");
        if (newLogs.length > 0) {
          const current = interpretSnapshot(getSnapshot());
          if (current.status === "ready" && current.data.routes.some((item) => item.id === id)) {
            const next = { routes: current.data.routes, logs: [...newLogs, ...current.data.logs] };
            try {
              saveStore(next);
              queuePersist(current.data, next);
            } catch {
              note = "Nie udało się zapisać ceny w tej przeglądarce.";
              tally.failed += 1;
            }
          }
        }
        inFlight.current.delete(id);
        setRefreshNotes((current) => ({ ...current, [id]: note }));
        setRefreshing((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
      }
    }

    await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker));
    if (queue.length > 1 || auto) {
      const prefix = auto ? `Automatycznie o ${clockNow()}. ` : "";
      setRefreshSummary(prefix + refreshSummaryText(tally, wizzTally));
    }
  }

  function openAdd(destinationIata?: string) {
    setAddDestinationIata(destinationIata);
    setAddKey((value) => value + 1);
    setAddOpen(true);
  }

  return (
    <div className="relative flex flex-1 flex-col">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(880px_380px_at_-8%_-10%,rgb(255_209_0/0.42),transparent_58%),radial-gradient(720px_420px_at_108%_-6%,rgb(198_0_126/0.2),transparent_52%)] dark:bg-[radial-gradient(880px_380px_at_-8%_-10%,rgb(255_209_0/0.14),transparent_58%),radial-gradient(720px_420px_at_108%_-6%,rgb(198_0_126/0.22),transparent_52%)]"
      />
      <header className="bg-ryanair text-white">
        <div className="flex h-1.5" aria-hidden>
          <div className="flex-1 bg-ryanair-yellow" />
          <div className="flex-1 bg-wizz" />
        </div>
        <div className="mx-auto w-full max-w-5xl px-4 py-5 sm:px-6 sm:py-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {(["ryanair", "wizzair"] as const).map((airline) => (
                <a
                  key={airline}
                  href={AIRLINE_HOME_URL[airline]}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Strona główna ${AIRLINE_LABEL[airline]}`}
                  className="rounded-md transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                >
                  <AirlineMark airline={airline} />
                </a>
              ))}
              <p className="font-heading text-sm font-semibold tracking-[0.18em] text-ryanair-yellow uppercase">
                KRK · Balice
              </p>
            </div>
            <nav aria-label="Narzędzia" className="flex min-w-0 items-center gap-2 max-sm:[&_[data-label]]:hidden">
              <Button
                nativeButton={false}
                render={<Link href="/mapa-polaczen" aria-label="Mapa połączeń" />}
                variant="outline"
                className="h-9 border-white/35 bg-white/10 font-semibold text-white hover:bg-white/20 hover:text-white dark:border-white/35! dark:bg-white/10! dark:text-white! dark:hover:bg-white/20! dark:hover:text-white!"
              >
                <MapPinned /> <span data-label>Mapa połączeń</span>
              </Button>
              <Button
                nativeButton={false}
                render={<Link href="/rezerwacje" aria-label="Rezerwacje" />}
                variant="outline"
                className="h-9 border-white/35 bg-white/10 font-semibold text-white hover:bg-white/20 hover:text-white dark:border-white/35! dark:bg-white/10! dark:text-white! dark:hover:bg-white/20! dark:hover:text-white!"
              >
                <Ticket /> <span data-label>Rezerwacje</span>
              </Button>
              <ThemeToggle className="h-9" />
              <AccountDialog />
            </nav>
          </div>
          <h1 className="mt-5 font-heading text-4xl leading-none font-bold tracking-wide uppercase sm:text-5xl">
            Tanie loty z Krakowa
          </h1>
          <p className="mt-3 max-w-2xl text-base text-white/75">
            Ryanair i Wizz Air. Start zawsze z KRK. Ceny obu linii pobierasz przyciskiem „Odśwież cenę”.{" "}
            {signedIn
              ? "Historia jest na Twoim koncie Supabase."
              : "Bez logowania historia zostaje w tej przeglądarce."}
          </p>
          <div className="mt-5 grid grid-cols-2 gap-2 sm:flex">
            <Button type="button" className="h-11 px-4 text-base font-semibold" onClick={() => openAdd()} disabled={!ready}>
              <Plus /> Dodaj trasę
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-11 border-white/35 bg-white/10 px-4 text-base font-semibold text-white hover:bg-white/20 hover:text-white dark:border-white/35! dark:bg-white/10! dark:text-white! dark:hover:bg-white/20! dark:hover:text-white!"
              onClick={() => {
                setFinderKey((value) => value + 1);
                setFinderOpen(true);
              }}
              disabled={!ready}
            >
              <Search /> Znajdź trasy
            </Button>
            <Button
              nativeButton={false}
              render={<Link href="/najlepsze-okazje" />}
              variant="outline"
              className="col-span-2 h-11 border-white/35 bg-white/10 px-4 text-base font-semibold text-white hover:bg-white/20 hover:text-white sm:col-span-1 dark:border-white/35! dark:bg-white/10! dark:text-white! dark:hover:bg-white/20! dark:hover:text-white!"
            >
              Najlepsze okazje
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6 sm:py-10">

        {saveError || cloud.error ? (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {saveError ?? cloud.error}
          </p>
        ) : null}
        {cloud.syncing ? <p className="text-sm text-muted-foreground">Synchronizuję z kontem…</p> : null}

        {view.status === "loading" ? <LoadingState /> : null}
        {view.status === "error" ? (
          <ErrorState
            kind={view.kind}
            onRetry={() => {
              refreshStore();
              setSaveError(null);
            }}
            onClear={() => {
              try {
                clearStore();
                setSaveError(null);
                if (signedIn) void refreshCloud();
              } catch {
                setSaveError("Nie udało się wyczyścić zapisów w tej przeglądarce.");
              }
            }}
          />
        ) : null}

        {ready && ready.routes.length === 0 ? <EmptyState onAdd={openAdd} /> : null}

        {ready && ready.routes.length > 0 ? (
          <section className="grid gap-4" aria-label="Obserwowane trasy">
            <RouteFilters
              query={query}
              airlines={airlines}
              dropsOnly={dropsOnly}
              onQueryChange={setQuery}
              onToggleAirline={(airline) =>
                setAirlines((current) =>
                  current.includes(airline) ? current.filter((item) => item !== airline) : [...current, airline],
                )
              }
              onToggleDrops={() => setDropsOnly((current) => !current)}
              onClear={() => {
                setQuery("");
                setAirlines(["ryanair", "wizzair"]);
                setDropsOnly(false);
              }}
            />
            {filtered.length === 0 ? (
              <p className="rounded-xl bg-card px-4 py-6 text-sm text-muted-foreground ring-1 ring-foreground/10">
                Żadna zapisana trasa nie pasuje do filtra.
              </p>
            ) : (
              <div className="flex flex-col gap-3 rounded-xl bg-card px-4 py-3 ring-1 ring-foreground/10 sm:flex-row sm:items-center sm:justify-between">
                <div className="grid gap-0.5">
                  <p className="font-medium">
                    {filterActive
                      ? `${filtered.length} z ${ready.routes.length} ${routeWord(ready.routes.length)}`
                      : `${ready.routes.length} ${routeWord(ready.routes.length)}`}
                    {priced.length > 0 ? (
                      <>
                        {" · najtaniej "}
                        <span className="text-brand-ink tabular-nums dark:text-ryanair-yellow">
                          {formatPln(Math.min(...priced))}
                        </span>
                      </>
                    ) : (
                      " · brak zapisanych cen"
                    )}
                    {drops > 0 ? ` · ${drops} ${drops === 1 ? "obniżka" : "obniżki"}` : ""}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Ułóż trasy uchwytem po lewej, a strzałką po prawej zwiń szczegóły. Nowa trasa wskakuje na początek, a minione zostają na dole.
                    {autoCount > 0
                      ? ` Automatycznie odświeżane: ${autoCount} ${routeWord(autoCount)}, gdy strona jest otwarta.`
                      : ""}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {filtered.length > 0 ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="h-9"
                      onClick={() => setRoutesCollapsed(filtered.map((route) => route.id), !allCollapsed)}
                    >
                      {allCollapsed ? <ChevronsUpDown /> : <ChevronsDownUp />}
                      {allCollapsed ? "Rozwiń wszystkie" : "Zwiń wszystkie"}
                    </Button>
                  ) : null}
                  {ryanairRouteIds.length > 0 ? (
                    <>
                      <label className="flex items-center gap-2 text-sm text-muted-foreground">
                        Automatycznie
                        <select
                          value={autoSettings.intervalHours}
                          onChange={(event) => setAutoInterval(Number(event.target.value))}
                          aria-label="Zaznaczone trasy odświeżaj"
                          className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground"
                        >
                          {AUTO_INTERVAL_HOURS.map((hours) => (
                            <option key={hours} value={hours}>
                              co {hours} h
                            </option>
                          ))}
                        </select>
                      </label>
                      <Button
                        type="button"
                        variant="outline"
                        className="h-9 flex-1 sm:flex-none"
                        disabled={refreshingAll}
                        onClick={() => void refreshPrices(ryanairRouteIds)}
                      >
                        <RefreshCw className={refreshingAll ? "animate-spin" : undefined} />
                        {refreshingAll ? "Pobieram ceny…" : "Odśwież ceny"}
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>
            )}
            {refreshSummary ? (
              <p role="status" className="rounded-lg bg-muted px-3 py-2 text-sm">
                {refreshSummary}
              </p>
            ) : null}
            <div className="grid gap-4">
              {filtered.map((route) => (
                <RouteCard
                  id={`route-${route.id}`}
                  key={route.id}
                  route={route}
                  dragging={draggingId === route.id}
                  dragOver={dragOverId === route.id && draggingId !== route.id}
                  onDragRouteStart={
                    filtered.length > 1
                      ? (event) => {
                          event.dataTransfer.setData("text/plain", route.id);
                          event.dataTransfer.effectAllowed = "move";
                          setDraggingId(route.id);
                        }
                      : undefined
                  }
                  onDragRouteEnd={() => {
                    setDraggingId(null);
                    setDragOverId(null);
                  }}
                  onDragRouteOver={(event) => {
                    const source = ready?.routes.find((item) => item.id === draggingId);
                    if (!source || source.id === route.id) return;
                    if (tripEnded(source, todayIso()) !== tripEnded(route, todayIso())) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    setDragOverId(route.id);
                  }}
                  onDropRoute={(event) => {
                    event.preventDefault();
                    const fromId = event.dataTransfer.getData("text/plain") || draggingId;
                    if (fromId) moveRoute(fromId, route.id);
                    setDraggingId(null);
                    setDragOverId(null);
                  }}
                  logs={ready.logs}
                  onLogPrice={() => {
                    setLogKey((value) => value + 1);
                    setLogRouteId(route.id);
                  }}
                  onEdit={() => {
                    setEditKey((value) => value + 1);
                    setEditRouteId(route.id);
                  }}
                  onCheck={(session) => {
                    setCheckKey((value) => value + 1);
                    setCheck({ routeId: route.id, ...session });
                  }}
                  refreshing={refreshing.has(route.id)}
                  refreshNote={refreshNotes[route.id] ?? null}
                  noFare={currentNoFare(route, autoSettings)}
                  dayFlights={currentDayFlights(route, autoSettings)}
                  ryanairFare={liveRyanairFare(route, ryanair, todayIso())}
                  wizzPriced={wizz?.fares[route.destinationIata] != null}
                  wizzEstimate={estimateWizz(route, wizz, todayIso())}
                  onRefresh={() => void refreshPrices([route.id])}
                  autoRefresh={route.autoRefresh === true}
                  autoIntervalHours={autoSettings.intervalHours}
                  checkedNote={checkedLabel(
                    autoSettings.lastChecked[route.id],
                    route.autoRefresh ? nextCheckAt(route.id, autoSettings) : null,
                  )}
                  onToggleAuto={(enabled) => toggleAutoRefresh(route.id, enabled)}
                  onCalendar={() => {
                    setCalendarKey((value) => value + 1);
                    setCalendarRouteId(route.id);
                  }}
                  collapsed={collapsedRoutes.has(route.id)}
                  onToggleCollapsed={() => setRoutesCollapsed([route.id], !collapsedRoutes.has(route.id))}
                  onDeleteRoute={() => setDeleteRouteId(route.id)}
                  onDeleteLog={(logId) =>
                    commit({
                      routes: ready.routes,
                      logs: ready.logs.filter((entry) => entry.id !== logId),
                    })
                  }
                />
              ))}
            </div>
          </section>
        ) : null}

        <footer className="mt-auto space-y-3 border-t border-border pt-4 text-sm text-muted-foreground">
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <span className="font-medium text-foreground">Ostatnia aktualizacja cen</span>
            <span className="inline-flex items-center gap-1.5">
              <AirlineMark airline="ryanair" className="size-4" />
              Ryanair:{" "}
              {ryanairUpdatedAt ? (
                <time dateTime={ryanairUpdatedAt}>{formatDateTime(ryanairUpdatedAt)}</time>
              ) : (
                "jeszcze nie pobrano"
              )}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <AirlineMark airline="wizzair" className="size-4" />
              Wizz Air:{" "}
              {wizz ? <time dateTime={wizz.checkedAt}>{formatDateTime(wizz.checkedAt)}</time> : "brak danych"}
            </span>
          </p>
          <p>Ceny to najtańsze bilety bez bagażu. Przy powrocie suma dwóch biletów w jedną stronę.</p>
          <p>
            Jeśli strona się przydaje, możesz{" "}
            <a
              href="https://buycoffee.to/patios"
              target="_blank"
              rel="noreferrer"
              className="font-medium text-foreground underline underline-offset-2 hover:text-primary"
            >
              postawić autorowi kawę
            </a>
            .
          </p>
        </footer>
      </main>

      {ready ? (
        <AddRouteDialog
          key={addKey}
          open={addOpen}
          routes={ready.routes}
          initialDestinationIata={addDestinationIata}
          onOpenChange={(open) => {
            setAddOpen(open);
            if (open) return;
            setAddDestinationIata(undefined);
            if (initialDestinationIata) router.replace(pathname, { scroll: false });
          }}
          onAdd={(trip) => {
            const id = crypto.randomUUID();
            const saved = commit({
              routes: [
                ...ready.routes,
                {
                  id,
                  destinationIata: trip.destinationIata,
                  outboundFrom: trip.outboundFrom,
                  outboundTo: trip.outboundTo,
                  returnDate: trip.returnDate,
                  createdAt: new Date().toISOString(),
                },
              ],
              logs: ready.logs,
            });
            if (saved) setFreshRouteId(id);
            return saved;
          }}
        />
      ) : null}

      {ready && editRoute ? (
        <EditRouteDialog
          key={editKey}
          route={editRoute}
          routes={ready.routes}
          logs={ready.logs}
          onOpenChange={(open) => {
            if (!open) setEditRouteId(null);
          }}
          onSave={(next) =>
            commit({
              routes: ready.routes.map((route) => (route.id === next.id ? next : route)),
              logs: ready.logs,
            })
          }
        />
      ) : null}

      {ready && finderOpen ? (
        <RouteFinderDialog
          key={finderKey}
          routes={ready.routes}
          onOpenChange={setFinderOpen}
          onAdd={addFoundRoute}
        />
      ) : null}

      {ready && calendarRoute ? (
        <FareCalendarDialog
          key={calendarKey}
          route={calendarRoute}
          routes={ready.routes}
          onOpenChange={(open) => {
            if (!open) setCalendarRouteId(null);
          }}
          onPick={(outbound, inbound) => pickFlights(calendarRoute.id, outbound, inbound)}
        />
      ) : null}

      {logRoute && logDestination ? (
        <LogPriceDialog
          key={logKey}
          open
          city={`${logDestination.city} (${logDestination.iata})`}
          destinationIata={logDestination.iata}
          airlines={logDestination.airlines}
          trip={{
            outboundFrom: logRoute.outboundFrom,
            outboundTo: logRoute.outboundTo,
            returnDate: logRoute.returnDate,
          }}
          onOpenChange={(open) => {
            if (!open) setLogRouteId(null);
          }}
          onSave={(entry) => {
            if (!ready) return false;
            return commit({
              routes: ready.routes,
              logs: [
                ...ready.logs,
                {
                  id: crypto.randomUUID(),
                  routeId: logRoute.id,
                  airline: entry.airline,
                  amount: entry.amount,
                  currency: "PLN",
                  checkedOn: entry.checkedOn,
                  outboundDepart: entry.outboundDepart,
                  outboundArrive: entry.outboundArrive,
                  returnDepart: entry.returnDepart,
                  returnArrive: entry.returnArrive,
                  ...(entry.outboundAmount != null && entry.returnAmount != null
                    ? { outboundAmount: entry.outboundAmount, returnAmount: entry.returnAmount }
                    : {}),
                  createdAt: new Date().toISOString(),
                },
              ],
            });
          }}
        />
      ) : null}

      {ready && check && checkRoute && checkDestination ? (
        <CheckFareDialog
          key={checkKey}
          route={checkRoute}
          city={`${checkDestination.city} (${checkDestination.iata})`}
          airline={check.airline}
          href={check.href}
          logs={ready.logs}
          popupBlocked={check.blocked}
          onOpenChange={(open) => {
            if (!open) setCheck(null);
          }}
          onSave={(entry) =>
            commit({
              routes: ready.routes,
              logs: [
                ...ready.logs,
                {
                  id: crypto.randomUUID(),
                  routeId: checkRoute.id,
                  airline: entry.airline,
                  amount: entry.amount,
                  currency: "PLN",
                  checkedOn: entry.checkedOn,
                  outboundDepart: entry.outboundDepart,
                  outboundArrive: entry.outboundArrive,
                  returnDepart: entry.returnDepart,
                  returnArrive: entry.returnArrive,
                  ...(entry.outboundAmount != null && entry.returnAmount != null
                    ? { outboundAmount: entry.outboundAmount, returnAmount: entry.returnAmount }
                    : {}),
                  createdAt: new Date().toISOString(),
                },
              ],
            })
          }
        />
      ) : null}

      <Dialog open={deleteRoute != null} onOpenChange={(open) => !open && setDeleteRouteId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Usunąć tę trasę?</DialogTitle>
            <DialogDescription>
              {deleteRoute
                ? `${lookupDestination(deleteRoute.destinationIata)?.city ?? deleteRoute.destinationIata} zniknie razem z historią cen${signedIn ? " z konta i z tej przeglądarki" : ". Zostaje to tylko w tej przeglądarce"}.`
                : "Trasa zniknie razem z historią cen."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleteRouteId(null)}>
              Zostaw
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                if (!ready || !deleteRoute) return;
                const removed = commit({
                  routes: ready.routes.filter((route) => route.id !== deleteRoute.id),
                  logs: ready.logs.filter((entry) => entry.routeId !== deleteRoute.id),
                });
                if (!removed) return;
                setRoutesCollapsed([deleteRoute.id], false);
                setDeleteRouteId(null);
              }}
            >
              Usuń trasę
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function RouteFilters({
  query,
  airlines,
  dropsOnly,
  onQueryChange,
  onToggleAirline,
  onToggleDrops,
  onClear,
}: {
  query: string;
  airlines: Airline[];
  dropsOnly: boolean;
  onQueryChange: (query: string) => void;
  onToggleAirline: (airline: Airline) => void;
  onToggleDrops: () => void;
  onClear: () => void;
}) {
  const active = query.trim() !== "" || airlines.length < 2 || dropsOnly;
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
      <label className="sr-only" htmlFor="route-filter">
        Filtruj zapisane trasy
      </label>
      <Input
        id="route-filter"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        placeholder="Miasto, kraj lub kod"
        className="h-10 bg-card sm:max-w-xs"
      />
      <div className="flex flex-wrap gap-2">
        {(["ryanair", "wizzair"] as const).map((airline) => {
          const pressed = airlines.includes(airline);
          return (
            <button
              key={airline}
              type="button"
              aria-pressed={pressed}
              onClick={() => onToggleAirline(airline)}
              className={`inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-semibold transition-colors ${
                pressed
                  ? airline === "ryanair"
                    ? "border-ryanair bg-secondary text-brand-ink dark:border-brand-ink"
                    : "border-wizz bg-wizz-soft text-wizz-ink"
                  : "border-border bg-card text-muted-foreground"
              }`}
            >
              <AirlineMark airline={airline} className="size-5" />
              {AIRLINE_LABEL[airline]}
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={dropsOnly}
          onClick={onToggleDrops}
          className={`inline-flex h-10 items-center rounded-lg border px-3 text-sm font-semibold transition-colors ${
            dropsOnly ? "border-emerald-800 bg-emerald-800 text-white" : "border-border bg-card text-muted-foreground"
          }`}
        >
          Tylko obniżki
        </button>
        {active ? (
          <Button type="button" variant="ghost" className="h-10" onClick={onClear}>
            Wyczyść
          </Button>
        ) : null}
      </div>
    </div>
  );
}

const clockFormatter = new Intl.DateTimeFormat("pl-PL", { hour: "2-digit", minute: "2-digit" });

function formatDateTime(iso: string): string {
  const value = new Date(iso);
  if (Number.isNaN(value.getTime())) return iso;
  return `${value.toLocaleDateString("pl-PL", { day: "numeric", month: "short" })} ${clockFormatter.format(value)}`;
}

function clockNow() {
  return clockFormatter.format(new Date());
}

function checkedLabel(lastChecked: string | undefined, next: Date | null) {
  if (!lastChecked) return null;
  const last = new Date(lastChecked);
  const sameDay = last.toDateString() === new Date().toDateString();
  const lastText = sameDay ? clockFormatter.format(last) : `${last.toLocaleDateString("pl-PL")} ${clockFormatter.format(last)}`;
  return next ? `Sprawdzono ${lastText}, następnie ok. ${clockFormatter.format(next)}` : `Sprawdzono ${lastText}`;
}

function refreshNote(outcome: RefreshOutcome, iata: string): string {
  switch (outcome.status) {
    case "saved":
      return `Zapisano ${formatPln(outcome.log.amount)} z Ryanair.`;
    case "unchanged":
      return `Bez zmian: ${formatPln(outcome.amount)}.`;
    case "no-fare":
      return `${noFareText(iata, outcome)} Nowa cena nie została zapisana.`;
    case "past":
      return "Ten termin już minął.";
    case "not-served":
      return "Ryanair nie lata na tej trasie.";
    case "failed":
      if (outcome.reason === "blocked") return "Przeglądarka nie dostała odpowiedzi od Ryanair.";
      if (outcome.reason === "http") return "Ryanair odrzucił zapytanie. Spróbuj później.";
      return "Ryanair odpowiedział w nieczytelny sposób.";
  }
}

function refreshSummaryText(
  tally: { saved: number; unchanged: number; noFare: number; past: number; failed: number },
  wizzTally: { saved: number; unchanged: number; noFare: number },
) {
  const parts = [
    tally.saved > 0 ? `nowe ceny: ${tally.saved}` : null,
    tally.unchanged > 0 ? `bez zmian: ${tally.unchanged}` : null,
    tally.noFare > 0 ? `bez biletów w sprzedaży: ${tally.noFare}` : null,
    tally.past > 0 ? `minione terminy: ${tally.past}` : null,
    tally.failed > 0 ? `nie udało się pobrać: ${tally.failed}` : null,
  ].filter(Boolean);
  const wizzParts = [
    wizzTally.saved > 0 ? `nowe ceny: ${wizzTally.saved}` : null,
    wizzTally.unchanged > 0 ? `bez zmian: ${wizzTally.unchanged}` : null,
    wizzTally.noFare > 0 ? `bez ceny w rozkładzie: ${wizzTally.noFare}` : null,
  ].filter(Boolean);
  const sentences = [
    parts.length > 0 ? `Ryanair: ${parts.join(", ")}.` : null,
    wizzParts.length > 0 ? `Wizz Air: ${wizzParts.join(", ")}.` : null,
  ].filter(Boolean);
  return sentences.length > 0 ? sentences.join(" ") : "Nic do odświeżenia.";
}

function wizzNote(outcome: WizzOutcome, iata: string, servedByRyanair: boolean): string | null {
  switch (outcome.status) {
    case "saved":
      return `Zapisano ${formatPln(outcome.log.amount)} z Wizz Air.`;
    case "unchanged":
      return `Wizz Air bez zmian: ${formatPln(outcome.amount)}.`;
    case "no-fare":
      return outcome.missing
        .map((leg) => {
          const name = leg.leg === "outbound" ? `lotu KRK → ${iata}` : `powrotu ${iata} → KRK`;
          const when = leg.from === leg.to ? formatDate(leg.from) : `${formatDate(leg.from)} – ${formatDate(leg.to)}`;
          if (!leg.unpriced) return `Wizz Air nie ma ${name} ${when}.`;
          const earlier = leg.earlier
            ? ` Wcześniej było ok. ${formatPln(leg.earlier)}, dziś może być drożej.`
            : "";
          return `Kalendarz Wizz Air nie podaje ceny ${name} ${when}, ale bilety mogą być w sprzedaży.${earlier} Aktualną cenę zobaczysz przyciskiem „Sprawdź dziś · Wizz Air”.`;
        })
        .join(" ");
    case "past":
      return servedByRyanair ? null : "Ten termin już minął.";
    case "no-data":
      return lookupDestination(iata)?.airlines.includes("wizzair")
        ? "Rozkład Wizz Air nie obejmuje jeszcze tego terminu."
        : null;
    case "not-served":
      return null;
  }
}

function routeWord(count: number) {
  if (count === 1) return "trasa";
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "trasy";
  return "tras";
}

function LoadingState() {
  return (
    <section aria-busy="true" aria-live="polite" className="grid gap-3">
      <p className="text-sm text-muted-foreground">Wczytuję zapisane trasy…</p>
      <div className="grid gap-4">
        {[0, 1].map((item) => (
          <div key={item} className="animate-pulse rounded-xl bg-card p-4 ring-1 ring-foreground/10">
            <div className="h-3 w-24 rounded bg-muted" />
            <div className="mt-3 h-7 w-48 rounded bg-muted" />
            <div className="mt-6 h-10 w-36 rounded bg-muted" />
          </div>
        ))}
      </div>
    </section>
  );
}

function EmptyState({ onAdd }: { onAdd: () => void }) {
  return (
    <section className="rounded-2xl bg-card px-5 py-10 text-center ring-1 ring-foreground/10">
      <div className="mb-4 flex items-center justify-center gap-3">
        <AirlineMark airline="ryanair" className="size-11" />
        <span className="font-heading text-3xl font-bold tracking-wide text-brand-ink">KRK</span>
        <AirlineMark airline="wizzair" className="size-11" />
      </div>
      <h2 className="font-heading text-2xl font-medium">Nie obserwujesz jeszcze żadnej trasy</h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
        Dodaj kierunek z Krakowa. „Sprawdź dziś” otworzy wyszukiwarkę linii w osobnym oknie i formularz
        zapisu ceny. Po zalogowaniu kwota trafia na konto Supabase.
      </p>
      <Button type="button" className="mt-5 h-10" onClick={onAdd}>
        Dodaj trasę
      </Button>
    </section>
  );
}

function ErrorState({
  kind,
  onRetry,
  onClear,
}: {
  kind: "blocked" | "corrupt";
  onRetry: () => void;
  onClear: () => void;
}) {
  return (
    <section role="alert" className="rounded-2xl bg-card px-5 py-8 ring-1 ring-destructive/30">
      <h2 className="font-heading text-2xl font-medium">Nie udało się odczytać zapisów</h2>
      <p className="mt-2 max-w-xl text-sm text-muted-foreground">
        {kind === "blocked"
          ? "Ta przeglądarka blokuje pamięć strony, więc lista tras się nie otworzy."
          : "Zapis w tej przeglądarce jest uszkodzony. Wyczyszczenie nie kasuje konta Supabase — zalogowane trasy wczytają się ponownie."}
      </p>
      <div className="mt-5 flex flex-col gap-2 sm:flex-row">
        {kind === "corrupt" ? (
          <Button type="button" variant="destructive" onClick={onClear}>
            Wyczyść lokalne dane
          </Button>
        ) : (
          <Button type="button" onClick={onRetry}>
            Spróbuj ponownie
          </Button>
        )}
      </div>
    </section>
  );
}
