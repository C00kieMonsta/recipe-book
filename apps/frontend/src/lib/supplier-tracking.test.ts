import type { LedgerEntry } from "@packages/types";
import {
  previewSupplierExport,
  reconciliationPatch,
  supplierDueDate,
  supplierPayment,
  supplierSummary,
} from "./supplier-tracking";

const entry = (overrides: Partial<LedgerEntry> = {}): LedgerEntry => ({
  entryId: "a",
  book: "achats",
  kind: "mp",
  date: "2026-12-01",
  ym: "2026-12",
  number: "INV/123",
  label: "VDS-FOOD S.A.",
  supplier: "Vds",
  htva: 100,
  vatAmount: 6,
  vatRate: 6,
  totalTvac: 106,
  paid: false,
  paymentStatus: "unknown",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  ...overrides,
});
const header = [
  "Référence fournisseur",
  "Fournisseur",
  "Total",
  "Montant dû",
  "Statut",
  "Statut du paiement",
  "Date d'échéance",
];

describe("supplier tracking", () => {
  it("only totals verified amounts due and keeps credit and automatic debits separate", () => {
    const a = entry({
      description:
        "Échéance Odoo : 15/12/2026. Domiciliation bancaire annoncée.",
    });
    expect(supplierDueDate(a)).toBe("2026-12-15");
    expect(supplierPayment(a)).toBe("automatic");
    const b = entry({
      entryId: "b",
      paymentStatus: "confirmed",
      amountDue: 20,
    });
    const c = entry({
      entryId: "c",
      creditNote: true,
      htva: -10,
      vatAmount: -0.6,
      totalTvac: -10.6,
    });
    const d = entry({ entryId: "d", paid: true });
    const s = supplierSummary([a, b, c, d], "2026-12");
    expect(s.dueTotal).toBe(20);
    expect(s.unknownCount).toBe(1);
    expect(s.expenses).toBe(290);
    expect(s.pending.map((x) => x.entryId)).toEqual(["a", "b"]);
  });
  it("requires a unique exact supplier, normalized reference and matching invoice total", () => {
    const rows = previewSupplierExport(
      [
        header,
        [
          "INV-123",
          "VDS-FOOD S.A.",
          "106,00",
          "20,00",
          "Comptabilisé",
          "Partiel",
          "15/12/2026",
        ],
      ],
      [entry()],
    );
    expect(reconciliationPatch(rows[0])).toEqual({
      amountDue: 20,
      dueDate: "2026-12-15",
      expectedUpdatedAt: entry().updatedAt,
    });
    const bad = previewSupplierExport(
      [
        header,
        [
          "INV-123",
          "Autre fournisseur",
          "106,00",
          "20,00",
          "Comptabilisé",
          "Partiel",
          "",
        ],
      ],
      [entry()],
    );
    expect(bad[0].reason).toMatch(/non trouvée/);
  });
  it("never marks a draft, ambiguous or in-payment export as paid", () => {
    const rejected = previewSupplierExport(
      [
        header,
        ["INV/123", "VDS-FOOD S.A.", 106, 0, "Brouillon", "Payé", ""],
        ["INV/123", "VDS-FOOD S.A.", 106, 0, "Comptabilisé", "En paiement", ""],
      ],
      [entry()],
    );
    expect(rejected.every((x) => !reconciliationPatch(x))).toBe(true);
    const duplicate = previewSupplierExport(
      [
        header,
        ["INV/123", "VDS-FOOD S.A.", 106, 0, "Comptabilisé", "Payé", ""],
        ["INV/123", "VDS-FOOD S.A.", 106, 0, "Comptabilisé", "Payé", ""],
      ],
      [entry()],
    );
    expect(duplicate.every((x) => !reconciliationPatch(x))).toBe(true);
  });
});
