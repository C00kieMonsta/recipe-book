import type { PrepPriority } from "@packages/types";

const LABEL: Record<PrepPriority, string> = { 1: "Urgent", 2: "Manque des ingrédients", 3: "Non urgent" };
const STYLE: Record<PrepPriority, string> = {
  1: "bg-emerald-100 text-emerald-800 ring-emerald-300",
  2: "bg-orange-100 text-orange-900 ring-orange-300",
  3: "bg-red-100 text-red-800 ring-red-300",
};

export default function PrepPriorityButton({ value, onChange }: { value?: PrepPriority; onChange: (value: PrepPriority) => void }) {
  const priority = value ?? 3;
  return <button type="button" title={`Priorité ${priority} : ${LABEL[priority]}`} aria-label={`Priorité ${priority} : ${LABEL[priority]}; cliquer pour changer`} onClick={() => onChange(priority === 1 ? 2 : priority === 2 ? 3 : 1)} className={`relative z-10 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ring-1 ${STYLE[priority]}`}>{priority}</button>;
}
