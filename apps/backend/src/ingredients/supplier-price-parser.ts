export const PRICE_HOSTS: Record<string, string[]> = {
  Barn: ["the-barn-biomarket.myshopify.com"], Terroirist: ["shop.terroirist.be"],
  Delhaize: ["www.delhaize.be"], Notenschop: ["www.denotenshop.be"], Vds: ["vds-food.com", "www.vds-food.com"],
};
export function productUrl(raw: string, supplier: string): URL {
  const u = new URL(raw);
  if (u.protocol !== "https:" || u.username || u.password || u.port || !PRICE_HOSTS[supplier]?.includes(u.hostname)) throw new Error("Adresse produit non autorisée pour ce fournisseur");
  if (/\/(checkout|cart|login|account|panier)(\/|$)/i.test(u.pathname)) throw new Error("Utilisez la fiche du produit, pas le panier ou la connexion");
  return u;
}
export function extractProductPrice(html: string, sku?: string): { productName: string; packagePrice: number } {
  const products: Record<string, any>[] = [];
  function walk(value: any) {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if ([value["@type"]].flat().includes("Product")) products.push(value);
    if (value["@graph"]) walk(value["@graph"]);
  }
  for (const match of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walk(JSON.parse(match[1])); } catch { /* malformed block */ }
  }
  const candidates = sku ? products.filter(p => p.sku === sku) : products;
  if (candidates.length !== 1) throw new Error("Prix non identifiable : utilisez une fiche produit avec un seul conditionnement");
  const product = candidates[0];
  const allOffers = [product.offers].flat().filter(Boolean);
  const offers = sku && allOffers.length > 1 ? allOffers.filter(o => o.sku === sku) : allOffers;
  if (offers.length !== 1 || offers[0]["@type"] === "AggregateOffer") throw new Error("Plusieurs variantes : sélectionner une fiche avec un prix unique");
  const offer = offers[0];
  if (offer.priceCurrency !== "EUR") throw new Error("Prix EUR non disponible");
  if (offer.availability && !/\/(InStock|LimitedAvailability|OnlineOnly)$/.test(offer.availability)) throw new Error("Produit indisponible : prix conservé");
  const price = typeof offer.price === "number" ? offer.price : Number(String(offer.price).replace(",", "."));
  if (!Number.isFinite(price) || price <= 0) throw new Error("Prix absent ou invalide");
  return { productName: String(product.name || "Produit").slice(0, 300), packagePrice: price };
}
