import { CHRISTMAS_PRODUCTS, christmasQuantities, christmasTotal, fmtEur, type ChristmasOrder } from "@packages/types";

export default function ChristmasRevenue({ orders }: { orders: ChristmasOrder[] }) {
  const confirmed = orders.filter(o => o.status === "confirmed" || o.status === "collected");
  const review = orders.filter(o => o.status === "review");
  const sum = (items: ChristmasOrder[]) => items.reduce((total, o) => total + Math.round(christmasTotal(o) * 100), 0) / 100;
  const days = [...new Set([...confirmed, ...review].map(o => o.pickupDate))].sort((a, b) => (a || "9999").localeCompare(b || "9999"));
  return <section aria-label="Chiffre d’affaires Noël">
    <h2 className="mb-3 text-lg font-semibold">Chiffre d’affaires Noël · TVAC</h2>
    <div className="mb-4 grid gap-3 sm:grid-cols-2">
      <div className="rounded border border-border p-4"><p className="text-sm text-muted-foreground">Commandes confirmées et retirées · {confirmed.length}</p><p className="text-2xl font-semibold tabular-nums">{fmtEur(sum(confirmed))}</p></div>
      <div className="rounded border border-border p-4"><p className="text-sm text-muted-foreground">À vérifier · {review.length} commandes · hors CA confirmé</p><p className="text-2xl font-semibold tabular-nums">{fmtEur(sum(review))}</p></div>
    </div>
    <p className="mb-4 text-sm text-muted-foreground">Montants au tarif du menu, selon les filtres sélectionnés. Commandes annulées exclues. Ces montants ne prouvent pas un encaissement et ne comprennent pas les suppléments ou remises saisis en notes.</p>
    <h3 className="mb-2 font-semibold">Par jour de retrait</h3>
    <div className="christmas-scroll mb-6 overflow-x-auto"><table className="w-full text-left text-sm">
      <thead><tr className="border-b border-border bg-muted"><th scope="col" className="p-2">Jour</th><th scope="col" className="p-2 text-right">Commandes confirmées / retirées</th><th scope="col" className="p-2 text-right">CA confirmé TVAC</th><th scope="col" className="p-2 text-right">À vérifier TVAC</th></tr></thead>
      <tbody>{days.map(day => {
        const activeDay = confirmed.filter(o => o.pickupDate === day);
        return <tr key={day} className="border-b border-border"><th scope="row" className="p-2 font-medium">{day ? new Intl.DateTimeFormat("fr-BE", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(day + "T12:00:00Z")) : "Date à préciser"}</th><td className="p-2 text-right tabular-nums">{activeDay.length}</td><td className="p-2 text-right tabular-nums">{fmtEur(sum(activeDay))}</td><td className="p-2 text-right tabular-nums">{fmtEur(sum(review.filter(o => o.pickupDate === day)))}</td></tr>;
      })}</tbody>
      <tfoot><tr className="border-t-2 border-border font-semibold"><th scope="row" className="p-2">Total</th><td className="p-2 text-right">{confirmed.length}</td><td className="p-2 text-right">{fmtEur(sum(confirmed))}</td><td className="p-2 text-right">{fmtEur(sum(review))}</td></tr></tfoot>
    </table></div>
    <h3 className="mb-2 font-semibold">Par produit · commandes confirmées et retirées</h3>
    <div className="christmas-scroll overflow-x-auto"><table className="w-full text-left text-sm">
      <thead><tr className="border-b border-border bg-muted"><th scope="col" className="p-2">Produit</th><th scope="col" className="p-2 text-right">Quantité</th><th scope="col" className="p-2 text-right">CA TVAC</th></tr></thead>
      <tbody>{CHRISTMAS_PRODUCTS.map(p => ({ ...p, quantity: christmasQuantities(confirmed, p.id) })).filter(p => p.quantity > 0).map(p => <tr key={p.id} className="border-b border-border"><th scope="row" className="p-2 font-medium">{p.name}</th><td className="p-2 text-right tabular-nums">{p.quantity}</td><td className="p-2 text-right tabular-nums">{fmtEur(p.quantity * p.price)}</td></tr>)}</tbody>
    </table></div>
    {!confirmed.length && <p className="mt-3 text-sm text-muted-foreground">Aucune commande confirmée.</p>}
  </section>;
}
