import type { PurchaseImportItem } from "../dto/ledger";
import { purchaseImportItemSchema } from "../dto/ledger";
import { VAT_RATES } from "../entities/ledger";
import { parseOdooDate, parseOdooNumber } from "./ledger-import";
import { round2 } from "./money";

const normalized = (s: unknown) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const key = (s: unknown) => normalized(s).replace(/ /g, "");
const headings = {
  number: ["numero", "number", "name"],
  reference: [
    "reference",
    "reference fournisseur",
    "bill reference",
    "vendor bill reference",
  ],
  supplier: [
    "nom d affichage du partenaire de la facture",
    "fournisseur",
    "partenaire",
    "vendor",
    "supplier",
    "partner",
  ],
  date: ["date de facturation", "date de facture", "bill date", "invoice date"],
  dueDate: ["date d echeance", "date echeance", "due date"],
  total: [
    "total signe en devises",
    "total signe",
    "total signed",
    "amount total signed",
  ],
  untaxed: ["montant hors taxes", "untaxed amount", "amount untaxed"],
  due: ["montant du", "montant restant du", "amount due", "amount residual"],
  status: [
    "statut en cours de paiement",
    "statut du paiement",
    "statut de paiement",
    "payment status",
    "payment state",
    "statut",
  ],
};
export function isOdooPurchaseExport(headers: unknown[]): boolean {
  const norm = headers.map(normalized);
  return (
    headings.total.some((h) => norm.includes(h)) &&
    headings.untaxed.some((h) => norm.includes(h)) &&
    headings.status.some((h) => norm.includes(h))
  );
}
export type OdooPurchasePreview = {
  row: number;
  reference: string;
  supplier: string;
  item?: PurchaseImportItem;
  reason?: string;
};
export function categorizeOdooSupplier(
  supplier: string,
): Pick<PurchaseImportItem["entry"], "kind" | "expenseCategory"> {
  const s = normalized(supplier);
  if (
    /\bvds\b|\bbarn\b|terroirist|delhaize|meatlab|\bpuur\b|\bfarm overijse\b|ateliers de ronald|colruyt|patisserie arnould|saveurs gourmandes|hendrickx semal/.test(
      s,
    )
  )
    return { kind: "mp" };
  if (
    /nowjobs|umeris|sd worx|goldberg daniel|le mans passion|chachouka|caisses? wallonne|assurances sociales ucm/.test(
      s,
    )
  )
    return { kind: "personnel" };
  if (/\bfesti\b|options belgique|\bclavie\b|nisbets|\bava nv\b/.test(s))
    return { kind: "autre", expenseCategory: "materiel" };
  if (
    /mobile vikings|proximus|telenet|electrabel|\bengie\b|\bing belgique|\bdats 24|\bshippr\b|p v assurances|\bgronda\b|\bcanva\b|bancontact payconiq/.test(
      s,
    )
  )
    return { kind: "autre", expenseCategory: "frais_generaux" };
  return { kind: "autre" };
}
export function parseOdooPurchaseExport(
  matrix: unknown[][],
  year?: string,
): OdooPurchasePreview[] {
  const header = (matrix[0] ?? []).map(normalized);
  const index = Object.fromEntries(
    Object.entries(headings).map(([k, names]) => [
      k,
      header.findIndex((h) => names.includes(h)),
    ]),
  ) as Record<keyof typeof headings, number>;
  for (const k of [
    "supplier",
    "date",
    "total",
    "untaxed",
    "due",
    "status",
  ] as const)
    if (index[k] < 0)
      throw new Error(`Colonne Odoo manquante : ${headings[k][0]}`);
  if (index.number < 0 && index.reference < 0)
    throw new Error("Numéro ou référence Odoo manquant.");
  const snapshots = matrix
    .slice(1)
    .map((r, i) => {
      const cell = (k: keyof typeof headings) =>
        index[k] >= 0 ? String(r[index[k]] ?? "").trim() : "";
      return {
        row: i + 2,
        number: cell("number"),
        reference: cell("reference"),
        supplier: cell("supplier"),
        date: parseOdooDate(cell("date")),
        dueDate: parseOdooDate(cell("dueDate")),
        signed: parseOdooNumber(cell("total")),
        htva: parseOdooNumber(cell("untaxed")),
        due: parseOdooNumber(cell("due")),
        status: normalized(cell("status")),
        empty: r.every(
          (v) => v === null || v === undefined || String(v).trim() === "",
        ),
      };
    })
    .filter((r) => !r.empty);
  if (snapshots.some(r => /^(?:INV|RINV|ENG|AF)\b/i.test(r.number))) {
    throw new Error("Cet export contient des factures clients. Utilisez l’import Ventes du Journal, pas l’import fournisseurs.");
  }
  const repeated = new Map<string, Set<string>>();
  for (const r of snapshots) {
    const ref = key(r.supplier) + ":" + key(r.reference);
    if (r.reference && r.number && r.number !== "/") {
      const set = repeated.get(ref) ?? new Set<string>();
      set.add(key(r.number));
      repeated.set(ref, set);
    }
  }
  const seen = new Set<string>();
  return snapshots.map((r) => {
    const preview: OdooPurchasePreview = {
      row: r.row,
      reference: r.reference || r.number,
      supplier: r.supplier,
    };
    const fail = (reason: string) => ({ ...preview, reason });
    if (year && r.date && !r.date.startsWith(year))
      return fail("Autre exercice");
    const status = (
      {
        brouillon: "draft",
        draft: "draft",
        comptabilise: "posted",
        posted: "posted",
        paye: "paid",
        paid: "paid",
        "partiellement regle": "partial",
        "partiellement paye": "partial",
        partial: "partial",
      } as Record<
        string,
        NonNullable<PurchaseImportItem["entry"]["supplierStatus"]>
      >
    )[r.status];
    if (!status) return fail("Annulé, extourné ou statut non pris en charge");
    const odooNumber = r.number && r.number !== "/" ? r.number : undefined;
    const ref = r.reference && r.reference !== "/" ? r.reference : undefined;
    const repeat =
      ref && (repeated.get(key(r.supplier) + ":" + key(ref))?.size ?? 0) > 1;
    const number = repeat ? odooNumber : (ref ?? odooNumber);
    if (
      !number ||
      !r.supplier ||
      !r.date ||
      !Number.isFinite(r.signed) ||
      r.signed >= 0 ||
      !Number.isFinite(r.htva) ||
      r.htva < 0 ||
      !Number.isFinite(r.due)
    )
      return fail("Référence, date ou montants illisibles");
    const total = round2(-r.signed),
      htva = round2(r.htva),
      vatAmount = round2(total - htva);
    if (
      vatAmount < 0 ||
      r.due < 0 ||
      r.due > total ||
      (status === "paid" && r.due !== 0) ||
      (status !== "paid" && status !== "draft" && r.due === 0)
    )
      return fail("Montants ou statut incohérents");
    const identity = [
      key(r.supplier),
      key(ref ?? number),
      r.date,
      total,
      htva,
      repeat ? key(odooNumber) : "",
    ].join("|");
    if (seen.has(identity)) return fail("Doublon identique dans le CSV");
    seen.add(identity);
    const rate = VAT_RATES.find(
      (rate) => Math.abs((htva * rate) / 100 - vatAmount) <= 0.020001,
    );
    const candidate: PurchaseImportItem = {
      entry: {
        book: "achats",
        ...categorizeOdooSupplier(r.supplier),
        date: r.date,
        number,
        label: r.supplier,
        supplier: r.supplier,
        htva,
        totalTvac: total,
        vatAmount,
        vatRate: rate ?? 0,
        ...(rate === undefined ? { vatUnallocated: true } : {}),
        ...(r.dueDate ? { dueDate: r.dueDate } : {}),
        ...(odooNumber ? { odooNumber } : {}),
        ...(ref ? { supplierReference: ref } : {}),
        supplierStatus: status,
        paymentStatus: status === "draft" ? "unknown" : "confirmed",
        description: `Export Odoo factures fournisseurs. Statut : ${r.status}.${rate === undefined ? " TVA exacte totale conservée ; ventilation par taux non disponible dans cet export." : ""}`,
      },
      ...(status !== "draft" ? { amountDue: round2(r.due) } : {}),
    };
    const valid = purchaseImportItemSchema.safeParse(candidate);
    return valid.success
      ? { ...preview, item: valid.data }
      : fail("Ligne non valide");
  });
}
