import { useQuery } from "@tanstack/react-query";
import { AloneImpact, aloneLine } from "#shared/schedule.js";
import { apiFetch } from "@/lib/api";
import { useCan } from "@/lib/permissions";

export type AloneQuery = {
  employeeId: string;
  from: string;
  /** a date or "last" (her last assignment) */
  to: string;
  startTime?: string | null;
  endTime?: string | null;
};

export const aloneImpactUrl = (q: AloneQuery) => {
  const p = new URLSearchParams({
    employeeId: q.employeeId,
    from: q.from,
    to: q.to,
  });
  if (q.startTime && q.endTime) {
    p.set("startTime", q.startTime);
    p.set("endTime", q.endTime);
  }
  return `/schedule/alone-impact?${p.toString()}`;
};

export const fetchAloneLines = async (q: AloneQuery) =>
  (
    await apiFetch(aloneImpactUrl(q), { schema: AloneImpact, auth: true })
  ).entries.map(aloneLine);

/**
 * Who would be left alone ("nur in Doppelbesetzung", 040cdd74). Only with
 * schedule.manage — without it there is no check and no warning.
 */
export function useAloneLines(q: AloneQuery | null) {
  const canPlan = useCan("schedule.manage");
  return useQuery({
    queryKey: ["alone-impact", q],
    queryFn: () => fetchAloneLines(q as AloneQuery),
    enabled: canPlan && q !== null,
  });
}

export function AloneLines({ lines }: { lines: readonly string[] }) {
  if (lines.length === 0) return null;
  return (
    <ul aria-label="Wäre dann allein" className="grid w-full gap-0.5 text-sm">
      {lines.map((l) => (
        <li key={l} className="text-ink-2">
          ⚠ {l}
        </li>
      ))}
    </ul>
  );
}
