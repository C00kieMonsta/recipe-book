import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { AppEvent } from "@packages/types";
import TaskComposer from "./TaskComposer";
import TaskDialog from "./TaskDialog";

jest.mock("@/hooks/use-touch-screen", () => ({ useTouchScreen: () => false }));
jest.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: jest.fn() }),
}));

const events = [
  {
    eventId: "monday",
    date: "2026-11-16",
    name: "Lundi",
    recipes: [{ lineId: "soup", recipeId: "soup-recipe", portions: 10 }],
  },
  {
    eventId: "friday",
    date: "2026-11-20",
    name: "Vendredi",
    recipes: [{ lineId: "tart", recipeId: "tart-recipe", portions: 20 }],
  },
] as AppEvent[];

describe("planning task forms", () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const input = (
    element: HTMLInputElement | HTMLSelectElement,
    value: string,
  ) => {
    const prototype =
      element instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(
      element,
      value,
    );
    element.dispatchEvent(
      new Event(element instanceof HTMLSelectElement ? "change" : "input", {
        bubbles: true,
      }),
    );
  };

  it("keeps the composer open when choosing an event on another day and sends its recipe link", async () => {
    const onAdd = jest.fn().mockResolvedValue(undefined);
    const onClose = jest.fn();
    act(() =>
      root.render(
        <TaskComposer
          date="2026-11-16"
          events={events}
          clientById={new Map()}
          defaultEventId="monday"
          onAdd={onAdd}
          onClose={onClose}
        />,
      ),
    );
    act(() =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Pour quel événement"]')!
        .click(),
    );
    const friday = [
      ...container.querySelectorAll<HTMLButtonElement>(
        '[role="menuitemradio"]',
      ),
    ].find((item) => item.textContent?.includes("Vendredi"))!;
    act(() => friday.click());
    expect(onClose).not.toHaveBeenCalled();
    act(() =>
      input(
        container.querySelector<HTMLInputElement>("input")!,
        "Cuire la tarte",
      ),
    );
    act(() =>
      input(container.querySelector<HTMLSelectElement>("select")!, "tart"),
    );
    await act(async () =>
      container
        .querySelector<HTMLInputElement>("input")!
        .dispatchEvent(
          new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
        ),
    );
    expect(onAdd).toHaveBeenCalledWith("friday", "Cuire la tarte", "tart");
  });

  it("keeps the chosen prep date while changing event and clears the previous recipe link", async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    act(() =>
      root.render(
        <TaskDialog
          open
          mode="edit"
          initial={{
            label: "Préparer",
            date: "2026-11-16",
            eventId: "monday",
            recipeLineId: "soup",
            assignedTo: [],
            notes: "",
          }}
          events={events.map((event) => ({
            ...event,
            label: event.name,
            recipes: event.recipes.map((line) => ({
              lineId: line.lineId,
              name: line.recipeId,
            })),
          }))}
          people={[]}
          onClose={jest.fn()}
          onSubmit={onSubmit}
        />,
      ),
    );
    act(() =>
      input(
        document.querySelector<HTMLSelectElement>("#task-event")!,
        "friday",
      ),
    );
    expect(
      document.querySelector<HTMLSelectElement>("#task-recipe")!.value,
    ).toBe("");
    act(() =>
      input(document.querySelector<HTMLSelectElement>("#task-recipe")!, "tart"),
    );
    await act(async () => {
      document
        .querySelector("form")!
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
    });
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: "friday",
        date: "2026-11-16",
        recipeLineId: "tart",
      }),
    );
  });
});
