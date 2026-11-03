import { vatValuesAfterPrestationChange } from "@/lib/prestation-vat-change";

describe("vatValuesAfterPrestationChange", () => {
  it("preserves both VAT lines and totals when the prestation type changes", () => {
    const values = {
      vatRate: 21 as const,
      tvac: "7487,6",
      htva: "6605",
      tva: "882,6",
      vatLines: [
        { rate: 21 as const, base: 1000, amount: 210 },
        { rate: 12 as const, base: 5605, amount: 672.6 },
      ],
    };
    expect(vatValuesAfterPrestationChange(values, 6)).toBe(values);
  });

  it("updates the single VAT rate while keeping the invoice total", () => {
    expect(vatValuesAfterPrestationChange({
      vatRate: 21 as const,
      tvac: "121",
      htva: "100",
      tva: "21",
      vatLines: [],
    }, 12)).toEqual({ vatRate: 12, tvac: "121", htva: "108.04", tva: "12.96", vatLines: [] });
  });
});
