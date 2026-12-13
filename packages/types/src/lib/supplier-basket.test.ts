import {
  barnProductUrl,
  basketQuantity,
  BARN_ORIGIN,
  prepareBarnBasket,
  type BarnProduct,
} from "./supplier-basket";
import type { GroceryListItem } from "../entities/grocery-list";
import type { SupplierPriceLink } from "../dto/supplier-prices";

const item = (patch: Partial<GroceryListItem> = {}): GroceryListItem => ({
  ingredientId: "shallot",
  name: "Echalotes",
  totalQty: 100,
  haveQty: 0,
  unit: "g",
  supplier: "Barn",
  pricePerUnit: 3.4,
  priceUnit: "€/kg",
  checked: false,
  ...patch,
});
const link = (patch: Partial<SupplierPriceLink> = {}): SupplierPriceLink => ({
  ingredientId: "shallot",
  supplier: "Barn",
  url: `${BARN_ORIGIN}/products/echalotes`,
  shopifyVariantId: "12345",
  quantity: 0.5,
  unit: "€/kg",
  vatRate: 6,
  taxIncluded: true,
  linkId: "link",
  updatedAt: "now",
  ...patch,
});
const product = (patch: Partial<BarnProduct> = {}): BarnProduct => ({
  title: "Echalotes ± 500 g",
  url: `${BARN_ORIGIN}/products/echalotes`,
  variants: [
    { id: "12345", title: "Default Title", priceCents: 170, available: true },
  ],
  ...patch,
});

describe("Barn basket preparation", () => {
  it("subtracts stock, rounds to packs and computes catalogue totals in cents", async () => {
    const p = await prepareBarnBasket(
      [item({ totalQty: 700, haveQty: 100 })],
      [link()],
      async () => product(),
    );
    expect(p.lines[0]).toMatchObject({ required: 0.6, packs: 2, surplus: 0.4 });
    expect(p.totalCents).toBe(340);
    expect(p.cartUrl).toBe(`${BARN_ORIGIN}/cart/12345:2?storefront=true`);
  });
  it("combines the same variant before rounding, without adding on repeated runs", async () => {
    const items = [
      item({ totalQty: 200 }),
      item({ ingredientId: "other", totalQty: 200 }),
    ];
    const links = [link(), link({ ingredientId: "other" })];
    const a = await prepareBarnBasket(items, links, async () => product());
    const b = await prepareBarnBasket(items, links, async () => product());
    expect(a.lines).toHaveLength(1);
    expect(a.lines[0].packs).toBe(1);
    expect(a.cartUrl).toBe(b.cartUrl);
  });
  it("ignores checked items, other suppliers and quantities already in stock", async () => {
    const load = jest.fn();
    const p = await prepareBarnBasket(
      [
        item({ checked: true }),
        item({ supplier: "Stock" }),
        item({ haveQty: 200 }),
      ],
      [],
      load,
    );
    expect(load).not.toHaveBeenCalled();
    expect(p.lines).toEqual([]);
    expect(p.cartUrl).toBeNull();
  });
  it("keeps merchant SKUs separate from Shopify variant IDs", async () => {
    const preview = await prepareBarnBasket(
      [item()],
      [link({ productSku: "BARN-ECH-500" })],
      async () => product(),
    );
    expect(preview.cartUrl).toBe(`${BARN_ORIGIN}/cart/12345:1?storefront=true`);
    const missingVariant = await prepareBarnBasket(
      [item()],
      [link({ productSku: "12345", shopifyVariantId: undefined })],
      async () => product(),
    );
    expect(missingVariant.cartUrl).toBeNull();
  });
  it("blocks excessive pack quantities before handing off a basket", async () => {
    const preview = await prepareBarnBasket(
      [item({ totalQty: 10000, unit: "kg" })],
      [link({ quantity: 1 })],
      async () => product(),
    );
    expect(preview.cartUrl).toBeNull();
    expect(preview.issues).toEqual([
      expect.objectContaining({ ingredientId: "", name: "Panier" }),
    ]);
  });
  it("blocks handoff for missing choices, ambiguous variants and incompatible units", async () => {
    for (const links of [
      [],
      [link({ shopifyVariantId: undefined })],
      [link({ unit: "€/l" })],
    ]) {
      const p = await prepareBarnBasket([item()], links, async () => product());
      expect(p.issues).toHaveLength(1);
      expect(p.cartUrl).toBeNull();
    }
  });
  it("blocks unavailable products, catalogue failures and conflicting pack definitions", async () => {
    const unavailable = await prepareBarnBasket([item()], [link()], async () =>
      product({
        variants: [
          { id: "12345", title: "500g", priceCents: 170, available: false },
        ],
      }),
    );
    expect(unavailable.cartUrl).toBeNull();
    expect(unavailable.issues[0].message).toContain("indisponible");
    const failure = await prepareBarnBasket([item()], [link()], async () => {
      throw new Error("Catalogue indisponible");
    });
    expect(failure.issues).toHaveLength(1);
    const conflict = await prepareBarnBasket(
      [item(), item({ ingredientId: "other" })],
      [link(), link({ ingredientId: "other", quantity: 1 })],
      async () => product(),
    );
    expect(conflict.cartUrl).toBeNull();
    expect(conflict.issues[0].message).toContain("contradictoires");
  });
  it("handles fractions of pieces and floating point pack boundaries", async () => {
    const eggs = await prepareBarnBasket(
      [item({ unit: "pièce", totalQty: 1.7 })],
      [link({ unit: "€/pièce", quantity: 6 })],
      async () => product(),
    );
    expect(eggs.lines[0].packs).toBe(1);
    const boundary = await prepareBarnBasket(
      [item({ unit: "kg", totalQty: 0.1 + 0.2 })],
      [link({ quantity: 0.3 })],
      async () => product(),
    );
    expect(boundary.lines[0].packs).toBe(1);
    expect(basketQuantity(417, "g", "€/l")).toBeNull();
  });
  it("only accepts exact Barn product URLs and removes query parameters", () => {
    expect(
      barnProductUrl(
        `${BARN_ORIGIN}/collections/all/products/echalotes?variant=123`,
      ),
    ).toBe(`${BARN_ORIGIN}/products/echalotes`);
    for (const url of [
      "http://the-barn-biomarket.myshopify.com/products/x",
      "https://the-barn-biomarket.myshopify.com.evil.test/products/x",
      "https://user:pass@the-barn-biomarket.myshopify.com/products/x",
      `${BARN_ORIGIN}/cart/123:1`,
      `${BARN_ORIGIN}/products/x/other`,
    ]) {
      expect(() => barnProductUrl(url)).toThrow();
    }
  });
});
