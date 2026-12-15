// Catalogue from the 2026 Christmas order form; all prices include VAT.
export const CHRISTMAS_PRODUCTS = [
  { id: "signature", category: "Apéritif", name: "Plateau Signature (16 pièces)", price: 42 },
  { id: "tradition", category: "Apéritif", name: "Plateau Tradition (20 pièces)", price: 36 },
  { id: "foie-gras-300", category: "Entrées brutes", name: "Foie gras de canard maison 300 g", price: 55 },
  { id: "foie-gras-600", category: "Entrées brutes", name: "Foie gras de canard maison 600 g", price: 110 },
  { id: "saumon-marine", category: "Entrées brutes", name: "Saumon mariné maison 200 g", price: 27 },
  { id: "saumon-fume", category: "Entrées brutes", name: "Saumon fumé artisanal 300 g", price: 22 },
  { id: "croquettes", category: "Entrées brutes", name: "Croquette de crevettes grises maison", price: 4.75 },
  { id: "huitres", category: "Entrées brutes", name: "Huîtres (douzaine)", price: 24 },
  { id: "gambas", category: "Entrées dressées", name: "Gambas rôties au beurre d’ail et citron", price: 18.5 },
  { id: "vitello", category: "Entrées dressées", name: "Vitello tonnato", price: 17.5 },
  { id: "volaille", category: "Plats", name: "Roulade de volaille fermière aux pistaches et citron", price: 29 },
  { id: "biche", category: "Plats", name: "Filet de biche rôti, sauce aux mûres et vin rouge", price: 34 },
  { id: "bar", category: "Plats", name: "Filet de bar rôti, sauce beurre champagne et citron", price: 31 },
  { id: "vegetarien", category: "Plats", name: "Option végétarienne (céleri-rave en croûte de sel)", price: 25 },
  { id: "buffet-froid", category: "Plats", name: "Buffet froid", price: 55 },
] as const;
export type ChristmasProductId = typeof CHRISTMAS_PRODUCTS[number]["id"];
/** Portions of a recipe needed for one unit of a catalogue product (e.g. four zakouskis per tray). */
export interface ChristmasRecipeComponent {
  recipeId: string;
  portionsPerUnit: number;
}
export type ChristmasRecipeMapping = Partial<Record<ChristmasProductId, ChristmasRecipeComponent[]>>;
export type ChristmasOrderStatus = "review" | "confirmed" | "collected" | "cancelled";
export interface ChristmasOrderInput {
  clientName: string;
  orderedAt: string;
  pickupDate: string;
  pickupTime: string;
  email: string;
  phone: string;
  invoice: "yes" | "no" | "unknown";
  billingDetails: string;
  notes: string;
  status: ChristmasOrderStatus;
  lines: { productId: ChristmasProductId; quantity: number }[];
  sourceKey?: string;
  sourceMessageId?: string;
}
export interface ChristmasOrder extends ChristmasOrderInput {
  orderId: string;
  updatedAt: string;
  createdAt: string;
}
export function christmasTotal(order: Pick<ChristmasOrderInput, "lines">) {
  return Math.round(order.lines.reduce((sum, line) => sum + (CHRISTMAS_PRODUCTS.find(p => p.id === line.productId)?.price ?? 0) * line.quantity, 0) * 100) / 100;
}
export function christmasQuantities(orders: readonly ChristmasOrder[], productId: ChristmasProductId) {
  return orders.reduce((sum, order) => sum + (order.status === "confirmed" || order.status === "collected" ? order.lines.filter(l => l.productId === productId).reduce((n, l) => n + l.quantity, 0) : 0), 0);
}
