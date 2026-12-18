import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { Person, Recipe } from "@packages/types";
import Button from "@/components/ui/Button";
import Dialog from "@/components/ui/Dialog";
import FieldLabel from "@/components/ui/FieldLabel";
import SearchSelect from "@/components/ui/SearchSelect";
import { isMorningCuttingTask, morningCuttingLabel, splitTaskRecipeNotes } from "@/lib/tasks";
import { PersonChip } from "./PersonChips";

export interface TaskDialogValue { label: string; date: string; eventId: string; assignedTo: string[]; notes: string; recipeLineId?: string | null; morningCutting?: boolean }

export interface TaskDialogProps {
  open: boolean;
  labelLimit?: number;
  onClose: () => void;
  mode: "create" | "edit";
  initial: TaskDialogValue;
  // Candidate events, label "Mariage Dupont · sam. 17"; empty hides the field (event page).
  events: { eventId: string; label: string; recipes?: { lineId: string; name: string }[] }[];
  people: Person[];
  recipeCatalog?: ReadonlyMap<string, Pick<Recipe, "recipeId" | "name" | "category" | "mergedIntoRecipeId">>;
  // The dialog closes when the promise resolves and stays open when it rejects.
  onSubmit: (value: TaskDialogValue) => Promise<void>;
  // Edit mode only; the dialog asks for confirmation itself.
  onDelete?: () => Promise<void>;
}

const PERSON_TOGGLE = "inline-flex h-8 items-center gap-1.5 rounded-sm pl-1 pr-2.5 text-sm shadow-outline hover:bg-hover touch:h-11 touch:text-base";
const PERSON_ON = "bg-selected text-primary shadow-[0_0_0_1px_rgba(35,131,226,0.35)] hover:bg-selected";
const NOTE_LIMIT = 500;
const NOTE_LAYOUT = "px-2 py-1.5 text-sm leading-normal whitespace-pre-wrap [overflow-wrap:anywhere] touch:text-base";

export default function TaskDialog(props: TaskDialogProps) {
  // The form mounts fresh on every open so its state starts from `initial`.
  if (!props.open) return null;
  return <TaskForm {...props} />;
}

function TaskForm({ onClose, mode, initial, events, people, recipeCatalog, onSubmit, onDelete, labelLimit = 120 }: TaskDialogProps) {
  const [label, setLabel] = useState(() => morningCuttingLabel(initial.label));
  const [cutting, setCutting] = useState(() => initial.morningCutting ?? (morningCuttingLabel(initial.label) !== initial.label ? true : undefined));
  const [date, setDate] = useState(initial.date);
  const [eventId, setEventId] = useState(() => (events.some((ev) => ev.eventId === initial.eventId) || events.length === 0 ? initial.eventId : events[0].eventId));
  const [recipeLineId, setRecipeLineId] = useState(initial.recipeLineId ?? "");
  const [assignedTo, setAssignedTo] = useState<string[]>(initial.assignedTo);
  const [{ text: initialNote, links: initialLinks }] = useState(() => splitTaskRecipeNotes(initial.notes));
  const [links, setLinks] = useState(initialLinks);
  const [notes, setNotes] = useState(initialNote);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const labelInput = useRef<HTMLInputElement>(null);

  // Runs after the Dialog focus effect, so « Quoi » keeps the focus.
  useEffect(() => { labelInput.current?.focus(); }, []);

  const active = people.filter((p) => p.active);
  const trimmed = label.trim();
  const morningCutting = cutting ?? isMorningCuttingTask({ label: trimmed });
  const savedNotes = [notes.trim(), links].filter(Boolean).join("\n");
  const canSubmit = trimmed.length > 0 && date.length > 0 && savedNotes.length <= NOTE_LIMIT && !busy;
  const references = splitTaskRecipeNotes(links).references;
  const linkedRecipeIds = new Set(references.map((ref) => ref.recipeId));
  const recipeOptions = recipeCatalog ? [...recipeCatalog.values()]
    .filter((recipe) => !recipe.mergedIntoRecipeId && !linkedRecipeIds.has(recipe.recipeId))
    .map((recipe) => ({ value: recipe.recipeId, label: recipe.name, detail: recipe.category })) : [];

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    try {
      await onSubmit({ label: trimmed, date, eventId, assignedTo, notes: savedNotes, recipeLineId: recipeLineId || null, morningCutting });
      onClose();
    } catch {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!onDelete || busy) return;
    setBusy(true);
    try {
      await onDelete();
      setConfirm(false);
      onClose();
    } catch {
      setBusy(false);
    }
  };

  const onLabelKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") { e.preventDefault(); void submit(); }
  };

  const togglePerson = (id: string) =>
    setAssignedTo(assignedTo.includes(id) ? assignedTo.filter((x) => x !== id) : [...assignedTo, id]);

  const isStep = Boolean(initial.recipeLineId);
  const title = isStep ? (mode === "create" ? "Nouvelle étape de recette" : "Modifier l’étape") : (mode === "create" ? "Nouvelle tâche" : "Modifier la tâche");
  const taskName = trimmed || initial.label;

  return (
    <>
      <Dialog
        open
        onClose={() => { if (confirm) setConfirm(false); else onClose(); }}
        title={title}
        aria-label={title}
        footer={
          <>
            {mode === "edit" && onDelete && (
              <Button variant="ghost" size="md" className="mr-auto text-danger hover:bg-danger-soft" onClick={() => setConfirm(true)} disabled={busy}>
                Supprimer
              </Button>
            )}
            <Button variant="default" size="md" onClick={onClose} disabled={busy}>Annuler</Button>
            <Button variant="primary" size="md" onClick={() => void submit()} disabled={!canSubmit}>
              {mode === "create" ? (isStep ? "Ajouter l’étape" : "Ajouter la tâche") : "Enregistrer"}
            </Button>
          </>
        }
      >
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <div>
            <FieldLabel htmlFor="task-label">Quoi</FieldLabel>
            <input
              ref={labelInput}
              id="task-label"
              maxLength={labelLimit}
              className="input-field"
              autoFocus
              placeholder="Cuire les sablés"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              onKeyDown={onLabelKey}
            />
          </div>
          <div>
            <FieldLabel htmlFor="task-notes">{morningCutting ? "Découpes à faire" : "Note"}</FieldLabel>
            <div className="relative">
              {/* Match the editor's wrapping so the form grows with every visible line. */}
              <div aria-hidden="true" className={`invisible min-h-20 ${NOTE_LAYOUT}`}>{notes}{" "}</div>
              <textarea
                id="task-notes"
                maxLength={links ? Math.max(0, NOTE_LIMIT - links.length - 1) : NOTE_LIMIT}
                rows={2}
                className={`input-field absolute inset-0 !h-full resize-none overflow-hidden ${NOTE_LAYOUT}`}
                placeholder={morningCutting ? "- 560 g en dés pour les gambas\n- 2,1 kg à confire pour la biche" : undefined}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>
          <div>
            <FieldLabel htmlFor="task-date">Quel jour</FieldLabel>
            <input id="task-date" className="input-field" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={morningCutting} onChange={(event) => setCutting(event.target.checked)} />
            Mise en place du matin et découpe
          </label>
          {events.length > 0 && (
            <div>
              <FieldLabel htmlFor="task-event">Pour quel événement</FieldLabel>
              <select id="task-event" className="input-field" value={eventId} onChange={(e) => { setEventId(e.target.value); setRecipeLineId(""); }}>
                {events.map((ev) => (
                  <option key={ev.eventId} value={ev.eventId}>{ev.label}</option>
                ))}
              </select>
            </div>
          )}
          <div>
            <FieldLabel htmlFor="task-recipe">Ligne de production de l’événement</FieldLabel>
            <select id="task-recipe" className="input-field" value={recipeLineId} onChange={(e) => setRecipeLineId(e.target.value)}>
              <option value="">Aucune ligne de production</option>
              {(events.find((event) => event.eventId === eventId)?.recipes ?? []).map((recipe) => <option key={recipe.lineId} value={recipe.lineId}>{recipe.name}</option>)}
            </select>
            {eventId && recipeLineId && <a className="mt-1 inline-block text-sm text-primary underline" href={`/events/${eventId}/lines/${recipeLineId}`} target="_blank" rel="noreferrer">Ouvrir la fiche de production</a>}
          </div>
          {(references.length > 0 || recipeOptions.length > 0) && (
            <div>
              <FieldLabel htmlFor="task-recipe-reference">Fiches recettes</FieldLabel>
              {references.length > 0 && <ul className="mb-1 space-y-1 text-sm">
                {references.map((ref, index) => {
                  const name = recipeCatalog?.get(ref.recipeId)?.name ?? ref.label ?? `Ouvrir la recette ${index + 1}`;
                  return <li key={`${ref.url}:${index}`} className="flex items-center justify-between gap-2">
                    <a className="text-primary underline" href={ref.path} target="_blank" rel="noreferrer">{name}</a>
                    <Button type="button" variant="ghost" size="sm" aria-label={`Retirer le lien vers ${name}`} onClick={() => {
                      const remaining = references.filter((_, position) => position !== index);
                      setLinks(remaining.map((item) => item.path).join("\n"));
                    }}>Retirer</Button>
                  </li>;
                })}
              </ul>}
              {recipeOptions.length > 0 && <SearchSelect id="task-recipe-reference" options={recipeOptions} value="" placeholder="Ajouter une fiche recette…" searchDetails
                onChange={(id) => {
                  if (id) setLinks([...references.map((ref) => ref.path), `/recipes/${id}`].join("\n"));
                }} />}
              {savedNotes.length > NOTE_LIMIT && <p className="mt-1 text-sm text-danger">Raccourcis la note ou retire un lien pour enregistrer.</p>}
            </div>
          )}
          {active.length > 0 && (
            <div>
              <FieldLabel>Qui</FieldLabel>
              <div className="flex flex-wrap gap-2">
                {active.map((p) => {
                  const on = assignedTo.includes(p.personId);
                  return (
                    <button
                      key={p.personId}
                      type="button"
                      aria-pressed={on}
                      onClick={() => togglePerson(p.personId)}
                      className={`${PERSON_TOGGLE} ${on ? PERSON_ON : ""}`}
                    >
                      <PersonChip personId={p.personId} people={people} size="sm" />
                      {p.name}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 text-caption text-muted-foreground">Sans choix, la tâche suit l'équipe de l'événement.</p>
            </div>
          )}
          <p className="text-caption text-muted-foreground">Une tâche ne compte ni dans le coût ni dans les courses.</p>
        </form>
      </Dialog>

      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={`Supprimer la tâche « ${taskName} » ?`}
        size="sm"
        aria-label="Supprimer la tâche"
        footer={
          <>
            <Button variant="default" size="md" onClick={() => setConfirm(false)} disabled={busy}>Annuler</Button>
            <Button variant="danger" size="md" onClick={() => void remove()} disabled={busy}>Supprimer</Button>
          </>
        }
      >
        <p className="text-muted-foreground">Cette action est irréversible.</p>
      </Dialog>
    </>
  );
}
