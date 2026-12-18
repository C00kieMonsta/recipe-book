import { useEffect, useMemo, useState } from "react";
import { CHRISTMAS_PRODUCTS, christmasQuantities, christmasTotal, fmtEur, type ChristmasOrder, type ChristmasOrderInput, type ChristmasOrderStatus } from "@packages/types";
import { api } from "@/lib/api";
import { useTopTitle } from "@/components/admin/AdminLayout";
import { Button, Checkbox, PageHeader } from "@/components/ui";
import { useAuth } from "@/contexts/AuthContext";
import ChristmasRevenue from "./ChristmasRevenue";
import ChristmasGroceries from "./ChristmasGroceries";
import ChristmasPacking from "./ChristmasPacking";

const labels: Record<ChristmasOrderStatus, string> = { review: "À vérifier", confirmed: "Confirmée", collected: "Retirée", cancelled: "Annulée" };
const colors: Record<ChristmasOrderStatus, string> = { review: "bg-amber-100 text-amber-900", confirmed: "bg-green-100 text-green-800", collected: "bg-blue-100 text-blue-800", cancelled: "bg-gray-100 text-gray-700" };
const shortNames: Record<string, string> = {
  signature: "Signature", tradition: "Tradition", "foie-gras-300": "Foie gras 300 g",
  "foie-gras-600": "Foie gras 600 g", "saumon-marine": "Saumon mariné 200 g",
  "saumon-fume": "Saumon fumé 300 g", croquettes: "Croquettes", huitres: "Huîtres (dz)",
  gambas: "Gambas", vitello: "Vitello", volaille: "Volaille", biche: "Biche",
  bar: "Bar", vegetarien: "Végétarien", "buffet-froid": "Buffet froid",
};
const pickupMinute = (time: string) => {
  const match = time.match(/(\d{1,2})\s*[h:]\s*(\d{2})?/i);
  return match ? Number(match[1]) * 60 + Number(match[2] ?? 0) : 1440;
};
const empty = (): ChristmasOrderInput => ({ clientName: "", orderedAt: "", pickupDate: "", pickupTime: "", email: "", phone: "", invoice: "unknown", billingDetails: "", notes: "", status: "review", lines: [] });
const field = "block w-full rounded border border-border bg-background px-2 py-2 text-sm text-foreground";
const label = "block text-sm text-muted-foreground";
const dateLabel = (date: string) => date ? new Intl.DateTimeFormat("fr-BE", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(date + "T12:00:00Z")) : "Retrait à préciser";
function inputOf(o: ChristmasOrder): ChristmasOrderInput {
  const { orderId: _orderId, updatedAt: _updatedAt, createdAt: _createdAt, ...input } = o;
  return input;
}

export default function ChristmasOrders() {
  useTopTitle("Commandes Noël");
  const { canAccessAccounting } = useAuth();
  const [orders, setOrders] = useState<ChristmasOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [date, setDate] = useState("");
  const [view, setView] = useState<"departures" | "production" | "packing" | "revenue" | "groceries">("departures");
  const currentView = view === "revenue" && !canAccessAccounting ? "departures" : view;
  const [onePagePerDay, setOnePagePerDay] = useState(true);
  const [draft, setDraft] = useState<ChristmasOrderInput | null>(null);
  const [editing, setEditing] = useState<ChristmasOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [savingPickups, setSavingPickups] = useState<Set<string>>(new Set());

  async function reload() {
    setLoading(true); setError("");
    try { setOrders(await api.christmasOrders.list()); }
    catch (e) { setError(e instanceof Error ? e.message : "Chargement impossible"); }
    finally { setLoading(false); }
  }
  useEffect(() => { void reload(); }, []);
  const orderNumbers = useMemo(() => new Map(
    [...orders].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.orderId.localeCompare(b.orderId))
      .map((order, index) => [order.orderId, String(index + 1).padStart(3, "0")]),
  ), [orders]);
  const days = useMemo(() => [...new Set(orders.map(o => o.pickupDate))].sort((a, b) => (a || "9999").localeCompare(b || "9999")), [orders]);
  const visible = useMemo(() => orders.filter(o => (!date || (date === "undated" ? !o.pickupDate : o.pickupDate === date)) && (!query || [o.clientName, o.email, o.notes].join(" ").toLowerCase().includes(query.toLowerCase()))).sort((a,b) => (a.pickupDate || "9999").localeCompare(b.pickupDate || "9999") || pickupMinute(a.pickupTime) - pickupMinute(b.pickupTime) || a.clientName.localeCompare(b.clientName)), [orders, date, query]);
  const active = visible.filter(o => o.status === "confirmed" || o.status === "collected");
  const review = visible.filter(o => o.status === "review");
  const patch = <K extends keyof ChristmasOrderInput>(key: K, value: ChristmasOrderInput[K]) => setDraft(d => d ? { ...d, [key]: value } : d);
  const open = (order?: ChristmasOrder) => { setEditing(order ?? null); setDraft(order ? inputOf(order) : { ...empty(), orderedAt: new Date().getFullYear() === 2026 ? new Date().toISOString().slice(0,10) : "" }); setError(""); };
  async function save() {
    if (!draft || busy) return;
    const order: ChristmasOrderInput = { ...draft, status: draft.status === "review" ? "confirmed" : draft.status };
    if ((order.status === "confirmed" || order.status === "collected") && (!order.pickupDate || !order.lines.length)) {
      setError("Pour confirmer la commande, renseignez une date de retrait et au moins un produit.");
      return;
    }
    setBusy(true); setError("");
    try {
      const saved = editing ? await api.christmasOrders.update(editing.orderId, { order, expectedUpdatedAt: editing.updatedAt }) : await api.christmasOrders.create(order);
      setOrders(old => [...old.filter(o => o.orderId !== saved.orderId), saved]); setDraft(null); setEditing(null);
    } catch (e) { setError(e instanceof Error ? e.message : "Enregistrement impossible"); }
    finally { setBusy(false); }
  }

  async function setCollected(order: ChristmasOrder, collected: boolean) {
    const { orderId, status, updatedAt } = order;
    if (status !== (collected ? "confirmed" : "collected") || savingPickups.has(orderId) || (draft && editing?.orderId === orderId)) return;
    setSavingPickups(current => new Set(current).add(orderId));
    setError("");
    try {
      const saved = await api.christmasOrders.update(orderId, {
        order: { ...inputOf(order), status: collected ? "collected" : "confirmed" },
        expectedUpdatedAt: updatedAt,
      });
      setOrders(current => current.map(item => item.orderId === orderId ? saved : item));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Le statut du retrait n’a pas pu être enregistré.");
    } finally {
      setSavingPickups(current => {
        const remaining = new Set(current);
        remaining.delete(orderId);
        return remaining;
      });
    }
  }

  const displayedDays = days.filter(d => visible.some(o => o.pickupDate === d));
  return <div className={"christmas-overview mx-auto max-w-wide print-sheet " + (onePagePerDay ? "christmas-page-per-day" : "")}>
    <style>{`
      @media print {
        .christmas-overview { font-size: 10pt; }
        .christmas-overview h1 { font-size: 18pt; }
        .christmas-overview table { width: 100%; border-collapse: collapse; }
        .christmas-overview th, .christmas-overview td { padding: 5px 6px; border-bottom: 1px solid #ccc; vertical-align: top; }
        .christmas-overview th { text-align: left; }
        .christmas-overview thead { display: table-header-group; }
        .christmas-overview tr { break-inside: avoid; }
        .christmas-overview .christmas-day h2 { break-after: avoid; }
        .christmas-page-per-day .christmas-day + .christmas-day { break-before: page; }
        .christmas-overview .christmas-scroll { overflow: visible; }
        .christmas-overview .christmas-table { min-width: 0; }
      }
    `}</style>
    <PageHeader title="Commandes Noël 2026" icon="🎄" />
    <div className="no-print mb-4 flex flex-wrap gap-2">
      <Button onClick={() => open()}>+ Nouvelle commande</Button>
      <Button variant="default" disabled={savingPickups.size > 0} onClick={() => void reload()}>Actualiser</Button>
      <Button variant="default" onClick={() => window.print()} disabled={loading || !!draft}>Imprimer</Button>
      <input className="rounded border border-border bg-background px-2 text-sm" aria-label="Chercher un client" placeholder="Chercher un client" value={query} onChange={e => setQuery(e.target.value)} />
      <select aria-label="Jour de départ" className="rounded border border-border bg-background px-2 text-sm" value={date} onChange={e => setDate(e.target.value)}>
        <option value="">Tous les jours</option>{days.filter(Boolean).map(d => <option key={d} value={d}>{dateLabel(d)}</option>)}<option value="undated">Date à préciser</option>
      </select>
    </div>
    <div className="no-print mb-4 flex flex-wrap items-center gap-2">
      <Button variant={currentView === "departures" ? "primary" : "default"} aria-pressed={currentView === "departures"} onClick={() => setView("departures")}>Départs par jour</Button>
      <Button variant={currentView === "production" ? "primary" : "default"} aria-pressed={currentView === "production"} onClick={() => setView("production")}>Totaux à préparer</Button>
      <Button variant={currentView === "packing" ? "primary" : "default"} aria-pressed={currentView === "packing"} onClick={() => setView("packing")}>Conditionnement</Button>
      <Button variant={currentView === "groceries" ? "primary" : "default"} aria-pressed={currentView === "groceries"} onClick={() => setView("groceries")}>Liste de courses</Button>
      {canAccessAccounting && <Button variant={currentView === "revenue" ? "primary" : "default"} aria-pressed={currentView === "revenue"} onClick={() => setView("revenue")}>Chiffre d’affaires</Button>}
      {currentView === "departures" && <label className="ml-auto flex items-center gap-2 text-sm"><input type="checkbox" checked={onePagePerDay} onChange={e => setOnePagePerDay(e.target.checked)} />Impression : un jour par page</label>}
    </div>
    {error && <p role="alert" className="no-print mb-3 text-danger">{error}</p>}
    {draft && <section className="no-print mb-6 rounded-lg border border-border p-4">
      <h2 className="mb-3 text-lg font-semibold">{editing ? `Modifier la commande n° ${orderNumbers.get(editing.orderId)}` : "Nouvelle commande"}</h2>
      {draft.status === "review" && <p className="mb-3 text-sm text-muted-foreground">L’enregistrement passe la commande en « Confirmée ».</p>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className={label}>Client<input className={field} value={draft.clientName} onChange={e => patch("clientName",e.target.value)} /></label>
        <label className={label}>Date de commande<input type="date" className={field} value={draft.orderedAt} onChange={e => patch("orderedAt",e.target.value)} /></label>
        <label className={label}>Date de retrait<input type="date" min="2026-12-01" max="2026-12-31" className={field} value={draft.pickupDate} onChange={e => patch("pickupDate",e.target.value)} /></label>
        <label className={label}>Heure ou créneau<input className={field} placeholder="10h30 ou 10h–12h" value={draft.pickupTime} onChange={e => patch("pickupTime",e.target.value)} /></label>
        <label className={label}>Adresse e-mail<input className={field} value={draft.email} onChange={e => patch("email",e.target.value)} /></label>
        <label className={label}>Téléphone<input className={field} value={draft.phone} onChange={e => patch("phone",e.target.value)} /></label>
        <label className={label}>Facture<select className={field} value={draft.invoice} onChange={e => patch("invoice",e.target.value as ChristmasOrderInput["invoice"])}><option value="unknown">À préciser</option><option value="yes">Oui</option><option value="no">Non</option></select></label>
        <label className={label}>Statut<select className={field} value={draft.status} onChange={e => patch("status",e.target.value as ChristmasOrderStatus)}>{Object.entries(labels).map(([k,v]) => <option value={k} key={k}>{v}</option>)}</select></label>
        <label className={label}>Coordonnées de facturation<textarea className={field} value={draft.billingDetails} onChange={e => patch("billingDetails",e.target.value)} /></label>
      </div>
      <label className={label + " mt-3"}>Notes, adaptations, emballages, informations à vérifier<textarea rows={3} className={field} value={draft.notes} onChange={e => patch("notes",e.target.value)} /></label>
      <h3 className="mb-2 mt-5 font-semibold">Produits du menu</h3>
      {CHRISTMAS_PRODUCTS.map((product, i) => <div key={product.id}>
        {(i === 0 || CHRISTMAS_PRODUCTS[i-1].category !== product.category) && <h4 className="mt-3 text-sm font-semibold text-muted-foreground">{product.category}</h4>}
        <label className="flex min-h-10 items-center gap-2 border-b border-border py-1 text-sm">
          <span className="flex-1">{product.name}</span>{canAccessAccounting && <span className="w-20 text-right tabular-nums">{fmtEur(product.price)}</span>}
          <input type="number" min={0} max={10000} step={1} aria-label={product.name} className="w-20 rounded border border-border bg-background px-2 py-1 text-right" value={draft.lines.find(l => l.productId === product.id)?.quantity ?? ""} onChange={e => { const q = Math.max(0, Math.floor(Number(e.target.value))); patch("lines", [...draft.lines.filter(l => l.productId !== product.id), ...(q ? [{ productId: product.id, quantity: q }] : [])]); }} />
        </label>
      </div>)}
      <div className="mt-4 flex flex-wrap justify-end gap-2">{canAccessAccounting && <strong className="mr-auto">Total catalogue TVAC : {fmtEur(christmasTotal(draft))}</strong>}<Button variant="default" onClick={() => setDraft(null)}>Annuler</Button><Button disabled={busy || !draft.clientName.trim() || (draft.status === "confirmed" && (!draft.pickupDate || !draft.lines.length))} onClick={() => void save()}>Enregistrer</Button></div>
    </section>}
    {loading ? <p>Chargement…</p> : <>
      <p className="no-print mb-4 text-sm text-muted-foreground">{visible.length} commandes · {active.length} confirmées / retirées · {review.length} à vérifier</p>
      {currentView === "packing" ? <ChristmasPacking orders={visible} orderNumbers={orderNumbers} dayLabel={date ? dateLabel(date === "undated" ? "" : date) : undefined} onOpenOrder={open} /> : currentView === "groceries" ? <ChristmasGroceries orders={orders} date={date} onOrdersChanged={setOrders} /> : currentView === "revenue" ? <ChristmasRevenue orders={visible} /> : currentView === "departures" ? <>
        {visible.length === 0 && <p>Aucune commande.</p>}
        {displayedDays.map(d => {
          const group = visible.filter(o => o.pickupDate === d);
          return <section key={d} className="christmas-day mb-6">
            <h2 className="mb-2 flex items-center gap-3 border-b-2 border-foreground pb-2 text-lg font-semibold capitalize">{dateLabel(d)}<span className="text-sm font-normal text-muted-foreground">{group.length} commandes</span></h2>
            <div className="christmas-scroll overflow-x-auto">
              <table className="christmas-table w-full min-w-[640px] text-left text-sm">
                <thead><tr className="border-b border-border bg-muted"><th scope="col" className="w-24 p-2">Heure</th><th scope="col" className="w-48 p-2">Client</th><th scope="col" className="p-2">Commande</th><th scope="col" className="w-28 p-2">Statut</th><th scope="col" className="w-12 p-2 text-center">Retrait</th></tr></thead>
                <tbody>{group.map(o => <tr key={o.orderId} className={"border-b border-border align-top " + (o.status === "cancelled" ? "text-muted-foreground line-through" : "")}>
                  <td className="p-2 tabular-nums">{o.pickupTime || "À préciser"}</td>
                  <th scope="row" className="p-2 font-medium">
                    <span className="mr-2 text-muted-foreground tabular-nums">n° {orderNumbers.get(o.orderId)}</span>
                    <button className="no-print text-left hover:underline" disabled={savingPickups.has(o.orderId)} onClick={() => open(o)}>{o.clientName}</button>
                    <span className="hidden print:inline">{o.clientName}</span>
                    {o.notes && <span className="no-print mt-1 block text-caption font-normal text-muted-foreground">Note · ouvrir</span>}
                  </th>
                  <td className="p-2"><div className="flex flex-wrap gap-x-3 gap-y-1">
                    {o.lines.map(l => <span key={l.productId}><strong className="tabular-nums">{l.quantity} ×</strong> {shortNames[l.productId]}</span>)}
                    {!o.lines.length && <span>À préciser</span>}
                  </div></td>
                  <td className="p-2"><span aria-live="polite" className={"inline-block whitespace-nowrap rounded px-1.5 py-0.5 " + colors[o.status]}>{labels[o.status]}</span></td>
                  <td className="p-2 text-center">
                    {(o.status === "confirmed" || o.status === "collected") && <>
                      <Checkbox
                        aria-label={`Commande retirée · ${o.clientName}`}
                        checked={o.status === "collected"}
                        disabled={savingPickups.has(o.orderId) || (!!draft && editing?.orderId === o.orderId)}
                        onChange={checked => void setCollected(o, checked)}
                        className="no-print"
                      />
                      <span aria-hidden="true" className="hidden print:inline-block h-4 w-4 border border-foreground text-center leading-none">{o.status === "collected" ? "✓" : ""}</span>
                    </>}
                  </td>
                </tr>)}</tbody>
              </table>
            </div>
          </section>;
        })}
      </> : <section>
        <h2 className="mb-2 text-lg font-semibold">Quantités à préparer</h2>
        <p className="mb-3 text-sm text-muted-foreground">Commandes confirmées et retirées uniquement.</p>
        <div className="christmas-scroll overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b border-border bg-muted"><th scope="col" className="p-2">Produit</th>{displayedDays.filter(Boolean).map(d => <th scope="col" key={d} className="p-2 text-right">{d.slice(8)}/12</th>)}<th scope="col" className="p-2 text-right">Total</th></tr></thead>
          <tbody>{CHRISTMAS_PRODUCTS.filter(p => christmasQuantities(active, p.id) > 0).map(p => <tr key={p.id} className="border-b border-border"><th scope="row" className="p-2 font-medium">{shortNames[p.id]}</th>{displayedDays.filter(Boolean).map(d => <td key={d} className="p-2 text-right tabular-nums">{christmasQuantities(active.filter(o => o.pickupDate === d), p.id) || "–"}</td>)}<td className="p-2 text-right font-semibold">{christmasQuantities(active, p.id)}</td></tr>)}</tbody>
        </table></div>
        {!active.length && <p className="mt-3 text-sm text-muted-foreground">Aucune commande confirmée.</p>}
      </section>}
    </>}
  </div>;
}
