import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { MAX_CLOSE_DAYS, type ScheduleLocation } from "#shared/schedule.js";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, apiFetch } from "@/lib/api";
import { todayInBerlin } from "@/lib/time";

export type CloseMode = "close" | "reopen";

const span = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

/** Close (or reopen) days for several locations at once (story 9ebfc3d5). */
export function CloseDaysDialog({
  locations,
  mode: initialMode = "close",
  preset,
  onClose,
}: {
  locations: ScheduleLocation[];
  mode?: CloseMode;
  /** prefill: one day and one location (from the day head) */
  preset?: { date: string; locationId: string };
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const titleId = useId();
  const firstField = useRef<HTMLInputElement>(null);
  const today = todayInBerlin();
  const [mode, setMode] = useState<CloseMode>(initialMode);
  const [from, setFrom] = useState(preset?.date ?? "");
  const [to, setTo] = useState(preset?.date ?? "");
  const [chosen, setChosen] = useState<string[]>(
    preset ? [preset.locationId] : locations.map((l) => l.id),
  );
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{
    count: number;
    names: string[];
  } | null>(null);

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

  const end = to || from;
  const problem = !from
    ? "Bitte ein Datum wählen."
    : from < today
      ? "Vergangene Tage lassen sich nicht ändern."
      : end < from
        ? "Das Ende muss nach dem Beginn liegen."
        : span(from, end) > MAX_CLOSE_DAYS
          ? `Höchstens ${MAX_CLOSE_DAYS} Tage auf einmal.`
          : chosen.length === 0
            ? "Bitte mindestens einen Standort wählen."
            : null;

  async function submit(removeAssignments = false) {
    if (problem) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(
        mode === "close" ? "/schedule/closures" : "/schedule/closures/reopen",
        {
          method: "POST",
          body:
            mode === "close"
              ? {
                  from,
                  to: end,
                  locationIds: chosen,
                  reason: reason.trim() || null,
                  ...(removeAssignments ? { removeAssignments: true } : {}),
                }
              : { from, to: end, locationIds: chosen },
          auth: true,
        },
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["schedule-week"] }),
        queryClient.invalidateQueries({ queryKey: ["overrides"] }),
        queryClient.invalidateQueries({ queryKey: ["schedule-history"] }),
      ]);
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.code === "has_assignments") {
        const b = e.body as { count?: number; names?: string[] } | null;
        setPending({ count: b?.count ?? 0, names: b?.names ?? [] });
      } else {
        setError(
          mode === "close"
            ? "Schließen fehlgeschlagen. Bitte erneut versuchen."
            : "Öffnen fehlgeschlagen. Bitte erneut versuchen.",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  const toggle = (id: string) =>
    setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const title = mode === "close" ? "Tage schließen" : "Tage wieder öffnen";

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
            {title}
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
        <fieldset aria-label="Aktion" className="flex flex-wrap gap-1">
          <Button
            type="button"
            size="sm"
            variant={mode === "close" ? "default" : "outline"}
            aria-pressed={mode === "close"}
            onClick={() => {
              setMode("close");
              setPending(null);
            }}
          >
            Schließen
          </Button>
          <Button
            type="button"
            size="sm"
            variant={mode === "reopen" ? "default" : "outline"}
            aria-pressed={mode === "reopen"}
            onClick={() => {
              setMode("reopen");
              setPending(null);
            }}
          >
            Wieder öffnen
          </Button>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor={`${titleId}-from`}>Von</Label>
            <Input
              ref={firstField}
              id={`${titleId}-from`}
              type="date"
              min={today}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${titleId}-to`}>Bis (leer = ein Tag)</Label>
            <Input
              id={`${titleId}-to`}
              type="date"
              min={from || today}
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </div>
        </div>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">Standorte</legend>
          {locations.map((l) => (
            <label key={l.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 rounded-xs accent-brand-700"
                checked={chosen.includes(l.id)}
                onChange={() => toggle(l.id)}
              />
              {l.name}
            </label>
          ))}
        </fieldset>
        {mode === "close" && (
          <div className="grid gap-1.5">
            <Label htmlFor={`${titleId}-reason`}>Grund (optional)</Label>
            <Input
              id={`${titleId}-reason`}
              maxLength={80}
              placeholder="z. B. Weihnachten"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        )}
        {from && problem && (
          <p className="text-sm text-destructive">{problem}</p>
        )}
        {pending ? (
          <fieldset
            aria-label="Einteilungen entfernen"
            className="grid gap-2 rounded-md border border-magenta/40 bg-magenta-100 p-2 text-sm"
          >
            <span>
              {pending.count}{" "}
              {pending.count === 1 ? "Einteilung wird" : "Einteilungen werden"}{" "}
              entfernt
              {pending.names.length > 0 && ` (${pending.names.join(", ")})`}.
            </span>
            <span className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="destructive"
                disabled={busy}
                onClick={() => submit(true)}
              >
                Ja, entfernen und schließen
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setPending(null)}
              >
                Abbrechen
              </Button>
            </span>
          </fieldset>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || !!problem} onClick={() => submit()}>
              {title}
            </Button>
            <Button variant="ghost" onClick={onClose}>
              Abbrechen
            </Button>
          </div>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </div>
    </div>
  );
}
