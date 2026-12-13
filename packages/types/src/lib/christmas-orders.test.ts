import { christmasOrderSchema, christmasQuantities, christmasTotal, type ChristmasOrder, type ChristmasOrderInput } from "../index";
const base: ChristmasOrderInput = {
  clientName: "Client test", orderedAt: "2026-12-13", pickupDate: "2026-12-24", pickupTime: "10h",
  email: "", phone: "", invoice: "unknown", billingDetails: "", notes: "", status: "confirmed",
  lines: [{ productId: "signature", quantity: 2 }, { productId: "croquettes", quantity: 3 }],
};
const order = (input: ChristmasOrderInput): ChristmasOrder => ({ ...input, orderId: "test", createdAt: "now", updatedAt: "now" });
describe("Christmas order", () => {
  it("calculates VAT-inclusive catalogue totals and ignores review/cancelled orders in production", () => {
    expect(christmasTotal(base)).toBe(98.25);
    expect(christmasQuantities([order(base), order({ ...base, status: "review" }), order({ ...base, status: "cancelled" })], "signature")).toBe(2);
  });
  it("permits incomplete orders only for review and rejects duplicate product rows", () => {
    expect(christmasOrderSchema.safeParse({ ...base, pickupDate: "", lines: [], status: "review" }).success).toBe(true);
    expect(christmasOrderSchema.safeParse({ ...base, pickupDate: "" }).success).toBe(false);
    expect(christmasOrderSchema.safeParse({ ...base, lines: [...base.lines, base.lines[0]] }).success).toBe(false);
  });
});
