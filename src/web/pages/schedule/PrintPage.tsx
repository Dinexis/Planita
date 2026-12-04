import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import {
  addDays,
  formatDate,
  IsoDate,
  mondayOf,
  SHORT_WEEKDAY,
  weekdayOf,
} from "#shared/availability.js";
import {
  MAX_PUBLISH_WEEKS,
  type PrintDay,
  PrintPlan,
  type PrintWeek,
  todayInBerlin,
} from "#shared/schedule.js";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { ApiError, apiFetch } from "@/lib/api";
import { useCan, useMe } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { NOTHING_PUBLISHED } from "./PrintDialog";

const range = (start: string) =>
  `${formatDate(start, false)}–${formatDate(addDays(start, 6))}`;
const publishedOn = (iso: string) =>
  new Date(iso).toLocaleDateString("de-DE", {
    timeZone: "Europe/Berlin",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
const dayLabel = (date: string) =>
  `${SHORT_WEEKDAY[weekdayOf(date)]} ${formatDate(date, false)}`;
const closedText = (d: PrintDay) =>
  d.closed?.reason ? `geschlossen (${d.closed.reason})` : "geschlossen";

function Sheet({
  week,
  location,
}: {
  week: PrintWeek;
  location: PrintWeek["locations"][number];
}) {
  return (
    <section
      aria-label={`${location.name} · KW ${week.isoWeek}`}
      className="print-sheet grid gap-4 rounded-xl border bg-background p-6 print:rounded-none print:border-0 print:p-0"
    >
      <header className="flex items-start justify-between gap-4 border-b-2 border-brand pb-3">
        <div>
          <h2 className="font-heading text-h3 font-bold print:text-[18pt]">
            {location.name}
          </h2>
          <p className="font-medium">
            KW {week.isoWeek} · {range(week.start)}
          </p>
          {week.publishedAt && (
            <p className="text-caption text-ink-2">
              Veröffentlicht am {publishedOn(week.publishedAt)}
            </p>
          )}
        </div>
        <span className="font-heading text-sm font-semibold text-brand-700">
          Schichtplaner
        </span>
      </header>
      {location.days.length === 0 ? (
        <p>Keine Einteilungen in dieser Woche.</p>
      ) : (
        <table className="print-table w-full border-collapse text-left">
          <thead>
            <tr className="border-b">
              <th className="w-24 py-2 pr-3 font-semibold">Tag</th>
              <th className="w-40 py-2 pr-3 font-semibold">Schicht</th>
              <th className="py-2 font-semibold">Eingeteilt</th>
            </tr>
          </thead>
          <tbody>
            {location.days.map((d) => (
              <tr key={d.date} className="border-b align-top">
                <td className="py-2 pr-3 font-medium whitespace-nowrap">
                  {dayLabel(d.date)}
                </td>
                {d.closed ? (
                  <td colSpan={2} className="py-2 italic">
                    {closedText(d)}
                  </td>
                ) : (
                  <>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {d.shifts.map((s) => `${s.start}–${s.end}`).join(" · ")}
                    </td>
                    <td className="py-2">
                      {d.assignments.length === 0 ? (
                        <span className="text-ink-2">niemand eingeteilt</span>
                      ) : (
                        <ul>
                          {d.assignments.map((a) => (
                            <li key={`${a.name}${a.start}`}>
                              {a.name}{" "}
                              <span className="tabular-nums">
                                {a.start}–{a.end}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** /schichtplan/aushang — the notice to print or save as PDF (story 1dbc152e). */
export function PrintPage() {
  const [params] = useSearchParams();
  const canPrint = useCan("schedule.manage");
  const me = useMe();
  const parsedFrom = IsoDate.safeParse(params.get("from"));
  const from = mondayOf(parsedFrom.success ? parsedFrom.data : todayInBerlin());
  const n = Number(params.get("weeks") ?? 1);
  const weeks = Number.isInteger(n) && n >= 1 && n <= MAX_PUBLISH_WEEKS ? n : 1;
  const plan = useQuery({
    queryKey: ["schedule-print", from, weeks],
    queryFn: () =>
      apiFetch(`/schedule/print?from=${from}&weeks=${weeks}`, {
        schema: PrintPlan,
        auth: true,
      }),
    enabled: canPrint,
  });

  const published = plan.data?.weeks.filter((w) => w.published) ?? [];
  const skipped = plan.data?.weeks.filter((w) => !w.published) ?? [];
  const forbidden =
    (me.data && !canPrint) ||
    (plan.error instanceof ApiError && plan.error.status === 403);

  return (
    <main className="mx-auto grid max-w-[210mm] gap-6 p-4 print:max-w-none print:gap-0 print:p-0">
      <div className="grid gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          {published.length > 0 && (
            <Button onClick={() => window.print()}>
              Drucken / als PDF speichern
            </Button>
          )}
          <Link
            to={`/schichtplan?woche=${from}`}
            className={cn(buttonVariants({ variant: "outline" }))}
          >
            Zurück zum Schichtplan
          </Link>
        </div>
        {published.length > 0 && (
          <p className="text-muted-foreground">
            Zum Speichern als PDF wähle im Druckdialog „Als PDF speichern“.
          </p>
        )}
      </div>

      {forbidden && (
        <Alert variant="destructive">
          <AlertDescription>
            Dir fehlt das Recht, den Schichtplan zu drucken.
          </AlertDescription>
        </Alert>
      )}
      {!forbidden && (plan.isPending || me.isPending) && (
        <p className="text-muted-foreground">Aushang wird geladen …</p>
      )}
      {!forbidden && plan.isError && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center gap-3">
            Aushang konnte nicht geladen werden.
            <Button size="sm" variant="outline" onClick={() => plan.refetch()}>
              Erneut versuchen
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {plan.data && published.length === 0 && (
        <Alert>
          <AlertDescription>{NOTHING_PUBLISHED}</AlertDescription>
        </Alert>
      )}
      {published.length > 0 && skipped.length > 0 && (
        <p className="text-sm print:mb-3 print:text-[9pt]">
          Nicht enthalten:{" "}
          {skipped
            .map((w) => `KW ${w.isoWeek} (nicht veröffentlicht)`)
            .join(", ")}
        </p>
      )}
      {published.flatMap((w) =>
        w.locations.map((l) => (
          <Sheet key={`${w.start}-${l.id}`} week={w} location={l} />
        )),
      )}
    </main>
  );
}
