import type { LedgerEntry, PatchLedgerEntryRequest } from "@packages/types";
import {
  isCaEntry,
  parseOdooDate,
  parseOdooNumber,
  round2,
  sumMoney,
} from "@packages/types";

export const CATEGORY_LABEL = {
  mp: "Alimentation",
  personnel: "Personnel",
  materiel: "Matériel",
  frais_generaux: "Frais généraux",
  autre: "À classer",
} as const;
export type ExpenseCategory = keyof typeof CATEGORY_LABEL;

export function expenseCategory(e: LedgerEntry): ExpenseCategory {
  return e.kind === "mp" || e.kind === "personnel"
    ? e.kind
    : (e.expenseCategory ?? "autre");
}

export function supplierDueDate(e: LedgerEntry): string | undefined {
  if (e.dueDate) return e.dueDate;
  // Existing Gmail imports recorded the exact Odoo date in their description.
  const date = /Échéance Odoo\s*:\s*(\d{2}\/\d{2}\/\d{4})/i.exec(
    e.description ?? "",
  )?.[1];
  return date ? (parseOdooDate(date) ?? undefined) : undefined;
}

export function supplierPayment(
  e: LedgerEntry,
): "credit" | "paid" | "due" | "automatic" | "unknown" {
  if (e.creditNote || e.totalTvac < 0) return "credit";
  if (e.paid) return "paid";
  if (e.paymentStatus === "confirmed" && e.amountDue !== 0) return "due";
  if (
    /domiciliation bancaire annoncée|prélèvement automatique annoncé|procuration bancaire annoncée/i.test(
      e.description ?? "",
    )
  )
    return "automatic";
  return "unknown";
}

export function supplierSummary(entries: LedgerEntry[], ym: string) {
  const month = entries.filter((e) => e.date.startsWith(ym));
  const purchases = month.filter((e) => e.book === "achats");
  const previous = new Date(
    Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 2, 1),
  )
    .toISOString()
    .slice(0, 7);
  const previousExpenses = sumMoney(
    entries
      .filter((e) => e.book === "achats" && e.date.startsWith(previous))
      .map((e) => e.htva),
  );
  const expenses = sumMoney(purchases.map((e) => e.htva));
  const draftExpenses = sumMoney(
    purchases.filter((e) => e.supplierStatus === "draft").map((e) => e.htva),
  );
  const revenue = sumMoney(month.filter(isCaEntry).map((e) => e.htva));
  const pending = entries
    .filter(
      (e) =>
        e.book === "achats" &&
        ["due", "unknown", "automatic"].includes(supplierPayment(e)),
    )
    .sort(
      (a, b) =>
        (supplierDueDate(a) ?? "9999").localeCompare(
          supplierDueDate(b) ?? "9999",
        ) || a.date.localeCompare(b.date),
    );
  const due = pending.filter((e) => supplierPayment(e) === "due");
  const groups = Object.keys(CATEGORY_LABEL).map((key) => ({
    key: key as ExpenseCategory,
    amount: sumMoney(
      purchases.filter((e) => expenseCategory(e) === key).map((e) => e.htva),
    ),
  }));
  return {
    purchases,
    previousExpenses,
    expenses,
    draftExpenses,
    revenue,
    difference: round2(revenue - expenses),
    pending,
    due,
    dueTotal: sumMoney(due.map((e) => e.amountDue ?? e.totalTvac)),
    groups,
    unknownCount: pending.length - due.length,
  };
}

const normalized = (s: unknown) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const referenceKey = (s: unknown) => normalized(s).replace(/ /g, "");
const aliases = {
  reference: [
    "reference",
    "reference facture",
    "reference fournisseur",
    "reference de la facture",
    "bill reference",
    "vendor bill reference",
    "supplier invoice number",
    "ref",
  ],
  number: ["numero", "number", "name", "invoice number", "bill number"],
  supplier: [
    "fournisseur",
    "partenaire",
    "vendor",
    "supplier",
    "partner",
    "contact",
  ],
  total: [
    "total",
    "total tvac",
    "montant total",
    "montant tvac",
    "total amount",
    "amount total",
    "total signe",
    "total signed",
  ],
  due: [
    "montant du",
    "montant restant du",
    "reste a payer",
    "montant residuel",
    "solde",
    "amount due",
    "amount residual",
    "residual amount",
    "amount residual signed",
    "montant du signe",
  ],
  state: ["statut", "etat", "status", "state", "statut du document"],
  payment: [
    "statut du paiement",
    "statut de paiement",
    "etat du paiement",
    "payment status",
    "payment state",
  ],
  date: ["date d echeance", "date echeance", "due date", "invoice date due"],
};

type Preview = {
  row: number;
  reference: string;
  supplier: string;
  entry?: LedgerEntry;
  amountDue?: number;
  dueDate?: string;
  reason?: string;
};
export function previewSupplierExport(
  matrix: unknown[][],
  entries: LedgerEntry[],
): Preview[] {
  const headers = (matrix[0] ?? []).map(normalized);
  const index = Object.fromEntries(
    Object.entries(aliases).map(([k, names]) => [
      k,
      headers.findIndex((h) => names.includes(h)),
    ]),
  ) as Record<keyof typeof aliases, number>;
  if (
    (index.reference < 0 && index.number < 0) ||
    [index.supplier, index.total, index.due, index.state].some((i) => i < 0)
  )
    throw new Error(
      "Colonnes nécessaires : Référence fournisseur ou Numéro, Fournisseur, Total, Montant dû, Statut. Ajoutez si possible Statut du paiement et Date d’échéance.",
    );
  const candidates = entries.filter(
    (e) => e.book === "achats" && !e.creditNote && e.totalTvac > 0 && e.number,
  );
  const result: Preview[] = [];
  for (let i = 1; i < matrix.length; i++) {
    const row = matrix[i];
    if (
      row.every((v) => v === null || v === undefined || String(v).trim() === "")
    )
      continue;
    const cell = (k: keyof typeof aliases) =>
      index[k] >= 0 ? String(row[index[k]] ?? "").trim() : "";
    const reference = cell("reference") || cell("number");
    const supplier = cell("supplier");
    const item: Preview = { row: i + 1, reference, supplier };
    const state = normalized(cell("state"));
    const payment = normalized(cell("payment") || cell("state"));
    const total = parseOdooNumber(cell("total"));
    const due = parseOdooNumber(cell("due"));
    const posted =
      ["comptabilise", "posted", "valide"].includes(state) ||
      [
        "paye",
        "paid",
        "non paye",
        "not paid",
        "partiel",
        "partial",
        "partiellement paye",
        "envoye",
        "sent",
      ].includes(state);
    if (
      !posted ||
      /extourne|reversed|annule|cancel|brouillon|draft/.test(payment)
    )
      item.reason = "Document non comptabilisé ou extourné";
    else if (
      !reference ||
      !supplier ||
      !Number.isFinite(total) ||
      !Number.isFinite(due) ||
      due < 0 ||
      total <= 0 ||
      due > total ||
      Math.abs(due - round2(due)) > 0.00001
    )
      item.reason = "Référence ou montants non valides";
    else if (due === 0 && !["paye", "paid"].includes(payment))
      item.reason = "Solde nul sans règlement confirmé";
    else if (due > 0 && ["paye", "paid"].includes(payment))
      item.reason = "Solde et paiement contradictoires";
    else if (/en paiement|in payment/.test(payment))
      item.reason = "Paiement en cours : à vérifier";
    else {
      const keys = [cell("reference"), cell("number")]
        .map(referenceKey)
        .filter(Boolean);
      const matched = candidates.filter(
        (e) =>
          keys.includes(referenceKey(e.number)) &&
          [e.label, e.supplier].some(
            (s) => normalized(s) === normalized(supplier),
          ),
      );
      if (matched.length !== 1)
        item.reason = matched.length
          ? "Plusieurs factures possibles"
          : "Facture non trouvée (référence + fournisseur)";
      else if (Math.abs(matched[0].totalTvac - total) > 0.01)
        item.reason = "Total différent du journal";
      else {
        item.entry = matched[0];
        item.amountDue = round2(due);
        const rawDate = cell("date");
        const d = rawDate ? parseOdooDate(rawDate) : null;
        if (d) item.dueDate = d;
      }
    }
    result.push(item);
  }
  const counts = new Map<string, number>();
  for (const row of result)
    if (row.entry)
      counts.set(row.entry.entryId, (counts.get(row.entry.entryId) ?? 0) + 1);
  return result.map((row) =>
    row.entry && (counts.get(row.entry.entryId) ?? 0) > 1
      ? {
          ...row,
          entry: undefined,
          reason: "Plusieurs lignes de l’export pour cette facture",
        }
      : row,
  );
}
export type SupplierPreview = ReturnType<typeof previewSupplierExport>[number];
export function reconciliationPatch(
  row: SupplierPreview,
): PatchLedgerEntryRequest | null {
  if (!row.entry || row.amountDue === undefined || row.reason) return null;
  return {
    amountDue: row.amountDue,
    ...(row.dueDate ? { dueDate: row.dueDate } : {}),
    expectedUpdatedAt: row.entry.updatedAt,
  };
}
