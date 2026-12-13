import { BadRequestException, Body, ConflictException, Controller, Get, Param, Post, UseGuards } from "@nestjs/common";
import { createHash } from "node:crypto";
import { z } from "zod";
import { supplierPriceLinkSchema, supplierDiscoverySchema, type SupplierPriceLink, type SupplierDiscoveryResult } from "@packages/types";
import { AdminGuard } from "../auth/admin.guard";
import { DdbService } from "../shared/ddb.service";
import { SupplierAccessService } from "./supplier-access.service";
import { IngredientsService } from "./ingredients.service";
import { packFromTitle, notenshopSearch, structuredCandidates } from "./supplier-discovery";
import { extractProductPrice, productUrl } from "./supplier-price-parser";

@UseGuards(AdminGuard)
@Controller("admin/supplier-prices")
export class SupplierPricesController {
  constructor(private ddb: DdbService, private ingredients: IngredientsService, private access: SupplierAccessService) {}
  private key(id: string) { return { settingsId: `supplier-price#${id}` }; }
  private async link(id: string): Promise<SupplierPriceLink> {
    const item = await this.ddb.get(this.ddb.tables.settings, this.key(id));
    if (!item?.link) throw new BadRequestException("Liaison introuvable");
    return item.link as SupplierPriceLink;
  }
  @Get()
  async list() {
    return (await this.ddb.scanAll(this.ddb.tables.settings)).filter(x => String(x.settingsId).startsWith("supplier-price#")).map(x => x.link as SupplierPriceLink);
  }
  @Get("accounts")
  async accounts() {
    return Promise.all(["Barn","Terroirist","Delhaize","Notenschop","Vds"].map(async supplier=>({supplier,configured:await this.access.configured(supplier)})));
  }
  @Post("accounts")
  async account(@Body() body:unknown) {
    const parsed=z.object({supplier:z.enum(["Terroirist","Delhaize","Vds"]),email:z.string().min(1).max(300),password:z.string().min(1).max(500)}).strict().safeParse(body);
    if(!parsed.success)throw new BadRequestException("Identifiants fournisseur invalides");
    return this.access.save(parsed.data.supplier,parsed.data.email,parsed.data.password);
  }
  @Post("accounts/:supplier/test")
  async testAccount(@Param("supplier") supplier:string) {
    if(!["Barn","Terroirist","Delhaize","Notenschop","Vds"].includes(supplier))throw new BadRequestException("Fournisseur inconnu");
    return this.access.test(supplier);
  }
  @Post("discover")
  async discover(@Body() body:unknown):Promise<SupplierDiscoveryResult> {
    const parsed=supplierDiscoverySchema.safeParse(body);
    if(!parsed.success)throw new BadRequestException("Ingrédient et fournisseur requis");
    const {supplier,ingredientId}=parsed.data;
    const ingredient=await this.ingredients.getOrFail(ingredientId);
    try {
      if(supplier==="Vds"||supplier==="Delhaize")return {candidates:[],message:supplier+" : recherche automatique indisponible tant que la connexion interactive n’est pas résolue."};
      const session=await this.access.session(supplier);
      if(supplier==="Terroirist"){
        const candidates=await this.access.searchTerroirist(ingredient.name,session);
        return {candidates,message:candidates.length?undefined:"Aucun produit trouvé. Essayez un nom plus court sur le site fournisseur."};
      }
      if(supplier==="Barn"){
        const url=new URL("https://the-barn-biomarket.myshopify.com/search/suggest.json");
        const terms:Record<string,string>={"amandes":"amandelen","amandes effilées":"amandelschaafsel","amande en poudre":"amandelmeel","amandes en poudre barn":"amandelmeel","abricot séché":"gedroogde abrikozen","noix de cajou":"cashewnoten","noisettes":"hazelnoten","pistaches":"pistachenoten","noix":"walnoten","pignons de pin":"pijnboompitten","graines de courge":"pompoenpitten","graines de tournesol":"zonnebloempitten","raisins secs":"rozijnen"};
      url.searchParams.set("q",terms[ingredient.name.toLowerCase()]??ingredient.name);url.searchParams.set("resources[type]","product");url.searchParams.set("resources[limit]","8");
        const response=await session(url);
        if(!response.ok)throw new Error("Recherche Barn indisponible");
        const data=await response.json();
        const products=data.resources?.results?.products;
        if(!Array.isArray(products))throw new Error("Catalogue Barn non reconnu");
        const candidates=products.filter((p:{available:boolean})=>p.available).flatMap((p:{title:string;url:string;price:string})=>{
          const url=new URL(p.url,"https://the-barn-biomarket.myshopify.com");
          try {productUrl(url.href,supplier);}catch{return [];}
          const price=Number(p.price);
          return [{name:p.title,url:url.href,taxIncluded:true,...(Number.isFinite(price)&&price>0?{packagePrice:price}:{}),...packFromTitle(p.title)}];
        });
        return {candidates,message:candidates.length?undefined:"Aucun produit trouvé chez Barn."};
      }
      const url=new URL("https://www.denotenshop.be/catalogsearch/result/");const terms:Record<string,string>={"amandes":"amandelen","amandes effilées":"amandelschaafsel","amande en poudre":"amandelmeel","amandes en poudre barn":"amandelmeel","abricot séché":"gedroogde abrikozen","noix de cajou":"cashewnoten","noisettes":"hazelnoten","pistaches":"pistachenoten","noix":"walnoten","pignons de pin":"pijnboompitten","graines de courge":"pompoenpitten","graines de tournesol":"zonnebloempitten","raisins secs":"rozijnen"};
      url.searchParams.set("q",terms[ingredient.name.toLowerCase()]??ingredient.name);
      const response=await session(url);
      if(!response.ok)throw new Error("Recherche De Notenshop indisponible");
      const matches=notenshopSearch(await response.text());
      const candidates=[];
      for(const match of matches.slice(0,3)) {
        const page=await session(productUrl(match.url,supplier));
        if(!page.ok)continue;
        candidates.push(...structuredCandidates(await page.text(),match.url));
        if(candidates.length>=8)break;
      }
      return {candidates:candidates.slice(0,8),message:candidates.length?undefined:"Aucun produit trouvé. De Notenshop utilise des noms néerlandais ; utilisez Chercher ou liez la fiche produit."};
    } catch {console.warn(JSON.stringify({action:"supplierDiscoveryFailed",supplier,ingredientId}));return {candidates:[],message:"Recherche indisponible chez "+supplier+". Réessayez ou utilisez le lien Chercher."};}
  }
  @Post()
  async save(@Body() body: unknown) {
    const p = supplierPriceLinkSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.issues);
    try { productUrl(p.data.url, p.data.supplier); } catch (e) { throw new BadRequestException((e as Error).message); }
    const ingredient = await this.ingredients.getOrFail(p.data.ingredientId);
    if (ingredient.unit !== p.data.unit) throw new BadRequestException("L’unité doit correspondre à celle de l’ingrédient");
    const linkId = createHash("sha256").update(`${p.data.ingredientId}:${p.data.supplier}`).digest("hex");
    const link: SupplierPriceLink = { ...p.data, linkId, updatedAt: new Date().toISOString() };
    await this.ddb.put(this.ddb.tables.settings, { ...this.key(linkId), link });
    return link;
  }
  @Post(":id/fetch")
  async fetchPrice(@Param("id") id: string) {
    const link = await this.link(id);
    try {
      const session = await this.access.session(link.supplier);
      let url = productUrl(link.url, link.supplier);
      let response: Response | undefined;
      for (let i = 0; i < 4; i++) {
        response = await session(url, { redirect: "manual", signal: AbortSignal.timeout(15000), headers: { "User-Agent": "RecipeBook-PriceCheck/1.0", Accept: "text/html" } });
        if ([301, 302, 303, 307, 308].includes(response.status)) { const loc = response.headers.get("location"); if (!loc) throw new Error("Redirection invalide"); url = productUrl(new URL(loc, url).href, link.supplier); continue; }
        break;
      }
      if (!response?.ok) throw new Error(`Site inaccessible (HTTP ${response?.status ?? "?"}). Connexion ou protection fournisseur possible.`);
      if (!response.headers.get("content-type")?.includes("text/html")) throw new Error("Fiche produit HTML non disponible");
      const reader = response.body?.getReader(); if (!reader) throw new Error("Réponse vide");
      let size = 0; const chunks: Uint8Array[] = [];
      const deadline = setTimeout(() => { void reader.cancel(); }, 15000);
      try { while (true) { const r = await reader.read(); if (r.done) break; size += r.value.length; if (size > 2500000) { await reader.cancel(); throw new Error("Page trop volumineuse"); } chunks.push(r.value); } } finally { clearTimeout(deadline); }
      const html=Buffer.concat(chunks).toString("utf8");
      const quote = link.supplier === "Terroirist" ? await this.access.terroiristProduct(html, session, link.productSku, link.url) : extractProductPrice(html, link.productSku);
      const taxIncluded = "taxIncluded" in quote ? quote.taxIncluded : link.taxIncluded;
      const price = Math.round(quote.packagePrice / link.quantity / (taxIncluded ? 1 + link.vatRate / 100 : 1) * 10000) / 10000;
      const next: SupplierPriceLink = { ...link, error: undefined, quote: { ...quote, price, fetchedAt: new Date().toISOString() } };
      await this.ddb.update(this.ddb.tables.settings, this.key(id), { link: next });
      return next;
    } catch (e) {
      const next = { ...link, quote: undefined, error: (e as Error).message };
      await this.ddb.update(this.ddb.tables.settings, this.key(id), { link: next });
      return next;
    }
  }
  @Post(":id/apply")
  async apply(@Param("id") id: string, @Body() body: unknown) {
    const p = z.object({ expectedPrice: z.number(), expectedUpdatedAt: z.string() }).strict().safeParse(body);
    if (!p.success) throw new BadRequestException("Prix attendu requis");
    const link = await this.link(id);
    if (!link.quote || link.error || Date.now() - Date.parse(link.quote.fetchedAt) > 3600000) throw new BadRequestException("Relire le prix fournisseur avant de l’appliquer");
    const ingredient = await this.ingredients.getOrFail(link.ingredientId);
    if (ingredient.unit !== link.unit || ingredient.supplier !== link.supplier) throw new BadRequestException("Le fournisseur et l’unité de l’ingrédient doivent correspondre à cette liaison");
    try {
      const now = new Date().toISOString();
      await this.ddb.update(this.ddb.tables.ingredients, { ingredientId: ingredient.ingredientId }, { price: link.quote.price, updatedAt: now, priceUpdatedAt: now }, { condition: "#price = :price AND #updated = :updated", names: { "#price": "price", "#updated": "updatedAt" }, values: { ":price": p.data.expectedPrice, ":updated": p.data.expectedUpdatedAt } });
    } catch (e) { if ((e as {name?: string}).name === "ConditionalCheckFailedException") throw new ConflictException("L’ingrédient a changé. Rechargez la page."); throw e; }
    return this.ingredients.getOrFail(ingredient.ingredientId);
  }
}
