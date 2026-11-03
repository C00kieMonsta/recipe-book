import type { LedgerEntry } from "@packages/types";
import { entriesOfMonth, groupEntriesByMonth, searchJournalEntries } from "./accounting";

jest.mock("@/lib/api", () => ({ ApiError: class ApiError extends Error {} }));

function entry(entryId: string, date: string, extra: Partial<LedgerEntry> = {}): LedgerEntry {
  return {
    entryId, date, ym: date.slice(0, 7), book: "ventes", kind: "facture", label: "Réception",
    totalTvac: 112, htva: 100, vatRate: 12, vatAmount: 12, paid: false,
    createdAt: "2026-10-01T10:00:00Z", updatedAt: "2026-10-01T10:00:00Z", ...extra,
  };
}

it("shows the latest invoice dates first and breaks date ties by creation date", () => {
  const entries = [
    entry("old", "2026-10-01"),
    entry("new-a", "2026-10-30"),
    entry("new-b", "2026-10-30", { createdAt: "2026-10-31T10:00:00Z" }),
    entry("nov", "2026-11-01"),
    entry("purchase", "2026-10-31", { book: "achats", kind: "mp" }),
  ];
  expect(entriesOfMonth(entries, "2026-10", "ventes").map((e) => e.entryId)).toEqual(["new-b", "new-a", "old"]);
  const groups = groupEntriesByMonth(entries);
  expect(groups.map((group) => group.ym)).toEqual(["2026-11", "2026-10"]);
  expect(groups[1].entries.map((e) => e.entryId)).toEqual(["purchase", "new-b", "new-a", "old"]);
  expect(entries[0].entryId).toBe("old");
});

it("finds client names, invoice references, imported titles and suppliers across months", () => {
  const entries = [
    entry("linked", "2026-10-01", { clientId: "c1", number: "INV/2026/0042" }),
    entry("imported", "2025-03-01", { label: "Cocktail Élodie" }),
    entry("purchase", "2026-01-01", { book: "achats", kind: "mp", supplier: "Marché bio", number: "ACH-88" }),
  ];
  const clients = [{ clientId: "c1", name: "Société Été" }];
  const find = (query: string) => searchJournalEntries(entries, query, clients).map((e) => e.entryId);
  expect(find("  societe ete  ")).toEqual(["linked"]);
  expect(find("2026/0042")).toEqual(["linked"]);
  expect(find("cocktail elodie")).toEqual(["imported"]);
  expect(find("marche ACH-88")).toEqual(["purchase"]);
  expect(find("inconnu")).toEqual([]);
  expect(searchJournalEntries(entries, "  ", clients)).toBe(entries);
});
