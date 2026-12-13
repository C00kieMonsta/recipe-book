import { BarnBasketController } from "./barn-basket.controller";
import type { DdbService } from "../shared/ddb.service";
import { BARN_ORIGIN } from "@packages/types";

describe("Barn product API adapter", () => {
  const ddb = {
    tables: { settings: "settings" },
    scanAll: jest.fn(async () => []),
  };
  const controller = new BarnBasketController(ddb as unknown as DdbService);
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });
  const reply = (data: unknown) => {
    global.fetch = jest.fn(
      async () =>
        new Response(JSON.stringify(data), {
          headers: { "content-type": "application/json" },
        }),
    );
  };
  it("reads exact variant IDs, cents and availability without credentials", async () => {
    reply({
      title: "Chou-fleur",
      variants: [
        { id: 12345, title: "Default Title", price: 382, available: true },
      ],
    });
    expect(
      await controller.product(
        `${BARN_ORIGIN}/products/chou-fleur?variant=12345`,
      ),
    ).toEqual({
      title: "Chou-fleur",
      url: `${BARN_ORIGIN}/products/chou-fleur`,
      variants: [
        {
          id: "12345",
          title: "Default Title",
          priceCents: 382,
          available: true,
        },
      ],
    });
    expect(global.fetch).toHaveBeenCalledWith(
      `${BARN_ORIGIN}/products/chou-fleur.js`,
      expect.objectContaining({ redirect: "error" }),
    );
    expect(
      JSON.stringify((global.fetch as jest.Mock).mock.calls),
    ).not.toContain("authorization");
  });
  it("rejects unsafe URLs before requesting them and rejects malformed catalogue data", async () => {
    reply({});
    await expect(
      controller.product("https://example.com/products/x"),
    ).rejects.toThrow();
    expect(global.fetch).not.toHaveBeenCalled();
    await expect(
      controller.product(`${BARN_ORIGIN}/products/x`),
    ).rejects.toThrow("Format du catalogue");
  });
  it("preserves merchant SKUs independently of the exact variant ID", async () => {
    reply({
      title: "Echalotes",
      variants: [
        {
          id: 12345,
          sku: "BARN-ECH-500",
          title: "500 g",
          price: 170,
          available: true,
        },
      ],
    });
    expect(
      (await controller.product(`${BARN_ORIGIN}/products/echalotes`))
        .variants[0],
    ).toMatchObject({ id: "12345", sku: "BARN-ECH-500" });
  });
  it("does not offer subscription-only products for cart permalinks", async () => {
    reply({
      title: "Subscription",
      requires_selling_plan: true,
      variants: [
        { id: 12345, title: "Default Title", price: 382, available: true },
      ],
    });
    expect(
      (await controller.product(`${BARN_ORIGIN}/products/x`)).variants[0]
        .available,
    ).toBe(false);
  });
  it("normalizes search results and excludes unexpected hosts", async () => {
    reply({
      resources: {
        results: {
          products: [
            { title: "Chou-fleur", url: "/products/chou-fleur?variant=12345" },
            { title: "Other", url: "https://example.com/products/x" },
          ],
        },
      },
    });
    expect((await controller.search("chou-fleur")).candidates).toEqual([
      { name: "Chou-fleur", url: `${BARN_ORIGIN}/products/chou-fleur` },
    ]);
  });
  it("validates shopping lists and performs no purchase writes", async () => {
    await expect(
      controller.preview({ items: [{ totalQty: -1 }] }),
    ).rejects.toThrow();
    expect(ddb.scanAll).not.toHaveBeenCalled();
    const preview = await controller.preview({ items: [] });
    expect(preview.cartUrl).toBeNull();
  });
});
