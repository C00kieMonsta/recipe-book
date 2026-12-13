import type { SupplierProductCandidate } from "@packages/types";
export function packFromTitle(name:string): Pick<SupplierProductCandidate,"quantity"|"unit"> {
  // Only an explicit single pack size is safe to propose. Multipacks must be reviewed.
  if(/\d\s*[x×]/i.test(name)) return {};
  const matches=[...name.matchAll(/(\d+(?:[.,]\d+)?)\s*(kg|gr(?:am)?s?|g|ml|cl|litres?|l)\b/gi)];
  if(matches.length!==1)return {};
  const [,n,u]=matches[0]; const value=Number(n.replace(",",".")); const unit=u.toLowerCase();
  return /^(kg|gr|g)/.test(unit)?{quantity:unit==="kg"?value:value/1000,unit:"€/kg"}:{quantity:unit==="ml"?value/1000:unit==="cl"?value/100:value,unit:"€/l"};
}
export function notenshopSearch(html:string): SupplierProductCandidate[] {
  const candidates:SupplierProductCandidate[]=[];
  for(const match of html.matchAll(/<a\b([^>]*class=["'][^"']*(?:product-item-link|product-card__name)[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi)) {
    const raw=match[1].match(/href=["']([^"']+)["']/)?.[1]; if(!raw)continue;
    const url=new URL(raw,"https://www.denotenshop.be");
    if(url.hostname!=="www.denotenshop.be"||url.protocol!=="https:")continue;
    const name=match[2].replace(/<[^>]*>/g,"").replace(/&amp;/g,"&").replace(/\s+/g," ").trim();
    if(name&&!candidates.some(c=>c.url===url.href)) candidates.push({name,url:url.href,taxIncluded:true,...packFromTitle(name)});
  }
  return candidates.slice(0,8);
}
export function structuredCandidates(html:string,url:string):SupplierProductCandidate[] {
 const products:Record<string,any>[]=[];
 const visit=(v:any):void=>{if(!v||typeof v!=="object")return;if(Array.isArray(v)){v.forEach(visit);return;}if([v["@type"]].flat().includes("Product"))products.push(v);if(v["@graph"])visit(v["@graph"]);};
 for(const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){try{visit(JSON.parse(m[1]));}catch{/* ignore malformed block */}}
 return products.flatMap(p=>[p.offers].flat().filter(o=>o&&o["@type"]!=="AggregateOffer"&&o.priceCurrency==="EUR"&&(!o.availability||/\/(InStock|LimitedAvailability|OnlineOnly)$/.test(o.availability))).flatMap(o=>{const price=Number(String(o.price).replace(",","."));if(!Number.isFinite(price)||price<=0)return [];const name=String(p.name??"");return [{name,url,productSku:p.sku?String(p.sku):o.sku?String(o.sku):undefined,packagePrice:price,taxIncluded:true,...packFromTitle(name)}];})).slice(0,8);
}
