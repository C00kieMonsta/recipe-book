import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { CalendarDays, Carrot, CheckCircle2, EyeOff, MoreHorizontal, Pencil, Plus, Printer, Share2, ShoppingCart, Trash2, UserPlus, X } from "lucide-react";
import type { AppEvent, DayItem, Ingredient, Person, PrepLine, PrepPriority, PrepStatus, PrepTask, PrestationTypeSetting, Recipe, ScaledIngredient } from "@packages/types";
import {
  addDays, calcRecipeCost, checklistCount, completionFields, courseIndex, datesOfIsoWeek, DEFAULT_PRESTATION_TYPES, filterByPerson, fmtQty, fmtTime, groupByPerson, groupByRecipe, isoWeekOf, longDayLabel,
  courseBucket, courseOf, parseIsoWeek, parseYmd, personName, prepLinesForDate, prepPriorityOf, prepTasksForDate, prepWorkOrder, scaledIngredients, shortDayLabel, shortEventName, weekPlan,
} from "@packages/types";
import { api, ApiError, errorReason } from "@/lib/api";
import { publishAssistantSelection } from "@/lib/assistant-context";
import { todayIso } from "@/lib/dates";
import { buildGroceryItems, groceryTitleFor } from "@/lib/grocery";
import { COOKING_TASK_PREFIX, defaultTaskEventId, isCookingTask, isMorningCuttingTask, morningCuttingLabel, MORNING_CUTTING_PREFIX, MORNING_CUTTING_TITLE } from "@/lib/tasks";
import { readTour, writeTour } from "@/lib/tour-storage";
import { NEXT_STATUS, plural, prestationLabel, usePlanningData } from "@/lib/use-planning-data";
import { weekSummary, type ChecklistIntent } from "@/lib/week-summary";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { useLongPressDrag, type LongPressDragHandlers } from "@/hooks/use-long-press-drag";
import { useToast } from "@/hooks/use-toast";
import { useTouchScreen } from "@/hooks/use-touch-screen";
import { useMediaQuery } from "@/hooks/use-media-query";
import { clearMiseEnPlace } from "@/hooks/use-mise-en-place";
import { useBackLink, useFullBleed, useTopTitle } from "@/components/admin/AdminLayout";
import DayHeads from "@/components/admin/DayHeads";
import DayCuttingDialog from "@/components/admin/DayCuttingDialog";
import RecipeStageReferences from "@/components/admin/RecipeStageReferences";
import DragGhost from "@/components/admin/DragGhost";
import FirstRunCallout from "@/components/admin/FirstRunCallout";
import MoveToDayMenu from "@/components/admin/MoveToDayMenu";
import PlanningBar from "@/components/admin/PlanningBar";
import PlanningFrame from "@/components/admin/PlanningFrame";
import WeekChecklist from "@/components/admin/WeekChecklist";
import WeekMeta from "@/components/admin/WeekMeta";
import PersonChips, { PersonChip } from "@/components/admin/PersonChips";
import PersonPicker from "@/components/admin/PersonPicker";
import PrepPriorityButton, { PrepPriorityBadge, PREP_PRIORITY_LABEL } from "@/components/admin/PrepPriority";
import { Dot, StatusDot } from "@/components/admin/StatusDot";
import TaskComposer from "@/components/admin/TaskComposer";
import TaskDialog, { type TaskDialogValue } from "@/components/admin/TaskDialog";
import TaskRecipeShortcut from "@/components/admin/TaskRecipeShortcut";
import {
  ActionMenu, Button, Dialog, FilterButton, FilterChip, FilterGroup, IconButton, Menu, MenuCheck, MenuItem, MenuRadio, MenuSection, MenuSeparator,
  SectionToggle, SelectPill, Tag, useMenu, ViewTabs,
} from "@/components/ui";
import type { ActionMenuItem } from "@/components/ui";

type Mode = "evenement" | "categorie" | "recette" | "personne";

const MODES: Mode[] = ["evenement", "categorie", "recette", "personne"];
const GROUP_OPTIONS = [
  { value: "evenement", label: "Événement" },
  { value: "categorie", label: "Catégorie" },
  { value: "recette", label: "Recette" },
];

const SWIPE_PX = 60;
const TASKS_KEY = "taches";
// Row content sits above the full-row link overlay; an open menu lifts its row above the next ones.
const ABOVE = "relative z-10 hover:z-30 focus-within:z-30";
const EMPTY_TASK: TaskDialogValue = { label: "", date: "", eventId: "", assignedTo: [], notes: "" };
const DRAG_HINT = "Pour déplacer une préparation, maintenez-la un instant puis glissez-la sur un jour de la bande en haut. « Déplacer au… » reste dans le menu ⋯.";
const POINTS_RING_MS = 1200;
// Narrower laptops cannot hold the Grouper pill next to the points pill; grouping then sits in the ⋯ menu.
const GROUP_PILL_QUERY = "(min-width: 1400px)";

const shortDate = new Intl.DateTimeFormat("fr-BE", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

// "Sam. 17 oct."
function navLabel(date: string): string {
  const s = shortDate.format(parseYmd(date));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// "pour samedi 17 octobre"
function forDayLabel(date: string): string {
  const s = longDayLabel(date);
  return `pour ${s.charAt(0).toLowerCase()}${s.slice(1)}`;
}

// A picker or menu is open; Escape belongs to it.
function overlayOpen(): boolean {
  return Boolean(document.querySelector('[role="dialog"], [role="menu"]'));
}

interface Group {
  key: string;
  title: string;
  count: string;
  subtitle?: string;
  // "pour sam. 17" on a group prepared today for an event on another day.
  tag?: string;
  lines: DayItem[];
  recipe?: Recipe;
  total?: number;
  // Set in "Par personne"; null is the "Sans personne" group.
  personId?: string | null;
}

interface TaskDialogState {
  mode: "create" | "edit";
  cooking?: boolean;
  eventId: string;
  taskId?: string;
  initial: TaskDialogValue;
}

function isTypingTarget(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  return (
    t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable
  );
}

function isLine(item: DayItem): item is PrepLine {
  return item.kind === "recipe";
}

// The tap's click lands after pointerup, on the Sheet backdrop by then, so it is dropped before React sees it.
function swallowNextClick(ms = 400) {
  const stop = () => { document.removeEventListener("click", swallow, true); window.clearTimeout(timer); };
  const swallow = (e: Event) => { e.preventDefault(); e.stopPropagation(); stop(); };
  const timer = window.setTimeout(stop, ms);
  document.addEventListener("click", swallow, true);
}

function itemKey(item: DayItem): string {
  return item.kind === "recipe" ? item.lineId : item.taskId;
}

function itemLabel(item: DayItem): string {
  return item.kind === "recipe" ? item.recipeName : item.label;
}

// A hold inside an open Sheet or picker must not lift the row behind it.
function guardLift(h: LongPressDragHandlers): LongPressDragHandlers {
  return {
    ...h,
    onPointerDown: (e) => {
      if ((e.target as HTMLElement).closest('[role="dialog"]')) return;
      h.onPointerDown(e);
    },
  };
}

function PlanningRowControls({ status, priority, onStatus, onPriority }: {
  status?: PrepStatus;
  priority: PrepPriority;
  onStatus?: (status: PrepStatus) => void;
  onPriority: (priority: PrepPriority) => void;
}) {
  return (
    <div className={`${ABOVE} flex shrink-0 items-center gap-1`}>
      {status && onStatus && (
        <>
          <StatusDot value={status} onCycle={() => onStatus(NEXT_STATUS[status])} className="no-print" />
          <span className="hidden print:inline-flex"><Dot status={status} /></span>
        </>
      )}
      <span className="no-print inline-flex"><PrepPriorityButton value={priority} onChange={onPriority} /></span>
      <span className="hidden print:inline">Priorité {priority}</span>
    </div>
  );
}

function CompletionCheck({ name, status, onChange }: { name: string; status: PrepStatus; onChange: (status: PrepStatus) => void }) {
  return (
    <label className={`relative z-10 flex min-h-9 min-w-9 shrink-0 items-center justify-center cursor-pointer touch:min-h-11 touch:min-w-11${status === "done" ? " text-muted-foreground" : ""}`} title={status === "done" ? "Marquer à faire" : "Marquer terminé"}>
      <input type="checkbox" className="h-5 w-5 cursor-pointer accent-slate-600" checked={status === "done"}
        aria-label={`Terminé · ${name}`} onChange={(e) => onChange(e.target.checked ? "done" : "todo")} />
    </label>
  );
}

function MorningGuide({ items }: { items: DayItem[] }) {
  const remaining = items.filter((item) => item.prepStatus !== "done");
  return (
    <section aria-label="Ordre de travail" className="mt-4 rounded-lg border border-divider bg-background p-3">
      <h3 className="font-semibold">Par quoi commencer ?</h3>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {([1, 2, 3] as const).map((priority) => (
          <div key={priority} className="flex items-center gap-2 rounded border border-divider px-3 py-2 text-sm">
            <PrepPriorityBadge value={priority} />
            <span className="flex-1">{PREP_PRIORITY_LABEL[priority]}</span>
            <span className="font-semibold tabular-nums">{remaining.filter((item) => prepPriorityOf(item) === priority).length}</span>
          </div>
        ))}
      </div>
      <p className="mt-2 text-sm text-muted-foreground">Touchez la pastille de statut pour passer de « À faire » à « En cours », puis à « Fait ».</p>
    </section>
  );
}

function mergedStatus(items: { prepStatus: PrepStatus }[]): PrepStatus {
  if (items.length > 0 && items.every((l) => l.prepStatus === "done")) return "done";
  if (items.some((l) => l.prepStatus !== "todo")) return "doing";
  return "todo";
}

function doneLabel(items: { prepStatus: PrepStatus }[]): string {
  const n = items.filter((l) => l.prepStatus === "done").length;
  return `${n} ${n === 1 ? "faite" : "faites"}`;
}

function isMode(v: string | null): v is Mode {
  return MODES.some((m) => m === v);
}

function byDateThenName(a: AppEvent, b: AppEvent): number {
  return (
    a.date.slice(0, 10).localeCompare(b.date.slice(0, 10)) || a.name.localeCompare(b.name, "fr")
  );
}

const is409 = (e: unknown) => e instanceof ApiError && e.status === 409;

export default function Day() {
  const { date = "" } = useParams<{ date: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  useFullBleed(true);

  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const safeDate = valid ? date : "2000-01-01";
  const week = isoWeekOf(safeDate);
  const today = todayIso();
  const from = (location.state as { from?: string } | null)?.from;
  const here = location.pathname + location.search;

  useEffect(() => {
    if (valid) publishAssistantSelection({ date: safeDate });
  }, [valid, safeDate]);

  const weekDates = useMemo(() => datesOfIsoWeek(week), [week]);
  // The Thursday decides the ledger year, as on the week page.
  const year = weekDates[3].slice(0, 4);
  const data = usePlanningData(year, { withLists: true });
  const {
    events, recipes, settings, people, clients, clientsConfigured, entries, ledgerConfigured, groceryLists,
    recipeById, clientById, ingredientById, courses, loading, error,
    reload, replaceEvent, patchLine, patchEvent, addTask, patchTask, removeTask,
  } = data;
  const activePeople = useMemo(() => people.filter((p) => p.active), [people]);
  const summary = useMemo(
    () => weekSummary({ isoWeek: week, today, events, clients, clientsConfigured, groceryLists, entries, ledgerConfigured, people, settings }),
    [week, today, events, clients, clientsConfigured, groceryLists, entries, ledgerConfigured, people, settings],
  );
  const plan = useMemo(() => weekPlan(events, weekDates[0], people), [events, weekDates, people]);
  const started = weekDates[0] <= today;
  const firstRun = !loading && recipes.length === 0 && events.length === 0 && activePeople.length === 0;
  const prestationTypes: PrestationTypeSetting[] = settings?.prestationTypes?.length ? settings.prestationTypes : DEFAULT_PRESTATION_TYPES;

  const personne = searchParams.get("personne") ?? "";
  const modeParam = searchParams.get("mode");
  const hideDone = searchParams.get("masquer") === "faites";
  const viewParam = searchParams.get("vue");
  const view = viewParam === "decoupes" || viewParam === "cuissons" ? viewParam : "planning";
  const mode: Mode = isMode(modeParam) && (modeParam !== "personne" || activePeople.length > 0) ? modeParam : "evenement";

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ name: string; next?: PrepLine;
  } | null>(null);
  const [printPending, setPrintPending] = useState(false);
  const [taskDialog, setTaskDialog] = useState<TaskDialogState | null>(null);
  const [cuttingOpen, setCuttingOpen] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [confirmTask, setConfirmTask] = useState<PrepTask | null>(null);
  // Key of the row whose « Déplacer au… » Sheet opens after a touch release off every day cell.
  const [moveRequest, setMoveRequest] = useState<string | null>(null);
  const [mouseDragItem, setMouseDragItem] = useState<DayItem | null>(null);
  const [mouseDropDay, setMouseDropDay] = useState<string | null>(null);
  // Same key as the week page, so the callouts keep their state between the two views.
  const [checklistOpen, setChecklistOpen] = useLocalStorage<boolean>("recipe-book:checklist-open", true);
  const touch = useTouchScreen();
  // The hint shows before the first lift on a touch screen; the × or the first lift writes the flag.
  const [dragHint, setDragHint] = useState(() => touch && !readTour().touchDragHintSeen);
  // Under md the full right group wraps and overflows, so narrow pointer windows get the touch group.
  const narrow = useMediaQuery("(max-width: 767px)");
  const compact = touch || narrow;
  const finePointer = useMediaQuery("(any-pointer: fine)");
  const mouseDragEnabled = !touch || finePointer;
  const groupInBar = useMediaQuery(GROUP_PILL_QUERY);
  const menu = useMenu();
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const checklistRef = useRef<HTMLDivElement>(null);

  // The query every link out of the day keeps.
  const query = useMemo(() => {
    const sp = new URLSearchParams();
    if (personne) sp.set("personne", personne);
    if (mode !== "evenement") sp.set("mode", mode);
    if (hideDone) sp.set("masquer", "faites");
    if (view !== "planning") sp.set("vue", view);
    const s = sp.toString();
    return s ? `?${s}` : "";
  }, [personne, mode, hideDone, view]);
  const dayUrl = useCallback((d: string) => `/jour/${d}${query}`, [query]);
  const setParam = (key: string, value: string | null) => {
    const sp = new URLSearchParams(searchParams);
    if (value) sp.set(key, value);
    else sp.delete(key);
    setSearchParams(sp, { replace: true });
  };
  const setParams = (patch: Record<string, string | null>) => {
    const sp = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(patch)) { if (v) sp.set(k, v); else sp.delete(k); }
    setSearchParams(sp, { replace: true });
  };

  const weekNumber = parseIsoWeek(week).week;
  const weekUrl = from ?? `/semaine/${week}${personne ? `?personne=${encodeURIComponent(personne)}` : ""}`;
  const title = personne ? `${personName(people, personne)} · ${longDayLabel(safeDate)}` : longDayLabel(safeDate);
  useBackLink({ to: weekUrl, label: "Semaine" });
  useTopTitle(title);
  // The week's events by date then name, for the strip counts, the composer and the dialog.
  const weekEvents = useMemo(
    () => events.filter((e) => { const d = e.date.slice(0, 10); return d >= weekDates[0] && d <= weekDates[6]; }).sort(byDateThenName),
    [events, weekDates],
  );
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const e of weekEvents) {
      const d = e.date.slice(0, 10);
      c[d] = (c[d] ?? 0) + 1;
    }
    return c;
  }, [weekEvents]);
  const eventById = useMemo(() => new Map(events.map((e) => [e.eventId, e])), [events]);

  const dayEvents = useMemo(() => events.filter((e) => e.date.slice(0, 10) === safeDate), [events, safeDate]);
  const allLines = useMemo(
    () => prepLinesForDate(events, recipeById, clientById, courses, safeDate),
    [events, recipeById, clientById, courses, safeDate],
  );
  const dayTasks = useMemo(() => prepTasksForDate(events, clientById, safeDate), [events, clientById, safeDate]);
  const allTasks = useMemo(() => dayTasks.filter((task) => !isMorningCuttingTask(task)), [dayTasks]);
  const personDayTasks = personne ? filterByPerson(dayTasks, personne) : dayTasks;
  const cuttingTasks = personDayTasks.filter(isMorningCuttingTask);
  const cookingTasks = personDayTasks.filter(isCookingTask);
  const stageTasks = view === "cuissons" ? cookingTasks : cuttingTasks;
  const visibleStageTasks = (hideDone ? stageTasks.filter((task) => task.prepStatus !== "done") : [...stageTasks])
    .sort((a, b) => (a.scheduledStart ?? "").localeCompare(b.scheduledStart ?? ""));
  const allItems = useMemo<DayItem[]>(() => [...allLines, ...allTasks], [allLines, allTasks]);
  // Recipe lines only, for the ?done= notice.
  const lines = useMemo(() => (personne ? filterByPerson(allLines, personne) : allLines), [allLines, personne]);
  const items = useMemo(() => (personne ? filterByPerson(allItems, personne) : allItems), [allItems, personne]);
  const guests = dayEvents.reduce((n, e) => n + e.guestCount, 0);
  // Events the person is on without a line or a task of theirs.
  const serviceEvents = useMemo(
    () =>
      personne ? dayEvents.filter((ev) => (ev.assignedTo ?? []).includes(personne) && !items.some((i) => i.eventId === ev.eventId)) : [],
    [personne, dayEvents, items],
  );
  const defaultEventId = useMemo(() => defaultTaskEventId(weekEvents, safeDate), [weekEvents, safeDate]);
  const canAddTask = defaultEventId !== "";

  const recipeCostById = useMemo(() => new Map(recipes.map((r) => [r.recipeId, calcRecipeCost(r, ingredientById)])), [recipes, ingredientById]);
  const recipePortionsById = useMemo(() => new Map(recipes.map((r) => [r.recipeId, r.portions || 1])), [recipes]);

  const visible = useCallback(
    <T extends DayItem>(ls: T[]): T[] => [...(hideDone ? ls.filter((l) => l.prepStatus !== "done") : ls)].sort((a, b) => prepWorkOrder(a) - prepWorkOrder(b)),
    [hideDone],
  );

  const groups = useMemo<Group[]>(() => {
    const unlinkedTasks = allTasks.filter((task) => !task.recipeLineId);
    const tasksGroup: Group[] = unlinkedTasks.length > 0
      ? [{ key: TASKS_KEY, title: "Tâches", count: plural(unlinkedTasks.length, "tâche"), lines: visible(unlinkedTasks) }]
      : [];
    if (mode === "evenement") {
      const own = dayEvents.map((ev) => {
        const evItems = allItems.filter((i) => i.eventId === ev.eventId);
        const client = ev.clientId ? clientById.get(ev.clientId) : undefined;
        return {
          key: ev.eventId,
          title: [shortEventName(ev, client), fmtTime(ev.deliveryTime ?? "")].filter(Boolean).join(" · "),
          subtitle: [plural(ev.guestCount, "convive"), prestationLabel(settings, ev.prestationType)].filter(Boolean).join(" · "),
          count: plural(evItems.length, "préparation"),
          lines: visible(evItems),
        };
      });
      const otherIds = [...new Set(allItems.filter((i) => i.eventDate !== safeDate).map((i) => i.eventId))];
      const others = otherIds.map((id) => eventById.get(id)).filter((ev): ev is AppEvent => !!ev).sort(byDateThenName);
      const movedIn = others.map((ev) => {
        const evItems = allItems.filter((i) => i.eventId === ev.eventId);
        const evDate = ev.date.slice(0, 10);
        const client = ev.clientId ? clientById.get(ev.clientId) : undefined;
        return {
          key: ev.eventId,
          title: shortEventName(ev, client),
          tag: `pour ${shortDayLabel(evDate)}`,
          subtitle: [forDayLabel(evDate), plural(ev.guestCount, "convive"), prestationLabel(settings, ev.prestationType)].filter(Boolean).join(" · "),
          count: plural(evItems.length, "préparation"),
          lines: visible(evItems),
        };
      });
      return [...own, ...movedIn];
    }
    if (mode === "categorie") {
      const order: string[] = [];
      for (const l of allLines) if (!order.includes(l.course)) order.push(l.course);
      const taskCourse = (task: PrepTask) => {
        const line = eventById.get(task.eventId)?.recipes.find((line) => line.lineId === task.recipeLineId);
        return courseBucket(courseOf(line ?? {}, recipeById.get(task.recipeId ?? "")), courses);
      };
      for (const task of allTasks.filter((task) => task.recipeLineId)) {
        const course = taskCourse(task);
        if (!order.includes(course)) order.push(course);
      }
      order.sort((a, b) => courseIndex(a, courses) - courseIndex(b, courses));
      const byCourse = order.map((course) => {
        const cLines: DayItem[] = [...allLines.filter((l) => l.course === course), ...allTasks.filter((task) => task.recipeLineId && taskCourse(task) === course)];
        return { key: course, title: course, count: plural(cLines.length, "préparation"), lines: visible(cLines) };
      });
      return [...byCourse, ...tasksGroup];
    }
    if (mode === "personne") {
      // Every active person gets a heading, even with no item that day.
      const byPerson = groupByPerson(allItems, people);
      const found = new Map(byPerson.map((g) => [g.personId, g]));
      const base = activePeople.map((p) => found.get(p.personId) ?? { personId: p.personId, name: p.name, lines: [] as DayItem[] });
      const rest = byPerson.filter((g) => !activePeople.some((p) => p.personId === g.personId));
      return [...base, ...rest].map((g) => ({
        key: g.personId ?? "sans-personne",
        title: g.name,
        count: `${plural(g.lines.length, "préparation")} · ${doneLabel(g.lines)}`,
        lines: visible(g.lines),
        personId: g.personId,
      }));
    }
    const recipeLines = [...allLines];
    for (const task of allTasks) {
      if (!task.recipeLineId || recipeLines.some((line) => line.eventId === task.eventId && line.lineId === task.recipeLineId)) continue;
      const event = eventById.get(task.eventId);
      const line = event?.recipes.find((line) => line.lineId === task.recipeLineId);
      if (!event || !line) continue;
      recipeLines.push({ kind: "recipe", eventId: event.eventId, eventName: event.name, lineId: line.lineId, recipeId: line.recipeId, recipeName: recipeById.get(line.recipeId)?.name ?? line.recipeId, portions: line.portions, course: courseBucket(courseOf(line, recipeById.get(line.recipeId)), courses), prepStatus: line.prepStatus ?? "todo", date: safeDate, eventDate: event.date, moved: event.date !== safeDate, assignedTo: [], ownAssignment: false });
    }
    const byRecipe = groupByRecipe(recipeLines).map((g) => {
      const rLines = allLines.filter((l) => l.recipeId === g.recipeId);
      return {
        key: g.recipeId,
        title: g.recipeName,
        count: `${g.total} portions`,
        subtitle: g.parts.map((p) => `${p.label} ${p.portions}`).join(" · "),
        lines: visible<DayItem>([...rLines, ...allTasks.filter((task) => task.recipeLineId && task.recipeId === g.recipeId)]),
        recipe: recipeById.get(g.recipeId),
        total: g.total,
      };
    });
    return [...byRecipe, ...tasksGroup];
  }, [mode, visible, dayEvents, allLines, allTasks, allItems, eventById, safeDate, clientById, recipeById, settings, people, activePeople, courses]);

  // "Par personne" keeps empty groups so each person sees their own heading.
  const shownGroups = mode === "personne" ? groups : groups.filter((g) => g.lines.length > 0);
  const personItems = visible(items);

  // The prep sheet lands here with ?done=<lineId> after a line was ticked.
  const doneParam = searchParams.get("done");
  useEffect(() => {
    if (!doneParam || loading) return;
    const idx = lines.findIndex((l) => l.lineId === doneParam);
    const after = idx >= 0 ? [...lines.slice(idx + 1), ...lines.slice(0, idx)] : lines;
    setNotice({ name: idx >= 0 ? lines[idx].recipeName : "Ligne", next: after.find((l) => l.prepStatus === "todo") });
    const sp = new URLSearchParams(searchParams);
    sp.delete("done");
    setSearchParams(sp, { replace: true });
  }, [doneParam, loading, lines, searchParams, setSearchParams]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 8000);
    return () => clearTimeout(t);
  }, [notice]);

  useEffect(() => { setComposerOpen(false); }, [safeDate]);

  useEffect(() => {
    if (!printPending || mode !== "personne") return;
    setPrintPending(false);
    const t = setTimeout(() => window.print(), 100);
    return () => clearTimeout(t);
  }, [printPending, mode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e) || overlayOpen()) return;
      if (e.key === "ArrowLeft") navigate(dayUrl(addDays(safeDate, -1)), { state: location.state });
      if (e.key === "ArrowRight") navigate(dayUrl(addDays(safeDate, 1)), { state: location.state });
      if (e.key === "Escape") navigate(weekUrl);
    };
    // Capture phase, so an open overlay is still in the DOM when overlayOpen() runs.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [navigate, safeDate, dayUrl, weekUrl, location.state]);

  // A 409 means the event changed elsewhere; the local copy is refetched.
  const refetchOn409 = useCallback((e: unknown, eventId: string) => {
    if (is409(e)) api.events.get(eventId).then(replaceEvent).catch(() => undefined);
  }, [replaceEvent]);
  const writeError = useCallback((e: unknown, eventId: string, fallback: string) => {
    refetchOn409(e, eventId);
    toast({ title: is409(e) ? "Le menu a changé ailleurs, il a été rechargé" : fallback, variant: "destructive" });
  }, [refetchOn409, toast]);

  const setStatus = useCallback(async (item: DayItem, status: PrepStatus) => {
    try {
      if (item.kind === "recipe") {
        await patchLine(item.eventId, item.lineId, { prepStatus: status });
        if (status === "done") clearMiseEnPlace(item.lineId);
      } else {
        await patchTask(item.eventId, item.taskId, { prepStatus: status });
      }
    } catch (e) {
      writeError(e, item.eventId, "Erreur lors de la mise à jour du statut");
    }
  }, [patchLine, patchTask, writeError]);

  const setPriority = async (item: { eventId: string } & ({ lineId: string } | { taskId: string }), priority: PrepPriority) => {
    try {
      if ("taskId" in item) await patchTask(item.eventId, item.taskId, { priority });
      else await patchLine(item.eventId, item.lineId, { priority });
    } catch (e) {
      writeError(e, item.eventId, "Erreur lors de la mise à jour de la priorité");
    }
  };

  const setAllStatus = async (ls: DayItem[], status: PrepStatus) => {
    for (const l of ls) if (l.prepStatus !== status) await setStatus(l, status);
  };

  const assignItem = useCallback(async (item: DayItem, next: string[]) => {
    try {
      if (item.kind === "recipe") await patchLine(item.eventId, item.lineId, { assignedTo: next });
      else await patchTask(item.eventId, item.taskId, { assignedTo: next });
    } catch {
      toast({ title: "Erreur lors de l'attribution", variant: "destructive" });
    }
  }, [patchLine, patchTask, toast]);

  const assignAll = async (ls: DayItem[], next: string[]) => {
    for (const l of ls) await assignItem(l, next);
  };

  const moveItem = async (item: DayItem, d: string) => {
    if (d === item.date) return;
    try {
      if (item.kind === "recipe") await patchLine(item.eventId, item.lineId, { prepDate: d === item.eventDate ? null : d });
      else await patchTask(item.eventId, item.taskId, { date: d });
    } catch (e) {
      writeError(e, item.eventId, "Erreur lors du déplacement");
    }
  };

  const onMouseDragStart = (item: DayItem) => (e: ReactDragEvent<HTMLLIElement>) => {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", item.kind === "recipe" ? item.recipeName : item.label);
    setMouseDragItem(item);
  };
  const onMouseDragEnd = () => { setMouseDragItem(null); setMouseDropDay(null); };
  const onMouseDragOverDay = (date: string) => setMouseDropDay(date);
  const onMouseDropDay = (date: string) => {
    if (mouseDragItem) void moveItem(mouseDragItem, date);
    setMouseDragItem(null);
    setMouseDropDay(null);
  };

  // A held row lifts and drops on a strip or heads cell; a release elsewhere opens its « Déplacer au… » Sheet.
  // Enabled everywhere: the hook lifts touch and pen pointers only, so a mouse never lifts.
  const lift = useLongPressDrag<DayItem>({
    enabled: true,
    onStart: () => {
      touchStart.current = null;
      if (!readTour().touchDragHintSeen) setDragHint(true);
    },
    onEnd: (d, item) => {
      if (d === null) { swallowNextClick(); setMoveRequest(itemKey(item)); }
      else if (d !== item.date) void moveItem(item, d);
    },
  });
  const clearMoveRequest = useCallback(() => setMoveRequest(null), []);
  const dismissDragHint = () => {
    writeTour({ touchDragHintSeen: true });
    setDragHint(false);
  };

  // The day swipe is off while a row is lifted.
  const onTouchStart = (e: React.TouchEvent) => {
    if (lift.dragging) { touchStart.current = null; return; }
    const t = e.touches[0];
    touchStart.current = { x: t.clientX, y: t.clientY };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start || lift.dragging) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dy) > Math.abs(dx) / 2) return;
    navigate(dayUrl(addDays(safeDate, dx < 0 ? 1 : -1)), { state: location.state });
  };

  const openCreateTask = () => {
    setTaskDialog({ mode: "create", eventId: defaultEventId, initial: { label: "", date: safeDate, eventId: defaultEventId, assignedTo: [], notes: "" } });
  };
  const openCreateCookingTask = () => {
    setTaskDialog({ mode: "create", eventId: defaultEventId, cooking: true, initial: { label: "", date: safeDate, eventId: defaultEventId, assignedTo: [], notes: "", morningCutting: false } });
  };
  const openAddStep = (eventId: string, lineId: string) => {
    setTaskDialog({ mode: "create", eventId, initial: { label: "", date: safeDate, eventId, assignedTo: [], notes: "", recipeLineId: lineId } });
  };
  const openEditTask = (task: PrepTask) => {
    setTaskDialog({
      mode: "edit",
      eventId: task.eventId,
      taskId: task.taskId,
      initial: { label: task.label, date: task.date, eventId: task.eventId, assignedTo: task.ownAssignment ? task.assignedTo : [], notes: task.notes ?? "", recipeLineId: task.recipeLineId ?? null, morningCutting: task.morningCutting },
    });
  };

  const submitTask = async (value: TaskDialogValue) => {
    if (!taskDialog) return;
    const eventId = value.eventId;
    try {
      if (taskDialog.mode === "create") {
        await addTask(eventId, {
          ...(value.recipeLineId ? { recipeLineId: value.recipeLineId, ...(taskDialog.initial.recipeLineId ? { isPreparationStep: true } : {}) } : {}),
          label: taskDialog.cooking && !value.morningCutting && !isCookingTask(value) ? `${COOKING_TASK_PREFIX}${value.label}` : value.label,
          date: value.date,
          morningCutting: value.morningCutting,
          ...(value.assignedTo.length ? { assignedTo: value.assignedTo } : {}),
          ...(value.notes ? { notes: value.notes } : {}),
        });
        toast({ title: taskDialog.initial.recipeLineId ? "Étape ajoutée" : "Tâche ajoutée" });
      } else if (taskDialog.taskId) {
        const patch = { label: value.label, date: value.date, assignedTo: value.assignedTo, notes: value.notes, recipeLineId: value.recipeLineId, morningCutting: value.morningCutting };
        if (eventId === taskDialog.eventId) await patchTask(eventId, taskDialog.taskId, patch);
        else {
          const result = await api.events.tasks.transfer(taskDialog.eventId, taskDialog.taskId, eventId, patch);
          replaceEvent(result.source);
          replaceEvent(result.target);
        }
        toast({ title: "Tâche enregistrée" });
      }
    } catch (e) {
      writeError(e, eventId, "Erreur lors de l'enregistrement de la tâche");
      throw e;
    }
  };

  const deleteTask = async (eventId: string, taskId: string) => {
    try {
      await removeTask(eventId, taskId);
      toast({ title: "Tâche supprimée" });
    } catch (e) {
      writeError(e, eventId, "Erreur lors de l'enregistrement de la tâche");
      throw e;
    }
  };

  const confirmDelete = async () => {
    if (!confirmTask) return;
    setBusy(true);
    try {
      await deleteTask(confirmTask.eventId, confirmTask.taskId);
      setConfirmTask(null);
    } catch {
      /* toasted */
    } finally {
      setBusy(false);
    }
  };

  // The composer toasts its own error; a 409 still refreshes the event.
  const composerAdd = async (eventId: string, label: string, recipeLineId?: string) => {
    try {
      await addTask(eventId, { label, date: safeDate, ...(recipeLineId ? { recipeLineId } : {}) });
    } catch (e) {
      refetchOn409(e, eventId);
      throw e;
    }
  };

  const createGrocery = async () => {
    if (dayEvents.length === 0) { toast({ title: "Aucun événement ce jour" }); return; }
    const range = { from: safeDate, to: safeDate };
    setBusy(true);
    try {
      const items = buildGroceryItems(dayEvents, recipeById, ingredientById, range).map((i) => ({ ...i, checked: false }));
      const list = await api.groceryLists.create({ title: groceryTitleFor(range), items, eventIds: dayEvents.map((e) => e.eventId), range });
      navigate(`/grocery-list?id=${list.listId}`);
    } catch {
      toast({ title: "Erreur lors de la création de la liste", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const share = async (personId?: string) => {
    const url = `${window.location.origin}/jour/${safeDate}${personId ? `?personne=${encodeURIComponent(personId)}` : ""}`;
    const shareTitle = personId ? `${longDayLabel(safeDate)} · ${personName(people, personId)}` : longDayLabel(safeDate);
    if (navigator.share) {
      try { await navigator.share({ title: shareTitle, url }); } catch { /* cancelled */ }
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: "Lien copié" });
    } catch {
      toast({ title: "Impossible de copier le lien", variant: "destructive" });
    }
  };

  const upcoming = dayEvents.filter((e) => e.status === "upcoming");
  const finishEvents = async () => {
    setBusy(true);
    let n = 0;
    try {
      for (const ev of upcoming) {
        await patchEvent(ev.eventId, completionFields(ev, people, recipeCostById, recipePortionsById));
        n++;
      }
      toast({ title: plural(n, "événement terminé", "événements terminés") });
    } catch (e) {
      const why = errorReason(e);
      toast({ title: n ? `${n} sur ${upcoming.length} terminés, puis une erreur` : "Erreur lors de la clôture", description: why || undefined, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const setType = async (eventId: string, type: PrestationTypeSetting) => {
    setBusy(true);
    try {
      await patchEvent(eventId, { prestationType: type.key, vatRate: type.defaultVatRate });
      reload();
    } catch {
      toast({ title: "Erreur lors de l'enregistrement du type", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const closeEvent = async (eventId: string) => {
    const ev = events.find((e) => e.eventId === eventId);
    if (!ev) return;
    try {
      await patchEvent(eventId, completionFields(ev, people, recipeCostById, recipePortionsById));
      toast({ title: "Événement terminé" });
      reload();
    } catch (e) {
      const why = errorReason(e);
      toast({ title: "Erreur lors de la clôture", description: why || undefined, variant: "destructive" });
    }
  };

  // One PATCH per event; the row's « Marquer facturé » and « Marquer le mois facturé » land here.
  const markInvoiced = async (eventIds: string[]) => {
    const stamp = todayIso();
    try {
      for (const id of eventIds) await api.events.update(id, { invoicedAt: stamp });
      toast({ title: "Marqué comme facturé" });
      reload();
    } catch (e) {
      const why = errorReason(e);
      toast({ title: "Erreur lors du marquage", description: why || undefined, variant: "destructive" });
    }
  };

  // The « 📋 n » pill: back to the top, the box open, its title focused and ringed for a moment.
  const openChecklist = () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    setChecklistOpen(true);
    window.requestAnimationFrame(() => {
      const button = checklistRef.current?.querySelector<HTMLButtonElement>("button[aria-expanded]");
      if (!button) return;
      button.focus({ preventScroll: true });
      button.classList.add("ring-2", "ring-primary");
      window.setTimeout(() => button.classList.remove("ring-2", "ring-primary"), POINTS_RING_MS);
    });
  };

  // Checklist actions that need a sheet or a creation flow run on the week page.
  const toWeek = (checklistIntent: ChecklistIntent) => navigate(weekUrl, { state: { openChecklist: true, checklistIntent } });

  if (!valid) return <Navigate to={`/semaine/${isoWeekOf(todayIso())}`} replace />;

  const prepUrl = (l: PrepLine) => `/events/${l.eventId}/lines/${l.lineId}${personne ? `?personne=${encodeURIComponent(personne)}` : ""}`;
  const done = items.filter((l) => l.prepStatus === "done").length;
  const doneText = `${done} ${done === 1 ? "faite" : "faites"}`;
  const meta = personne
    ? `${plural(items.length, "préparation")} · ${doneText}`
    : `${plural(dayEvents.length, "événement")} · ${plural(guests, "convive")} · ${plural(items.length, "préparation")} · ${doneText}`;
  const personOptions: Person[] = personne && !activePeople.some((p) => p.personId === personne)
    ? [...activePeople, { personId: personne, name: personName(people, personne), active: false }]
    : activePeople;
  const filterCount = (personne ? 1 : 0) + (hideDone ? 1 : 0);
  const canFinish = safeDate < today && upcoming.length > 0;
  const finishLabel = `Terminer ${upcoming.length === 1 ? "l'événement" : `les ${upcoming.length} événements`}`;
  const personQuery = personne ? `?personne=${encodeURIComponent(personne)}` : "";
  const newEventUrl = `/events/new?date=${safeDate}&retour=${encodeURIComponent(here)}`;
  const printWeekUrl = `/semaine/${week}/imprimer${personQuery}`;

  const eventLabel = (ev: AppEvent) => `${shortEventName(ev, ev.clientId ? clientById.get(ev.clientId) : undefined)} · ${shortDayLabel(ev.date)}`;
  const dialogCandidates = [...weekEvents];
  if (taskDialog && !dialogCandidates.some((event) => event.eventId === taskDialog.eventId)) {
    const own = eventById.get(taskDialog.eventId);
    if (own) dialogCandidates.push(own);
  }
  const dialogEvents = dialogCandidates.map((ev) => ({ eventId: ev.eventId, label: eventLabel(ev), recipes: ev.recipes.map((line) => ({ lineId: line.lineId, name: recipeById.get(line.recipeId)?.name ?? line.recipeId })) }));
  const dialogTaskId = taskDialog?.mode === "edit" ? taskDialog.taskId : undefined;
  const dialogEventId = taskDialog?.eventId ?? "";

  const stepsFor = (eventId: string, lineId: string) =>
    (eventById.get(eventId)?.tasks ?? []).filter((task) => task.recipeLineId === lineId);
  const stageMeta = (eventId: string, lineId: string) => {
    const steps = stepsFor(eventId, lineId);
    const elsewhere = [...new Set(steps.map((step) => step.date))].filter((date) => date !== safeDate).sort();
    return (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        {steps.length > 0 && <span className="text-muted-foreground">{steps.filter((step) => step.prepStatus === "done").length}/{steps.length} étapes terminées</span>}
        {elsewhere.map((date) => <Link key={date} to={dayUrl(date)} state={location.state} className="text-primary underline" title={longDayLabel(date)}>{shortDayLabel(date)}</Link>)}
        <Button size="sm" variant="ghost" icon={<Plus />} className="no-print text-primary" onClick={() => openAddStep(eventId, lineId)}>Ajouter une étape</Button>
      </span>
    );
  };

  const renderItems = (groupItems: DayItem[], byEvent: boolean, assignable: boolean) => {
    const result: ReactNode[] = [];
    const rendered = new Set<string>();
    for (const item of groupItems) {
      const key = itemKey(item);
      if (rendered.has(key)) continue;
      if (item.kind === "recipe") {
        rendered.add(key);
        result.push(renderItem(item, secondOf(item, byEvent), assignable));
        for (const child of groupItems.filter((candidate): candidate is PrepTask => candidate.kind === "task" && candidate.eventId === item.eventId && candidate.recipeLineId === item.lineId)) {
          rendered.add(itemKey(child));
          result.push(renderItem(child, secondOf(child, byEvent), assignable));
        }
        continue;
      }
      if (item.kind === "task" && item.recipeLineId) {
        const event = eventById.get(item.eventId);
        const line = event?.recipes.find((line) => line.lineId === item.recipeLineId);
        const siblings = groupItems.filter((sibling): sibling is PrepTask => sibling.kind === "task" && sibling.eventId === item.eventId && sibling.recipeLineId === item.recipeLineId);
        if (line) {
          const root = groupItems.find((candidate): candidate is PrepLine => candidate.kind === "recipe" && candidate.eventId === item.eventId && candidate.lineId === line.lineId);
          if (root) {
            rendered.add(itemKey(root));
            result.push(renderItem(root, secondOf(root, byEvent), assignable));
          }
          if (!root) {
            const recipeName = recipeById.get(line.recipeId)?.name ?? line.recipeId;
            const allDone = stepsFor(item.eventId, line.lineId).every((step) => step.prepStatus === "done");
            result.push(
              <li key={`heading:${item.eventId}:${line.lineId}`} className="mt-3 rounded px-3 py-2">
                <div className="flex flex-wrap items-center gap-x-2">
                  <PlanningRowControls priority={prepPriorityOf(line)} onPriority={(p) => void setPriority({ eventId: item.eventId, lineId: line.lineId }, p)} />
                  <Link to={`/events/${item.eventId}/lines/${line.lineId}`} state={{ from: here }} className="font-semibold hover:underline">{recipeName}</Link>
                  <span className="text-sm text-muted-foreground">{line.portions} portions</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3">
                  {allDone && <Tag colour="gray">Terminé</Tag>}
                  {stageMeta(item.eventId, line.lineId)}
                </div>
              </li>,
            );
          }
          for (const task of siblings) {
            rendered.add(itemKey(task));
            result.push(renderItem(task, secondOf(task, byEvent), assignable));
          }
          continue;
        }
      }
      rendered.add(key);
      result.push(renderItem(item, secondOf(item, byEvent), assignable));
    }
    return result;
  };

  // Second line of a row: the category in "Événement" mode, the event first elsewhere.
  const secondOf = (item: DayItem, byEvent: boolean): string => {
    if (item.kind === "task") {
      const kind = item.recipeLineId ? "Étape" : "Tâche";
      return byEvent ? kind : `${item.clientName ?? item.eventName} · ${kind.toLowerCase()}`;
    }
    const parts = byEvent
      ? [item.course]
      : [item.clientName ?? item.eventName, item.moved ? `pour ${shortDayLabel(item.eventDate)}` : null, item.course];
    return parts.filter(Boolean).join(" · ");
  };

  const renderItem = (item: DayItem, second: string, assignable: boolean) => {
    const onAssign = assignable && activePeople.length > 0 ? (next: string[]) => assignItem(item, next) : undefined;
    const key = itemKey(item);
    const rowLift = {
      liftHandlers: guardLift(lift.handlers(item)),
      lifted: (lift.item !== null && itemKey(lift.item) === key) || (mouseDragItem !== null && itemKey(mouseDragItem) === key),
      moveOpen: moveRequest === key,
      onMoveClose: clearMoveRequest,
      draggable: mouseDragEnabled,
      onNativeDragStart: onMouseDragStart(item),
      onNativeDragEnd: onMouseDragEnd,
    };
    if (item.kind === "recipe") {
      return (
        <LineRow
          key={key}
          line={item}
          people={people}
          to={prepUrl(item)}
          from={here}
          second={second}
          onStatus={(s) => setStatus(item, s)}
          onPriority={(p) => void setPriority(item, p)}
          stepMeta={stageMeta(item.eventId, item.lineId)}
          onAssign={onAssign}
          days={weekDates}
          onMove={(d) => moveItem(item, d)}
          {...rowLift}
        />
      );
    }
    return (
      <TaskRow
        key={key}
        task={item}
        from={here}
        people={people}
        second={second}
        onStatus={(s) => setStatus(item, s)}
        onPriority={(p) => void setPriority(item, p)}
        displayLabel={(() => {
          if (isMorningCuttingTask(item)) return morningCuttingLabel(item.label);
          if (item.label.startsWith(COOKING_TASK_PREFIX)) return item.label.slice(COOKING_TASK_PREFIX.length);
          const prefix = item.recipeId && recipeById.get(item.recipeId)?.name;
          return prefix && item.label.startsWith(`${prefix} · `) ? item.label.slice(prefix.length + 3) : item.label;
        })()}
        onAssign={onAssign}
        onEdit={() => openEditTask(item)}
        onDelete={() => setConfirmTask(item)}
        days={weekDates}
        onMove={(d) => moveItem(item, d)}
        {...rowLift}
      />
    );
  };

  const actionItems = (
    <>
      {canAddTask && (
        <>
          <MenuItem icon={<Plus />} onSelect={openCreateTask}>
            Ajouter une tâche…
          </MenuItem>
          <MenuItem icon={<Carrot />} onSelect={() => setCuttingOpen(true)}>
            Ajouter une découpe…
          </MenuItem>
          <MenuSeparator />
        </>
      )}
      <MenuItem icon={<ShoppingCart />} disabled={busy} onSelect={createGrocery}>
        Courses du jour
      </MenuItem>
      <MenuItem icon={<Printer />} onSelect={() => window.print()}>
        Imprimer
      </MenuItem>
      {activePeople.length > 0 && !personne && (
        <MenuItem icon={<Printer />} onSelect={() => { setParam("mode", "personne"); setPrintPending(true); }}>
          Imprimer par personne
        </MenuItem>
      )}
      <MenuItem icon={<Printer />} to={printWeekUrl}>
        Imprimer la semaine…
      </MenuItem>
      {personne ? (
        <MenuItem icon={<Share2 />} onSelect={() => share(personne)}>
          Partager…
        </MenuItem>
      ) : activePeople.length > 0 ? (
        activePeople.map((p) => (
          <MenuItem key={p.personId} icon={<Share2 />} onSelect={() => share(p.personId)}>Partager · {p.name}</MenuItem>)
      )
      ) : (
        <MenuItem icon={<Share2 />} onSelect={() => share()}>
          Partager…
        </MenuItem>
      )}
      {canFinish && (
        <>
          <MenuSeparator />
          <MenuItem icon={<CheckCircle2 />} disabled={busy} onSelect={finishEvents}>{finishLabel}</MenuItem>
        </>
      )}
    </>
  );

  const groupItems = !personne && mode !== "personne" && (
    <MenuSection label="Grouper">
      {GROUP_OPTIONS.map((o) => (
        <MenuRadio key={o.value} checked={mode === o.value} onSelect={() => setParam("mode", o.value === "evenement" ? null : o.value)}>{o.label}</MenuRadio>
      ))}
    </MenuSection>
  );

  // Compact (touch or under md): the ⋯ menu also carries the grouping and the filters.
  const touchFilterItems = (
    <>
      {groupItems}
      {personOptions.length > 0 && (
        <MenuSection label="Personne">
          <MenuRadio checked={!personne} onSelect={() => setParam("personne", null)}>
            Toutes les personnes
          </MenuRadio>
          {personOptions.map((p) => (
            <MenuRadio key={p.personId} checked={personne === p.personId} onSelect={() => setParam("personne", p.personId)}>{p.name}</MenuRadio>
          ))}
        </MenuSection>
      )}
      <MenuCheck icon={<EyeOff />} checked={hideDone} onChange={(v) => setParam("masquer", v ? "faites" : null)}>
        Masquer les lignes faites
      </MenuCheck>
      <MenuSeparator />
    </>
  );

  const moreMenu = (
    <div ref={menu.ref} className="relative inline-flex">
      <IconButton size="sm" aria-label="Plus d'actions" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} icon={<MoreHorizontal />} />
      <Menu {...menu.props} align="right" title={longDayLabel(safeDate)} aria-label="Plus d'actions">
        {compact ? touchFilterItems : !groupInBar && groupItems && (
              <>{groupItems}<MenuSeparator /></>
            )}
        {actionItems}
      </Menu>
    </div>
  );

  // The caption needs the widest laptops once the points pill sits in the bar; the pill's title says « Grouper par ».
  const groupPill = groupInBar && !personne && mode !== "personne" && (
    <span className="inline-flex items-center gap-1 text-sm text-muted-foreground touch:hidden">
      <span className="hidden whitespace-nowrap 2xl:inline">Grouper :</span>
      <SelectPill
        value={mode}
        options={GROUP_OPTIONS}
        colour="gray"
        onChange={(v) => setParam("mode", v === "evenement" ? null : v)}
        aria-label="Regroupement"
        title="Grouper par"
      />
    </span>
  );

  const filterChips = filterCount > 0 ? (
    <>
      {personne && (
          <FilterChip onRemove={() => setParam("personne", null)}>{personName(people, personne)}</FilterChip>
        )}
      {hideDone && (
          <FilterChip onRemove={() => setParam("masquer", null)}>
            Lignes faites masquées
          </FilterChip>
        )}
    </>
  ) : undefined;

  const empty = !loading && !error && items.length === 0;
  const showAddTask = !loading && !error && !personne && canAddTask;

  const bar = (
    <PlanningBar
      view={mode === "personne" ? "personne" : "day"}
      weekHref={weekUrl}
      dayHref={`/jour/${safeDate}${personQuery}${hideDone ? `${personQuery ? "&" : "?"}masquer=faites` : ""}`}
      personHref={activePeople.length > 0 && !personne ? `/jour/${safeDate}?mode=personne${hideDone ? "&masquer=faites" : ""}` : undefined}
      dateLabel={<><span className="hidden md:inline">Semaine {weekNumber} · </span>{navLabel(safeDate)}</>}
      onPrev={() => navigate(dayUrl(addDays(safeDate, -1)), { state: location.state })}
      onNext={() => navigate(dayUrl(addDays(safeDate, 1)), { state: location.state })}
      onPick={(d) => navigate(dayUrl(d), { state: location.state })}
      pickValue={safeDate}
      isToday={safeDate === today}
      onToday={() => navigate(dayUrl(today), { state: location.state })}
      points={firstRun ? undefined : { count: checklistCount(summary.checklist), onOpen: openChecklist }}
      right={compact ? (
        <span className="flex items-center gap-0.5 touch:-mr-1">{moreMenu}<IconButton variant="primary" size="sm" as={Link} to={newEventUrl} aria-label="Nouvel événement" title="Nouvel événement" icon={<Plus />} /></span>
      ) : (
        <>
          {groupPill}
          <FilterButton count={filterCount} onClear={() => setParams({ personne: null, masquer: null })}>
            {personOptions.length > 0 && (
              <FilterGroup
                label="Personne"
                name="personne"
                kind="radio"
                value={personne}
                onChange={(v) => setParam("personne", v || null)}
                options={[{ value: "", label: "Toutes les personnes" }, ...personOptions.map((p) => ({ value: p.personId, label: p.name }))]}
                renderOption={(o) => o.value ? (
                      <span className="inline-flex items-center gap-2"><PersonChip personId={o.value} people={people} size="sm" />{o.label}</span>
                    ) : (
                      o.label
                    )
                  }
              />
            )}
            <FilterGroup
              name="masquer"
              kind="check"
              value={hideDone ? ["faites"] : []}
              onChange={(v) => setParam("masquer", v.includes("faites") ? "faites" : null)}
              options={[{ value: "faites", label: "Masquer les lignes faites" }]}
            />
          </FilterButton>
          {moreMenu}
          <Button variant="primary" size="sm" as={Link} to={newEventUrl} icon={<Plus />}>
              Nouvel événement
            </Button>
        </>
      )}
      filters={filterChips}
      dates={weekDates}
      counts={counts}
      today={today}
      selected={safeDate}
      stripHref={dayUrl}
      linkState={location.state}
      dropDay={lift.target ?? mouseDropDay}
      dragging={lift.dragging || Boolean(mouseDragItem)}
      onDragOverDay={mouseDragItem ? onMouseDragOverDay : undefined}
      onDropDay={mouseDragItem ? onMouseDropDay : undefined}
    />
  );

  // The same callouts as the week; three actions need its sheets and run there.
  const callouts = !loading && (
    <div ref={checklistRef}>
      <FirstRunCallout hidden={Boolean(personne)} />
      {dragHint && items.length > 0 && (
        <div className="mb-3 flex items-start gap-2">
          <p className="min-w-0 flex-1 py-1 text-caption text-muted-foreground">{DRAG_HINT}</p>
          <IconButton size="sm" aria-label="Fermer" icon={<X />} onClick={dismissDragHint} />
        </div>
      )}
      <WeekChecklist
        items={summary.checklist}
        firstRun={firstRun}
        open={checklistOpen}
        onToggle={() => setChecklistOpen((o) => !o)}
        from={here}
        monday={weekDates[0]}
        weekNo={weekNumber}
        prestationTypes={prestationTypes}
        coveringList={summary.coveringList}
        busy={busy}
        invoicing={settings?.invoicing}
        onSetType={setType}
        onCloseEvent={closeEvent}
        onAssign={() => toWeek({ kind: "assign" })}
        onCreateClientWeek={(clientId, guestCount) => toWeek({ kind: "client_week", clientId, guestCount })}
        onCreateGroceries={(eventIds) => toWeek({ kind: "groceries", eventIds })}
        onMarkInvoiced={markInvoiced}
      />
    </div>
  );

  const heads = (
    <DayHeads
      dates={weekDates}
      plan={loading ? undefined : plan}
      started={started}
      today={today}
      selected={safeDate}
      href={dayUrl}
      closeHref={weekUrl}
      state={location.state}
      newEventHref={(d) => `/events/new?date=${d}&retour=${encodeURIComponent(here)}`}
      people={people}
      selectedPerson={personne}
      onPersonFilter={(id) => setParam("personne", personne === id ? null : id)}
      dropDay={lift.target ?? mouseDropDay}
      dragging={lift.dragging || Boolean(mouseDragItem)}
      onDragOverDay={mouseDragItem ? onMouseDragOverDay : undefined}
      onDropDay={mouseDragItem ? onMouseDropDay : undefined}
    />
  );

  return (
    <PlanningFrame
      weekNo={weekNumber}
      titleSuffix={` · ${title}`}
      meta={personne ? (
          `${personName(people, personne)} · ${meta}`
        ) : (
          <WeekMeta weekTotals={summary.weekTotals} started={started} monthLink={summary.monthLink} state={{ from: here }} />
        )
      }
      bar={bar}
      error={error}
      callouts={callouts}
      heads={heads}
      className="pb-24 print:max-w-none"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      {/* A short day keeps the week scroll offset, so the heads row stays put on the way back. */}
      <div className="mt-3 max-w-doc cols:min-h-screen">
        <h2 className="text-h3 print:text-h1">{title}</h2>
        {!loading && !error && (
          <ViewTabs aria-label="Planning du jour" className="no-print mt-3 border-b border-divider pb-2"
            items={[{ key: "planning", label: "Planning" }, { key: "decoupes", label: MORNING_CUTTING_TITLE, count: cuttingTasks.length }, { key: "cuissons", label: "Cuissons", count: cookingTasks.length }]}
            value={view}
            onChange={(key) => setParam("vue", key === "planning" ? null : key)} />
        )}
        {view !== "planning" ? (
          <section aria-label={view === "cuissons" ? "Cuissons" : MORNING_CUTTING_TITLE} className="mt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-h3">{view === "cuissons" ? "Cuissons" : MORNING_CUTTING_TITLE}</h3>
              {showAddTask && <div className="no-print flex flex-wrap gap-1">
                {view === "cuissons" ? (
                  <Button variant="ghost" size="sm" icon={<Plus />} onClick={openCreateCookingTask}>Tâche de cuisson</Button>
                ) : <>
                <Button variant="ghost" size="sm" icon={<Carrot />} onClick={() => setCuttingOpen(true)}>Regrouper un légume</Button>
                <Button variant="ghost" size="sm" icon={<Plus />} onClick={() => setTaskDialog({ mode: "create", eventId: defaultEventId, initial: { label: "", date: safeDate, eventId: defaultEventId, assignedTo: [], notes: "", morningCutting: true } })}>Tâche de découpe</Button>
                </>}
              </div>}
            </div>
            {loading ? <p className="mt-3 text-muted-foreground">Chargement…</p> : !error && (
              <>
                {visibleStageTasks.length > 0
                  ? <ul className="mt-2">{visibleStageTasks.map((task) => renderItem(task, task.eventName, !personne))}</ul>
                  : <p className="mt-3 text-sm text-muted-foreground">{view === "cuissons"
                    ? (stageTasks.length ? "Toutes les tâches de cuisson sont terminées." : "Aucune tâche de cuisson planifiée ce jour.")
                    : (stageTasks.length ? "Toutes les tâches de découpe sont terminées." : "Aucune tâche de découpe planifiée ce jour.")}</p>}
                <RecipeStageReferences lines={lines} recipes={recipeById} from={here} kind={view === "cuissons" ? "cooking" : "cutting"} />
              </>
            )}
          </section>
        ) : <>
        <p className="mt-1 text-sm text-muted-foreground tabular-nums">{meta}</p>
        {!loading && !error && items.some((item) => item.prepStatus !== "done") && <MorningGuide items={items} />}
        {loading && (
          <p className="mt-6 text-sm text-muted-foreground">Chargement…</p>
        )}
        {empty && !personne && (
          <>
            <p className="mt-4 text-sm text-muted-foreground touch:text-base">
              Aucune préparation ce jour.
            </p>
            <Button variant="ghost" size="sm" as={Link} to={newEventUrl} icon={<Plus />} className="mt-1 justify-start text-muted-foreground">
              Nouvel événement
            </Button>
          </>
        )}
        {empty && personne && serviceEvents.length === 0 && (
          <>
            <p className="mt-4 text-sm text-muted-foreground touch:text-base">Aucune préparation pour {personName(people, personne)} ce jour.
            </p>
            <p className="mt-1">
              <Button variant="link" size="sm" as={Link} to={`/jour/${safeDate}`}>
                Toutes les personnes
              </Button>
            </p>
          </>
        )}
        {!loading && !error && items.length > 0 && (personne ? personItems.length === 0 : groups.every((g) => g.lines.length === 0)) && (
          <p className="mt-6 text-sm text-muted-foreground touch:text-base">
              Tout est fait.
            </p>
        )}

        {personne ? (
          <>
            {personItems.length > 0 && (
              <ul className="mt-4">
                {renderItems(personItems, false, false)}
              </ul>
            )}
            {serviceEvents.length > 0 && (
              <section className="mt-6">
                <h3 className="text-h3">Service</h3>
                <ul className="mt-2">
                  {serviceEvents.map((ev) => (
                    <li key={ev.eventId}>
                      <Link to={`/events/${ev.eventId}`} state={{ from: here }} className="flex min-h-9 items-center gap-3 rounded px-2 text-sm hover:bg-hover touch:min-h-11 touch:text-base">
                        <span className="min-w-0 flex-1">
                          {[shortEventName(ev, ev.clientId ? clientById.get(ev.clientId) : undefined), plural(ev.guestCount, "convive"), prestationLabel(settings, ev.prestationType)].filter(Boolean).join(" · ")}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {!(empty && serviceEvents.length === 0) && (
              <p className="no-print mt-6">
                <Button variant="link" size="sm" as={Link} to={`/jour/${safeDate}${hideDone ? "?masquer=faites" : ""}`}>
                  Toutes les personnes
                </Button>
              </p>
            )}
          </>
        ) : (
          shownGroups.map((group, i) => (
            <section key={group.key} className={i > 0 ? "mt-6 print-break" : "mt-6"}>
              <header className="sticky top-[96px] z-[15] bg-background py-2 md:top-[52px] cols:top-0">
                <div className="flex min-h-7 items-center gap-3">
                  <h3 className={`flex min-w-0 items-center gap-2 text-h3 ${group.tag ? "flex-wrap" : ""}`}>
                    {mode === "personne" && group.personId && (
                      <PersonChip personId={group.personId} people={people} size="md" />
                    )}
                    <span className="min-w-0 truncate">{group.title}</span>
                    {group.tag && (
                      <Tag colour="gray" className="shrink-0">{group.tag}</Tag>
                    )}
                  </h3>
                  <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{group.count}</span>
                  {mode === "personne" && group.personId && (
                    <>
                      <Button variant="ghost" size="sm" aria-label={`Partager la liste de ${group.title}`} className="no-print ml-auto hidden md:inline-flex" onClick={() => share(group.personId ?? undefined)} icon={<Share2 />}>
                        Partager
                      </Button>
                      <IconButton variant="ghost" size="sm" aria-label={`Partager la liste de ${group.title}`} className="no-print ml-auto md:hidden" onClick={() => share(group.personId ?? undefined)} icon={<Share2 />} />
                    </>
                  )}
                  {mode === "personne" && group.personId === null && (
                    <GroupAssign people={activePeople} onChange={(next) => assignAll(group.lines, next)} className="ml-auto" />
                  )}
                </div>
                {group.subtitle && (
                  <p className="text-sm text-muted-foreground">{group.subtitle}</p>
                )}
              </header>

              {group.lines.length === 0 ? (
                <p className="py-2 text-sm text-muted-foreground">
                  Rien ce jour.
                </p>
              ) : mode === "recette" && group.key !== TASKS_KEY ? (
                <RecipeGroupBody group={group} lines={group.lines.filter(isLine)} ingredientById={ingredientById} onStatus={(s) => setAllStatus(group.lines, s)}>
                  <ul>{renderItems(group.lines, false, true)}</ul>
                </RecipeGroupBody>
              ) : (
                <ul>
                  {renderItems(group.lines, mode === "evenement", true)}
                </ul>
              )}
            </section>
          ))
        )}

        {showAddTask && (
          <div className="no-print mt-4">
            {composerOpen && !touch ? (
              <TaskComposer
                date={safeDate}
                events={weekEvents}
                clientById={clientById}
                defaultEventId={defaultEventId}
                recipeName={(recipeId) => recipeById.get(recipeId)?.name ?? recipeId}
                onAdd={composerAdd}
                onClose={() => setComposerOpen(false)}
              />
            ) : (
              <Button variant="ghost" size="sm" icon={<Plus />} className="text-muted-foreground" onClick={() =>
                  touch ? openCreateTask() : setComposerOpen(true)}>
                Tâche
              </Button>
            )}
          </div>
        )}
        </>}
      </div>

      {lift.item && (
        <DragGhost point={lift.ghost} status={lift.item.prepStatus} label={itemLabel(lift.item)} target={lift.target} />
      )}

      <TaskDialog
        open={taskDialog !== null}
        onClose={() => setTaskDialog(null)}
        mode={taskDialog?.mode ?? "create"}
        labelLimit={taskDialog?.cooking ? 120 - COOKING_TASK_PREFIX.length : undefined}
        initial={taskDialog?.initial ?? EMPTY_TASK}
        events={dialogEvents}
        recipeCatalog={recipeById}
        people={people}
        onSubmit={submitTask}
        onDelete={dialogTaskId ? () => deleteTask(dialogEventId, dialogTaskId) : undefined}
      />

      {cuttingOpen && (
        <DayCuttingDialog
          lines={allLines}
          recipes={recipes}
          recipeById={recipeById}
          ingredientById={ingredientById}
          events={dialogEvents}
          defaultEventId={defaultEventId}
          onClose={() => setCuttingOpen(false)}
          onSave={async (eventId, label, notes) => {
            const title = `${MORNING_CUTTING_PREFIX}${label}`;
            if (title.length > 120) throw new Error("Raccourcis l’intitulé de la découpe.");
            const event = eventById.get(eventId);
            if (!event) throw new Error("L’événement de destination est introuvable.");
            if (event.tasks?.some((task) => task.date === safeDate && task.label === title)) {
              throw new Error("Une découpe identique figure déjà sur ce planning.");
            }
            await addTask(eventId, { label: title, date: safeDate, notes, prepStatus: "todo", morningCutting: true });
            setParam("vue", "decoupes");
            toast({ title: "Découpe ajoutée au planning" });
          }}
        />
      )}

      <Dialog
        open={confirmTask !== null}
        onClose={() => setConfirmTask(null)}
        title={`Supprimer la tâche « ${confirmTask?.label ?? ""} » ?`}
        size="sm"
        aria-label="Supprimer la tâche"
        footer={
          <>
            <Button variant="default" size="md" onClick={() => setConfirmTask(null)} disabled={busy}>
              Annuler
            </Button>
            <Button variant="danger" size="md" onClick={() => void confirmDelete()} disabled={busy}>
              Supprimer
            </Button>
          </>
        }
      >
        <p className="text-muted-foreground">Cette action est irréversible.</p>
      </Dialog>

      {notice && (
        <div role="status" className="no-print fixed bottom-4 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center gap-3 rounded-lg bg-background px-4 py-3 shadow-dialog">
          <span className="min-w-0 flex-1 text-sm font-medium touch:text-base">Fait : {notice.name}</span>
          {notice.next ? (
            <Button variant="primary" size="md" as={Link} to={prepUrl(notice.next)}>
              Suivante
            </Button>
          ) : (
            <span className="text-sm text-muted-foreground">Tout est fait</span>
          )}
          <IconButton size="sm" aria-label="Fermer" onClick={() => setNotice(null)} icon={<X />} />
        </div>
      )}
      {busy && (
        <span className="sr-only" aria-live="polite">
          Enregistrement…
        </span>
      )}
    </PlanningFrame>
  );
}

interface RowMenuProps {
  name: string;
  eventDate: string;
  current: string;
  days: string[];
  onMove: (date: string) => void;
  // Items placed before and after « Déplacer au… ».
  before?: ActionMenuItem[];
  after?: ActionMenuItem[];
  // Opened from outside, after a touch release off every day cell.
  moveOpen?: boolean;
  onMoveClose?: () => void;
}

// The row ⋯; « Déplacer au… » opens the day list under the same button.
function RowMenu({ name, eventDate, current, days, onMove, before = [], after = [], moveOpen: moveRequested = false, onMoveClose }: RowMenuProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const [moveOpenLocal, setMoveOpenLocal] = useState(false);
  const moveOpen = moveOpenLocal || moveRequested;
  const closeMove = () => { setMoveOpenLocal(false); onMoveClose?.(); };
  const items: ActionMenuItem[] = [...before, { label: "Déplacer au…", icon: <CalendarDays />, onClick: () => setMoveOpenLocal(true) }, ...after];
  return (
    <span ref={ref} className={`no-print relative inline-flex shrink-0 ${moveOpen ? "z-30" : "z-10 hover:z-30 focus-within:z-30"}`}>
      <ActionMenu items={items} className="reveal" aria-label={`Actions · ${name}`} title={name} />
      <MoveToDayMenu
        open={moveOpen}
        onClose={closeMove}
        anchorRef={ref}
        align="right"
        title={`Déplacer « ${name} »`}
        eventDate={eventDate}
        current={current}
        days={days}
        onPick={(d) => { closeMove(); onMove(d); }}
      />
    </span>
  );
}

// Touch lift of a row: the pointer handlers, the dimmed state and the fallback Sheet request.
interface RowLiftProps {
  liftHandlers: LongPressDragHandlers;
  lifted: boolean;
  moveOpen: boolean;
  onMoveClose: () => void;
  draggable: boolean;
  onNativeDragStart: (event: ReactDragEvent<HTMLLIElement>) => void;
  onNativeDragEnd: () => void;
}

interface ItemAssignProps {
  item: DayItem;
  people: Person[];
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  onChange: (next: string[]) => void;
  title: string;
}

// Chips of a row; tap opens the picker, "Comme l'événement" clears the override.
function ItemAssign({ item, people, open, onOpen, onClose, onChange, title }: ItemAssignProps) {
  return (
    <span className={`relative inline-flex shrink-0 text-foreground ${open ? "z-20" : "z-10"}`}>
      <PersonChips personIds={item.assignedTo} people={people} size="sm" inherited={!item.ownAssignment} onClick={onOpen} className="no-print" />
      <span className="hidden print:inline"><PersonChips personIds={item.assignedTo} people={people} size="sm" /></span>
      {open && (
        <PersonPicker
          value={item.ownAssignment ? item.assignedTo : []}
          options={people}
          onChange={onChange}
          allowInherit
          onClose={onClose}
          align="right"
          title={title}
        />
      )}
    </span>
  );
}

interface LineRowProps extends RowLiftProps {
  line: PrepLine;
  people: Person[];
  to: string;
  from: string;
  second: string;
  onStatus: (s: PrepStatus) => void;
  onPriority: (value: PrepPriority) => void;
  stepMeta: ReactNode;
  onAssign?: (next: string[]) => void;
  days: string[];
  onMove: (date: string) => void;
}

// The row links to the prep sheet, with separate priority and status controls.
function LineRow({ line, people, to, from, second, onStatus, onPriority, stepMeta, onAssign, days, onMove, liftHandlers, lifted, moveOpen, onMoveClose, draggable, onNativeDragStart, onNativeDragEnd }: LineRowProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const isDone = line.prepStatus === "done";
  const assign: ActionMenuItem[] = onAssign ? [{ label: "Assigner", icon: <UserPlus />, onClick: () => setPickerOpen(true) }] : [];
  return (
    <li {...liftHandlers} draggable={draggable || undefined} onDragStart={onNativeDragStart} onDragEnd={onNativeDragEnd} className={`group relative flex min-h-9 touch-pan-y items-center gap-2 rounded px-2 hover:bg-hover touch:min-h-11 ${draggable ? "cursor-grab" : ""} ${isDone ? "text-muted-foreground" : ""} ${lifted ? "opacity-40" : ""}`}>
      <PlanningRowControls status={line.prepStatus} priority={prepPriorityOf(line)} onStatus={onStatus} onPriority={onPriority} />
      <div className="min-w-0 flex-1 py-1">
      <Link to={to} state={{ from }} draggable={false} className="block min-w-0 before:absolute before:inset-0 before:rounded">
        <span className="min-w-0 flex-1">
          <span className="block text-base">{line.recipeName}</span>
          {second && (
            <span className="block text-sm text-muted-foreground">{second}</span>
          )}
        </span>
      </Link>
      <div className={`${ABOVE} flex flex-wrap items-center gap-x-2`}>
        {isDone && <Tag colour="gray">Terminé</Tag>}
        {line.prepStatus === "doing" && <Tag colour="blue">En cours</Tag>}
        {stepMeta}
      </div>
      </div>
      {onAssign ? (
        <ItemAssign item={line} people={people} open={pickerOpen} onOpen={() => setPickerOpen(true)} onClose={() => setPickerOpen(false)} onChange={onAssign} title="Assigner la ligne" />
      ) : (
        <PersonChips personIds={line.assignedTo} people={people} size="sm" inherited={!line.ownAssignment} className={ABOVE} />
      )}
      <span className={`${ABOVE} shrink-0 text-sm tabular-nums`}>{line.portions}</span>
      <RowMenu name={line.recipeName} eventDate={line.eventDate} current={line.date} days={days} onMove={onMove} after={assign} moveOpen={moveOpen} onMoveClose={onMoveClose} />
    </li>
  );
}

interface TaskRowProps extends RowLiftProps {
  task: PrepTask;
  from: string;
  people: Person[];
  second: string;
  onStatus: (s: PrepStatus) => void;
  onPriority: (value: PrepPriority) => void;
  displayLabel: string;
  onAssign?: (next: string[]) => void;
  onEdit: () => void;
  onDelete: () => void;
  days: string[];
  onMove: (date: string) => void;
}

// One task: same row as a line without portions; the whole row opens the edit dialog.
function TaskRow({ task, from, people, second, onStatus, onPriority, displayLabel, onAssign, onEdit, onDelete, days, onMove, liftHandlers, lifted, moveOpen, onMoveClose, draggable, onNativeDragStart, onNativeDragEnd }: TaskRowProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const isDone = task.prepStatus === "done";
  const after: ActionMenuItem[] = [
    ...(onAssign ? [{ label: "Assigner", icon: <UserPlus />, onClick: () => setPickerOpen(true) } as ActionMenuItem] : []),
    { kind: "separator" },
    { label: "Supprimer", icon: <Trash2 />, variant: "danger", onClick: onDelete },
  ];
  return (
    <li {...liftHandlers} draggable={draggable || undefined} onDragStart={onNativeDragStart} onDragEnd={onNativeDragEnd} className={`group relative flex min-h-9 touch-pan-y items-center gap-2 rounded px-2 hover:bg-hover touch:min-h-11 ${task.recipeLineId ? "ml-5" : ""} ${draggable ? "cursor-grab" : ""} ${isDone ? "text-muted-foreground" : ""} ${lifted ? "opacity-40" : ""}`}>
      <PlanningRowControls status={task.prepStatus} priority={prepPriorityOf(task)} onStatus={onStatus} onPriority={onPriority} />
      <div className="min-w-0 flex-1 py-1">
      <button type="button" onClick={onEdit} title={displayLabel} className="block w-full text-left before:absolute before:inset-0 before:rounded">
        <span className="min-w-0 flex-1">
          <span className="block text-base">{displayLabel}
            {task.scheduledStart && task.scheduledEnd ? (
              <span className="ml-2 text-sm text-muted-foreground">
                {task.scheduledStart} à {task.scheduledEnd}
              </span>
            ) : null}
          </span>
          {second && (
            <span className="block text-sm text-muted-foreground">{second}</span>
          )}
        </span>
      </button>
      <div className={`${ABOVE} flex flex-wrap items-center gap-x-2`}>
        {isDone && <Tag colour="gray">Terminé</Tag>}
        {task.prepStatus === "doing" && <Tag colour="blue">En cours</Tag>}
        {task.recipeLineId && <Button className="no-print text-muted-foreground" variant="ghost" size="sm" icon={<CalendarDays />} onClick={onEdit}>Changer de jour</Button>}
      </div>
      </div>
      <TaskRecipeShortcut
        notes={task.notes}
        productionPath={task.recipeLineId ? `/events/${task.eventId}/lines/${task.recipeLineId}` : undefined}
        from={from}
        onEdit={onEdit}
        className={ABOVE}
      />
      {onAssign ? (
        <ItemAssign item={task} people={people} open={pickerOpen} onOpen={() => setPickerOpen(true)} onClose={() => setPickerOpen(false)} onChange={onAssign} title="Assigner la tâche" />
      ) : (
        <PersonChips personIds={task.assignedTo} people={people} size="sm" inherited={!task.ownAssignment} className={ABOVE} />
      )}
      <RowMenu
        name={task.label}
        eventDate={task.eventDate}
        current={task.date}
        days={days}
        onMove={onMove}
        before={[{ label: "Modifier…", icon: <Pencil />, onClick: onEdit }]}
        after={after}
        moveOpen={moveOpen}
        onMoveClose={onMoveClose}
      />
    </li>
  );
}

// "Assigner tout" on the Sans personne heading; every toggle writes the whole group.
function GroupAssign({ people, onChange, className }: { people: Person[]; onChange: (next: string[]) => void; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<string[]>([]);
  return (
    <span className={`no-print relative inline-flex shrink-0 ${open ? "z-20" : ""} ${className ?? ""}`}>
      <Button variant="link" size="sm" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Assigner tout
      </Button>
      {open && (
        <PersonPicker
          value={value}
          options={people}
          onChange={(next) => { setValue(next); onChange(next); }}
          onClose={() => setOpen(false)}
          align="right"
          title="Assigner les lignes"
        />
      )}
    </span>
  );
}

interface RecipeGroupBodyProps {
  children?: ReactNode;
  group: Group;
  lines: PrepLine[];
  ingredientById: Map<string, Ingredient>;
  onStatus: (s: PrepStatus) => void;
}

function RecipeGroupBody({ group, lines, ingredientById, onStatus, children }: RecipeGroupBodyProps) {
  const merged = mergedStatus(group.lines);
  const total = group.total ?? lines.reduce((n, l) => n + l.portions, 0);
  const scaled = group.recipe ? scaledIngredients(group.recipe, [{ portions: total }], ingredientById) : [];
  const isDone = merged === "done";

  return (
    <div className={isDone ? "text-muted-foreground" : ""}>
      <div className="no-print mt-1 flex items-center gap-2 text-sm text-muted-foreground">
        <CompletionCheck name={`Toutes les préparations · ${group.title}`} status={merged} onChange={onStatus} />
        <span>Tout terminer</span>
      </div>
      {children}
      {group.recipe && (
        <>
          <div className="no-print">
            <SectionToggle title={`Ingrédients pour ${total}`} className="!mt-3">
              <IngredientList items={scaled} />
            </SectionToggle>
          </div>
          <div className="mt-3 hidden print:block">
            <h3 className="text-h3">Ingrédients pour {total}</h3>
            <IngredientList items={scaled} />
          </div>
        </>
      )}
    </div>
  );
}

function IngredientList({ items }: { items: ScaledIngredient[] }) {
  if (items.length === 0) return <p className="text-sm text-muted-foreground">Aucun ingrédient.</p>;
  return (
    <ul className="text-base">
      {items.map((it, i) => {
        const q = fmtQty(it.qty, it.unit);
        return (
          <li key={`${it.name}-${it.unit}-${i}`} className="flex min-h-8 items-center justify-between gap-4 touch:min-h-11">
            <span className="min-w-0">{it.name}</span>
            <span className="shrink-0 font-medium tabular-nums">
              {q.value}{" "}
              <span className="font-normal text-muted-foreground">{q.unit}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
