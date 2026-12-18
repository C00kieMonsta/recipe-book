import { BookOpen } from "lucide-react";
import { Link } from "react-router-dom";
import { splitTaskRecipeNotes } from "@/lib/tasks";
import { cn } from "@/lib/utils";
import Button from "@/components/ui/Button";

export default function TaskRecipeShortcut({ notes, productionPath, from, onEdit, className }: {
  notes?: string;
  productionPath?: string;
  from: string;
  onEdit: () => void;
  className?: string;
}) {
  const paths = [...new Set(splitTaskRecipeNotes(notes ?? "").references.map((ref) => ref.path))];
  if (!productionPath && paths.length === 0) return null;
  const target = productionPath ?? (paths.length === 1 ? paths[0] : undefined);
  if (target) {
    return <Link to={target} state={{ from }} className={cn(
      "no-print inline-flex h-7 shrink-0 items-center gap-1.5 rounded px-2 text-sm text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:shadow-ring touch:h-11",
      className,
    )}><BookOpen className="size-4" aria-hidden="true" />Recette</Link>;
  }
  return <Button onClick={onEdit} variant="ghost" size="sm" icon={<BookOpen />} className={cn("no-print shrink-0", className)}>Recettes ({paths.length})</Button>;
}
