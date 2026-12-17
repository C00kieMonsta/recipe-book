import { Check, Minus } from "lucide-react";
import type { PrepStatus } from "@packages/types";
import { cn } from "@/lib/utils";

const LABEL: Record<PrepStatus, string> = { todo: "À faire", doing: "En cours", done: "Terminé" };
const ACTION: Record<PrepStatus, string> = { todo: "Passer en cours", doing: "Marquer comme terminé", done: "Remettre à faire" };

export default function RecipeStepCheck({ index, status, onAdvance, disabled, className }: {
  index: number;
  status: PrepStatus;
  onAdvance: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={status === "doing" ? "mixed" : status === "done"}
      aria-label={`Étape ${index + 1} · ${LABEL[status]}. ${ACTION[status]}`}
      title={ACTION[status]}
      onClick={onAdvance}
      disabled={disabled}
      className={cn("no-print inline-flex min-h-7 w-fit items-center gap-1.5 rounded px-1.5 text-sm font-medium hover:bg-hover focus-visible:shadow-ring disabled:opacity-60 touch:min-h-11", className)}
    >
      <span aria-hidden="true" className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-sm border border-muted-foreground",
        status === "doing" && "border-status-doing text-status-doing",
        status === "done" && "border-status-done bg-status-done text-white",
      )}>
        {status === "doing" && <Minus className="size-3" strokeWidth={3} />}
        {status === "done" && <Check className="size-3" strokeWidth={3} />}
      </span>
      <span>{LABEL[status]}</span>
    </button>
  );
}
