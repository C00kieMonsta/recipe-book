import { useEffect, useMemo, useState } from "react";
import { CHRISTMAS_PRODUCTS, christmasQuantities, christmasTotal, fmtEur, type ChristmasOrder, type ChristmasOrderInput, type ChristmasOrderStatus } from "@packages/types";
import { api } from "@/lib/api";
import { useTopTitle } from "@/components/admin/AdminLayout";
import { Button, PageHeader, Section } from "@/components/ui";

const labels: Record<ChristmasOrderStatus, string> = { review: "À vérifier", confirmed: "Confirmée", collected: "Retirée", cancelled: "Annulée" };
const colors: Record<ChristmasOrderStatus, string> = { review: "bg-amber-100 text-amber-900", confirmed: "bg-green-100 text-green-800", collected: "bg-blue-100 text-blue-800", cancelled: "bg-gray-100 text-gray-700" };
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
  const [orders, setOrders] = useState<ChristmasOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [date, setDate] = useState("");
  const [draft, setDraft] = useState<ChristmasOrderInput | null>(null);
  const [editing, setEditing] = useState<ChristmasOrder | null>(null);
  const [busy, setBusy] = useState(false);

  async function reload() {
    setLoading(true); setError("");
    try { setOrders(await api.christmasOrders.list()); }
    catch (e) { setError(e instanceof Error ? e.message : "Chargement impossible"); }
    finally { setLoading(false); }
  }
  useEffect(() => { void reload(); }, []);
  const days = useMemo(() => [...new Set(orders.map(o => o.pickupDate))].sort((a, b) => (a || "9999").localeCompare(b || "9999")), [orders]);
  const visible = useMemo(() => orders.filter(o => (!date || o.pickupDate === date) && (!query || [o.clientName, o.email, o.notes].join(" ").toLowerCase().includes(query.toLowerCase()))).sort((a,b) => (a.pickupDate || "9999").localeCompare(b.pickupDate || "9999") || (a.pickupTime || "zz").localeCompare(b.pickupTime || "zz") || a.clientName.localeCompare(b.clientName)), [orders, date, query]);
  const active = visible.filter(o => o.status === "confirmed" || o.status === "collected");
  const review = visible.filter(o => o.status === "review");
  const patch = <K extends keyof ChristmasOrderInput>(key: K, value: ChristmasOrderInput[K]) => setDraft(d => d ? { ...d, [key]: value } : d);
  const open = (order?: ChristmasOrder) => { setEditing(order ?? null); setDraft(order ? inputOf(order) : { ...empty(), orderedAt: new Date().getFullYear() === 2026 ? new Date().toISOString().slice(0,10) : "" }); setError(""); };
  async function save() {
    if (!draft || busy) return;
    setBusy(true); setError("");
    try {
      const saved = editing ? await api.christmasOrders.update(editing.orderId, { order: draft, expectedUpdatedAt: editing.updatedAt }) : await api.christmasOrders.create(draft);
      setOrders(old => [...old.filter(o => o.orderId !== saved.orderId), saved]); setDraft(null); setEditing(null);
    } catch (e) { setError(e instanceof Error ? e.message : "Enregistrement impossible"); }
    finally { setBusy(false); }
  }

  return <div className="mx-auto max-w-wide print-sheet">
    <PageHeader title="Commandes Noël 2026" icon="🎄" meta="Menu de Noël · Retrait à Drogenberg 55A, 3090 Overijse" />
    <div className="no-print mb-4 flex flex-wrap gap-2">
      <Button onClick={() => open()}>+ Nouvelle commande</Button>
      <Button variant="default" onClick={() => void reload()}>Actualiser</Button>
      <Button variant="default" onClick={() => window.print()} disabled={loading || !!draft}>Imprimer l’aperçu</Button>
      <input className="rounded border border-border bg-background px-2 text-sm" placeholder="Chercher un client" value={query} onChange={e => setQuery(e.target.value)} />
      <select className="rounded border border-border bg-background px-2 text-sm" value={date} onChange={e => setDate(e.target.value)}>
        <option value="">Tous les retraits</option>{days.filter(Boolean).map(d => <option key={d} value={d}>{dateLabel(d)}</option>)}
      </select>
    </div>
    {error && <p role="alert" className="no-print mb-3 text-danger">{error}</p>}
    {draft && <section className="no-print mb-6 rounded-lg border border-border p-4">
      <h2 className="mb-3 text-lg font-semibold">{editing ? "Modifier la commande" : "Nouvelle commande"}</h2>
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
          <span className="flex-1">{product.name}</span><span className="w-20 text-right tabular-nums">{fmtEur(product.price)}</span>
          <input type="number" min={0} max={10000} step={1} aria-label={product.name} className="w-20 rounded border border-border bg-background px-2 py-1 text-right" value={draft.lines.find(l => l.productId === product.id)?.quantity ?? ""} onChange={e => { const q = Math.max(0, Math.floor(Number(e.target.value))); patch("lines", [...draft.lines.filter(l => l.productId !== product.id), ...(q ? [{ productId: product.id, quantity: q }] : [])]); }} />
        </label>
      </div>)}
      <div className="mt-4 flex flex-wrap justify-end gap-2"><strong className="mr-auto">Total catalogue TVAC : {fmtEur(christmasTotal(draft))}</strong><Button variant="default" onClick={() => setDraft(null)}>Annuler</Button><Button disabled={busy || !draft.clientName.trim() || (draft.status === "confirmed" && (!draft.pickupDate || !draft.lines.length))} onClick={() => void save()}>Enregistrer</Button></div>
    </section>}
    {loading ? <p>Chargement…</p> : <>
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3">
        <div className="rounded border border-border p-3"><div className="text-sm text-muted-foreground">Commandes confirmées / retirées</div><strong className="text-xl">{active.length}</strong></div>
        <div className="rounded border border-border p-3"><div className="text-sm text-muted-foreground">À vérifier (hors production)</div><strong className="text-xl">{review.length}</strong></div>
        <div className="rounded border border-border p-3"><div className="text-sm text-muted-foreground">Total catalogue TVAC confirmé</div><strong className="text-xl">{fmtEur(active.reduce((s,o) => s + christmasTotal(o),0))}</strong></div>
      </div>
      <Section title="Production · quantités confirmées par produit">
        <table className="table w-full text-sm"><thead><tr><th>Produit</th>{days.filter(d => visible.some(o => o.pickupDate === d && active.includes(o))).map(d => <th key={d} className="text-right">{d ? d.slice(8) + "/12" : "?"}</th>)}<th className="text-right">Total</th></tr></thead>
        <tbody>{CHRISTMAS_PRODUCTS.map(p => <tr key={p.id}><td>{p.name}</td>{days.filter(d => visible.some(o => o.pickupDate === d && active.includes(o))).map(d => <td key={d} className="text-right tabular-nums">{christmasQuantities(active.filter(o => o.pickupDate === d), p.id) || "–"}</td>)}<td className="text-right font-semibold">{christmasQuantities(active, p.id) || "–"}</td></tr>)}</tbody></table>
      </Section>
      <Section title="Aperçu des commandes et retraits">
        {visible.length === 0 && <p className="text-muted-foreground">Aucune commande.</p>}
        {days.map(d => { const group = visible.filter(o => o.pickupDate === d); return group.length ? <div key={d} className="mb-4"><h3 className="mb-1 mt-3 font-semibold capitalize">{dateLabel(d)} · {group.length} commande(s)</h3>
          {group.map(o => <article key={o.orderId} className="print-row border-b border-border py-3"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{o.pickupTime || "Heure à préciser"} · {o.clientName}</strong><span className={"rounded px-2 py-0.5 text-sm " + colors[o.status]}>{labels[o.status]}</span><strong>{fmtEur(christmasTotal(o))}</strong></div>
            <p className="mt-1 text-sm">{o.lines.map(l => l.quantity + " × " + CHRISTMAS_PRODUCTS.find(p => p.id === l.productId)?.name).join(" · ") || "Produits à préciser"}</p>
            {o.notes && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{o.notes}</p>}
            <div className="no-print mt-2 flex flex-wrap items-center gap-3 text-sm text-muted-foreground"><span>{[o.email, o.phone].filter(Boolean).join(" · ")}</span><span>Facture : {o.invoice === "yes" ? "Oui" : o.invoice === "no" ? "Non" : "À préciser"}</span>{o.sourceMessageId && <a className="text-primary hover:underline" href={"https://mail.google.com/mail/u/0/#all/" + o.sourceMessageId} target="_blank" rel="noreferrer">Mail source ↗</a>}<Button size="sm" variant="default" onClick={() => open(o)}>Modifier</Button></div>
          </article>)}
        </div> : null; })}
      </Section>
    </>}
  </div>;
}
