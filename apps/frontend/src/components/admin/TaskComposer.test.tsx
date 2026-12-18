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

  it("shows all cutting instructions before the date and preserves direct recipe links when saving", async () => {
    const instructions = "- 560 g en dés pour les gambas\n- 2,1 kg à confire pour la biche";
    const link = "https://example.com/recipes/29fc3ce6-5106-4cf9-a1a3-5e226c1b0abd";
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    act(() =>
      root.render(
        <TaskDialog
          open
          mode="edit"
          initial={{
            label: "Découpe du matin · Préparer les carottes",
            date: "2026-12-18",
            eventId: "noel",
            assignedTo: [],
            notes: `${instructions}\n\nGambas · ${link}`,
          }}
          events={[]}
          people={[]}
          onClose={jest.fn()}
          onSubmit={onSubmit}
        />,
      ),
    );
    const form = document.querySelector("form")!;
    expect([...form.querySelectorAll("input, textarea")].slice(0, 3).map((field) => field.id))
      .toEqual(["task-label", "task-notes", "task-date"]);
    expect(form.querySelector("textarea")?.value).toBe(instructions);
    expect(form.querySelector("a")?.getAttribute("href")).toBe("/recipes/29fc3ce6-5106-4cf9-a1a3-5e226c1b0abd");
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ notes: `${instructions}\nGambas · ${link}` }),
    );
  });

  it("adds a catalog recipe to a task without adding an event production line", async () => {
    const recipe = { recipeId: "gambas-noel", name: "Gambas de Noël", category: "Noël 2026" };
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    act(() => root.render(
      <TaskDialog
        open
        mode="create"
        initial={{
          label: "Préparer la brunoise", date: "2026-12-18", eventId: "noel", assignedTo: [], notes: "Tailler les légumes.",
        }}
        events={[]}
        people={[]}
        recipeCatalog={new Map([[recipe.recipeId, recipe]])}
        onClose={jest.fn()}
        onSubmit={onSubmit}
      />,
    ));
    act(() => document.getElementById("task-recipe-reference")!.focus());
    const choice = document.querySelector<HTMLButtonElement>('[role="option"]')!;
    act(() => choice.click());
    const form = document.querySelector("form")!;
    expect(form.querySelector("a")?.textContent).toBe("Gambas de Noël");
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ recipeLineId: null, notes: "Tailler les légumes.\n/recipes/gambas-noel" }),
    );
  });
});
