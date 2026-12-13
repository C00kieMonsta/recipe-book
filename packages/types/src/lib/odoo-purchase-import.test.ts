import { parseOdooPurchaseExport } from "./odoo-purchase-import";
import { ledgerVatAtRate, ledgerVatLabel } from "./ledger-vat";

const headers = [
  "Numéro",
  "Nom d'affichage du partenaire de la facture",
  "Date de facturation",
  "Date d'échéance",
  "Référence",
  "Total signé en devises",
  "Statut en cours de paiement",
  "Montant dû",
  "Montant hors taxes",
];
describe("Odoo supplier signed CSV", () => {
  it("orients expenses positive, retains exact total and records actual payment status", () => {
    const rows = parseOdooPurchaseExport(
      [
        headers,
        [
          "BILL/2026/01/0001",
          "VDS-FOOD S.A.",
          "2026-01-10",
          "2026-01-20",
          "3Fact-123",
          "-106.00",
          "Payé",
          "0.0",
          "100.0",
        ],
        [
          "",
          "NOWJOBS NV",
          "2026-01-12",
          "2026-01-31",
          "FA-1",
          "-121",
          "Brouillon",
          "121",
          "100",
        ],
      ],
      "2026",
    );
    expect(rows[0].item).toMatchObject({
      entry: {
        kind: "mp",
        totalTvac: 106,
        htva: 100,
        vatAmount: 6,
        vatRate: 6,
        supplierStatus: "paid",
        odooNumber: "BILL/2026/01/0001",
      },
      amountDue: 0,
    });
    expect(rows[1].item).toMatchObject({
      entry: {
        kind: "personnel",
        supplierStatus: "draft",
        paymentStatus: "unknown",
      },
    });
    expect(rows[1].item?.amountDue).toBeUndefined();
  });
  it("does not invent mixed VAT or import duplicate draft snapshots", () => {
    const row = [
      "",
      "VDS-FOOD S.A.",
      "2026-01-10",
      "2026-01-20",
      "0000123",
      "-115",
      "Brouillon",
      "115",
      "100",
    ];
    const parsed = parseOdooPurchaseExport(
      [headers, row, ["/", ...row.slice(1)]],
      "2026",
    );
    expect(parsed[0].item?.entry).toMatchObject({
      number: "0000123",
      vatUnallocated: true,
      vatAmount: 15,
    });
    expect(ledgerVatLabel(parsed[0].item!.entry)).toBe("À ventiler");
    expect(ledgerVatAtRate(parsed[0].item!.entry, 0)).toBe(0);
    expect(parsed[1].reason).toMatch(/Doublon/);
  });
  it("distinguishes recurring references by their dated internal Odoo numbers", () => {
    const r = parseOdooPurchaseExport(
      [
        headers,
        [
          "BILL/1",
          "UCM",
          "2026-01-01",
          "2026-01-10",
          "RECUR",
          "-100",
          "Payé",
          "0",
          "100",
        ],
        [
          "BILL/2",
          "UCM",
          "2026-02-01",
          "2026-02-10",
          "RECUR",
          "-100",
          "Payé",
          "0",
          "100",
        ],
      ],
      "2026",
    );
    expect(r.map((x) => x.item?.entry.number)).toEqual(["BILL/1", "BILL/2"]);
  });
});
