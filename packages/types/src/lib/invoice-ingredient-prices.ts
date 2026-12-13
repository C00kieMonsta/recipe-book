import type { Ingredient } from "../entities/ingredient";
import type { LedgerEntry, LedgerPurchaseItem } from "../entities/ledger";
import { parseOdooDate, parseOdooNumber, odooHeaderKey } from "./ledger-import";

export const invoicePriceName = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
export function invoicePriceSupplier(s: string): string {
  const key = invoicePriceName(s);
  if (key.startsWith("thebarnbiomarket")) return "barn";
  if (["vdsfoodsa", "vdsfood"].includes(key)) return "vds";
  if (["denotenshopbv", "denotenshop"].includes(key)) return "notenschop";
  return (
    (
      {
        thebarnbiomarket: "barn",
        barnbiomarket: "barn",
        vdsfood: "vds",
        denotenshop: "notenschop",
        notenshop: "notenschop",
      } as Record<string, string>
    )[key] ?? key
  );
}
export function invoiceQuantity(
  quantity: number | null,
  unit: string | null,
): { quantity: number; unit: Ingredient["unit"] } | null {
  if (quantity === null || !Number.isFinite(quantity) || quantity <= 0)
    return null;
  const key = invoicePriceName((unit ?? "").replace("€/", ""));
  const units: Record<string, [Ingredient["unit"], number]> = {
    kg: ["€/kg", 1],
    kilogramme: ["€/kg", 1],
    kilogrammes: ["€/kg", 1],
    g: ["€/kg", 0.001],
    gr: ["€/kg", 0.001],
    gramme: ["€/kg", 0.001],
    grammes: ["€/kg", 0.001],
    l: ["€/l", 1],
    litre: ["€/l", 1],
    litres: ["€/l", 1],
    ml: ["€/l", 0.001],
    cl: ["€/l", 0.01],
    piece: ["€/pièce", 1],
    pieces: ["€/pièce", 1],
    pcs: ["€/pièce", 1],
    pc: ["€/pièce", 1],
    unite: ["€/pièce", 1],
    unites: ["€/pièce", 1],
    units: ["€/pièce", 1],
    unit: ["€/pièce", 1],
    botte: ["€/botte", 1],
    bottes: ["€/botte", 1],
  };
  const found = units[key];
  return found ? { quantity: quantity * found[1], unit: found[0] } : null;
}
export function invoiceIngredientMatches(
  line: LedgerPurchaseItem,
  supplier: string,
  ingredients: Ingredient[],
): Ingredient[] {
  return ingredients.filter(
    (i) =>
      invoicePriceSupplier(i.supplier ?? "") ===
        invoicePriceSupplier(supplier) &&
      invoicePriceName(i.name) === invoicePriceName(line.label),
  );
}
export function usablePriceInvoice(e: LedgerEntry): boolean {
  return (
    e.book === "achats" &&
    !e.creditNote &&
    !e.reversed &&
    e.supplierStatus !== "draft" &&
    e.htva > 0 &&
    e.totalTvac > 0
  );
}

export interface InvoicePriceSource {
  sourceId: string;
  fingerprint: string;
  entryId?: string;
  supplier: string;
  number: string;
  date: string;
  line: LedgerPurchaseItem;
  matches: string[];
  normalized: ReturnType<typeof invoiceQuantity>;
  applied?: { ingredientId: string; price: number; appliedAt: string };
}
export interface InvoicePricePreview {
  sources: InvoicePriceSource[];
  invoices: number;
  invoicesWithoutLines: number;
  missingLines: {
    entryId: string;
    supplier: string;
    number: string;
    date: string;
    hasPdf: boolean;
  }[];
}
export interface InvoicePriceImportLine {
  supplier: string;
  number: string;
  date: string;
  label: string;
  quantity: number;
  unit: string;
  htva: number;
}

// Requires a detailed bill-line export. Invoice totals cannot be divided across products.
export function parseOdooIngredientExport(
  rows: unknown[][],
): InvoicePriceImportLine[] {
  if (rows.length < 2) throw new Error("Export vide.");
  const headers = rows[0].map((v) => odooHeaderKey(String(v ?? "")));
  const aliases = {
    supplier: ["partenaire", "fournisseur", "partner", "vendor"],
    number: ["numero", "number", "reference", "nom"],
    date: ["date de facturation", "date de facture", "invoice date", "date"],
    label: [
      "lignes de facture/libelle",
      "invoice lines/label",
      "libelle produit",
      "produit",
      "product",
    ],
    quantity: [
      "lignes de facture/quantite",
      "invoice lines/quantity",
      "quantite",
      "quantity",
    ],
    unit: [
      "lignes de facture/unite de mesure",
      "invoice lines/unit of measure",
      "unite",
      "unit",
    ],
    htva: [
      "lignes de facture/sous-total",
      "invoice lines/subtotal",
      "montant ligne htva",
      "sous-total",
      "subtotal",
    ],
    status: ["statut", "status", "etat"],
    currency: ["devise", "currency"],
    type: ["type", "move type", "type de piece"],
  };
  const cols = Object.fromEntries(
    Object.entries(aliases).map(([k, names]) => [
      k,
      headers.findIndex((h) => names.includes(h)),
    ]),
  );
  for (const key of [
    "supplier",
    "number",
    "date",
    "label",
    "quantity",
    "unit",
    "htva",
    "status",
    "currency",
    "type",
  ])
    if (cols[key] < 0)
      throw new Error(
        `Colonne manquante : ${aliases[key as keyof typeof aliases][0]}. Exportez les lignes des factures fournisseurs, avec type, statut et devise.`,
      );
  let identity: Record<string, string> = {};
  const result: InvoicePriceImportLine[] = [];
  for (const [index, row] of rows.slice(1).entries()) {
    if (!row.some((v) => String(v ?? "").trim())) continue;
    const cell = (key: string) => String(row[cols[key]] ?? "").trim();
    if (cell("number"))
      identity = Object.fromEntries(
        ["number", "supplier", "date", "status", "currency", "type"].map(
          (k) => [k, cell(k)],
        ),
      );
    const type = odooHeaderKey(identity.type ?? "");
    if (!["in invoice", "facture fournisseur", "vendor bill"].includes(type))
      continue;
    if (
      ![
        "posted",
        "comptabilise",
        "comptabilisee",
        "valide",
        "validee",
        "paid",
        "paye",
        "payee",
      ].includes(odooHeaderKey(identity.status ?? ""))
    )
      continue;
    if ((identity.currency ?? "").toUpperCase() !== "EUR")
      throw new Error(`Ligne ${index + 2} : devise EUR requise.`);
    if (!cell("label")) continue;
    const quantity = parseOdooNumber(cell("quantity")),
      htva = parseOdooNumber(cell("htva"));
    const date = parseOdooDate(identity.date ?? "");
    if (
      !date ||
      !identity.supplier ||
      !identity.number ||
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      !Number.isFinite(htva) ||
      htva <= 0 ||
      !cell("unit")
    )
      throw new Error(
        `Ligne ${index + 2} : date, fournisseur, quantité, unité ou montant HTVA incomplet.`,
      );
    result.push({
      supplier: identity.supplier,
      number: identity.number,
      date,
      label: cell("label"),
      quantity,
      unit: cell("unit"),
      htva,
    });
  }
  if (!result.length)
    throw new Error(
      "Aucune ligne de facture fournisseur comptabilisée en EUR trouvée.",
    );
  return result;
}
