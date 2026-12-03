import { useQuery } from "@tanstack/react-query";
import {
  LEGACY_KIND_LABELS,
  type Location,
  LocationKindList,
  type OpeningHours,
  WEEKDAYS,
  type Weekday,
} from "#shared/locations.js";
import { apiFetch } from "@/lib/api";

export const SHORT_DAY: Record<Weekday, string> = {
  mon: "Mo",
  tue: "Di",
  wed: "Mi",
  thu: "Do",
  fri: "Fr",
  sat: "Sa",
  sun: "So",
};

/** The location's kind, marked when it is hidden (05fb7b20). */
export function kindText(location: Pick<Location, "kindName" | "kindActive">) {
  return location.kindActive
    ? location.kindName
    : `${location.kindName} (deaktiviert)`;
}

/**
 * A kind value in the location history: newer entries hold the name of back
 * then, entries before 05fb7b20 one of the old fixed keys.
 */
export function historyKindText(value: string): string {
  return LEGACY_KIND_LABELS[value] ?? value;
}

/** All location kinds incl. hidden ones (05fb7b20). */
export const useLocationKinds = () =>
  useQuery({
    queryKey: ["location-kinds"],
    queryFn: () =>
      apiFetch("/location-kinds", { schema: LocationKindList, auth: true }),
  });

/** "08:00–12:00, 13:00–17:00" or "geschlossen" for one weekday. */
export function dayText(hours: OpeningHours, day: Weekday): string {
  const ranges = hours
    .filter((r) => r.weekday === day)
    .sort((a, b) => a.start.localeCompare(b.start))
    .map((r) => `${r.start}–${r.end}`);
  return ranges.length ? ranges.join(", ") : "geschlossen";
}

/** Compact week: consecutive days with identical hours are merged ("Mo–Fr 07:30–19:00"). */
export function compactWeek(hours: OpeningHours): string[] {
  if (hours.length === 0) return ["geschlossen"];
  const lines: string[] = [];
  let i = 0;
  while (i < WEEKDAYS.length) {
    const day = WEEKDAYS[i] as Weekday;
    const text = dayText(hours, day);
    let j = i;
    while (
      j + 1 < WEEKDAYS.length &&
      dayText(hours, WEEKDAYS[j + 1] as Weekday) === text
    )
      j++;
    if (text !== "geschlossen") {
      const last = WEEKDAYS[j] as Weekday;
      lines.push(
        `${SHORT_DAY[day]}${j > i ? `–${SHORT_DAY[last]}` : ""} ${text}`,
      );
    }
    i = j + 1;
  }
  return lines;
}

export function sortedByName(list: Location[]): Location[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name, "de"));
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("de-DE", {
    timeZone: "Europe/Berlin",
    dateStyle: "medium",
    timeStyle: "short",
  });
}
