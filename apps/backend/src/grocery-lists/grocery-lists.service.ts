import { Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "crypto";
import type { CreateGroceryListRequest, GroceryList, GroceryListItem, Ingredient, UpdateGroceryListRequest } from "@packages/types";
import { DdbService } from "../shared/ddb.service";

@Injectable()
export class GroceryListsService {
  private get table() { return this.ddb.tables.groceryLists; }

  constructor(private ddb: DdbService) {}

  async getAll(): Promise<GroceryList[]> {
    const items = await this.ddb.scanAll(this.table);
    return (items as unknown as GroceryList[]).sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }

  async get(listId: string): Promise<GroceryList | null> {
    const item = await this.ddb.get(this.table, { listId });
    return item as GroceryList | null;
  }

  async getOrFail(listId: string): Promise<GroceryList> {
    const item = await this.get(listId);
    if (!item) throw new NotFoundException("Grocery list not found");
    return item;
  }

  async create(data: CreateGroceryListRequest): Promise<GroceryList> {
    const now = new Date().toISOString();
    const list: GroceryList = {
      listId: randomUUID(),
      title: data.title,
      items: await this.withIngredientStorage(data.items ?? []),
      ...(data.eventIds && { eventIds: data.eventIds }),
      ...(data.range && { range: data.range }),
      createdAt: now,
      updatedAt: now,
    };
    await this.ddb.put(this.table, list as unknown as Record<string, unknown>);
    return list;
  }

  async update(listId: string, fields: UpdateGroceryListRequest): Promise<GroceryList> {
    const previous = await this.getOrFail(listId);
    if (fields.items) {
      const old = new Map(previous.items.map((item) => [`${item.ingredientId}:${item.unit}`, item]));
      for (const item of fields.items) {
        const before = old.get(`${item.ingredientId}:${item.unit}`);
        if (before && item.storage !== undefined && item.storage !== before.storage) {
          const ingredient = await this.ddb.get(this.ddb.tables.ingredients, { ingredientId: item.ingredientId });
          if (ingredient) await this.ddb.update(this.ddb.tables.ingredients, { ingredientId: item.ingredientId }, { storage: item.storage, updatedAt: new Date().toISOString() });
        }
      }
    }
    await this.ddb.update(this.table, { listId }, { ...fields, updatedAt: new Date().toISOString() });
    return this.getOrFail(listId);
  }

  private async withIngredientStorage(items: GroceryListItem[]): Promise<GroceryListItem[]> {
    const ids = [...new Set(items.map((item) => item.ingredientId))];
    const ingredients = new Map(await Promise.all(ids.map(async (ingredientId) => [ingredientId, await this.ddb.get(this.ddb.tables.ingredients, { ingredientId }) as Ingredient | null] as const)));
    return items.map((item) => ({ ...item, ...(ingredients.get(item.ingredientId)?.storage ? { storage: ingredients.get(item.ingredientId)!.storage } : {}) }));
  }

  async delete(listId: string): Promise<void> {
    await this.ddb.delete(this.table, { listId });
  }
}
