import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import type { AuditEntry } from "#shared/locations.js";
import {
  ROLES_MANAGE,
  RolesHistory,
  RolesListResponse,
  RoleUser,
} from "#shared/roles.js";
import { PageShell } from "@/components/PageShell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ApiError, apiFetch } from "@/lib/api";
import { formatDateTime } from "@/lib/locations";
import { useCan } from "@/lib/permissions";

const LIST_KEY = ["roles", "users"];
const HISTORY_KEY = ["roles", "history"];

const CONFLICT =
  "Jemand anderes hat die Rollen dieser Person gerade geändert. Der aktuelle Stand ist geladen.";
const LAST_MANAGER =
  "Mindestens eine Person muss Rollen vergeben dürfen. Gib die Rolle Planerin zuerst jemand anderem.";

type Notice = { kind: "ok" | "error"; text: string };

/** One history line, e.g. „ben@…: Rolle gegeben: Planungsassistenz“. */
export function roleChangeText(
  entry: AuditEntry,
  emailOf: (id?: string) => string,
) {
  const role = entry.changes.role as { from: unknown; to: unknown } | undefined;
  const verb =
    entry.action === "role_revoked" ? "Rolle entzogen" : "Rolle gegeben";
  const name = String(
    (entry.action === "role_revoked" ? role?.from : role?.to) ?? "?",
  );
  return `${emailOf(entry.entityId)}: ${verb}: ${name}`;
}

function RolesTable({ data }: { data: RolesListResponse }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const managerRoles = data.roles
    .filter((r) => r.managesRoles)
    .map((r) => r.id);
  const managers = data.users.filter((u) =>
    u.roleIds.some((id) => managerRoles.includes(id)),
  );

  const replaceRow = (row: RoleUser) =>
    queryClient.setQueryData<RolesListResponse>(LIST_KEY, (old) =>
      old
        ? { ...old, users: old.users.map((u) => (u.id === row.id ? row : u)) }
        : old,
    );

  async function toggle(user: RoleUser, roleId: string, on: boolean) {
    const roleIds = on
      ? [...user.roleIds, roleId]
      : user.roleIds.filter((id) => id !== roleId);
    setBusy(user.id);
    setNotice(null);
    try {
      const saved = await apiFetch(`/roles/users/${user.id}`, {
        method: "PUT",
        body: { roleIds, version: user.version },
        schema: RoleUser,
        auth: true,
      });
      replaceRow(saved);
      setNotice({
        kind: "ok",
        text: `Rollen von ${user.email} gespeichert. Wirkt spätestens in 15 Minuten.`,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: LIST_KEY }),
        queryClient.invalidateQueries({ queryKey: HISTORY_KEY }),
      ]);
    } catch (e) {
      const current = (e as ApiError).body as { current?: unknown } | null;
      const parsed = RoleUser.safeParse(current?.current);
      if (parsed.success) replaceRow(parsed.data);
      setNotice({
        kind: "error",
        text:
          e instanceof ApiError && e.code === "version_conflict"
            ? CONFLICT
            : e instanceof ApiError && e.code === "last_role_manager"
              ? LAST_MANAGER
              : "Speichern fehlgeschlagen. Bitte erneut versuchen.",
      });
      if (!parsed.success)
        await queryClient.invalidateQueries({ queryKey: LIST_KEY });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Personen</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b text-left">
                <th className="py-2 pr-4 font-medium">E-Mail</th>
                {data.roles.map((r) => (
                  <th key={r.id} className="px-2 py-2 text-center font-medium">
                    {r.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.users.map((u) => (
                <tr
                  key={u.id}
                  className="border-b last:border-0"
                  aria-busy={busy === u.id}
                >
                  <td className="py-2 pr-4 break-all">{u.email}</td>
                  {data.roles.map((r) => {
                    const checked = u.roleIds.includes(r.id);
                    const onlyManager =
                      r.managesRoles &&
                      checked &&
                      managers.length === 1 &&
                      managers[0]?.id === u.id &&
                      u.roleIds.filter((id) => managerRoles.includes(id))
                        .length === 1;
                    return (
                      <td key={r.id} className="px-2 py-2 text-center">
                        <input
                          type="checkbox"
                          className="size-4 rounded-xs accent-brand-700"
                          aria-label={`${r.name} für ${u.email}`}
                          title={
                            onlyManager
                              ? "Einzige Person, die Rollen vergeben darf"
                              : undefined
                          }
                          aria-describedby={
                            onlyManager ? "only-manager-hint" : undefined
                          }
                          checked={checked}
                          disabled={busy !== null || onlyManager}
                          onChange={(e) => toggle(u, r.id, e.target.checked)}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {managers.length === 1 && (
          <p id="only-manager-hint" className="text-caption text-ink-2">
            {managers[0]?.email} ist die einzige Person, die Rollen vergeben
            darf. Diese Rolle lässt sich erst entziehen, wenn jemand anderes sie
            auch hat.
          </p>
        )}
        <p role="status" className="min-h-5">
          {notice?.kind === "ok" && notice.text}
        </p>
        {notice?.kind === "error" && (
          <Alert variant="destructive">
            <AlertDescription>{notice.text}</AlertDescription>
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}

function RolesHistoryCard({ data }: { data: RolesListResponse }) {
  const history = useQuery({
    queryKey: HISTORY_KEY,
    queryFn: () =>
      apiFetch("/roles/history", { schema: RolesHistory, auth: true }),
  });
  const emailOf = (id?: string) =>
    data.users.find((u) => u.id === id)?.email ?? "gelöschtes Konto";
  return (
    <Card>
      <CardContent className="text-sm">
        <details>
          <summary className="cursor-pointer py-2 font-heading font-semibold">
            Änderungsverlauf
          </summary>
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
          <ul aria-label="Verlauf der Rollen" className="grid gap-2 pt-2">
            {history.data?.entries.map((entry) => (
              <li key={entry.id} className="border-b pb-2 last:border-0">
                <span className="font-medium">
                  {roleChangeText(entry, emailOf)}
                </span>
                <span className="block text-caption text-ink-2">
                  {formatDateTime(entry.occurredAt)}
                  {` · ${entry.actorEmail ?? "Betrieb"}`}
                </span>
              </li>
            ))}
          </ul>
        </details>
      </CardContent>
    </Card>
  );
}

function RolesContent() {
  const list = useQuery({
    queryKey: LIST_KEY,
    queryFn: () =>
      apiFetch("/roles/users", { schema: RolesListResponse, auth: true }),
  });
  if (list.isPending)
    return <p className="text-muted-foreground">Rollen werden geladen …</p>;
  if (list.isError)
    return (
      <Alert variant="destructive">
        <AlertDescription>
          Rollen konnten nicht geladen werden.
        </AlertDescription>
      </Alert>
    );
  return (
    <>
      <RolesTable data={list.data} />
      <RolesHistoryCard data={list.data} />
    </>
  );
}

/** /rollen — Rollen vergeben und entziehen (story 4656b5b9). */
export function RolesPage() {
  const canManage = useCan(ROLES_MANAGE);
  return (
    <PageShell>
      <Link to="/" className="text-sm underline underline-offset-4">
        ← Startseite
      </Link>
      <div>
        <h1 className="font-heading text-h3 font-bold">Rollen</h1>
        <p className="text-muted-foreground">
          Gib Personen die Rolle Planerin oder Planungsassistenz oder entzieh
          sie wieder. Eine Änderung wirkt spätestens nach 15 Minuten, ohne dass
          sich jemand neu anmelden muss.
        </p>
      </div>
      {canManage ? (
        <RolesContent />
      ) : (
        <Alert variant="destructive">
          <AlertDescription>
            Dir fehlt das Recht, Rollen zu vergeben.
          </AlertDescription>
        </Alert>
      )}
    </PageShell>
  );
}
