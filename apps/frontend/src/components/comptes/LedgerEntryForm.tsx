import { useMemo, useState, type ReactNode } from "react";
import { Plus, Trash2 } from "lucide-react";
import type {
  CreateLedgerEntryRequest,
  LedgerBook,
  LedgerEntry,
  LedgerVatLine,
  PatchLedgerEntryRequest,
  PaymentMethod,
  PrestationTypeSetting,
  PurchaseKind,
  SalesKind,
  VatRate,
} from "@packages/types";
import { DEFAULT_PRESTATION_TYPES, VAT_RATES, fmtEur, lastDayOfMonth, monthLabel, round2, splitTvac, sumMoney } from "@packages/types";
import { api } from "@/lib/api";
import { todayIso } from "@/lib/dates";
import { inferPrestationType } from "@/lib/prestation-type-inference";
import { vatValuesAfterPrestationChange } from "@/lib/prestation-vat-change";
import { useTouchScreen } from "@/hooks/use-touch-screen";
import {
  PAYMENT_METHOD_LABEL,
  PURCHASE_KIND_LABEL,
  SALES_KIND_LABEL,
  fmtDateFr,
  ledgerErrorMessage,
} from "@/lib/accounting";
import { Button, Callout, Checkbox, Dialog, FieldLabel, IconButton, Tag, ViewTabs } from "@/components/ui";

export interface LedgerEntryFormProps {
  initial?: Partial<CreateLedgerEntryRequest>;
  entry?: LedgerEntry;
  kind?: "facture" | "acompte" | "ca_mensuel";
  // Replaces the computed title (« Facture 2 / 2 · service, livraison, autres (21 %) »).
  title?: string;
  // Offers the « CA mensuel » nature; the Journal passes settings.invoicing === "externe".
  allowMonthly?: boolean;
  eventOptions?: { eventId: string; label: string }[];
  clientOptions?: { clientId: string; name: string }[];
  onSaved: (entry: LedgerEntry, next?: { keepOpen: boolean }) => void;
  onCancel: () => void;
  // Read-only amounts and dates; payment fields still save through PATCH.
  locked?: boolean;
  prestationTypes?: PrestationTypeSetting[];
  // Sales entries of the year a credit note can correct.
  refOptions?: { entryId: string; label: string }[];
  // Read-only block shown above the fields (Revenu prévu, events grouped by month).
  above?: ReactNode;
  // Shown when set and the entry is unlocked; the form confirms before calling it.
  onDeleted?: (entryId: string) => void;
  // "dialog" wraps the form in a Dialog (a Sheet on touch); "inline" renders it in place.
  layout?: "inline" | "dialog";
}

const FORM_ID = "ledger-entry-form";

// Opens the presigned file in a new tab; on touch the tab opens before the fetch so popup blockers let it through.
export async function openLedgerAttachment(entryId: string, touch: boolean): Promise<boolean> {
  const tab = touch ? window.open("", "_blank") : null;
  if (tab) tab.opener = null;
  try {
    const { url } = await api.ledger.attachmentUrl(entryId);
    if (tab) tab.location.href = url;
    else window.open(url, "_blank", "noopener");
    return true;
  } catch {
    tab?.close();
    return false;
  }
}

const SALES_KINDS = Object.keys(SALES_KIND_LABEL) as SalesKind[];
const PURCHASE_KINDS = Object.keys(PURCHASE_KIND_LABEL) as PurchaseKind[];
const PAYMENT_METHODS = Object.keys(PAYMENT_METHOD_LABEL) as PaymentMethod[];

interface ShiftRow {
  date: string;
  hours: string;
}

interface FormState {
  book: LedgerBook;
  kind: string;
  date: string;
  number: string;
  label: string;
  clientId: string;
  eventIds: string[];
  prestationType: string;
  vatRate: VatRate;
  vatLines: LedgerVatLine[];
  paymentStatus?: "unknown" | "confirmed";
  tvac: string;
  htva: string;
  tva: string;
  roundingAdjustment: string;
  paid: boolean;
  paymentMethod: string;
  paidAt: string;
  km: string;
  description: string;
  personName: string;
  hourlyRate: string;
  shifts: ShiftRow[];
  supplier: string;
  creditNote: boolean;
  dueDate: string;
  refEntryId: string;
}

function num(s: string): number {
  const n = parseFloat(s.replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

function txt(n: number | undefined): string {
  return n === undefined || n === 0 ? "" : String(Math.abs(n));
}

// Every field either request shape or the stored entry can carry, all optional.
type EntrySource = Partial<Omit<LedgerEntry, "book" | "kind">> & { book?: LedgerBook; kind?: string;
};

function initialState(props: LedgerEntryFormProps): FormState {
  const src: EntrySource = (props.entry ?? props.initial ?? {}) as EntrySource;
  const book: LedgerBook = src.book ?? "ventes";
  const kind = props.kind ?? src.kind ?? (book === "ventes" ? "facture" : "mp");
  const sales = src;
  const purchase = src;
  const date = src.date ?? todayIso();
  const inferredType = sales.prestationType ?? inferPrestationType(src.label ?? "", props.prestationTypes ?? DEFAULT_PRESTATION_TYPES);
  const roundingAdjustment = src.roundingAdjustment ?? 0;
  const credit = kind === "note_de_credit" || src.creditNote === true;
  const shownRoundingAdjustment = credit ? -roundingAdjustment : roundingAdjustment;
  return {
    book,
    kind,
    date: kind === "ca_mensuel" && !src.date ? lastDayOfMonth(date.slice(0, 7)) : date,
    number: src.number ?? "",
    label: src.label ?? "",
    clientId: src.clientId ?? "",
    eventIds: src.eventIds ?? [],
    prestationType: inferredType ?? "",
    vatRate: src.vatRate ?? (props.prestationTypes ?? DEFAULT_PRESTATION_TYPES).find((type) => type.key === inferredType)?.defaultVatRate ?? 0,
    vatLines:
      src.vatLines?.map((line) => ({
        ...line,
        base: credit ? -line.base : line.base,
        amount: credit ? -line.amount : line.amount,
      })) ?? [],
    paymentStatus: src.paymentStatus,
    tvac: txt(src.totalTvac),
    htva: txt(src.htva),
    tva: txt(src.vatAmount),
    roundingAdjustment: shownRoundingAdjustment ? String(shownRoundingAdjustment) : "",
    paid: sales.paid ?? (kind === "acompte" || kind === "ca_mensuel"),
    paymentMethod: sales.paymentMethod ?? "",
    paidAt: sales.paidAt ?? (kind === "acompte" && !props.entry ? (src.date ?? todayIso()) : ""),
    km: sales.km !== undefined ? String(sales.km) : "",
    description: src.description ?? "",
    personName: purchase.personName ?? "",
    hourlyRate: purchase.hourlyRate !== undefined ? String(purchase.hourlyRate) : "",
    shifts: (purchase.shifts ?? []).map((s) => ({ date: s.date, hours: String(s.hours) })),
    supplier: purchase.supplier ?? "",
    creditNote: purchase.creditNote ?? false,
    dueDate: purchase.dueDate ?? "",
    refEntryId: sales.refEntryId ?? "",
  };
}

function compact<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

export default function LedgerEntryForm(props: LedgerEntryFormProps) {
  const { entry, eventOptions = [], clientOptions = [], onSaved, onCancel, refOptions = [], above, onDeleted } = props;
  const touch = useTouchScreen();
  const locked = Boolean(props.locked || entry?.locked);
  const bookFixed = Boolean(props.kind || entry);
  const types = props.prestationTypes ?? DEFAULT_PRESTATION_TYPES;
  const [f, setF] = useState<FormState>(() => initialState(props));
  const [typeManuallySelected, setTypeManuallySelected] = useState(Boolean(((props.entry ?? props.initial) as EntrySource)?.prestationType));
  const [eventQuery, setEventQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [savedNumber, setSavedNumber] = useState<string | null>(null);
  const [createNext, setCreateNext] = useState(false);
  // After "Même facture, autre taux de TVA" the next save creates a new entry.
  const target = createNext ? undefined : entry;

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((p) => ({ ...p, [k]: v,
      ...(k === "paid" ? { paymentStatus: "confirmed" as const } : {}),
    }));
  const isSales = f.book === "ventes";
  const isCredit = isSales ? f.kind === "note_de_credit" : f.creditNote;
  const isMonthly = isSales && f.kind === "ca_mensuel";
  // The month the form opened on, kept for the ca_mensuel date default and label placeholder.
  const [openedYm] = useState(() => f.date.slice(0, 7));
  const monthlyLabel = `CA · ${monthLabel(f.date.length >= 7 ? f.date.slice(0, 7) : openedYm)}`;
  const isPersonnel = !isSales && f.kind === "personnel";
  const sign = isCredit ? -1 : 1;

  const onTvac = (s: string) => {
    const { htva, vatAmount } = splitTvac(num(s) - num(f.roundingAdjustment), f.vatRate);
    setF((p) => ({ ...p, tvac: s, htva: txt(htva), tva: txt(vatAmount) }));
  };
  const onHtva = (s: string) => {
    const htva = num(s);
    const vat = round2((htva * f.vatRate) / 100);
    setF((p) => ({ ...p, htva: s, tva: txt(vat), tvac: txt(sumMoney([htva, vat, num(p.roundingAdjustment)])) }));
  };
  const onTva = (s: string) => {
    setF((p) => ({ ...p, tva: s, tvac: txt(sumMoney([num(p.htva), num(s), num(p.roundingAdjustment)])) }));
  };
  const onRate = (rate: VatRate) => {
    const { htva, vatAmount } = splitTvac(num(f.tvac) - num(f.roundingAdjustment), rate);
    setF((p) => ({ ...p, vatRate: rate, htva: txt(htva), tva: txt(vatAmount) }));
  };
  const onRoundingAdjustment = (s: string) => {
    setF((p) => ({ ...p, roundingAdjustment: s, tvac: txt(sumMoney([num(p.htva), num(p.tva), num(s)])) }));
  };
  const onKind = (kind: string) => {
    setF((p) => ({
      ...p,
      kind,
      paid: kind === "acompte" || kind === "ca_mensuel" ? true : p.paid,
      date: kind === "ca_mensuel" && !entry ? lastDayOfMonth(openedYm) : p.date,
    }));
    if (kind === "commission") onRate(0);
  };
  const onPrestationType = (key: string) => {
    const rate = types.find((t) => t.key === key)?.defaultVatRate;
    setTypeManuallySelected(true);
    setF((previous) => ({ ...vatValuesAfterPrestationChange(previous, rate), prestationType: key }));
  };

  const onLabel = (label: string) => {
    setF((previous) => {
      if (typeManuallySelected) return { ...previous, label };
      const inferred = inferPrestationType(label, types);
      const inferredRate = types.find((type) => type.key === inferred)?.defaultVatRate;
      return {
        ...previous,
        label,
        prestationType: inferred ?? "",
        ...(inferredRate !== undefined && !previous.tvac && !previous.htva ? { vatRate: inferredRate } : {}),
      };
    });
  };

  const identityGap = Math.abs(num(f.htva) + num(f.tva) + num(f.roundingAdjustment) - num(f.tvac));
  const identityOk = identityGap < 0.011;
  const suggestedHtva = useMemo(
    () => round2(f.shifts.reduce((n, s) => n + num(s.hours), 0) * num(f.hourlyRate)),
    [f.shifts, f.hourlyRate],
  );
  const filteredEvents = useMemo(() => {
    const q = eventQuery.trim().toLowerCase();
    return q ? eventOptions.filter((o) => o.label.toLowerCase().includes(q)) : eventOptions;
  }, [eventOptions, eventQuery]);

  const toggleEvent = (id: string) =>
    setF((p) => ({ ...p, eventIds: p.eventIds.includes(id) ? p.eventIds.filter((x) => x !== id) : [...p.eventIds, id] }));

  const buildBody = (): CreateLedgerEntryRequest => {
    const base = {
      date: f.date,
      label: f.label.trim() || (isMonthly ? monthlyLabel : ""),
      number: !isMonthly && f.number.trim() ? f.number.trim() : undefined,
      description: f.description.trim() || undefined,
      eventIds: f.eventIds.length ? f.eventIds : undefined,
      clientId: f.clientId || undefined,
      totalTvac: round2(sign * num(f.tvac)),
      htva: round2(sign * num(f.htva)),
      vatRate: f.vatRate,
      vatAmount: round2(sign * num(f.tva)),
      ...(num(f.roundingAdjustment) ? { roundingAdjustment: round2(sign * num(f.roundingAdjustment)) } : {}),
      ...(f.vatLines.length
        ? {
            vatLines: f.vatLines.map((line) => ({
              ...line,
              base: round2(sign * line.base),
              amount: round2(sign * line.amount),
            })),
          }
        : {}),
      ...(target?.vatUnallocated && !f.vatLines.length ? { vatUnallocated: true } : {}),
      ...(f.paymentStatus === "unknown" && !f.paid
        ? { paymentStatus: "unknown" as const }
        : {}),
    };
    if (isSales) {
      return compact({
        ...base,
        book: "ventes" as const,
        kind: f.kind as SalesKind,
        ...(target?.reversed ? { reversed: true } : {}),
        prestationType: f.prestationType || undefined,
        refEntryId: isCredit && f.refEntryId ? f.refEntryId : undefined,
        paid: isMonthly || f.paid,
        paymentMethod: !isMonthly && f.paid && f.paymentMethod ? (f.paymentMethod as PaymentMethod) : undefined,
        paidAt: !isMonthly && f.paid && f.paidAt ? f.paidAt : undefined,
        km: f.km.trim() ? num(f.km) : undefined,
      });
    }
    return compact({
      ...base,
      book: "achats" as const,
      purchaseItems:
        props.entry?.book === "achats" ? props.entry.purchaseItems : undefined,
      kind: f.kind as PurchaseKind,
      supplier: f.supplier.trim() ? f.supplier.trim() : undefined,
      ...(f.creditNote ? { creditNote: true } : {}),
      ...(f.dueDate ? { dueDate: f.dueDate } : {}),
      personName: isPersonnel && f.personName.trim() ? f.personName.trim() : undefined,
      hourlyRate: isPersonnel && f.hourlyRate.trim() ? num(f.hourlyRate) : undefined,
      shifts: isPersonnel && f.shifts.length ? f.shifts.filter((s) => s.date && num(s.hours) > 0).map((s) => ({ date: s.date, hours: num(s.hours) })) : undefined,
    });
  };

  const patchBody = (): PatchLedgerEntryRequest => ({
    ...(f.paymentStatus === "unknown" ? {} : { paid: isMonthly || f.paid }),
    ...(f.paymentMethod ? { paymentMethod: f.paymentMethod as PaymentMethod } : {}),
    ...(f.paidAt ? { paidAt: f.paidAt } : {}),
    description: f.description.trim(),
  });

  const purchasePaymentChanged = !f.creditNote && (target
    ? f.paid !== target.paid || f.paymentStatus !== target.paymentStatus || f.paymentMethod !== (target.paymentMethod ?? "") || f.paidAt !== (target.paidAt ?? "")
    : f.paid || Boolean(f.paymentMethod || f.paidAt));

  const validate = (): string | null => {
    if (locked) return null;
    if (!f.label.trim() && !isMonthly) return "L'intitulé est requis.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) return "La date est requise.";
    if (!identityOk) return "HTVA + TVA + arrondi doit égaler TVAC (écart de 0,01 toléré).";
    if (isCredit && !f.number.trim()) return "Le numéro est requis pour une note de crédit.";
    if (isSales && f.kind === "commission" && num(f.tva) !== 0) return "Une commission n'a pas de TVA.";
    if (f.paid && f.paidAt && !/^\d{4}-\d{2}-\d{2}$/.test(f.paidAt)) return "La date d'encaissement est invalide.";
    return null;
  };

  const save = async (keepOpen: boolean) => {
    const problem = validate();
    if (problem) { setError(problem); return; }
    setSaving(true);
    setError(null);
    try {
      let saved: LedgerEntry;
      if (locked && target) {
        saved = await api.ledger.patch(target.entryId, target.reversed || (target.book === "achats" && !purchasePaymentChanged) ? { description: f.description.trim() } : patchBody());
      } else {
        const body = buildBody();
        saved = target ? await api.ledger.replace(target.entryId, body) : await api.ledger.create(body);
        // Purchases carry no paid flag on create, so payment fields go through PATCH.
        if (body.book === "achats" && purchasePaymentChanged) saved = await api.ledger.patch(saved.entryId, patchBody());
      }
      onSaved(saved, { keepOpen });
      if (keepOpen) {
        const other = otherRate(f.vatRate);
        setSavedNumber(f.number);
        setF((p) => ({ ...p, vatRate: other, tvac: "", htva: "", tva: "", roundingAdjustment: "" }));
        setCreateNext(true);
      }
    } catch (e) {
      setError(ledgerErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!target || !onDeleted) return;
    setSaving(true);
    setError(null);
    try {
      await api.ledger.delete(target.entryId);
      onDeleted(target.entryId);
    } catch (e) {
      setError(ledgerErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const ro = locked;
  const field = `input-field ${ro ? "bg-muted text-muted-foreground" : ""}`;
  // « CA mensuel » stays listed for an entry that already carries it.
  const salesKinds = props.allowMonthly || f.kind === "ca_mensuel" ? SALES_KINDS : SALES_KINDS.filter((k) => k !== "ca_mensuel");
  const kinds = isSales ? salesKinds : PURCHASE_KINDS;
  const kindLabelOf = (k: string) =>
    isSales ? SALES_KIND_LABEL[k as SalesKind] : PURCHASE_KIND_LABEL[k as PurchaseKind];
  const title = props.title
    ?? (target ? "Modifier la ligne"
      : props.kind === "acompte" ? "Enregistrer un acompte"
      : props.kind === "facture" ? "Créer la facture"
      : props.kind === "ca_mensuel" ? "Saisir le CA du mois"
      : "Nouvelle ligne");
  const dialog = props.layout === "dialog";

  const footer = (
    <div className="flex w-full flex-wrap items-center gap-2">
      {target && onDeleted && !ro && (
        confirmDelete ? (
          <span className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">
              Supprimer cette ligne ?
            </span>
            <Button variant="danger" size="md" disabled={saving} onClick={() => void remove()}>
              Oui
            </Button>
            <Button variant="subtle" size="md" onClick={() => setConfirmDelete(false)}>
              Non
            </Button>
          </span>
        ) : (
          <Button variant="danger" size="md" onClick={() => setConfirmDelete(true)}>
            Supprimer
          </Button>
        )
      )}
      <span className="ml-auto flex flex-wrap items-center justify-end gap-2">
        {!ro && (
          <Button variant="subtle" size="md" disabled={saving} onClick={() => void save(true)}>
            Même facture, autre taux de TVA
          </Button>
        )}
        <Button variant="default" size="md" onClick={onCancel}>
          Annuler
        </Button>
        <Button variant="primary" size="md" type="submit" form={FORM_ID} disabled={saving}>{saving ? "Enregistrement…" : "Enregistrer"}</Button>
      </span>
    </div>
  );

  const form = (
    <form
      id={FORM_ID}
      className="flex flex-col gap-4"
      onSubmit={(e) => { e.preventDefault(); void save(false); }}
      noValidate
    >
      {(!dialog || locked || savedNumber !== null) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {!dialog && <h2 className="text-h3">{title}</h2>}
          {locked && <Tag colour="yellow">Mois verrouillé</Tag>}
          {savedNumber !== null && (
            <Tag colour="green">Ligne {savedNumber || "sans numéro"} enregistrée, ajoutez l'autre
              taux
            </Tag>
          )}
        </div>
      )}

      {above && (
        <div className="rounded-lg bg-surface p-3 text-sm">{above}</div>
      )}

      {!bookFixed && (
        <div className="flex h-10 items-center border-b border-border">
          <ViewTabs
            aria-label="Livre"
            value={f.book}
            items={[{ key: "ventes", label: "Ventes" }, { key: "achats", label: "Achats" }]}
            onChange={(b) => { if (!ro) setF((p) => ({ ...p, book: b as LedgerBook, kind: b === "ventes" ? "facture" : "mp" })); }}
          />
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <FieldLabel htmlFor="le-kind">Nature</FieldLabel>
          <select id="le-kind" className={field} value={f.kind} disabled={ro || Boolean(props.kind)} onChange={(e) => onKind(e.target.value)}>
            {kinds.map((k) => (
              <option key={k} value={k}>{kindLabelOf(k)}</option>
            ))}
          </select>
        </div>
        <div>
          <FieldLabel htmlFor="le-date">Date</FieldLabel>
          <input id="le-date" type="date" className={field} value={f.date} readOnly={ro} onChange={(e) => set("date", e.target.value)} />
        </div>
        {!isMonthly && (
          <div>
            <FieldLabel htmlFor="le-number">{isSales ? "N° de facture" : "Réf."}{isCredit ? " · requis" : ""}</FieldLabel>
            <input id="le-number" className={field} value={f.number} readOnly={ro} onChange={(e) => set("number", e.target.value)} />
          </div>
        )}
        <div className={isMonthly ? "sm:col-span-2" : undefined}>
          <FieldLabel htmlFor="le-label">Intitulé</FieldLabel>
          <input id="le-label" className={field} value={f.label} readOnly={ro} placeholder={isMonthly ? monthlyLabel : undefined} onChange={(e) => onLabel(e.target.value)} />
        </div>
      </div>

      {isSales && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <FieldLabel htmlFor="le-client">Client</FieldLabel>
            <select id="le-client" className={field} value={f.clientId} disabled={ro} onChange={(e) => set("clientId", e.target.value)}>
              <option value="">Aucun</option>
              {clientOptions.map((c) => (
                <option key={c.clientId} value={c.clientId}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <FieldLabel htmlFor="le-type">Type de prestation</FieldLabel>
            <select id="le-type" className={field} value={f.prestationType} disabled={ro} onChange={(e) => onPrestationType(e.target.value)}>
              <option value="">Sans type</option>
              {types.map((t) => (
                <option key={t.key} value={t.key}>{t.label}</option>
              ))}
            </select>
          </div>
        </div>
      )}

      {isSales && isCredit && (
        <div>
          <FieldLabel htmlFor="le-ref">Facture corrigée</FieldLabel>
          <select id="le-ref" className={field} value={f.refEntryId} disabled={ro} onChange={(e) => set("refEntryId", e.target.value)}>
            <option value="">Aucune</option>
            {refOptions.map((o) => (
              <option key={o.entryId} value={o.entryId}>{o.label}</option>
            ))}
          </select>
          <p className="mt-1 text-sm text-muted-foreground">
            Montants saisis en positif, enregistrés en négatif.
          </p>
        </div>
      )}

      {eventOptions.length > 0 && !isMonthly && (
        <div>
          <FieldLabel htmlFor="le-event-search">
            Événements
            {f.eventIds.length ? ` · ${f.eventIds.length} sélectionné${f.eventIds.length > 1 ? "s" : ""}` : ""}</FieldLabel>
          <p className="mb-2 text-sm text-muted-foreground">
            Cochez l'événement couvert : il passe en Facturé et sort de À
            facturer.
          </p>
          {!ro && (
            <input id="le-event-search" className="input-field mb-2" placeholder="Rechercher un événement" value={eventQuery} onChange={(e) => setEventQuery(e.target.value)} />
          )}
          <div className="max-h-56 overflow-auto rounded-lg bg-surface py-1">
            {(ro ? eventOptions.filter((o) => f.eventIds.includes(o.eventId)) : filteredEvents).map((o) => (
              <Checkbox
                key={o.eventId}
                checked={f.eventIds.includes(o.eventId)}
                disabled={ro}
                onChange={() => toggleEvent(o.eventId)}
                label={o.label}
                className="mx-1 flex h-8 w-auto items-center gap-2 rounded px-2 text-sm hover:bg-hover touch:h-11 touch:text-base"
              />
            ))}
            {filteredEvents.length === 0 && !ro && (
              <p className="px-3 py-2 text-sm text-muted-foreground">
                Aucun événement
              </p>
            )}
            {ro && f.eventIds.length === 0 && (
              <p className="px-3 py-2 text-sm text-muted-foreground">
                Aucun événement lié
              </p>
            )}
          </div>
        </div>
      )}

      {isPersonnel && (
        <div className="rounded-lg bg-surface p-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <FieldLabel htmlFor="le-person">Personne</FieldLabel>
              <input id="le-person" className={field} value={f.personName} readOnly={ro} onChange={(e) => set("personName", e.target.value)} />
            </div>
            <div>
              <FieldLabel htmlFor="le-rate">Taux horaire</FieldLabel>
              <input id="le-rate" inputMode="decimal" className={field} value={f.hourlyRate} readOnly={ro} onChange={(e) => set("hourlyRate", e.target.value)} />
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between">
            <span className="text-sm font-medium">Prestations</span>
            {!ro && (
              <Button variant="link" size="sm" icon={<Plus />} onClick={() => set("shifts", [...f.shifts, { date: f.date, hours: "" }])}>
                Ajouter une date
              </Button>
            )}
          </div>
          {f.shifts.map((s, i) => (
            <div key={i} className="mt-2 flex items-center gap-2">
              <input type="date" aria-label="Date" className={field} value={s.date} readOnly={ro} onChange={(e) => set("shifts", f.shifts.map((x, j) =>
                      j === i ? { ...x, date: e.target.value } : x,
                    ))} />
              <input inputMode="decimal" aria-label="Heures" className={`${field} w-28`} placeholder="Heures" value={s.hours} readOnly={ro} onChange={(e) => set("shifts", f.shifts.map((x, j) =>
                      j === i ? { ...x, hours: e.target.value } : x,
                    ))} />
              {!ro && (
                <IconButton size="md" aria-label="Retirer" icon={<Trash2 />} onClick={() => set("shifts", f.shifts.filter((_, j) => j !== i))} />
              )}
            </div>
          ))}
          {f.shifts.length > 0 && (
            <p className="mt-2 text-sm text-muted-foreground">
              Σ {f.shifts.reduce((n, s) => n + num(s.hours), 0)} h ×{" "}
              {num(f.hourlyRate)} € ={" "}
              <span className="font-medium text-foreground">{fmtEur(suggestedHtva)}</span>
              {!ro && suggestedHtva > 0 && num(f.htva) !== suggestedHtva && (
                <Button variant="link" size="sm" className="ml-2" onClick={() => onHtva(String(suggestedHtva))}>
                  Utiliser comme HTVA
                </Button>
              )}
            </p>
          )}
        </div>
      )}

      {!isSales && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
          <FieldLabel htmlFor="le-supplier">Fournisseur</FieldLabel>
          <input id="le-supplier" className={field} value={f.supplier} readOnly={ro} onChange={(e) => set("supplier", e.target.value)} />
          </div>
          <div>
            <FieldLabel htmlFor="le-due-date">Échéance fournisseur</FieldLabel>
            <input id="le-due-date" type="date" className={field} value={f.dueDate} readOnly={ro} onChange={(e) => set("dueDate", e.target.value)} />
          </div>
          <Checkbox checked={f.creditNote} readOnly={ro} onChange={(v) => set("creditNote", v)} label="Avoir fournisseur (montants négatifs)" />
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div>
          <FieldLabel htmlFor="le-tvac">Total TVAC</FieldLabel>
          <input id="le-tvac" inputMode="decimal" className={`${field} text-right tabular-nums`} value={f.tvac} readOnly={ro || f.vatLines.length > 0} onChange={(e) => onTvac(e.target.value)} />
        </div>
        <div>
          <FieldLabel htmlFor="le-rate-select">Taux TVA</FieldLabel>
          <select id="le-rate-select" className={field} value={f.vatRate} disabled={ro || f.vatLines.length > 0} onChange={(e) => onRate(Number(e.target.value) as VatRate)}>
            {VAT_RATES.map((r) => (
              <option key={r} value={r}>{r} %
              </option>
            ))}
          </select>
        </div>
        <div>
          <FieldLabel htmlFor="le-htva">HTVA</FieldLabel>
          <input id="le-htva" inputMode="decimal" className={`${field} text-right tabular-nums`} value={f.htva} readOnly={ro || f.vatLines.length > 0} onChange={(e) => onHtva(e.target.value)} />
        </div>
        <div>
          <FieldLabel htmlFor="le-tva">TVA</FieldLabel>
          <input id="le-tva" inputMode="decimal" className={`${field} text-right tabular-nums`} value={f.tva} readOnly={ro || f.vatLines.length > 0} onChange={(e) => onTva(e.target.value)} />
        </div>
        <div>
          <FieldLabel htmlFor="le-rounding">Arrondi</FieldLabel>
          <input id="le-rounding" inputMode="decimal" className={`${field} text-right tabular-nums`} value={f.roundingAdjustment} readOnly={ro} onChange={(e) => onRoundingAdjustment(e.target.value)} />
        </div>
      </div>
      {f.vatLines.length > 0 && (
        <div className="rounded border border-border p-3">
          <p className="mb-2 text-sm font-medium">Ventilation TVA</p>
          {f.vatLines.map((line, index) => (
            <div
              key={line.rate}
              className="mb-2 grid grid-cols-3 gap-2 text-sm"
            >
              <label className="self-center text-muted-foreground">
                Taux
                <select
                  aria-label={`Taux ligne ${index + 1}`}
                  className={field}
                  value={line.rate}
                  disabled={ro}
                  onChange={(event) => {
                    const rate = Number(event.target.value) as VatRate;
                    setF((previous) => ({
                      ...previous,
                      vatLines: previous.vatLines.map((candidate, i) => i === index ? { ...candidate, rate } : candidate),
                      ...(index === 0 ? { vatRate: rate } : {}),
                    }));
                  }}
                >
                  {VAT_RATES.filter((rate) => rate === line.rate || !f.vatLines.some((candidate, i) => i !== index && candidate.rate === rate)).map((rate) => (
                    <option key={rate} value={rate}>{rate} %</option>
                  ))}
                </select>
              </label>
              {(["base", "amount"] as const).map((key) => (
                <label key={key} className="text-muted-foreground">
                  {key === "base" ? "Base HTVA" : "TVA"}
                  <input
                    aria-label={`${key === "base" ? "Base" : "TVA"} ${line.rate} %`}
                    type="number"
                    step="0.01"
                    min="0"
                    readOnly={ro}
                    className={field}
                    value={line[key]}
                    onChange={(event) => {
                      const value = Math.max(0, Number(event.target.value));
                      setF((previous) => {
                        const vatLines = previous.vatLines.map(
                          (candidate, i) =>
                            i === index
                              ? { ...candidate, [key]: round2(value) }
                              : candidate,
                        );
                        const htva = sumMoney(
                          vatLines.map((candidate) => candidate.base),
                        );
                        const vat = sumMoney(
                          vatLines.map((candidate) => candidate.amount),
                        );
                        return {
                          ...previous,
                          vatLines,
                          htva: txt(htva),
                          tva: txt(vat),
                          tvac: txt(sumMoney([htva, vat, num(previous.roundingAdjustment)])),
                        };
                      });
                    }}
                  />
                </label>
              ))}
            </div>
          ))}
          {!ro && (
            <Button
              variant="link"
              size="sm"
              onClick={() => set("vatLines", [])}
            >
              Revenir à un taux unique
            </Button>
          )}
        </div>
      )}
      {!ro && f.vatLines.length === 0 && (
        <Button
          variant="link"
          size="sm"
          onClick={() =>
            set("vatLines", [
              { rate: f.vatRate, base: num(f.htva), amount: num(f.tva) },
              { rate: f.vatRate === 21 ? 6 : 21, base: 0, amount: 0 },
            ])
          }
        >
          Ventiler plusieurs taux de TVA
        </Button>
      )}
      {!identityOk && !ro && (
        <p className="text-sm text-danger">HTVA + TVA + arrondi diffère de TVAC de {fmtEur(round2(identityGap))}.
        </p>
      )}
      {f.kind === "acompte" && (
        <p className="text-sm text-muted-foreground">
          Traitement TVA des acomptes à confirmer avec le comptable.
        </p>
      )}
      {isMonthly && (
        <p className="text-caption text-muted-foreground">
          Une ligne par mois et par taux de TVA.
        </p>
      )}

      {target?.reversed && <Callout tone="default">Facture extournée dans Odoo : aucune somme à encaisser. L’avoir correspondant est comptabilisé séparément.</Callout>}
      {!isMonthly && !target?.reversed && !(!isSales && f.creditNote) && (
        <div className="rounded-lg bg-surface p-3">
          <Checkbox checked={f.paid} onChange={(v) => set("paid", v)} label="Réglé" className="-mx-1" />
          {f.paid && (
            <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <FieldLabel htmlFor="le-method">Mode</FieldLabel>
                <select id="le-method" className="input-field" value={f.paymentMethod} onChange={(e) => set("paymentMethod", e.target.value)}>
                  <option value="">Non précisé</option>
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>{PAYMENT_METHOD_LABEL[m]}</option>
                  ))}
                </select>
              </div>
              <div>
                <FieldLabel htmlFor="le-paidat">Encaissé le</FieldLabel>
                <input id="le-paidat" type="date" className="input-field" value={f.paidAt} onChange={(e) => set("paidAt", e.target.value)} />
              </div>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_8rem]">
        <div>
          <FieldLabel htmlFor="le-desc">Description</FieldLabel>
          <textarea id="le-desc" className="input-field" rows={2} value={f.description} onChange={(e) => set("description", e.target.value)} />
        </div>
        {isSales && (
          <div>
            <FieldLabel htmlFor="le-km">Kilomètres facturés</FieldLabel>
            <input id="le-km" inputMode="decimal" className={`${field} text-right tabular-nums`} value={f.km} readOnly={ro} onChange={(e) => set("km", e.target.value)} />
          </div>
        )}
      </div>

      {target?.attachment && (
        <p className="flex flex-wrap items-center gap-x-1 text-sm text-muted-foreground">
          <span>
            Pièce jointe :{" "}
            <span className="text-foreground">{target.attachment.name}</span> ·
          </span>
          <Button variant="link" size="sm" onClick={() => { void openLedgerAttachment(target.entryId, touch).then((ok) => { if (!ok) setError("Impossible d'ouvrir la pièce jointe."); }); }}>
            Ouvrir
          </Button>
        </p>
      )}

      {target && (
        <p className="text-sm text-muted-foreground">
          Créée le {fmtDateFr(target.createdAt.slice(0, 10))}{target.updatedAt !== target.createdAt ? `, modifiée le ${fmtDateFr(target.updatedAt.slice(0, 10))}` : ""}
        </p>
      )}

      {error && <Callout tone="danger">{error}</Callout>}

      {!dialog && <div className="pt-2">{footer}</div>}
    </form>
  );

  if (dialog) {
    return (
      <Dialog open onClose={onCancel} title={title} size="lg" footer={footer} aria-label={title}>
        {form}
      </Dialog>
    );
  }
  return form;
}

// The other common rate of a line: 6 pairs with 12 (mixed take-away and on-site), 21 with 6.
function otherRate(rate: VatRate): VatRate {
  if (rate === 6) return 12;
  if (rate === 12) return 6;
  if (rate === 21) return 6;
  return 6;
}
