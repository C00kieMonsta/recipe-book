import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CHRISTMAS_PRODUCTS, christmasQuantities, fmtQtyText, recipeCategoriesOf, type AppSettings, type ChristmasOrder, type ChristmasProductId, type ChristmasRecipeMapping, type Ingredient, type Recipe } from "@packages/types";
import { Button, SearchSelect } from "@/components/ui";
import { api } from "@/lib/api";
import { christmasGroceryOrders, christmasGroceryPreview, proposeChristmasMapping } from "@/lib/christmas-grocery";

export default function ChristmasGroceries({ orders, date, onOrdersChanged }: { orders: ChristmasOrder[]; date: string; onOrdersChanged: (latest: ChristmasOrder[]) => void }) {
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [mapping, setMapping] = useState<ChristmasRecipeMapping>({});
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.recipes.list(), api.ingredients.list(), api.settings.get()]).then(([r, i, s]) => {
      if (cancelled) return;
      setRecipes(r); setIngredients(i); setSettings(s);
      setMapping(s.christmasRecipeMapping ?? proposeChristmasMapping(r));
      setDirty(!s.christmasRecipeMapping);
    }).catch(() => { if (!cancelled) setError("Impossible de charger les recettes et les correspondances."); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const selectedOrders = useMemo(() => christmasGroceryOrders(orders, date), [orders, date]);
  const preview = useMemo(() => christmasGroceryPreview(selectedOrders, mapping, recipes, ingredients), [selectedOrders, mapping, recipes, ingredients]);
  const options = useMemo(() => recipes.filter(r => !r.mergedIntoRecipeId).sort((a, b) => Number(recipeCategoriesOf(b).includes("Noël 2026")) - Number(recipeCategoriesOf(a).includes("Noël 2026")) || a.name.localeCompare(b.name, "fr")).map(r => ({ value: r.recipeId, label: r.name, detail: `${r.portions} portion(s) par recette${r.portionWeight ? ` · ${r.portionWeight} g/portion` : ""}` })), [recipes]);
  const products = CHRISTMAS_PRODUCTS.filter(p => showAll || christmasQuantities(selectedOrders, p.id) > 0);
  const validComposition = Object.values(mapping).every(parts => parts?.every(p => recipes.some(r => r.recipeId === p.recipeId) && Number.isFinite(p.portionsPerUnit) && p.portionsPerUnit > 0 && p.portionsPerUnit <= 10000));
  const change = (id: ChristmasProductId, parts: NonNullable<ChristmasRecipeMapping[ChristmasProductId]>) => {
    setMapping(old => ({ ...old, [id]: parts })); setDirty(true); setAcknowledged(false); setCreated(null);
  };
  const save = async () => {
    if (!settings || busy || !validComposition) return;
    setBusy(true); setError("");
    try {
      const saved = await api.settings.update({ christmasRecipeMapping: mapping, updatedAt: settings.updatedAt });
      setSettings(saved); setDirty(false);
    } catch { setError("Impossible d’enregistrer la composition. Actualisez la page si les paramètres ont changé."); }
    finally { setBusy(false); }
  };
  const create = async () => {
    if (busy || dirty || !acknowledged || !selectedOrders.length || preview.issues.length || !preview.items.length) return;
    setBusy(true); setError("");
    try {
      // Re-read orders immediately before committing the snapshot to prevent stale quantities.
      const latest = await api.christmasOrders.list();
      const fingerprint = (list: ChristmasOrder[]) => JSON.stringify(list.map(o => [o.orderId, o.updatedAt]).sort((a,b) => a[0].localeCompare(b[0])));
      if (fingerprint(christmasGroceryOrders(latest, date)) !== fingerprint(selectedOrders)) {
        onOrdersChanged(latest); setAcknowledged(false); setError("Les commandes ont changé. Vérifiez les nouvelles quantités avant de créer la liste."); return;
      }
      const title = `Courses · Noël 2026${date && date !== "undated" ? ` · ${date.slice(8)}/12` : date === "undated" ? " · Date à préciser" : " · Tous les départs"}`;
      // No eventIds or range: this snapshot must not count as covering unrelated events in planning.
      const list = await api.groceryLists.create({ title, items: preview.items.map(i => ({ ...i, checked: false })) });
      setCreated(list.listId); setAcknowledged(false);
    } catch { setError("La création de la liste n’a pas été confirmée. Vérifiez la rubrique Courses avant de réessayer."); }
    finally { setBusy(false); }
  };
  useEffect(() => { setAcknowledged(false); setCreated(null); }, [date, orders]);

  if (loading) return <p>Chargement des recettes…</p>;
  if (!settings) return <p role="alert" className="text-danger">{error}</p>;
  return <section aria-label="Courses Noël" className="space-y-4">
    <div>
      <h2 className="text-lg font-semibold">Liste de courses de Noël</h2>
      <p className="text-sm text-muted-foreground">{selectedOrders.length} commandes confirmées / retirées pour {date && date !== "undated" ? `le ${date.slice(8)}/12` : date === "undated" ? "les retraits sans date" : "tous les départs"}. Les commandes à vérifier ou annulées sont exclues. La recherche client ne limite pas les achats.</p>
    </div>
    {error && <p role="alert" className="text-danger">{error}</p>}
    {created && <div className="rounded border border-border p-3"><strong>Liste créée. </strong><Link className="text-primary underline" to={`/grocery-list?id=${created}`}>Ouvrir la liste dans Courses</Link></div>}
    <div className="no-print flex flex-wrap items-center gap-2">
      <h3 className="font-semibold">Composition des produits vendus</h3>
      <Button variant="default" onClick={() => setShowAll(v => !v)}>{showAll ? "Produits commandés uniquement" : "Tous les produits du menu"}</Button>
    </div>
    {dirty && <p className="rounded border border-border p-3 text-sm">Vérifiez les correspondances proposées, les rendements et le nombre de pièces par plateau ou de portions par conditionnement. Enregistrez la composition pour pouvoir créer la liste.</p>}
    {!products.length && <p className="text-sm text-muted-foreground">Aucun produit commandé sur cette période.</p>}
    <fieldset disabled={busy} className="no-print space-y-3">
      {products.map(product => <div key={product.id} className="rounded-lg border border-border p-3">
        <div className="mb-2 flex items-center gap-2"><strong className="flex-1 text-sm">{product.name}</strong><span className="text-sm tabular-nums">{christmasQuantities(selectedOrders, product.id)} commandé(s)</span></div>
        {product.id === "vegetarien" && <p className="mb-2 text-sm text-muted-foreground">Choisissez la recette et la garniture souhaitées ; si les clients ont choisi différentes garnitures, ajustez les quantités avant l’achat.</p>}
        {(mapping[product.id] ?? []).map((component, index) => <div key={index} className="mb-2 flex flex-wrap items-end gap-2">
          <div className="min-w-[12rem] flex-1"><label className="text-sm text-muted-foreground" htmlFor={`${product.id}-${index}`}>Recette</label><SearchSelect id={`${product.id}-${index}`} options={options} value={component.recipeId} onChange={recipeId => change(product.id, (mapping[product.id] ?? []).map((p, i) => i === index ? { ...p, recipeId } : p))} /></div>
          <label className="text-sm text-muted-foreground">Portions / unité<input className="input-field w-28" type="number" min={0.01} max={10000} step="any" value={component.portionsPerUnit || ""} onChange={e => change(product.id, (mapping[product.id] ?? []).map((p, i) => i === index ? { ...p, portionsPerUnit: Number(e.target.value) } : p))} /></label>
          <Button variant="subtle" disabled={busy} onClick={() => change(product.id, (mapping[product.id] ?? []).filter((_, i) => i !== index))}>Retirer</Button>
        </div>)}
        <Button variant="subtle" disabled={busy} onClick={() => change(product.id, [...(mapping[product.id] ?? []), { recipeId: "", portionsPerUnit: 1 }])}>+ Recette</Button>
      </div>)}
      <Button disabled={!dirty || busy || !validComposition} onClick={() => void save()}>Enregistrer les correspondances</Button>
    </fieldset>
    <div className="border-t border-border pt-4">
      <h3 className="font-semibold">Aperçu des ingrédients · {preview.items.length} lignes</h3>
      {preview.issues.length > 0 && <div role="alert" className="mt-2 rounded border border-border p-3 text-sm text-danger"><strong>Liste incomplète : corrigez avant de créer.</strong><ul className="list-disc pl-5">{preview.issues.map(issue => <li key={issue}>{issue}</li>)}</ul></div>}
      <p className="my-2 text-sm text-muted-foreground">Quantités brutes issues des fiches recettes, avant vérification du stock. Les adaptations dans les notes clients et les rendements encore à valider doivent être vérifiés manuellement. Une liste enregistrée est une photographie des commandes, pas une synchronisation automatique.</p>
      <div className="max-h-72 overflow-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b border-border"><th className="p-1">Ingrédient</th><th className="p-1">Fournisseur</th><th className="p-1 text-right">Quantité</th></tr></thead><tbody>{preview.items.map(i => <tr key={`${i.ingredientId}:${i.unit}`} className="border-b border-border"><td className="p-1">{i.name}</td><td className="p-1">{i.supplier}</td><td className="p-1 text-right tabular-nums">{fmtQtyText(i.totalQty, i.unit)}</td></tr>)}</tbody></table></div>
      <div className="no-print mt-4 flex flex-wrap items-center gap-3"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={acknowledged} disabled={dirty || busy || !!preview.issues.length || !preview.items.length} onChange={e => setAcknowledged(e.target.checked)} />J’ai vérifié les compositions, les rendements et les adaptations.</label><Button disabled={busy || dirty || !acknowledged || !!preview.issues.length || !preview.items.length || !!created} onClick={() => void create()}>Créer la liste de courses</Button></div>
    </div>
  </section>;
}
