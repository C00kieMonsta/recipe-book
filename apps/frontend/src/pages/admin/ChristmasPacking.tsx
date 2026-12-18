import { CHRISTMAS_PRODUCTS, type ChristmasOrder, type ChristmasProductId } from "@packages/types";

interface Preparation {
  key: string;
  name: string;
  products: readonly ChristmasProductId[];
  container: "boîte" | "pot" | "lot";
  unit: "personne" | "unité";
}

const components: ReadonlyArray<readonly [string, string, Preparation["container"], ...ChristmasProductId[]]> = [
  ["beurre-gambas", "Beurre d’ail et citron · Gambas", "pot", "gambas"],
  ["brunoise-gambas", "Brunoise de légumes · Gambas", "boîte", "gambas"],
  ["tonnato", "Sauce tonnato", "pot", "vitello", "buffet-froid"],
  ["jus-volaille", "Jus miso-grenade · Volaille", "pot", "volaille"],
  ["sauce-biche", "Sauce aux mûres et vin rouge · Biche", "pot", "biche"],
  ["sauce-bar", "Sauce beurre champagne et citron · Bar rôti", "pot", "bar"],
  ["presse", "Pressé de pommes de terre", "boîte", "volaille", "biche", "bar"],
  ["mousse-celeri", "Mousseline de céleri-rave · Volaille", "boîte", "volaille"],
  ["mousse-panais", "Mousseline de panais · Biche et bar", "boîte", "biche", "bar"],
  ["carottes", "Carottes confites · Volaille, biche et bar", "boîte", "volaille", "biche", "bar"],
  ["chicons", "Chicons braisés · Volaille et biche", "boîte", "volaille", "biche"],
  ["pommes", "Pommes aux airelles · Biche", "boîte", "biche"],
  ["fenouil", "Fenouil rôti · Bar", "boîte", "bar"],
  ["buffet-saumon", "Saumon fumé · Buffet froid", "boîte", "buffet-froid"],
  ["buffet-gambas", "Gambas · Buffet froid", "boîte", "buffet-froid"],
  ["buffet-mayonnaise", "Mayonnaise à l’ail · Buffet froid", "pot", "buffet-froid"],
  ["buffet-vitello", "Vitello · Buffet froid", "boîte", "buffet-froid"],
  ["buffet-magret", "Magret et salade · Buffet froid", "boîte", "buffet-froid"],
  ["buffet-vinaigrette", "Vinaigrette balsamique aux agrumes · Buffet froid", "pot", "buffet-froid"],
  ["buffet-carottes", "Carottes · Buffet froid", "boîte", "buffet-froid"],
  ["buffet-tahini", "Crème de tahini au citron · Buffet froid", "pot", "buffet-froid"],
  ["buffet-grenailles", "Grenailles · Buffet froid", "boîte", "buffet-froid"],
  ["buffet-moutarde", "Crème moutardée · Buffet froid", "pot", "buffet-froid"],
  ["buffet-brioche", "Pain brioché · Buffet froid", "lot", "buffet-froid"],
];

const preparations: Preparation[] = [
  ...CHRISTMAS_PRODUCTS.filter((product) => product.id !== "buffet-froid").map((product): Preparation => {
    const portions = product.category === "Plats" || product.category === "Entrées dressées";
    return {
      key: product.id,
      name: product.name.split(",")[0],
      products: [product.id],
      container: portions ? "boîte" : "lot",
      unit: portions ? "personne" : "unité",
    };
  }),
  ...components.map(([key, name, container, ...products]): Preparation => ({
    key, name, products, container, unit: "personne",
  })),
];

const pickupDate = new Intl.DateTimeFormat("fr-BE", { day: "numeric", month: "short", timeZone: "UTC" });
const quantityLabel = (quantity: number, unit: string) => `${quantity} ${unit}${quantity === 1 ? "" : "s"}`;

export default function ChristmasPacking({ orders, orderNumbers, dayLabel, onOpenOrder }: {
  orders: readonly ChristmasOrder[];
  orderNumbers: ReadonlyMap<string, string>;
  dayLabel?: string;
  onOpenOrder: (order: ChristmasOrder) => void;
}) {
  const pending = orders.filter((order) => order.status === "confirmed");
  const rows = preparations.flatMap((preparation) => {
    const sizes = new Map<number, ChristmasOrder[]>();
    let totalPortions = 0;
    let totalPackages = 0;
    for (const order of pending) {
      const quantity = order.lines.reduce((sum, line) => sum + (preparation.products.includes(line.productId) ? line.quantity : 0), 0);
      if (!quantity) continue;
      const group = sizes.get(quantity) ?? [];
      group.push(order);
      sizes.set(quantity, group);
      totalPortions += quantity;
      totalPackages++;
    }
    if (!totalPackages) return [];
    return [{ ...preparation, sizes: [...sizes].sort(([a], [b]) => a - b), totalPortions, totalPackages }];
  });

  return (
    <section aria-label="Conditionnement Noël">
      <h2 className="mb-1 text-lg font-semibold">Conditionnement</h2>
      {dayLabel && <p className="mb-1 hidden capitalize print:block">{dayLabel}</p>}
      <p className="mb-3 text-sm text-muted-foreground">Une boîte, un pot ou un lot par préparation et par commande confirmée à retirer. Ouvrir un format pour voir les commandes et consulter leurs notes.</p>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">Aucune commande confirmée à conditionner.</p> : (
        <div className="christmas-scroll overflow-x-auto">
          <table className="christmas-table w-full min-w-[420px] text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-muted">
                <th scope="col" className="p-2">À conditionner</th>
                <th scope="col" className="p-2">Formats</th>
                <th scope="col" className="p-2">Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ key, name, sizes, totalPortions, totalPackages, unit, container }) => (
                <tr key={key} className="border-b border-border align-top">
                  <th scope="row" className="p-2 font-medium">{name}</th>
                  <td className="space-y-1 p-2">
                    {sizes.map(([size, group]) => (
                      <details key={size}>
                        <summary className="cursor-pointer tabular-nums">
                          <span>{quantityLabel(group.length, container)} de {quantityLabel(size, unit)}</span>
                          <span className="ml-2 text-muted-foreground">· {group.map((order) => `n° ${orderNumbers.get(order.orderId)}`).join(", ")}</span>
                        </summary>
                        <ul className="ml-4 mt-1 space-y-0.5 text-muted-foreground">
                          {group.map((order) => (
                            <li key={order.orderId}>
                              <span className="mr-1 tabular-nums">n° {orderNumbers.get(order.orderId)}</span>
                              <button type="button" className="no-print text-left text-primary hover:underline" onClick={() => onOpenOrder(order)}>{order.clientName}</button>
                              <span className="hidden print:inline">{order.clientName}</span>
                              {order.pickupDate ? ` · ${pickupDate.format(new Date(order.pickupDate + "T12:00:00Z"))}` : ""}{order.pickupTime ? ` · ${order.pickupTime}` : ""}
                            </li>
                          ))}
                        </ul>
                      </details>
                    ))}
                  </td>
                  <td className="p-2 tabular-nums">
                    <strong>{quantityLabel(totalPackages, container)}</strong>
                    <span className="block text-muted-foreground">{quantityLabel(totalPortions, unit === "personne" ? "portion" : unit)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
