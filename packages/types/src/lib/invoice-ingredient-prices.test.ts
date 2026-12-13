import {
  invoiceQuantity,
  invoiceIngredientMatches,
  invoicePriceSupplier,
  usablePriceInvoice,
  parseOdooIngredientExport,
} from "./invoice-ingredient-prices";
import type { Ingredient } from "../entities/ingredient";
import type { LedgerEntry } from "../entities/ledger";
const headers = [
  "Numéro",
  "Fournisseur",
  "Date de facturation",
  "Type",
  "Statut",
  "Devise",
  "Lignes de facture/Libellé",
  "Lignes de facture/Quantité",
  "Lignes de facture/Unité de mesure",
  "Lignes de facture/Sous-total",
];
const row = [
  "BILL/1",
  "VDS-FOOD S.A.",
  "12/12/2026",
  "Facture fournisseur",
  "Comptabilisé",
  "EUR",
  "Farine",
  "2500",
  "g",
  "7,50",
];
describe("Invoice ingredient prices", () => {
  it("converts explicit metric units but never guesses a case's content", () => {
    expect(invoiceQuantity(2500, "g")).toEqual({ quantity: 2.5, unit: "€/kg" });
    expect(invoiceQuantity(75, "cl")).toEqual({ quantity: 0.75, unit: "€/l" });
    expect(invoiceQuantity(6, "pièces")).toEqual({
      quantity: 6,
      unit: "€/pièce",
    });
    expect(invoiceQuantity(2, "colis 6 x 500 g")).toBeNull();
    expect(invoiceQuantity(null, "kg")).toBeNull();
    expect(invoiceQuantity(0, "kg")).toBeNull();
  });
  it("matches known supplier legal names and requires the same product and supplier", () => {
    expect(invoicePriceSupplier("The Barn Bio Market - Ixelles")).toBe("barn");
    expect(invoicePriceSupplier("De Notenshop B.V")).toBe("notenschop");
    const ingredient = {
      ingredientId: "a",
      name: "Farine",
      supplier: "Vds",
    } as Ingredient;
    const line = {
      lineId: "1",
      label: "Farine",
      quantity: 1,
      unit: "kg",
      htva: 3,
    };
    expect(
      invoiceIngredientMatches(line, "VDS-FOOD S.A.", [ingredient]),
    ).toEqual([ingredient]);
    expect(
      invoiceIngredientMatches({ ...line, label: "Farine bio" }, "Vds", [
        ingredient,
      ]),
    ).toEqual([]);
    expect(invoiceIngredientMatches(line, "Barn", [ingredient])).toEqual([]);
  });
  it("excludes sales, credits, reversed invoices and drafts", () => {
    const base = { book: "achats", htva: 100, totalTvac: 106 } as LedgerEntry;
    expect(usablePriceInvoice(base)).toBe(true);
    for (const patch of [
      { book: "ventes" },
      { creditNote: true },
      { reversed: true },
      { supplierStatus: "draft" },
      { htva: 0 },
    ])
      expect(usablePriceInvoice({ ...base, ...patch } as LedgerEntry)).toBe(
        false,
      );
  });
  it("reads detailed Odoo rows including continuation lines without using invoice totals", () => {
    expect(
      parseOdooIngredientExport([
        headers,
        row,
        ["", "", "", "", "", "", "Sel", "1", "kg", "2,10"],
      ]),
    ).toEqual([
      {
        supplier: "VDS-FOOD S.A.",
        number: "BILL/1",
        date: "2026-12-12",
        label: "Farine",
        quantity: 2500,
        unit: "g",
        htva: 7.5,
      },
      {
        supplier: "VDS-FOOD S.A.",
        number: "BILL/1",
        date: "2026-12-12",
        label: "Sel",
        quantity: 1,
        unit: "kg",
        htva: 2.1,
      },
    ]);
    expect(() =>
      parseOdooIngredientExport([
        ["Numéro", "Total"],
        ["BILL/1", 106],
      ]),
    ).toThrow("Colonne manquante");
  });
  it("refuses non-EUR bills, invalid quantities and excludes credits or drafts", () => {
    const change = (index: number, value: string) =>
      row.map((v, i) => (i === index ? value : v));
    expect(() =>
      parseOdooIngredientExport([headers, change(5, "USD")]),
    ).toThrow("EUR");
    expect(() => parseOdooIngredientExport([headers, change(7, "0")])).toThrow(
      "incomplet",
    );
    expect(() =>
      parseOdooIngredientExport([headers, change(3, "Avoir fournisseur")]),
    ).toThrow("Aucune ligne");
    expect(() =>
      parseOdooIngredientExport([headers, change(4, "Brouillon")]),
    ).toThrow("Aucune ligne");
    expect(
      parseOdooIngredientExport([headers, change(3, "in_invoice")]),
    ).toHaveLength(1);
  });
});
