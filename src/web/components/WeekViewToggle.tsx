import { Button } from "@/components/ui/button";
import type { WeekView } from "@/lib/week-view";

const OPTIONS: { value: WeekView; label: string }[] = [
  { value: "work", label: "Arbeitswoche (Mo–Fr)" },
  { value: "full", label: "Ganze Woche (Mo–So)" },
];

/** Segmented toggle Arbeitswoche / ganze Woche (story b9055739). */
export function WeekViewToggle({
  value,
  onChange,
}: {
  value: WeekView;
  onChange: (v: WeekView) => void;
}) {
  return (
    <fieldset aria-label="Ansicht" className="flex flex-wrap gap-1">
      {OPTIONS.map((o) => (
        <Button
          key={o.value}
          type="button"
          size="sm"
          variant={value === o.value ? "default" : "outline"}
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </Button>
      ))}
    </fieldset>
  );
}
