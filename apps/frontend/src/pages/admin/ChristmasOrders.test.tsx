import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ChristmasOrder } from "@packages/types";
import { api } from "@/lib/api";
import ChristmasOrders from "./ChristmasOrders";

jest.mock("@/lib/api", () => ({ api: { christmasOrders: { list: jest.fn(), create: jest.fn(), update: jest.fn() } } }));
jest.mock("@/components/admin/AdminLayout", () => ({ useTopTitle: jest.fn() }));

const order: ChristmasOrder = {
  orderId: "order-1", createdAt: "2026-12-15T10:00:00Z", updatedAt: "2026-12-15T10:00:00Z",
  clientName: "Client Noël", orderedAt: "2026-12-15", pickupDate: "2026-12-24", pickupTime: "10h",
  email: "", phone: "", invoice: "unknown", billingDetails: "", notes: "Sans parmesan",
  status: "review", lines: [{ productId: "volaille", quantity: 2 }], sourceKey: "gmail:source",
};

describe("Christmas order confirmation on save", () => {
  let container: HTMLDivElement;
  let root: Root;
  const click = async (text: string) => {
    const button = Array.from(container.querySelectorAll("button")).find(el => el.textContent === text);
    expect(button).toBeDefined();
    await act(async () => { button!.click(); });
  };
  const render = async (changes: Partial<ChristmasOrder> = {}) => {
    jest.mocked(api.christmasOrders.list).mockResolvedValue([{ ...order, ...changes }]);
    await act(async () => { root.render(<ChristmasOrders />); });
    await click(order.clientName);
  };

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    jest.resetAllMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    jest.mocked(api.christmasOrders.update).mockImplementation(async (_id, body) => ({ ...order, ...body.order }));
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it("confirms a reviewed order and displays the saved status while preserving its details", async () => {
    await render();
    await click("Enregistrer");
    expect(api.christmasOrders.update).toHaveBeenCalledWith(order.orderId, {
      expectedUpdatedAt: order.updatedAt,
      order: expect.objectContaining({ status: "confirmed", notes: order.notes, lines: order.lines, sourceKey: order.sourceKey }),
    });
    expect(container.textContent).toContain("1 confirmées / retirées · 0 à vérifier");
    expect(container.textContent).not.toContain("Modifier la commande");
  });

  it.each(["collected", "cancelled"] as const)("preserves the %s status", async status => {
    await render({ status });
    await click("Enregistrer");
    expect(api.christmasOrders.update).toHaveBeenCalledWith(order.orderId, expect.objectContaining({ order: expect.objectContaining({ status }) }));
  });

  it.each([{ pickupDate: "" }, { lines: [] }])("asks for missing confirmation details instead of saving", async changes => {
    await render(changes);
    await click("Enregistrer");
    expect(api.christmasOrders.update).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("date de retrait et au moins un produit");
  });

  it("keeps the form and reviewed status on a failed save", async () => {
    jest.mocked(api.christmasOrders.update).mockRejectedValue(new Error("Échec réseau"));
    await render();
    await click("Enregistrer");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Échec réseau");
    expect(container.textContent).toContain("Modifier la commande");
    expect(container.textContent).toContain("0 confirmées / retirées · 1 à vérifier");
  });
});
