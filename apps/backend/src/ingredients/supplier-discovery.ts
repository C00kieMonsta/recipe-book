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
