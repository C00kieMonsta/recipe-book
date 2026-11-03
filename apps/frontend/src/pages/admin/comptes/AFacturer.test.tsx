import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import type { AppEvent } from "@packages/types";
import { api } from "@/lib/api";
import { useReportInputs, type ReportData } from "@/lib/use-report-inputs";
import AFacturer from "./AFacturer";

jest.mock("@/lib/api", () => ({ api: { events: { update: jest.fn() } } }));
jest.mock("@/lib/use-report-inputs");
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock("@/hooks/use-touch-screen", () => ({ useTouchScreen: () => false }));
jest.mock("./Journal", () => ({ PaidPopover: () => null }));
jest.mock("@/lib/dates", () => ({ ...jest.requireActual("@/lib/dates"), todayIso: () => "2026-11-04" }));

const event: AppEvent = {
  eventId: "dinner", name: "Dîner", nameLower: "dîner", date: "2026-10-20", guestCount: 10,
  recipes: [], extraCosts: [], sellingPricePerGuest: 30, status: "completed",
  createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z",
};

describe("manual invoice sending status", () => {
  let container: HTMLDivElement;
  let root: Root;
  let data: ReportData;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    jest.clearAllMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    data = {
      inputs: null, entries: [], events: [event], recipes: [], ingredients: [], settings: null,
      invoicing: "app", clients: [], loading: false, notConfigured: false, error: null, reload: jest.fn(),
    };
    jest.mocked(useReportInputs).mockImplementation(() => data);
    jest.mocked(api.events.update).mockImplementation(async (_id, changes) => {
      const updated = { ...event, ...changes } as AppEvent;
      data.events = [updated];
      return updated;
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const render = () => act(() => {
    root.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><AFacturer /></MemoryRouter>);
  });

  it.each(["app", "externe"] as const)("marks the invoice sent and removes the event from to-invoice in %s mode", async (mode) => {
    data.invoicing = mode;
    render();
    const button = Array.from(container.querySelectorAll("button")).find((el) => el.textContent === "Facture envoyée");
    expect(button).toBeDefined();
    await act(async () => { button!.click(); });
    expect(api.events.update).toHaveBeenCalledWith("dinner", { invoicedAt: "2026-11-04" });
    expect(data.reload).toHaveBeenCalled();
    render();
    expect(Array.from(container.querySelectorAll("button")).some((el) => el.textContent === "Facture envoyée")).toBe(false);
  });

  it("keeps the event available after a failed status update", async () => {
    jest.mocked(api.events.update).mockRejectedValue(new Error("Échec réseau"));
    render();
    const button = Array.from(container.querySelectorAll("button")).find((el) => el.textContent === "Facture envoyée");
    await act(async () => { button!.click(); });
    expect(data.events[0].invoicedAt).toBeUndefined();
    expect(button!.disabled).toBe(false);
    expect(data.reload).toHaveBeenCalled();
  });
});
