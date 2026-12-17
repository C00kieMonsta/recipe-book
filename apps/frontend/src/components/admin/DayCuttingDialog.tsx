import { useId, useRef, useState } from "react";
import type { Ingredient, PrepLine, Recipe } from "@packages/types";
import { Button, Dialog } from "@/components/ui";
import SearchSelect from "@/components/ui/SearchSelect";

type Batch = {
  key: string;
  recipeId: string;
  portions: number;
  eventName?: string;
  blocked?: boolean;
};

interface Props {
  lines: readonly PrepLine[];
  recipes: readonly Recipe[];
  recipeById: ReadonlyMap<string, Recipe>;
  ingredientById: ReadonlyMap<string, Ingredient>;
  events: readonly { eventId: string; label: string }[];
  defaultEventId: string;
  onClose: () => void;
  onSave: (eventId: string, label: string, notes: string) => Promise<void>;
}

const quantity = new Intl.NumberFormat("fr-BE", { maximumFractionDigits: 3 });
const displayQty = (qty: number, unit: string) => `${quantity.format(qty)} ${unit}`;

export default function DayCuttingDialog({ lines, recipes, recipeById, ingredientById, events, defaultEventId, onClose, onSave }: Props) {
  const [ingredientId, setIngredientId] = useState("");
  const [cut, setCut] = useState("");
  const [unitChoice, setUnitChoice] = useState("");
  const [eventId, setEventId] = useState(defaultEventId);
  const [manual, setManual] = useState<Batch[]>([]);
  const [recipeId, setRecipeId] = useState("");
  const [portions, setPortions] = useState("");
  const [selection, setSelection] = useState<Record<string, boolean>>({});
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const next = useRef(0);
  const id = useId();

  const batches: Batch[] = [
    ...lines.filter((line) => line.prepStatus !== "done")
      .map((line) => ({
        key: `${line.eventId}:${line.lineId}`,
        recipeId: line.recipeId,
        portions: line.portions,
        eventName: line.eventName,
        blocked: line.availability === "blocked",
      })),
    ...manual,
  ];
  const knownIngredients = new Set(batches.flatMap((batch) => recipeById.get(batch.recipeId)?.ingredients.map((line) => line.ingredientId) ?? []));
  const ingredientOptions = [...ingredientById.values()]
    .filter((ingredient) => knownIngredients.has(ingredient.ingredientId))
    .map((ingredient) => ({ value: ingredient.ingredientId, label: ingredient.name }))
    .sort((a, b) => a.label.localeCompare(b.label, "fr"));
  const matching = batches.flatMap((batch) => {
    const recipe = recipeById.get(batch.recipeId);
    if (!recipe || !ingredientId) return [];
    const byUnit = new Map<string, number>();
    for (const line of recipe.ingredients) {
      if (line.ingredientId !== ingredientId || line.qty <= 0) continue;
      byUnit.set(line.unit, (byUnit.get(line.unit) ?? 0) + line.qty * batch.portions / (recipe.portions || 1));
    }
    return [...byUnit].map(([unit, qty]) => ({ ...batch, key: `${batch.key}:${unit}`, name: recipe.name, unit, qty }));
  });
  const units = [...new Set(matching.map((line) => line.unit))];
  const unit = units.includes(unitChoice) ? unitChoice : units[0];
  const rows = matching.filter((line) => line.unit === unit);
  const isSelected = (line: Batch) => selection[line.key] ?? !line.blocked;
  const selected = rows.filter(isSelected).map((line) => ({
    ...line,
    qty: overrides[line.key] === undefined ? line.qty : Number(overrides[line.key].trim().replace(",", ".")),
  }));
  const invalidQuantity = selected.some((line) => !Number.isFinite(line.qty) || line.qty <= 0);
  const total = selected.reduce((amount, line) => amount + line.qty, 0);
  const ingredient = ingredientById.get(ingredientId);
  const label = ingredient && unit && cut.trim() && !invalidQuantity && total > 0
    ? `${cut.trim()} · ${ingredient.name} · ${displayQty(total, unit)}` : "";
  const notes = selected.map((line) => `- ${displayQty(line.qty, line.unit)} pour ${line.name} (${line.portions} portions${line.eventName ? `, ${line.eventName}` : ""})`).join("\n");

  const changeIngredient = (value: string) => {
    setIngredientId(value);
    setUnitChoice("");
    setSelection({});
    setOverrides({});
    setError("");
  };
  const save = async () => {
    if (!label || !eventId || saving || notes.length > 500 || label.length > 120) return;
    setSaving(true);
    setError("");
    try {
      await onSave(eventId, label, notes);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Impossible d’ajouter la découpe.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open title="Découpes du matin" size="lg" onClose={() => { if (!saving) onClose(); }}
      footer={<Button disabled={!label || !eventId || saving || notes.length > 500 || label.length > 120} onClick={() => void save()}>Ajouter au planning</Button>}>
      <fieldset disabled={saving} className="space-y-4">
        <div>
          <label htmlFor={`${id}-event`} className="block font-medium">Événement de destination</label>
          <select id={`${id}-event`} className="input-field" value={eventId} onChange={(event) => setEventId(event.target.value)}>
            {events.map((event) => <option key={event.eventId} value={event.eventId}>{event.label}</option>)}
          </select>
        </div>
        <details open={lines.length === 0 || undefined} className="rounded border border-divider p-2">
          <summary className="cursor-pointer">Ajouter une recette ou un lot</summary>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <div className="min-w-40 flex-1">
              <label htmlFor={`${id}-recipe`} className="block font-medium">Recette</label>
              <SearchSelect id={`${id}-recipe`} options={recipes.map((recipe) => ({ value: recipe.recipeId, label: recipe.name }))} value={recipeId} onChange={setRecipeId} placeholder="Chercher une recette" />
            </div>
            <div className="w-24">
              <label htmlFor={`${id}-portions`} className="block font-medium">Portions</label>
              <input id={`${id}-portions`} type="number" min={1} step={1} className="input-field" value={portions} onChange={(event) => setPortions(event.target.value)} />
            </div>
            <Button disabled={!recipeId || !Number.isSafeInteger(Number(portions)) || Number(portions) < 1} onClick={() => {
              const batch = { key: `manual:${next.current++}`, recipeId, portions: Number(portions) };
              setManual((previous) => [...previous, batch]);
              setRecipeId("");
              setPortions("");
            }}>Ajouter</Button>
          </div>
          <ul className="mt-2 space-y-1">
            {manual.map((batch) => <li key={batch.key} className="flex items-center justify-between gap-2">
              <span>{recipeById.get(batch.recipeId)?.name} · {batch.portions} portions</span>
              <Button variant="ghost" size="sm" onClick={() => setManual((previous) => previous.filter((item) => item.key !== batch.key))}>Retirer</Button>
            </li>)}
          </ul>
        </details>
        <div className="grid gap-2 sm:grid-cols-2">
          <div>
            <label htmlFor={`${id}-ingredient`} className="block font-medium">Légume ou ingrédient</label>
            <SearchSelect id={`${id}-ingredient`} options={ingredientOptions} value={ingredientId} onChange={changeIngredient} placeholder="Chercher dans les recettes du jour" />
          </div>
          <div>
            <label htmlFor={`${id}-cut`} className="block font-medium">Découpe</label>
            <input id={`${id}-cut`} className="input-field" placeholder="Ex. Ciseler" maxLength={70} value={cut} onChange={(event) => setCut(event.target.value)} />
          </div>
        </div>
        {units.length > 1 && <div>
          <label htmlFor={`${id}-unit`} className="block font-medium">Unité à regrouper</label>
          <select id={`${id}-unit`} className="input-field" value={unit} onChange={(event) => setUnitChoice(event.target.value)}>
            {units.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </div>}
        {rows.length > 0 && <div className="space-y-2">
          <p>Garde les recettes qui utilisent cette découpe et ajuste la quantité si seule une partie de l’ingrédient est à tailler.</p>
          <ul className="divide-y divide-divider">
            {rows.map((line) => <li key={line.key} className="flex items-center gap-2 py-2">
              <label className="flex min-w-0 flex-1 items-start gap-2">
                <input type="checkbox" className="mt-1" checked={isSelected(line)} onChange={(event) => {
                  const checked = event.target.checked;
                  setSelection((previous) => ({ ...previous, [line.key]: checked }));
                }} />
                <span>{line.name}<span className="block text-muted-foreground">{line.portions} portions{line.eventName ? ` · ${line.eventName}` : ""}{line.blocked ? " · Ingrédients à vérifier" : ""}</span></span>
              </label>
              <input className="input-field w-24" inputMode="decimal" aria-label={`Quantité pour ${line.name}`} disabled={!isSelected(line)}
                value={overrides[line.key] ?? quantity.format(line.qty).replace(/[\s\u202f]/g, "")}
                onChange={(event) => setOverrides({ ...overrides, [line.key]: event.target.value })} />
              <span>{line.unit}</span>
            </li>)}
          </ul>
          {!invalidQuantity && <p className="font-semibold">Total à préparer · {displayQty(total, unit)}</p>}
        </div>}
        {(error || invalidQuantity || notes.length > 500 || label.length > 120) && <p role="alert" className="text-destructive">
          {error || (invalidQuantity ? "Vérifie les quantités sélectionnées." : label.length > 120 ? "Raccourcis l’intitulé de la découpe." : "Répartis les recettes en deux tâches pour garder le détail dans les notes.")}
        </p>}
      </fieldset>
    </Dialog>
  );
}
