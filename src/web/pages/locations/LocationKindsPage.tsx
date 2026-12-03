import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { type AuditEntry, LocationKindHistory } from "#shared/locations.js";
import { CatalogCard } from "@/components/CatalogCard";
import { PageShell } from "@/components/PageShell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch } from "@/lib/api";
import { formatDateTime, useLocationKinds } from "@/lib/locations";
import { useCan } from "@/lib/permissions";

/** One line per change of a kind, e.g. „umbenannt: Lager → Außenlager“. */
export function kindChangeText(
  entry: AuditEntry,
  nameOf: (id: string | undefined) => string,
): string {
  const name = entry.changes.name as { from: unknown; to: unknown } | undefined;
  switch (entry.action) {
    case "created":
      return `Art angelegt: ${String(name?.to ?? nameOf(entry.entityId))}`;
    case "updated":
      return name
        ? `umbenannt: ${String(name.from)} → ${String(name.to)}`
        : `geändert: ${nameOf(entry.entityId)}`;
    case "deactivated":
      return `ausgeblendet: ${nameOf(entry.entityId)}`;
    case "reactivated":
      return `wieder eingeblendet: ${nameOf(entry.entityId)}`;
    default:
      return `${entry.action}: ${nameOf(entry.entityId)}`;
  }
}

function KindHistory() {
  const kinds = useLocationKinds();
  const history = useQuery({
    queryKey: ["location-kinds", "history"],
    queryFn: () =>
      apiFetch("/location-kinds/history", {
        schema: LocationKindHistory,
        auth: true,
      }),
  });
  const nameOf = (id: string | undefined) =>
    kinds.data?.items.find((k) => k.id === id)?.name ?? "unbekannt";
  return (
    <Card>
      <CardHeader>
        <CardTitle>Verlauf</CardTitle>
      </CardHeader>
      <CardContent className="text-sm">
        {history.isPending && (
          <p className="text-muted-foreground">Verlauf wird geladen …</p>
        )}
        {history.isError && (
          <p className="text-destructive">
            Verlauf konnte nicht geladen werden.
          </p>
        )}
        {history.data?.entries.length === 0 && (
          <p className="text-muted-foreground">Noch keine Änderungen.</p>
        )}
        <ul aria-label="Verlauf der Standort-Arten" className="grid gap-2">
          {history.data?.entries.map((entry) => (
            <li key={entry.id} className="border-b pb-2 last:border-0">
              <span className="font-medium">
                {kindChangeText(entry, nameOf)}
              </span>
              <span className="block text-caption text-ink-2">
                {formatDateTime(entry.occurredAt)}
                {entry.actorEmail ? ` · ${entry.actorEmail}` : ""}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** /standorte/arten — Standort-Arten pflegen (story 05fb7b20). */
export function LocationKindsPage() {
  const canManage = useCan("locations.manage");
  return (
    <PageShell>
      <Link to="/standorte" className="text-sm underline underline-offset-4">
        ← Alle Standorte
      </Link>
      <div>
        <h1 className="font-heading text-h3 font-bold">Standort-Arten</h1>
        <p className="text-muted-foreground">
          Ausgeblendete Arten bleiben an ihren Standorten, sind aber für neue
          Standorte nicht mehr wählbar.
        </p>
      </div>
      {!canManage ? (
        <Alert variant="destructive">
          <AlertDescription>
            Dir fehlt das Recht, Standort-Arten zu pflegen.
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <CatalogCard
            path="location-kinds"
            title="Arten"
            singular="Art"
            newLabel="Neue Art"
            offLabel="Ausblenden"
            onLabel="Einblenden"
            alsoInvalidate={["locations", "location", "location-history"]}
          />
          <KindHistory />
        </>
      )}
    </PageShell>
  );
}
