import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router";
import type { OpeningHours } from "#shared/locations.js";
import {
  Location,
  LocationHistory,
  WEEKDAY_LABELS,
  WEEKDAYS,
} from "#shared/locations.js";
import { Staffing, type StaffingWindow } from "#shared/staffing.js";
import { PageShell } from "@/components/PageShell";
import {
  pendingAssignments,
  RemoveAssignmentsConfirm,
} from "@/components/RemoveAssignmentsConfirm";
import { StaffingOverview } from "@/components/StaffingOverview";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Pill } from "@/components/ui/pill";
import { ApiError, apiFetch } from "@/lib/api";
import { AUDIT_ACTION_LABELS } from "@/lib/audit";
import { useCatalog } from "@/lib/employees";
import {
  compactWeek,
  dayText,
  formatDateTime,
  historyKindText,
  kindText,
} from "@/lib/locations";
import { useCan, useCanAny } from "@/lib/permissions";
import { ExceptionsCard } from "./ExceptionsCard";

const ACTION_LABELS = AUDIT_ACTION_LABELS;
const FIELD_LABELS: Record<string, string> = {
  name: "Name",
  kind: "Art",
  openingHours: "Öffnungszeiten",
  active: "Status",
  staffing: "Besetzungsbedarf",
};

function formatValue(field: string, value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (field === "kind") return historyKindText(String(value));
  if (field === "active") return value ? "aktiv" : "deaktiviert";
  if (field === "openingHours")
    return compactWeek(value as OpeningHours).join("; ");
  return String(value);
}

function History({ id }: { id: string }) {
  const history = useQuery({
    queryKey: ["location-history", id],
    queryFn: () =>
      apiFetch(`/locations/${id}/history`, {
        schema: LocationHistory,
        auth: true,
      }),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Änderungsverlauf</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm">
        {history.isPending && (
          <p className="text-muted-foreground">Verlauf wird geladen …</p>
        )}
        {history.isError && (
          <p className="text-destructive">
            Verlauf konnte nicht geladen werden.
          </p>
        )}
        {history.data?.entries.length === 0 && (
          <p className="text-muted-foreground">Noch keine Einträge.</p>
        )}
        <ol className="grid gap-3">
          {history.data?.entries.map((entry) => (
            <li key={entry.id} className="border-b pb-3 last:border-0">
              <div>
                <span className="font-medium">
                  {ACTION_LABELS[entry.action]}
                </span>{" "}
                von {entry.actorEmail ?? "unbekannt"} am{" "}
                {formatDateTime(entry.occurredAt)}
              </div>
              {entry.action === "updated" && (
                <ul className="mt-1 text-muted-foreground">
                  {Object.entries(entry.changes).map(([field, change]) => (
                    <li key={field}>
                      {FIELD_LABELS[field] ?? field}
                      {field === "staffing"
                        ? " geändert"
                        : `: ${formatValue(field, change.from)} → ${formatValue(field, change.to)}`}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

/** "Mo 07:30–19:00 · 2 Personen, davon 2 Kundenbereich" (story 4a6e2b45). */
function QualificationDemand({
  windows,
}: {
  windows: readonly StaffingWindow[];
}) {
  const catalog = useCatalog("qualifications");
  const withNeeds = windows.filter((w) => (w.qualifications ?? []).length > 0);
  if (withNeeds.length === 0) return null;
  const name = (id: string) => {
    const q = catalog.data?.items.find((x) => x.id === id);
    return q ? `${q.name}${q.active ? "" : " (deaktiviert)"}` : "Qualifikation";
  };
  return (
    <div className="mt-4 grid gap-1">
      <span className="font-medium">Qualifikationsbedarf</span>
      <ul aria-label="Qualifikationsbedarf" className="grid gap-0.5">
        {withNeeds.map((w) => (
          <li key={`${w.weekday}-${w.start}-${w.end}`} className="tabular-nums">
            {WEEKDAY_LABELS[w.weekday]} {w.start}–{w.end} · {w.people}{" "}
            {w.people === 1 ? "Person" : "Personen"}, davon{" "}
            {(w.qualifications ?? [])
              .map((q) => `${q.min} ${name(q.qualificationId)}`)
              .join(", ")}
          </li>
        ))}
      </ul>
    </div>
  );
}

function StaffingCard({
  location,
  editable,
}: {
  location: Location;
  /** false: read only (Planungsassistenz, 49452a82) */
  editable: boolean;
}) {
  const staffing = useQuery({
    queryKey: ["staffing", location.id],
    queryFn: () =>
      apiFetch(`/locations/${location.id}/staffing`, {
        schema: Staffing,
        auth: true,
      }),
  });
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <CardTitle>Besetzungsbedarf</CardTitle>
        {editable && (
          <Link
            to={`/standorte/${location.id}/bedarf`}
            className={buttonVariants({ variant: "outline", size: "sm" })}
            aria-label="Besetzungsbedarf bearbeiten"
          >
            Bearbeiten
          </Link>
        )}
      </CardHeader>
      <CardContent className="text-sm">
        {staffing.isPending && (
          <p className="text-muted-foreground">
            Besetzungsbedarf wird geladen …
          </p>
        )}
        {staffing.isError && (
          <p className="text-destructive">
            Besetzungsbedarf konnte nicht geladen werden.
          </p>
        )}
        {staffing.data?.windows.length === 0 && (
          <p className="text-muted-foreground">
            Noch kein Besetzungsbedarf hinterlegt.
          </p>
        )}
        {staffing.data && staffing.data.windows.length > 0 && (
          <StaffingOverview
            openingHours={location.openingHours}
            windows={staffing.data.windows}
          />
        )}
        {staffing.data && (
          <QualificationDemand windows={staffing.data.windows} />
        )}
      </CardContent>
    </Card>
  );
}

export function LocationDetailPage() {
  const { id = "" } = useParams();
  const canManage = useCan("locations.manage");
  const canPlan = useCan("schedule.manage");
  const canSee = useCanAny("schedule.read", "schedule.manage");
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);

  const query = useQuery({
    queryKey: ["location", id],
    queryFn: () =>
      apiFetch(`/locations/${id}`, { schema: Location, auth: true }),
    retry: false,
  });

  const toggle = useMutation({
    mutationFn: ({
      location,
      removeAssignments,
    }: {
      location: Location;
      removeAssignments?: boolean;
    }) =>
      apiFetch(
        `/locations/${location.id}/${location.active ? "deactivate" : "reactivate"}`,
        {
          method: "POST",
          body: {
            version: location.version,
            ...(removeAssignments ? { removeAssignments: true } : {}),
          },
          schema: Location,
          auth: true,
        },
      ),
    onSettled: () => {
      setConfirming(false);
      void queryClient.invalidateQueries({ queryKey: ["schedule-week"] });
      void queryClient.invalidateQueries({ queryKey: ["location", id] });
      void queryClient.invalidateQueries({ queryKey: ["locations"] });
      void queryClient.invalidateQueries({
        queryKey: ["location-history", id],
      });
    },
  });

  if (query.isPending)
    return (
      <PageShell>
        <p className="text-muted-foreground">Standort wird geladen …</p>
      </PageShell>
    );
  if (query.isError) {
    const missing =
      query.error instanceof ApiError && query.error.status === 404;
    return (
      <PageShell>
        <Alert variant="destructive">
          <AlertDescription>
            {missing
              ? "Diesen Standort gibt es nicht (mehr)."
              : "Standort konnte nicht geladen werden."}
          </AlertDescription>
        </Alert>
        <Link to="/standorte" className="underline underline-offset-4">
          Zur Übersicht
        </Link>
      </PageShell>
    );
  }

  const location = query.data;
  const conflict =
    toggle.error instanceof ApiError &&
    toggle.error.code === "version_conflict";
  return (
    <PageShell>
      <Link to="/standorte" className="text-sm underline underline-offset-4">
        ← Alle Standorte
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-heading text-h3 font-bold">{location.name}</h1>
        {!location.active && <Pill>deaktiviert</Pill>}
      </div>
      <p className="text-muted-foreground">{kindText(location)}</p>

      <Card>
        <CardHeader>
          <CardTitle>Öffnungszeiten</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
            {WEEKDAYS.map((day) => (
              <div key={day} className="contents">
                <dt className="text-muted-foreground">{WEEKDAY_LABELS[day]}</dt>
                <dd>{dayText(location.openingHours, day)}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      {canManage && (
        <div className="flex flex-wrap items-center gap-3">
          <Link
            to={`/standorte/${location.id}/bearbeiten`}
            className={buttonVariants()}
          >
            Bearbeiten
          </Link>
          {!confirming ? (
            <Button variant="outline" onClick={() => setConfirming(true)}>
              {location.active ? "Deaktivieren" : "Reaktivieren"}
            </Button>
          ) : (
            <fieldset
              aria-label="Bestätigung"
              className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm"
            >
              {location.active
                ? "Standort deaktivieren? Mitarbeiter sehen ihn dann nicht mehr."
                : "Standort wieder aktivieren?"}
              <Button
                size="sm"
                disabled={toggle.isPending}
                onClick={() => toggle.mutate({ location: location })}
              >
                {location.active ? "Ja, deaktivieren" : "Ja, reaktivieren"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setConfirming(false)}
              >
                Abbrechen
              </Button>
            </fieldset>
          )}
        </div>
      )}
      {pendingAssignments(toggle.error) !== null && (
        <RemoveAssignmentsConfirm
          count={pendingAssignments(toggle.error) as number}
          busy={toggle.isPending}
          onConfirm={() =>
            toggle.mutate({ location: location, removeAssignments: true })
          }
          onCancel={() => toggle.reset()}
        />
      )}
      {toggle.isError && pendingAssignments(toggle.error) === null && (
        <Alert variant="destructive">
          <AlertDescription>
            {conflict
              ? "Der Standort wurde inzwischen von jemand anderem geändert. Die Ansicht zeigt jetzt den aktuellen Stand — bitte erneut versuchen."
              : "Aktion fehlgeschlagen. Bitte erneut versuchen."}
          </AlertDescription>
        </Alert>
      )}

      {(canManage || canSee) && (
        <StaffingCard location={location} editable={canManage} />
      )}

      {canSee && <ExceptionsCard location={location} editable={canPlan} />}

      {canManage && <History id={location.id} />}
    </PageShell>
  );
}
