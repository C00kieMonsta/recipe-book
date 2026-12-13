import { Injectable, BadRequestException } from "@nestjs/common";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { DdbService } from "../shared/ddb.service";
import { ConfigService } from "../config/config.service";
import { PRICE_HOSTS } from "./supplier-price-parser";

@Injectable()
export class SupplierAccessService {
  constructor(private ddb: DdbService, private config: ConfigService) {}
  private key() { return scryptSync(this.config.get("JWT_SECRET"), "recipe-book/supplier-access/v1", 32); }
  private id(supplier: string) { return { settingsId: `supplier-access#${supplier}` }; }
  async save(supplier: string, email: string, password: string) {
    const iv = randomBytes(12); const cipher = createCipheriv("aes-256-gcm", this.key(), iv);
    const data = Buffer.concat([cipher.update(JSON.stringify({ email, password }), "utf8"), cipher.final()]);
    await this.ddb.put(this.ddb.tables.settings, { ...this.id(supplier), encrypted: { iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") } });
    return { supplier, configured: true };
  }
  async configured(supplier: string) { return Boolean((await this.ddb.get(this.ddb.tables.settings, this.id(supplier)))?.encrypted); }
  private async credentials(supplier: string): Promise<{email:string;password:string} | null> {
    const item = await this.ddb.get(this.ddb.tables.settings, this.id(supplier));
    if (!item?.encrypted) return null;
    const e = item.encrypted as {iv:string;tag:string;data:string};
    const decipher = createDecipheriv("aes-256-gcm",this.key(),Buffer.from(e.iv,"base64"));
    decipher.setAuthTag(Buffer.from(e.tag,"base64"));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(e.data,"base64")),decipher.final()]).toString("utf8"));
  }
  async session(supplier: string): Promise<(url: URL, init?: RequestInit) => Promise<Response>> {
    const cookies = new Map<string,string>();
    const request = async (target: URL, init: RequestInit = {}): Promise<Response> => {
      let url = target;
      for (let i=0;i<6;i++) {
        if(url.protocol!=="https:" || url.port || url.username || url.password || !PRICE_HOSTS[supplier]?.includes(url.hostname)) throw new BadRequestException("Redirection fournisseur refusée");
        const r = await fetch(url,{...init,redirect:"manual",signal:AbortSignal.timeout(15000),headers:{...init.headers,cookie:[...cookies.values()].join("; ")}});
        for(const c of r.headers.getSetCookie()){const pair=c.split(";")[0];cookies.set(pair.slice(0,pair.indexOf("=")),pair);}
        if(![301,302,303,307,308].includes(r.status)) return r;
        const location=r.headers.get("location");if(!location)throw new Error("Redirection invalide");
        url=new URL(location,url); if([301,302,303].includes(r.status))init={method:"GET"};
      }
      throw new Error("Trop de redirections fournisseur");
    };
    const creds = await this.credentials(supplier);
    if (!creds) return request;
    if(supplier==="Terroirist") {
      const page = await request(new URL("https://shop.terroirist.be/login"));
      const html = await page.text();
      const body = new URLSearchParams({ name:creds.email, password:creds.password });
      const form=html.match(/<form[^>]+id="frmLoginUser"[\s\S]*?<\/form>/)?.[0]??"";
      for(const m of form.matchAll(/<input[^>]*type="hidden"[^>]*>/gi)){const n=m[0].match(/name="([^"]+)"/)?.[1],v=m[0].match(/value="([^"]*)"/)?.[1];if(n)body.set(n,v??"");}
      const response=await request(new URL("https://shop.terroirist.be/sql/guest/sql_login.php"),{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body});
      const result=await response.text();
      if(!response.ok || /id="frmLoginUser"/.test(result))throw new Error("Connexion Terroirist non validée");
    } else if(supplier==="Vds") {
      const page=await request(new URL("https://vds-food.com/fr/login"));const html=await page.text();
      const token=html.match(/name="__RequestVerificationToken"\s+value="([^"]+)"/)?.[1];
      if(!token)throw new Error("Formulaire de connexion VDS indisponible");
      const response=await request(new URL("https://vds-food.com/fr/login"),{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded",Origin:"https://vds-food.com",Referer:"https://vds-food.com/fr/login"},body:new URLSearchParams({__RequestVerificationToken:token,"loginAlreadyCustomer.Email":creds.email,"loginAlreadyCustomer.Password":creds.password})});
      const result=await response.text();
      if(!response.ok || /id="formLoginAlreadyCustomer"/.test(result))throw new Error("VDS refuse la connexion automatique. Connexion navigateur nécessaire.");
    } else if(supplier==="Delhaize") {
      throw new Error("Delhaize nécessite une connexion interactive. Les prix de compte ne sont pas encore accessibles au scraper serveur.");
    }
    return request;
  }
  async searchTerroirist(name:string, session:(url:URL, init?:RequestInit)=>Promise<Response>) {
    const page=await session(new URL("https://shop.terroirist.be/webshop?dmID=890"));
    const html=await page.text();
    const raw=html.match(/<script[^>]+id="catalog-v2-config"[^>]*>([\s\S]*?)<\/script>/)?.[1];
    if(!raw)throw new Error("Catalogue Terroirist indisponible");
    const config=JSON.parse(raw);
    const endpoint=new URL(config.endpoint,"https://shop.terroirist.be");
    if(endpoint.pathname!=="/sql/user/sql_webshop_catalog_ajax.php")throw new Error("Catalogue Terroirist inconnu");
    const response=await session(endpoint,{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded",accept:"application/json"},body:new URLSearchParams({action:"products",catalog_csrf:config.csrf,catalog_page:config.page,catalogLoader:config.loader,"filters[search]":name,"filters[perPage]":"8"})});
    if(!response.ok)throw new Error("Recherche Terroirist indisponible");
    const data=await response.json();
    if(!Array.isArray(data.products)||typeof data.context?.incVat!=="boolean"||data.context?.hidePrices)throw new Error("Catalogue ou prix Terroirist non accessibles");
    return data.products.flatMap((p:{id:number;name:string;variants?:{id:number;buyable:boolean;orderWeight:number;orderWeightUnitOverride?:string;price?:{orderPrice:number}}[]})=>(p.variants??[]).filter(v=>v.buyable&&Number(v.price?.orderPrice)>0).map(v=>({name:p.name,url:"https://shop.terroirist.be/product/"+p.id,productSku:String(v.id),packagePrice:Number(v.price?.orderPrice),taxIncluded:data.context.incVat as boolean,...(v.orderWeightUnitOverride==="kg"&&v.orderWeight>0?{quantity:v.orderWeight,unit:"€/kg" as const}:{})}))).slice(0,8);
  }
  async terroiristProduct(html:string, session:(url:URL, init?:RequestInit)=>Promise<Response>, sku?:string, productPageUrl?:string) {
    let raw=html.match(/<script[^>]+id="catalog-v2-config"[^>]*>([\s\S]*?)<\/script>/)?.[1];
    const productId=productPageUrl ? new URL(productPageUrl).pathname.match(/^\/product\/(\d+)\/?$/)?.[1] : undefined;
    if(!raw && productId) {
      const page=await session(new URL("https://shop.terroirist.be/webshop?dmID=890"));
      const pageHtml=await page.text();
      raw=pageHtml.match(/<script[^>]+id="catalog-v2-config"[^>]*>([\s\S]*?)<\/script>/)?.[1];
    }
    if(!raw)throw new Error("Fiche Terroirist non disponible");
    const config=JSON.parse(raw);
    config.detailID=config.detailID??productId;
    if(!config.detailID)throw new Error("Utilisez le lien /product/ du produit Terroirist");
    const endpoint=new URL(config.endpoint,"https://shop.terroirist.be");
    if(endpoint.pathname!=="/sql/user/sql_webshop_catalog_ajax.php")throw new Error("Catalogue Terroirist inconnu");
    const response=await session(endpoint,{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded",accept:"application/json"},body:new URLSearchParams({action:"detail",catalog_csrf:config.csrf,catalog_page:config.page,catalogLoader:config.loader,productID:String(config.detailID),"filters[perPage]":"24"})});
    if(!response.ok)throw new Error("Prix Terroirist non accessible");
    const data=await response.json();
    const product=data.product;
    if(!product || data.context?.hidePrices || typeof data.context?.incVat!=="boolean")throw new Error("Prix Terroirist masqué ou taxe indéterminée");
    const variants=product.variants?.filter((v:{id:number})=>!sku||String(v.id)===sku);
    if(!variants || variants.length!==1)throw new Error("Précisez la référence de la variante Terroirist");
    const variant=variants[0]; const packagePrice=Number(variant.price?.orderPrice);
    if(!variant.buyable || !Number.isFinite(packagePrice)||packagePrice<=0)throw new Error("Produit Terroirist indisponible");
    return {productName:String(product.name).slice(0,300),packagePrice,taxIncluded:data.context.incVat as boolean};
  }
  async test(supplier:string) {
    try {const session=await this.session(supplier);const url=({Terroirist:"https://shop.terroirist.be/webshop?dmID=890",Vds:"https://vds-food.com/fr/",Barn:"https://the-barn-biomarket.myshopify.com/",Notenschop:"https://www.denotenshop.be/",Delhaize:"https://www.delhaize.be/"} as Record<string,string>)[supplier];const r=await session(new URL(url));const html=await r.text();if(!r.ok||html.includes("Le webshop est actuellement fermé"))throw new Error("Catalogue fournisseur indisponible");return {supplier,ok:true,message:"Accès au catalogue vérifié"};}
    catch {return {supplier,ok:false,message:supplier==="Delhaize"?"Connexion interactive Delhaize nécessaire": "Connexion ou catalogue fournisseur indisponible"};}
  }
}
