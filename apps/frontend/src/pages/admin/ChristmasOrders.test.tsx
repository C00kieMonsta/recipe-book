import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import type { AppSettings, ChristmasOrder, GroceryList, Ingredient, Recipe } from "@packages/types";
import { api } from "@/lib/api";
import ChristmasOrders from "./ChristmasOrders";

jest.mock("@/lib/api", () => ({ api: { christmasOrders: { list: jest.fn(), create: jest.fn(), update: jest.fn() }, recipes: { list: jest.fn() }, ingredients: { list: jest.fn() }, settings: { get: jest.fn(), update: jest.fn() }, groceryLists: { create: jest.fn() } } }));
jest.mock("@/components/admin/AdminLayout", () => ({ useTopTitle: jest.fn() }));
let mockCanAccessAccounting = true;
jest.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ canAccessAccounting: mockCanAccessAccounting }) }));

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
    mockCanAccessAccounting = true;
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

  it("records pickup and undoes it from the departures table using the saved version", async () => {
    const confirmed = { ...order, status: "confirmed" as const };
    const savedAt = "2026-12-24T10:00:00Z";
    jest.mocked(api.christmasOrders.list).mockResolvedValue([confirmed]);
    jest.mocked(api.christmasOrders.update).mockImplementation(async (_id, body) => ({
      ...confirmed, ...body.order, updatedAt: savedAt,
    }));
    await act(async () => { root.render(<ChristmasOrders />); });
    const checkbox = container.querySelector<HTMLInputElement>('input[aria-label="Commande retirée · Client Noël"]')!;

    await act(async () => checkbox.click());
    expect(api.christmasOrders.update).toHaveBeenNthCalledWith(1, order.orderId, {
      expectedUpdatedAt: order.updatedAt,
      order: expect.objectContaining({ status: "collected", notes: order.notes, lines: order.lines, sourceKey: order.sourceKey }),
    });
    expect(checkbox.checked).toBe(true);
    expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe("Retirée");

    await act(async () => checkbox.click());
    expect(api.christmasOrders.update).toHaveBeenNthCalledWith(2, order.orderId, {
      expectedUpdatedAt: savedAt,
      order: expect.objectContaining({ status: "confirmed" }),
    });
    expect(checkbox.checked).toBe(false);
    expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe("Confirmée");
  });

  it("keeps the pickup unchecked when saving the status fails", async () => {
    jest.mocked(api.christmasOrders.list).mockResolvedValue([{ ...order, status: "confirmed" }]);
    jest.mocked(api.christmasOrders.update).mockRejectedValue(new Error("La commande a changé. Rechargez-la."));
    await act(async () => { root.render(<ChristmasOrders />); });
    const checkbox = container.querySelector<HTMLInputElement>('input[aria-label="Commande retirée · Client Noël"]')!;
    await act(async () => checkbox.click());
    expect(checkbox.checked).toBe(false);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("La commande a changé. Rechargez-la.");
  });

  it("opens departures without revenue and only shows the financial overview on request", async () => {
    jest.mocked(api.christmasOrders.list).mockResolvedValue([
      { ...order, status: "confirmed" },
      { ...order, orderId: "collected", status: "collected", lines: [{ productId: "croquettes", quantity: 3 }] },
      { ...order, orderId: "review", pickupDate: "", status: "review" },
      { ...order, orderId: "cancelled", status: "cancelled" },
    ]);
    await act(async () => { root.render(<ChristmasOrders />); });
    expect(container.querySelector('[aria-label="Chiffre d’affaires Noël"]')).toBeNull();
    expect(container.textContent).not.toContain("€");
    await click("Chiffre d’affaires");
    const section = container.querySelector('[aria-label="Chiffre d’affaires Noël"]')!;
    const cards = section.querySelectorAll(".text-2xl");
    expect(cards[0].textContent).toContain("72,25");
    expect(cards[1].textContent).toContain("58,00");
    expect(section.textContent).toContain("Date à préciser");
    expect(section.textContent).toContain("Croquette");
    await click("Départs par jour");
    expect(container.querySelector('[aria-label="Chiffre d’affaires Noël"]')).toBeNull();
  });

  it("uses the same date filter for revenue", async () => {
    jest.mocked(api.christmasOrders.list).mockResolvedValue([
      { ...order, status: "confirmed" },
      { ...order, orderId: "another-day", pickupDate: "2026-12-26", status: "confirmed" },
    ]);
    await act(async () => { root.render(<ChristmasOrders />); });
    await click("Chiffre d’affaires");
    const select = container.querySelector('[aria-label="Jour de départ"]') as HTMLSelectElement;
    await act(async () => { select.value = "2026-12-24"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    const section = container.querySelector('[aria-label="Chiffre d’affaires Noël"]')!;
    expect(section.querySelector(".text-2xl")?.textContent).toContain("58,00");
    expect(section.textContent).not.toContain("26 décembre");
  });

  it("counts packing formats per order, separates sauce pots and follows the pickup date filter", async () => {
    const make = (quantity: number, index: number, status: ChristmasOrder["status"] = "confirmed"): ChristmasOrder => ({
      ...order,
      orderId: String(index),
      clientName: `Client ${index}`,
      pickupDate: index === 1 ? "2026-12-19" : "2026-12-24",
      status,
      lines: [{ productId: "bar", quantity }, ...(index === 2 ? [{ productId: "biche" as const, quantity: 2 }] : [])],
    });
    jest.mocked(api.christmasOrders.list).mockResolvedValue([
      ...[1, 2, 2, 2, 2, 5].map((quantity, index) => make(quantity, index + 1)),
      make(4, 7, "collected"), make(4, 8, "cancelled"), make(4, 9, "review"),
    ]);
    await act(async () => { root.render(<ChristmasOrders />); });
    await click("Conditionnement");
    const section = container.querySelector('[aria-label="Conditionnement Noël"]')!;
    const rowFor = (name: string) => [...section.querySelectorAll("tbody tr")].find((row) => row.querySelector("th")?.textContent === name)!;
    const fish = rowFor("Filet de bar rôti");
    const sauce = rowFor("Sauce beurre champagne et citron · Bar rôti");
    expect([...fish.querySelectorAll("summary > span:first-child")].map((el) => el.textContent))
      .toEqual(["1 boîte de 1 personne", "4 boîtes de 2 personnes", "1 boîte de 5 personnes"]);
    expect(fish.querySelector("summary")?.textContent).toContain("n° 001");
    expect(sauce.textContent).toContain("n° 002, n° 003, n° 004, n° 005");
    expect(sauce.textContent).toContain("4 pots de 2 personnes");
    expect(sauce.textContent).toContain("14 portions");
    expect(sauce.textContent).toContain("Client 6");
    expect(sauce.textContent).not.toContain("Client 7");
    expect(rowFor("Pressé de pommes de terre").textContent).toContain("1 boîte de 4 personnes");
    expect(rowFor("Mousseline de panais · Biche et bar").textContent).toContain("1 boîte de 4 personnes");

    const select = container.querySelector<HTMLSelectElement>('[aria-label="Jour de départ"]')!;
    await act(async () => { select.value = "2026-12-19"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(rowFor("Filet de bar rôti").querySelector("summary")?.textContent).toContain("1 boîte de 1 personne");
    expect(rowFor("Sauce beurre champagne et citron · Bar rôti").querySelector("summary")?.textContent).toContain("1 pot de 1 personne");
    expect(rowFor("Sauce beurre champagne et citron · Bar rôti").querySelector("summary")?.textContent).toContain("n° 001");
    expect(rowFor("Pressé de pommes de terre").textContent).not.toContain("4 personnes");
  });

  it("hides revenue and editor prices from accounts without accounting access", async () => {
    mockCanAccessAccounting = false;
    await render();
    expect(container.textContent).not.toContain("Chiffre d’affaires");
    expect(container.textContent).not.toContain("€");
    expect(container.textContent).not.toContain("Total catalogue");
  });

  it("creates a saved grocery list using confirmed order quantities and existing recipe yields", async () => {
    const confirmed = { ...order, status: "confirmed" as const, lines: [{ productId: "saumon-marine" as const, quantity: 3 }] };
    jest.mocked(api.christmasOrders.list).mockResolvedValue([confirmed, { ...confirmed, orderId: "cancelled", status: "cancelled" }]);
    const ingredient = { ingredientId: "fish", name: "Saumon", supplier: "Vds", price: 10, unit: "€/kg", storage: "fresh" } as Ingredient;
    const recipe = { recipeId: "salmon", name: "Saumon mariné maison sous-vide", category: "Noël 2026", portions: 20, portionWeight: 50, ingredients: [{ ingredientId: "fish", qty: 1000, unit: "g", lossPct: 0 }] } as Recipe;
    const settings = { updatedAt: "stamp", christmasRecipeMapping: { "saumon-marine": [{ recipeId: "salmon", portionsPerUnit: 4 }] } } as AppSettings;
    jest.mocked(api.recipes.list).mockResolvedValue([recipe]);
    jest.mocked(api.ingredients.list).mockResolvedValue([ingredient]);
    jest.mocked(api.settings.get).mockResolvedValue(settings);
    jest.mocked(api.groceryLists.create).mockResolvedValue({ listId: "christmas-list" } as GroceryList);
    await act(async () => { root.render(<MemoryRouter><ChristmasOrders /></MemoryRouter>); });
    await click("Liste de courses");
    const checkbox = container.querySelector('section[aria-label="Courses Noël"] input[type="checkbox"]') as HTMLInputElement;
    expect(checkbox.disabled).toBe(false);
    await act(async () => checkbox.click());
    await click("Créer la liste de courses");
    expect(api.groceryLists.create).toHaveBeenCalledWith({ title: "Courses · Noël 2026 · Tous les départs", items: [expect.objectContaining({ ingredientId: "fish", totalQty: 600, checked: false })] });
    expect(container.querySelector('a[href="/grocery-list?id=christmas-list"]')).not.toBeNull();
  });

});
