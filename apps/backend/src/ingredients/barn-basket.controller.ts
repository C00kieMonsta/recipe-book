import { BadRequestException, Body, Controller, Get, Post, Query, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { barnProductUrl, BARN_ORIGIN, createGroceryListSchema, prepareBarnBasket, type BarnProduct, type BarnSearchResult, type SupplierPriceLink } from "@packages/types";
import { AdminGuard } from "../auth/admin.guard";
import { DdbService } from "../shared/ddb.service";

const productSchema = z.object({
  title: z.string().min(1).max(500),
  requires_selling_plan: z.boolean().optional(),
  variants: z.array(z.object({
    id: z.number().int().positive().safe(), title: z.string().max(500),
    sku: z.string().max(100).nullable().optional(),
    price: z.number().int().nonnegative().safe(), available: z.boolean(),
    requires_selling_plan: z.boolean().optional(),
  })).max(250),
});

@UseGuards(AdminGuard)
@Controller("admin/supplier-baskets/barn")
export class BarnBasketController {
  constructor(private ddb: DdbService) {}

  @Get("search")
  async search(@Query("q") raw: string): Promise<BarnSearchResult> {
    const query = z.string().trim().min(2).max(150).safeParse(raw);
    if (!query.success) throw new BadRequestException("Saisissez un nom de produit (2 à 150 caractères).");
    const url = new URL(`${BARN_ORIGIN}/search/suggest.json`);
    url.searchParams.set("q", query.data);
    url.searchParams.set("resources[type]", "product");
    url.searchParams.set("resources[limit]", "8");
    try {
      const data = z.object({ resources: z.object({ results: z.object({ products: z.array(z.object({ title: z.string().max(500), url: z.string().max(2000) })).max(50) }) }) }).parse(await this.readJson(url.href));
      const candidates = data.resources.results.products.flatMap(p => {
        try { return [{ name: p.title, url: barnProductUrl(new URL(p.url, BARN_ORIGIN).href) }]; } catch { return []; }
      }).slice(0, 8);
      return { candidates, message: candidates.length ? undefined : "Aucun résultat. Utilisez la recherche sur le site Barn puis collez le lien produit." };
    } catch { throw new BadRequestException("Recherche Barn indisponible. Utilisez le lien de recherche sur le site."); }
  }

  private async readJson(url: string): Promise<unknown> {
    const response = await fetch(url, {
      redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { Accept: "application/json", "User-Agent": "RecipeBook-BarnBasket/1.0" },
    });
    if (!response.ok) throw new Error("Catalogue Barn indisponible.");
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Réponse Barn vide.");
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const r = await reader.read();
        if (r.done) break;
        size += r.value.length;
        if (size > 1000000) throw new Error("Fiche Barn trop volumineuse.");
        chunks.push(r.value);
      }
    } finally { await reader.cancel(); }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  }

  @Get("product")
  async product(@Query("url") raw: string): Promise<BarnProduct> {
    try {
      const url = barnProductUrl(raw);
      // Shopify Ajax Product API: cents, exact variant IDs, live availability.
      const p = productSchema.parse(await this.readJson(`${url}.js`));
      return { title: p.title, url, variants: p.variants.map(v => ({
        id: String(v.id), title: v.title, priceCents: v.price,
        ...(v.sku ? { sku: v.sku } : {}),
        available: v.available && !p.requires_selling_plan && !v.requires_selling_plan,
      })) };
    } catch (error) {
      throw new BadRequestException(error instanceof z.ZodError ? "Format du catalogue Barn inattendu." : error instanceof Error ? error.message : "Catalogue Barn inaccessible.");
    }
  }

  @Post("preview")
  async preview(@Body() body: unknown) {
    const parsed = z.object({ items: createGroceryListSchema.shape.items.unwrap().max(300) }).strict().safeParse(body);
    if (!parsed.success) throw new BadRequestException("Liste de courses invalide (300 lignes maximum).");
    const links = (await this.ddb.scanAll(this.ddb.tables.settings))
      .filter(x => String(x.settingsId).startsWith("supplier-price#"))
      .map(x => x.link as SupplierPriceLink);
    const cache = new Map<string, Promise<BarnProduct>>();
    const load = (url: string) => {
      if (!cache.has(url)) cache.set(url, this.product(url));
      return cache.get(url)!;
    };
    return prepareBarnBasket(parsed.data.items, links, load);
  }
}
