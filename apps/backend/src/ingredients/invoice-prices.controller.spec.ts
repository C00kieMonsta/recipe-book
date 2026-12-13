import { InvoicePricesController } from "./invoice-prices.controller";
import type { DdbService } from "../shared/ddb.service";
import type { IngredientsService } from "./ingredients.service";
import type { InboxService } from "../ledger/inbox/inbox.service";
const ingredient = {
  ingredientId: "a",
  name: "Farine",
  supplier: "Vds",
  unit: "€/kg",
  price: 4,
  updatedAt: "2026-12-01T10:00:00Z",
};
const entry = {
  entryId: "bill",
  book: "achats",
  supplier: "VDS-FOOD S.A.",
  date: "2026-12-10",
  number: "BILL/1",
  htva: 10,
  totalTvac: 10.6,
  updatedAt: "v1",
  purchaseItems: [
    { lineId: "1", label: "Farine", quantity: 2500, unit: "g", htva: 7.5 },
  ],
};
function setup(patch = {}) {
  const bill = { ...entry, ...patch };
  const settings: Record<string, unknown>[] = [];
  const ddb = {
    tables: {
      ledger: "ledger",
      settings: "settings",
      ingredients: "ingredients",
    },
    requireTable: () => "ledger",
    scanAll: jest.fn(async (t: string) => (t === "ledger" ? [bill] : settings)),
    get: jest.fn(async () => bill),
    put: jest.fn(async (_t: string, row: Record<string, unknown>) => {
      settings.push(row);
    }),
    transactWrite: jest.fn(async () => {}),
  };
  const ingredients = {
    getAll: jest.fn(async () => [ingredient]),
    getOrFail: jest.fn(async () => ingredient),
  };
  const inbox = { readPurchaseLines: jest.fn() };
  const controller = new InvoicePricesController(
    ddb as unknown as DdbService,
    ingredients as unknown as IngredientsService,
    inbox as unknown as InboxService,
  );
  return { controller, ddb, ingredients, inbox, bill, settings };
}
describe("Invoice price review", () => {
  it("proposes prices from line totals with explicit units and excludes credits", async () => {
    const { controller } = setup();
    const preview = await controller.preview();
    expect(preview.sources[0]).toMatchObject({
      matches: ["a"],
      normalized: { quantity: 2.5, unit: "€/kg" },
      number: "BILL/1",
    });
    expect(
      (await setup({ creditNote: true }).controller.preview()).sources,
    ).toEqual([]);
  });
  it("writes HTVA per confirmed total quantity with invoice and ingredient concurrency checks and provenance atomically", async () => {
    const { controller, ddb } = setup();
    const source = (await controller.preview()).sources[0];
    await controller.apply({
      sourceId: source.sourceId,
      fingerprint: source.fingerprint,
      ingredientId: "a",
      quantity: 2.5,
      expectedPrice: 4,
      expectedUpdatedAt: ingredient.updatedAt,
    });
    const transaction = ddb.transactWrite.mock.calls[0] as unknown as [any[]];
    expect(transaction[0][0].ConditionCheck.ExpressionAttributeValues).toEqual({
      ":u": "v1",
    });
    expect(transaction[0][1].Update.ExpressionAttributeValues).toMatchObject({
      ":p": 3,
      ":expected": 4,
      ":updated": ingredient.updatedAt,
      ":source": { date: "2026-12-10", sourceId: source.sourceId },
    });
    expect(transaction[0][2].Put.Item).toMatchObject({
      previousPrice: 4,
      applied: { ingredientId: "a", price: 3 },
    });
  });
  it("remembers a confirmed supplier label without guessing pack quantities", async () => {
    const { controller, settings } = setup({
      purchaseItems: [
        {
          lineId: "1",
          label: "FARINE T55 COLIS",
          quantity: 2,
          unit: "colis",
          htva: 40,
        },
      ],
    });
    settings.push({
      settingsId: "invoice-price-applied#old",
      sourceId: "old",
      source: { supplier: "Vds", label: "FARINE T55 COLIS" },
      applied: { ingredientId: "a", price: 2, appliedAt: "old" },
    });
    expect((await controller.preview()).sources[0]).toMatchObject({
      matches: ["a"],
      normalized: null,
    });
  });
  it("rejects stale source readings, different suppliers and older invoices", async () => {
    const { controller, ddb, ingredients, bill } = setup();
    const source = (await controller.preview()).sources[0];
    const body = {
      sourceId: source.sourceId,
      fingerprint: source.fingerprint,
      ingredientId: "a",
      quantity: 2.5,
      expectedPrice: 4,
      expectedUpdatedAt: ingredient.updatedAt,
    };
    bill.updatedAt = "v2";
    await expect(controller.apply(body)).rejects.toThrow("facture a changé");
    bill.updatedAt = "v1";
    ingredients.getOrFail.mockResolvedValueOnce({
      ...ingredient,
      supplier: "Barn",
    });
    await expect(controller.apply(body)).rejects.toThrow("même fournisseur");
    ingredients.getOrFail.mockResolvedValueOnce({
      ...ingredient,
      priceInvoice: { date: "2026-12-12" },
    } as typeof ingredient);
    await expect(controller.apply(body)).rejects.toThrow("plus récente");
    expect(ddb.transactWrite).not.toHaveBeenCalled();
  });
  it("recognizes the VDS file prefix while keeping the printed document number exact", async () => {
    const { controller, inbox } = setup({
      number: "3Fact-27017777",
      purchaseItems: [],
    });
    inbox.readPurchaseLines.mockResolvedValue({
      number: "27017777",
      date: entry.date,
      currency: "EUR",
      htva: 10,
      confidence: 0.95,
      items: entry.purchaseItems,
    });
    expect((await controller.readPdf("bill")).sources).toHaveLength(1);
  });
  it("reads attached PDF lines only when identity, date, currency and totals match the existing bill", async () => {
    const { controller, inbox, ddb } = setup({ purchaseItems: [] });
    inbox.readPurchaseLines.mockResolvedValue({
      number: "BILL/OTHER",
      date: entry.date,
      currency: "EUR",
      htva: 10,
      confidence: 0.95,
      items: entry.purchaseItems,
    });
    await expect(controller.readPdf("bill")).rejects.toThrow("ne correspond");
    expect(ddb.put).not.toHaveBeenCalled();
    inbox.readPurchaseLines.mockResolvedValue({
      number: "BILL/1",
      date: entry.date,
      currency: "EUR",
      htva: 10,
      confidence: 0.95,
      items: entry.purchaseItems,
    });
    expect((await controller.readPdf("bill")).sources).toHaveLength(1);
    expect(ddb.put).toHaveBeenCalledWith(
      "settings",
      expect.objectContaining({
        source: expect.objectContaining({ entryId: "bill" }),
      }),
    );
  });
});
