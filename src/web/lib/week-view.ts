import { useCallback, useEffect, useState } from "react";

// Arbeitswoche / ganze Woche (story b9055739): a pure view preference kept in
// the browser, shared by the shift plan and the absences week.
export type WeekView = "work" | "full";
export const WEEK_VIEW_KEY = "schichtplaner.weekView";

function read(): WeekView {
  try {
    return window.localStorage.getItem(WEEK_VIEW_KEY) === "full"
      ? "full"
      : "work";
  } catch {
    return "work";
  }
}

export function useWeekView(): [WeekView, (v: WeekView) => void] {
  const [view, setView] = useState<WeekView>(read);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === WEEK_VIEW_KEY) setView(read());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const set = useCallback((v: WeekView) => {
    setView(v);
    try {
      window.localStorage.setItem(WEEK_VIEW_KEY, v);
    } catch {
      // storage blocked: the choice lasts for this page only
    }
  }, []);
  return [view, set];
}

/** Mo–So for "full", Mo–Fr for "work" (days start on Monday). */
export const visibleDays = (days: readonly string[], view: WeekView) =>
  view === "full" ? [...days] : days.slice(0, 5);
