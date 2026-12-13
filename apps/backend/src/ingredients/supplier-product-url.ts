export const PRICE_HOSTS: Record<string, string[]> = {
  Barn: ["the-barn-biomarket.myshopify.com"],
  Terroirist: ["shop.terroirist.be"],
  Delhaize: ["www.delhaize.be"],
  Notenschop: ["www.denotenshop.be"],
  Vds: ["vds-food.com", "www.vds-food.com"],
};
export function productUrl(raw: string, supplier: string): URL {
  const u = new URL(raw);
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.port ||
    !PRICE_HOSTS[supplier]?.includes(u.hostname)
  )
    throw new Error("Adresse produit non autorisée pour ce fournisseur");
  if (/\/(checkout|cart|login|account|panier)(\/|$)/i.test(u.pathname))
    throw new Error(
      "Utilisez la fiche du produit, pas le panier ou la connexion",
    );
  return u;
}
