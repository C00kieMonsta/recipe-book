import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { PRICE_SUPPLIERS, type Ingredient, type SupplierPriceLink, type SupplierPriceLinkInput, type SupplierDiscoveryResult, type SupplierProductCandidate, fmtEur } from "@packages/types";
import { api } from "@/lib/api";
import { Button, PageHeader } from "@/components/ui";
import { useTopTitle } from "@/components/admin/AdminLayout";
const searchUrl = (supplier: string, name: string) => {
  const q = encodeURIComponent(name);
  return ({ Barn: `https://the-barn-biomarket.myshopify.com/search?q=${q}`, Notenschop: `https://www.denotenshop.be/catalogsearch/result/?q=${q}`, Delhaize: `https://www.delhaize.be/fr/shop/search?q=${q}`, Terroirist: "https://shop.terroirist.be/webshop?dmID=890", Vds: "https://vds-food.com/fr/login" } as Record<string,string>)[supplier];
};
export default function SupplierPrices() {
  useTopTitle("Prix en ligne");
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [links, setLinks] = useState<SupplierPriceLink[]>([]);
  const [supplier, setSupplier] = useState<SupplierPriceLinkInput["supplier"]>("Barn");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<SupplierPriceLinkInput | null>(null);
  const [allIngredients,setAllIngredients]=useState(false);
  const [discoveries,setDiscoveries]=useState<Record<string,SupplierDiscoveryResult>>({});
  const [progress,setProgress]=useState<{done:number;total:number;name:string}|null>(null);
  const stop=useRef(false);
  const [accounts,setAccounts]=useState<{supplier:string;configured:boolean}[]>([]);
  const [message,setMessage]=useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function load() { const [i,l,a] = await Promise.all([api.ingredients.list(),api.supplierPrices.list(),api.supplierPrices.accounts()]); setIngredients(i);setLinks(l);setAccounts(a); }
  useEffect(() => { load().catch(e=>setError(String(e))); }, []);
  const run = async (fn:()=>Promise<void>) => {setBusy(true);setError("");try{await fn();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}};
  const replace = (link:SupplierPriceLink) => setLinks(ls=>[...ls.filter(l=>l.linkId!==link.linkId),link]);
  const rows = ingredients.filter(i=>(allIngredients||i.supplier===supplier||links.some(l=>l.supplier===supplier&&l.ingredientId===i.ingredientId))&&i.name.toLowerCase().includes(query.toLowerCase())).sort((a,b)=>a.name.localeCompare(b.name,"fr"));
  const selectedLinks = links.filter(l=>l.supplier===supplier);
  const resultKey = (id:string) => supplier+":"+id;
  async function scrape() {
    stop.current=false;
    await run(async()=>{
      if(supplier==="Vds"||supplier==="Delhaize") {
        const connection=await api.supplierPrices.testAccount(supplier);
        if(!connection.ok){setMessage(connection.message+". Aucun prix modifié.");return;}
      }
      let read=0,proposed=0,failed=0,done=0;
      try {
        for(const ingredient of rows) {
          if(stop.current)break;
          setProgress({done,total:rows.length,name:ingredient.name});
          const link=selectedLinks.find(l=>l.ingredientId===ingredient.ingredientId);
          try {
            if(link) {const result=await api.supplierPrices.fetch(link.linkId);replace(result);if(result.error)failed++;else read++;}
            else {const result=await api.supplierPrices.discover({ingredientId:ingredient.ingredientId,supplier});setDiscoveries(old=>({...old,[resultKey(ingredient.ingredientId)]:result}));if(result.candidates.length)proposed++;else failed++;}
          } catch {failed++;setDiscoveries(old=>({...old,[resultKey(ingredient.ingredientId)]:{candidates:[],message:"Échec de la requête. Réessayez."}}));}
          done++;setProgress({done,total:rows.length,name:ingredient.name});
        }
        setMessage((stop.current?"Arrêté. ":"Terminé. ")+done+" ingrédients traités : "+read+" prix relevés, "+proposed+" correspondances à choisir, "+failed+" sans résultat ou en erreur.");
      } finally {setProgress(null);}
    });
  }
  function choose(i:Ingredient,c:SupplierProductCandidate) {
    setDraft({ingredientId:i.ingredientId,supplier,url:c.url,productSku:c.productSku,unit:i.unit,quantity:c.unit===i.unit?(c.quantity??0):0,vatRate:6,taxIncluded:c.taxIncluded});
    window.scrollTo({top:0,behavior:"smooth"});
  }
  return <div className="mx-auto max-w-wide">
    <PageHeader title="Prix fournisseurs en ligne" icon="🛒" />
    <div className="mb-4 flex flex-wrap gap-2"><Button as={Link} to="/ingredients/prix" variant="default">Retour aux prix</Button><select disabled={busy} value={supplier} onChange={e=>{setSupplier(e.target.value as typeof supplier);setMessage("");setError("");}} className="rounded border p-2" aria-label="Fournisseur">{PRICE_SUPPLIERS.map(s=><option key={s}>{s}</option>)}</select><input disabled={busy} placeholder="Chercher un ingrédient" aria-label="Chercher un ingrédient" value={query} onChange={e=>setQuery(e.target.value)} className="rounded border p-2"/><Button disabled={busy||!rows.length} onClick={()=>void scrape()}>Lancer le scraper ({rows.length} ingrédients)</Button>{progress&&<Button variant="default" onClick={()=>{stop.current=true;}}>Arrêter après cet ingrédient</Button>}</div>
    <div className="mb-4 flex flex-wrap items-center gap-3 text-sm"><span>{accounts.find(a=>a.supplier===supplier)?.configured?"Identifiants configurés côté serveur":"Accès public"}</span><Button variant="default" size="sm" disabled={busy} onClick={()=>void run(async()=>{const r=await api.supplierPrices.testAccount(supplier);setMessage(r.message);})}>Tester la connexion</Button>{message&&<span role="status">{message}</span>}</div>
    <label className="mb-3 flex items-center gap-2 text-sm"><input type="checkbox" disabled={busy} checked={allIngredients} onChange={e=>setAllIngredients(e.target.checked)}/>Comparer aussi les ingrédients des autres fournisseurs</label>
    {progress&&<div role="status" className="mb-4 rounded border border-border p-3"><p>En cours : {progress.done}/{progress.total} · {progress.name}</p><progress className="mt-2 w-full" value={progress.done} max={progress.total}/></div>}
    <p className="mb-4 text-sm text-muted-foreground">Le lancement recherche les produits non liés et actualise les prix des produits déjà liés. Choisissez une correspondance pour confirmer le conditionnement. Prix comparés en HTVA. Liez une fiche produit et son conditionnement, relevez le prix, puis appliquez-le au fournisseur de l’ingrédient.</p>
    {error&&<p role="alert" className="mb-3 text-danger">{error}</p>}
    {draft&&<form className="mb-5 grid gap-3 rounded border border-border p-4 md:grid-cols-2" onSubmit={e=>{e.preventDefault();void run(async()=>{const saved=await api.supplierPrices.save(draft);replace(saved);setDraft(null);const result=await api.supplierPrices.fetch(saved.linkId);replace(result);setMessage(result.error?"Liaison enregistrée, mais relevé en échec : "+result.error:"Liaison enregistrée et prix relevé pour "+result.quote?.productName);});}}>
      <h2 className="font-semibold md:col-span-2">{ingredients.find(i=>i.ingredientId===draft.ingredientId)?.name} · {draft.supplier}</h2>
      <label>Fiche produit<input type="url" required value={draft.url} onChange={e=>setDraft({...draft,url:e.target.value})} className="block w-full rounded border p-2"/></label>
      <label>Référence / SKU (si plusieurs variantes)<input value={draft.productSku ?? ""} onChange={e=>setDraft({...draft,productSku:e.target.value || undefined})} className="block w-full rounded border p-2"/></label>
      <p className="text-sm text-muted-foreground md:col-span-2">Vérifiez le conditionnement et la TVA avant de confirmer. Une quantité à 0 doit être renseignée.</p>
      <label>Contenu du paquet en {draft.unit.replace("€/", "")}<input type="number" required min="0.0001" step="any" value={draft.quantity} onChange={e=>setDraft({...draft,quantity:Number(e.target.value)})} className="block w-full rounded border p-2"/><span className="text-sm text-muted-foreground">Ex. 500 g = 0,5 kg ; 6 pièces = 6.</span></label>
      <label>Prix du site<select value={String(draft.taxIncluded)} onChange={e=>setDraft({...draft,taxIncluded:e.target.value==="true"})} className="block rounded border p-2"><option value="true">TVAC</option><option value="false">HTVA</option></select></label>
      <label>TVA du produit<select value={draft.vatRate} onChange={e=>setDraft({...draft,vatRate:Number(e.target.value) as typeof draft.vatRate})} className="block rounded border p-2">{[0,6,12,21].map(v=><option key={v} value={v}>{v} %</option>)}</select></label>
      <div className="flex gap-2"><Button type="submit" disabled={busy}>Confirmer et relever le prix</Button><Button type="button" variant="default" onClick={()=>setDraft(null)}>Annuler</Button></div>
    </form>}
    <div className="overflow-x-auto"><table className="table w-full text-sm"><thead><tr><th>Ingrédient</th><th>Prix actuel HTVA</th><th>{supplier} HTVA</th><th>Actions</th></tr></thead><tbody>{rows.map(i=>{const l=selectedLinks.find(l=>l.ingredientId===i.ingredientId);const discovery=discoveries[resultKey(i.ingredientId)];return <tr key={i.ingredientId}><td><strong>{i.name}</strong><div className="text-muted-foreground">{i.supplier} · {i.unit}</div></td><td>{fmtEur(i.price)}</td><td>{l?.quote?<><strong>{fmtEur(l.quote.price)} {l.unit}</strong><div>{l.quote.productName}</div><div className="text-muted-foreground">Relevé {new Date(l.quote.fetchedAt).toLocaleString("fr-BE")}</div></>:l?.error?<span className="text-danger">{l.error}</span>:discovery?.candidates.length?<div><strong>{discovery.candidates.length} correspondance(s) à vérifier</strong><ul className="mt-2 space-y-2">{discovery.candidates.map(c=><li key={c.url+":"+c.productSku} className="rounded border border-border p-2"><span>{c.name}</span>{c.packagePrice!==undefined&&<span className="ml-2">{fmtEur(c.packagePrice)} / colis {c.taxIncluded?"TVAC":"HTVA"}</span>}{c.quantity&&<span className="block text-muted-foreground">{c.quantity} {c.unit?.replace("€/","")}</span>}<Button size="sm" variant="default" disabled={busy} onClick={()=>choose(i,c)}>Choisir ce produit</Button></li>)}</ul></div>:discovery?.message?<span>{discovery.message}</span>:"À rechercher"}</td><td><div className="flex flex-wrap gap-2">{!l&&<Button size="sm" variant="default" disabled={busy} onClick={()=>void run(async()=>{const result=await api.supplierPrices.discover({ingredientId:i.ingredientId,supplier});setDiscoveries(old=>({...old,[resultKey(i.ingredientId)]:result}));setMessage(result.candidates.length?result.candidates.length+" correspondance(s) pour "+i.name:result.message??"Aucun résultat");})}>Rechercher</Button>}<a href={searchUrl(supplier,i.name)} target="_blank" rel="noreferrer" className="text-primary hover:underline">Chercher ↗</a><Button size="sm" variant="default" disabled={busy} onClick={()=>setDraft(l?{ingredientId:l.ingredientId,supplier:l.supplier,url:l.url,productSku:l.productSku,unit:l.unit,quantity:l.quantity,vatRate:l.vatRate,taxIncluded:l.taxIncluded}:{ingredientId:i.ingredientId,supplier,url:"",unit:i.unit,quantity:1,vatRate:6,taxIncluded:true})}>{l?"Liaison":"Lier un produit"}</Button>{l&&<Button size="sm" variant="default" disabled={busy} onClick={()=>void run(async()=>{const result=await api.supplierPrices.fetch(l.linkId);replace(result);setMessage(result.error?"Échec pour "+i.name+" : "+result.error:"Prix relevé pour "+i.name+" : "+fmtEur(result.quote?.price??0)+" "+i.unit);})}>Relever</Button>}{l?.quote&&<Button size="sm" disabled={busy||i.supplier!==supplier} title={i.supplier!==supplier?"Le fournisseur principal de l’ingrédient est différent":undefined} onClick={()=>void run(async()=>{const updated=await api.supplierPrices.apply(l.linkId,{expectedPrice:i.price,expectedUpdatedAt:i.updatedAt});setIngredients(old=>old.map(x=>x.ingredientId===updated.ingredientId?updated:x));setMessage("Prix mis à jour pour "+updated.name);})}>Appliquer</Button>}</div></td></tr>;})}</tbody></table></div>
  </div>;
}
