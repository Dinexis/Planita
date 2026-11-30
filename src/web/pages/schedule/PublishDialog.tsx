import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { addDays, formatDate, isoWeek } from "#shared/availability.js";
import { PublicationList, type PublicationWeek } from "#shared/schedule.js";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ApiError, apiFetch } from "@/lib/api";
import { formatDateTime } from "@/lib/locations";

const WEEKS = 9; // current week + 8
const weekLabel = (start: string) =>
  `KW ${isoWeek(start)} · ${formatDate(start, false)}–${formatDate(addDays(start, 6), false)}`;

function statusText(w: PublicationWeek): string {
  if (!w.publication) return "nicht veröffentlicht";
  const at = `veröffentlicht am ${formatDateTime(w.publication.publishedAt)}`;
  return w.changes.length === 0
    ? `${at} – unverändert`
    : `${at} – ${w.changes.length} ${w.changes.length === 1 ? "Änderung" : "Änderungen"}`;
}

/** Publish whole weeks for all locations (story f06c5243). */
export function PublishDialog({
  from,
  preselect,
  onClose,
}: {
  /** Monday of the current week */
  from: string;
  preselect: string | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const [checked, setChecked] = useState<string[]>(
    preselect ? [preselect] : [],
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useQuery({
    queryKey: ["schedule-publications", from],
    queryFn: () =>
      apiFetch(`/schedule/publications?from=${from}&weeks=${WEEKS}`, {
        schema: PublicationList,
        auth: true,
      }),
  });

  useEffect(() => {
    const before = document.activeElement;
    closeRef.current?.focus();
    const onKey = (ev: KeyboardEvent) => ev.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      (before as HTMLElement | null)?.focus?.();
    };
  }, [onClose]);

  const toggle = (start: string) =>
    setChecked((c) =>
      c.includes(start) ? c.filter((x) => x !== start) : [...c, start],
    );

  async function publish() {
    if (!list.data) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/schedule/publications", {
        method: "POST",
        body: {
          weeks: list.data.weeks
            .filter((w) => checked.includes(w.start))
            .map((w) => ({
              start: w.start,
              version: w.publication?.version ?? null,
            })),
        },
        auth: true,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["schedule-week"] }),
        queryClient.invalidateQueries({ queryKey: ["schedule-publications"] }),
        queryClient.invalidateQueries({ queryKey: ["schedule-history"] }),
      ]);
      onClose();
    } catch (e) {
      setError(
        e instanceof ApiError && e.code === "version_conflict"
          ? "Inzwischen von jemand anderem veröffentlicht – bitte prüfen."
          : "Veröffentlichen fehlgeschlagen. Bitte erneut versuchen.",
      );
      void list.refetch();
    } finally {
      setBusy(false);
    }
  }

  const chosen = (list.data?.weeks ?? []).filter((w) =>
    checked.includes(w.start),
  );
  return (
    <div className="fixed inset-0 z-20 flex items-start justify-center overflow-y-auto bg-ink/30 p-4 pt-16">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="grid w-full max-w-xl gap-4 rounded-xl border bg-background p-5 shadow-lg"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="font-heading text-lg font-semibold">
            Schichtplan veröffentlichen
          </h2>
          <Button
            ref={closeRef}
            size="sm"
            variant="ghost"
            onClick={onClose}
            aria-label="Schließen"
          >
            ✕
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          Gilt für alle Standorte. Danach werden Änderungen als „seit
          Veröffentlichung geändert“ markiert.
        </p>
        {list.isPending && (
          <p className="text-sm text-muted-foreground">
            Wochen werden geladen …
          </p>
        )}
        {list.isError && (
          <p className="text-sm text-destructive">
            Wochen konnten nicht geladen werden.
          </p>
        )}
        {list.data && (
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Wochen</legend>
            {list.data.weeks.map((w) => (
              <label key={w.start} className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 rounded-xs accent-brand-700"
                  checked={checked.includes(w.start)}
                  onChange={() => toggle(w.start)}
                />
                <span>
                  <span className="font-medium">{weekLabel(w.start)}</span>
                  <span className="block text-caption text-ink-2">
                    {statusText(w)}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {chosen
          .filter((w) => w.publication && w.changes.length > 0)
          .map((w) => (
            <div key={w.start} className="grid gap-1 rounded-md border p-2">
              <span className="text-sm font-medium">
                Änderungen seit Veröffentlichung – KW {isoWeek(w.start)}
              </span>
              <ul
                aria-label={`Änderungen KW ${isoWeek(w.start)}`}
                className="grid gap-0.5 text-caption"
              >
                {w.changes.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          ))}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || chosen.length === 0} onClick={publish}>
            {chosen.length === 1
              ? "Veröffentlichen (1 Woche)"
              : `Veröffentlichen (${chosen.length} Wochen)`}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Abbrechen
          </Button>
        </div>
      </div>
    </div>
  );
}
