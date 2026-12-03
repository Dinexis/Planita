import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { CatalogEntry, CatalogInput, CatalogList } from "#shared/catalogs.js";
import { FormField } from "@/components/FormField";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Pill } from "@/components/ui/pill";
import { ApiError, apiFetch } from "@/lib/api";

export function errorText(e: unknown): string {
  if (e instanceof ApiError && e.code === "name_taken")
    return "Diesen Namen gibt es in der Liste schon.";
  if (e instanceof ApiError && e.code === "version_conflict")
    return "Der Eintrag wurde inzwischen von jemand anderem geändert. Die Liste zeigt jetzt den aktuellen Stand — bitte erneut versuchen.";
  if (e instanceof ApiError && e.code === "last_active_kind")
    return "Die letzte aktive Art kann nicht ausgeblendet werden – es muss immer eine wählbar sein.";
  if (e instanceof ApiError && e.code === "contract_type_in_use")
    return "Der Vertragstyp wird von Mitarbeitern genutzt — die Stunden können nicht mehr geändert werden. Lege für andere Stunden einen neuen Vertragstyp an.";
  return "Speichern fehlgeschlagen. Bitte erneut versuchen.";
}

/** Name-only form for adding or renaming an entry (same schema as the API). */
export function NameForm({
  id,
  label,
  initial,
  submitLabel,
  onSave,
  onCancel,
}: {
  id: string;
  label: string;
  initial: string;
  submitLabel: string;
  onSave: (name: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const form = useForm<CatalogInput>({
    resolver: zodResolver(CatalogInput),
    defaultValues: { name: initial },
  });
  const [error, setError] = useState<string | null>(null);
  const submit = form.handleSubmit(async ({ name }) => {
    setError(null);
    try {
      await onSave(name);
      form.reset({ name: onCancel ? name : "" });
    } catch (e) {
      if (e instanceof ApiError && e.code === "name_taken")
        form.setError("name", { message: errorText(e) });
      else setError(errorText(e));
    }
  });
  return (
    <form onSubmit={submit} noValidate className="grid gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <FormField
            id={id}
            label={label}
            error={form.formState.errors.name?.message}
            {...form.register("name")}
          />
        </div>
        <Button
          type="submit"
          size="sm"
          disabled={form.formState.isSubmitting}
          className="mb-0.5"
        >
          {submitLabel}
        </Button>
        {onCancel && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={onCancel}
            className="mb-0.5"
          >
            Abbrechen
          </Button>
        )}
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </form>
  );
}

export function ActiveToggle({
  showInactive,
  onChange,
  id,
}: {
  showInactive: boolean;
  onChange: (v: boolean) => void;
  id: string;
}) {
  return (
    <label htmlFor={id} className="flex items-center gap-2 text-sm">
      <input
        id={id}
        type="checkbox"
        className="size-4 rounded-xs accent-brand-700"
        checked={showInactive}
        onChange={(e) => onChange(e.target.checked)}
      />
      Deaktivierte anzeigen
    </label>
  );
}

/**
 * A name-only list (Auswahllisten, Standort-Arten): add, rename, hide, show.
 * `path` is the API path without slash and the query key.
 */
export function CatalogCard({
  path,
  title,
  singular,
  newLabel,
  offLabel = "Deaktivieren",
  onLabel = "Reaktivieren",
  alsoInvalidate = [],
}: {
  path: string;
  title: string;
  singular: string;
  newLabel: string;
  offLabel?: string;
  onLabel?: string;
  /** further queries showing these names, e.g. locations for their kind */
  alsoInvalidate?: string[];
}) {
  const kind = path;
  const labels = { title, singular };
  const query = useQuery({
    queryKey: [path],
    queryFn: () => apiFetch(`/${path}`, { schema: CatalogList, auth: true }),
  });
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refresh = () =>
    Promise.all(
      [path, ...alsoInvalidate].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    );

  async function toggle(entry: CatalogEntry) {
    setError(null);
    try {
      await apiFetch(
        `/${kind}/${entry.id}/${entry.active ? "deactivate" : "reactivate"}`,
        {
          method: "POST",
          body: { version: entry.version },
          schema: CatalogEntry,
          auth: true,
        },
      );
    } catch (e) {
      setError(errorText(e));
    }
    await refresh();
  }

  const items = (query.data?.items ?? []).filter(
    (i) => showInactive || i.active,
  );
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <CardTitle>{labels.title}</CardTitle>
        <ActiveToggle
          id={`${kind}-inactive`}
          showInactive={showInactive}
          onChange={setShowInactive}
        />
      </CardHeader>
      <CardContent className="grid gap-4 text-sm">
        {query.isPending && (
          <p className="text-muted-foreground">Wird geladen …</p>
        )}
        {query.isError && (
          <p className="text-destructive">
            {labels.title} konnten nicht geladen werden.
          </p>
        )}
        {query.data && items.length === 0 && (
          <p className="text-muted-foreground">Noch keine Einträge.</p>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <ul className="grid gap-2">
          {items.map((entry) => (
            <li key={entry.id} className="border-b pb-2 last:border-0">
              {editing === entry.id ? (
                <NameForm
                  id={`${kind}-${entry.id}`}
                  label={`${labels.singular} umbenennen`}
                  initial={entry.name}
                  submitLabel="Speichern"
                  onCancel={() => setEditing(null)}
                  onSave={async (name) => {
                    try {
                      await apiFetch(`/${kind}/${entry.id}`, {
                        method: "PUT",
                        body: { name, version: entry.version },
                        schema: CatalogEntry,
                        auth: true,
                      });
                      setEditing(null);
                    } finally {
                      await refresh();
                    }
                  }}
                />
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    {entry.name}
                    {!entry.active && <Pill>deaktiviert</Pill>}
                  </span>
                  <span className="flex gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setEditing(entry.id)}
                      aria-label={`${entry.name} umbenennen`}
                    >
                      Umbenennen
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => toggle(entry)}
                      aria-label={`${entry.name} ${(entry.active ? offLabel : onLabel).toLowerCase()}`}
                    >
                      {entry.active ? offLabel : onLabel}
                    </Button>
                  </span>
                </div>
              )}
            </li>
          ))}
        </ul>
        <NameForm
          id={`${kind}-new`}
          label={newLabel}
          initial=""
          submitLabel="Hinzufügen"
          onSave={async (name) => {
            await apiFetch(`/${kind}`, {
              method: "POST",
              body: { name },
              schema: CatalogEntry,
              auth: true,
            });
            await refresh();
          }}
        />
      </CardContent>
    </Card>
  );
}
