import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { addDays, formatDate, isoWeek } from "#shared/availability.js";
import { MAX_PUBLISH_WEEKS, PublicationList } from "#shared/schedule.js";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { apiFetch } from "@/lib/api";
import { formatDateTime } from "@/lib/locations";

/** Weeks offered before and after the shown week. */
const RANGE = 12;
export const NOTHING_PUBLISHED =
  "In diesem Zeitraum ist keine Woche veröffentlicht. Es gibt nichts zu drucken.";

export const weekLabel = (start: string) =>
  `KW ${isoWeek(start)} · ${formatDate(start, false)}–${formatDate(addDays(start, 6), false)}`;

const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

/** Choose the weeks for the notice (story 1dbc152e). */
export function PrintDialog({
  start,
  onClose,
}: {
  /** Monday of the shown week — preset of „Von Woche“ */
  start: string;
  onClose: () => void;
}) {
  const titleId = useId();
  const firstField = useRef<HTMLSelectElement>(null);
  const navigate = useNavigate();
  const [from, setFrom] = useState(start);
  const [weeks, setWeeks] = useState(1);
  const list = useQuery({
    queryKey: ["schedule-publications", from, weeks],
    queryFn: () =>
      apiFetch(`/schedule/publications?from=${from}&weeks=${weeks}`, {
        schema: PublicationList,
        auth: true,
      }),
  });

  useEffect(() => {
    const before = document.activeElement;
    firstField.current?.focus();
    const onKey = (ev: KeyboardEvent) => ev.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      (before as HTMLElement | null)?.focus?.();
    };
  }, [onClose]);

  const options = Array.from({ length: 2 * RANGE + 1 }, (_, i) =>
    addDays(start, (i - RANGE) * 7),
  );
  const anyPublished = list.data?.weeks.some((w) => w.publication) ?? false;

  return (
    <div className="fixed inset-0 z-20 flex items-start justify-center overflow-y-auto bg-ink/30 p-4 pt-16">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="grid w-full max-w-lg gap-4 rounded-xl border bg-background p-5 shadow-lg"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="font-heading text-lg font-semibold">
            Drucken / PDF
          </h2>
          <Button
            size="sm"
            variant="ghost"
            onClick={onClose}
            aria-label="Schließen"
          >
            ✕
          </Button>
        </div>
        <p className="text-muted-foreground">
          Gedruckt wird der veröffentlichte Stand, je Standort und Woche eine
          Seite.
        </p>
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <div className="grid gap-1.5">
            <Label htmlFor={`${titleId}-from`}>Von Woche</Label>
            <select
              ref={firstField}
              id={`${titleId}-from`}
              className={selectClass}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            >
              {options.map((o) => (
                <option key={o} value={o}>
                  {weekLabel(o)}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${titleId}-weeks`}>Anzahl Wochen</Label>
            <select
              id={`${titleId}-weeks`}
              className={selectClass}
              value={weeks}
              onChange={(e) => setWeeks(Number(e.target.value))}
            >
              {Array.from({ length: MAX_PUBLISH_WEEKS }, (_, i) => i + 1).map(
                (n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ),
              )}
            </select>
          </div>
        </div>
        {list.isPending && (
          <p className="text-muted-foreground">Wochen werden geladen …</p>
        )}
        {list.isError && (
          <Alert variant="destructive">
            <AlertDescription>
              Wochen konnten nicht geladen werden.
            </AlertDescription>
          </Alert>
        )}
        {list.data && (
          <ul aria-label="Gewählte Wochen" className="grid gap-1 text-sm">
            {list.data.weeks.map((w) => (
              <li
                key={w.start}
                className="flex flex-wrap justify-between gap-2"
              >
                <span className="font-medium">{weekLabel(w.start)}</span>
                <span
                  className={
                    w.publication ? "text-ink-2" : "text-muted-foreground"
                  }
                >
                  {w.publication
                    ? `veröffentlicht am ${formatDateTime(w.publication.publishedAt)}`
                    : "nicht veröffentlicht"}
                </span>
              </li>
            ))}
          </ul>
        )}
        {list.data && !anyPublished && (
          <p className="text-sm text-destructive">{NOTHING_PUBLISHED}</p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!anyPublished}
            onClick={() =>
              navigate(`/schichtplan/aushang?from=${from}&weeks=${weeks}`)
            }
          >
            Druckansicht öffnen
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Abbrechen
          </Button>
        </div>
      </div>
    </div>
  );
}
