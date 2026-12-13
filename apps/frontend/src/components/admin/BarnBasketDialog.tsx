import { useEffect, useRef, useState } from "react";
import {
  BARN_ORIGIN,
  fmtEur,
  type BarnBasketPreview,
  type BarnProduct,
  type GroceryListItem,
  type SupplierPriceLink,
  type SupplierPriceLinkInput,
  type BarnSearchResult,
} from "@packages/types";
import { api } from "@/lib/api";
import { Button } from "@/components/ui";
import Dialog from "@/components/ui/Dialog";

export default function BarnBasketDialog({
  items,
  onClose,
}: {
  items: GroceryListItem[];
  onClose: () => void;
}) {
  const [preview, setPreview] = useState<BarnBasketPreview | null>(null);
  const [links, setLinks] = useState<SupplierPriceLink[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<SupplierPriceLinkInput | null>(null);
  const [product, setProduct] = useState<BarnProduct | null>(null);
  const [discovery, setDiscovery] = useState<BarnSearchResult | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [opened, setOpened] = useState(false);
  const generation = useRef(0);
  const barnItems = items.filter(
    (i) => i.supplier === "Barn" && !i.checked && i.totalQty > (i.haveQty ?? 0),
  );

  useEffect(() => {
    let active = true;
    generation.current++;
    setPreview(null);
    setOpened(false);
    setBusy(true);
    setError("");
    setDraft(null);
    setProduct(null);
    setDiscovery(null);
    Promise.all([api.barnBasket.preview(items), api.supplierPrices.list()])
      .then(([p, l]) => {
        if (active) {
          setPreview(p);
          setLinks(l);
        }
      })
      .catch((e) => {
        if (active)
          setError(e instanceof Error ? e.message : "Préparation impossible.");
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
      generation.current++;
    };
  }, [items]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Préparation impossible.");
    } finally {
      setBusy(false);
    }
  }
  function edit(item: GroceryListItem) {
    const link = links.find(
      (l) => l.supplier === "Barn" && l.ingredientId === item.ingredientId,
    );
    setProduct(null);
    setDiscovery(null);
    setSearchTerm(item.name);
    setDraft(
      link
        ? {
            ingredientId: link.ingredientId,
            supplier: "Barn",
            url: link.url,
            productSku: link.productSku,
            shopifyVariantId: link.shopifyVariantId,
            quantity: link.quantity,
            unit: link.unit,
            vatRate: link.vatRate,
            taxIncluded: link.taxIncluded,
          }
        : {
            ingredientId: item.ingredientId,
            supplier: "Barn",
            url: "",
            quantity: 0,
            unit: ["g", "kg"].includes(item.unit)
              ? "€/kg"
              : ["ml", "cl", "l"].includes(item.unit)
                ? "€/l"
                : item.unit === "botte"
                  ? "€/botte"
                  : "€/pièce",
            vatRate: 6,
            taxIncluded: true,
          },
    );
  }
  const number = (v: number) => Number(v.toFixed(4)).toLocaleString("fr-BE");

  return (
    <Dialog
      open
      onClose={onClose}
      title="Préparer le panier · The Barn"
      size="lg"
    >
      <p className="mb-3 text-muted-foreground">
        Les quantités en stock et les lignes cochées sont déduites. Choisissez
        une fois le produit exact et son conditionnement : la liaison sera
        réutilisée.
      </p>
      <p className="mb-3 text-muted-foreground">
        Pilote Barn uniquement. Les autres fournisseurs restent dans votre liste
        de courses. Les poids « ± » sont indicatifs.
      </p>
      {error && (
        <p role="alert" className="mb-3 text-danger">
          {error}
        </p>
      )}
      {busy && <p role="status">Vérification du catalogue…</p>}
      {!barnItems.length && <p>Aucun article Barn à acheter.</p>}
      <div className="space-y-2">
        {barnItems.map((item, index) => {
          const issue = preview?.issues.find(
            (i) => i.ingredientId === item.ingredientId,
          );
          return (
            <div
              key={`${item.ingredientId}:${item.unit}:${index}`}
              className="rounded border border-border p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <strong>{item.name}</strong>
                <Button
                  size="sm"
                  variant="default"
                  disabled={busy}
                  onClick={() => edit(item)}
                >
                  Choisir le produit
                </Button>
              </div>
              <p>
                À acheter :{" "}
                {number(Math.max(0, item.totalQty - (item.haveQty ?? 0)))}{" "}
                {item.unit}
              </p>
              {issue && <p className="text-danger">{issue.message}</p>}
            </div>
          );
        })}
      </div>
      {draft && (
        <form
          className="my-4 space-y-3 rounded border border-border p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (
              !product ||
              !product.variants.some(
                (v) => v.id === draft.shopifyVariantId && v.available,
              )
            )
              return;
            const version = generation.current;
            void run(async () => {
              const saved = await api.supplierPrices.save({
                ...draft,
                url: product.url,
                productSku: product.variants.find(
                  (v) => v.id === draft.shopifyVariantId,
                )?.sku,
              });
              if (version !== generation.current) return;
              setLinks((ls) => [
                ...ls.filter((l) => l.linkId !== saved.linkId),
                saved,
              ]);
              setDraft(null);
              setPreview(null);
              setOpened(false);
              const p = await api.barnBasket.preview(items);
              if (version === generation.current) setPreview(p);
            });
          }}
        >
          <h3 className="font-semibold">
            {items.find((i) => i.ingredientId === draft.ingredientId)?.name}
          </h3>
          <label className="block">
            Rechercher un produit
            <input
              type="search"
              className="mt-1 block w-full rounded border p-2"
              value={searchTerm}
              disabled={busy}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setDiscovery(null);
              }}
            />
            <span className="text-muted-foreground">
              Pour « fruits de saison », indiquez par exemple « pommes ».
            </span>
          </label>
          <Button
            type="button"
            variant="default"
            disabled={busy || searchTerm.trim().length < 2}
            onClick={() =>
              void run(async () =>
                setDiscovery(await api.barnBasket.search(searchTerm)),
              )
            }
          >
            Proposer des produits
          </Button>
          {discovery && (
            <div className="space-y-2">
              {discovery.message && <p role="status">{discovery.message}</p>}
              {discovery.candidates.map((candidate) => (
                <div key={candidate.url} className="rounded border p-2">
                  <p>{candidate.name}</p>
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const p = await api.barnBasket.product(candidate.url);
                        setProduct(p);
                        setDraft({
                          ...draft,
                          url: p.url,
                          shopifyVariantId:
                            p.variants.length === 1
                              ? p.variants[0].id
                              : undefined,
                        });
                      })
                    }
                  >
                    Choisir ce produit
                  </Button>
                </div>
              ))}
            </div>
          )}
          <a
            className="text-primary hover:underline"
            href={`${BARN_ORIGIN}/search?q=${encodeURIComponent(searchTerm)}`}
            target="_blank"
            rel="noreferrer"
          >
            Chercher chez The Barn ↗
          </a>
          <label className="block">
            Lien du produit
            <input
              required
              type="url"
              className="mt-1 block w-full rounded border p-2"
              value={draft.url}
              onChange={(e) => {
                setDraft({
                  ...draft,
                  url: e.target.value,
                  shopifyVariantId: undefined,
                  quantity: 0,
                });
                setProduct(null);
              }}
            />
          </label>
          <Button
            type="button"
            variant="default"
            disabled={busy || !draft.url}
            onClick={() =>
              void run(async () => {
                const p = await api.barnBasket.product(draft.url);
                setProduct(p);
                setDraft({
                  ...draft,
                  url: p.url,
                  shopifyVariantId:
                    p.variants.length === 1 ? p.variants[0].id : undefined,
                });
              })
            }
          >
            Lire les formats disponibles
          </Button>
          {product && (
            <>
              <p className="font-semibold">{product.title}</p>
              <label className="block">
                Format
                <select
                  required
                  className="mt-1 block w-full rounded border p-2"
                  value={draft.shopifyVariantId ?? ""}
                  onChange={(e) =>
                    setDraft({ ...draft, shopifyVariantId: e.target.value })
                  }
                >
                  <option value="">Choisir un format</option>
                  {product.variants.map((v) => (
                    <option key={v.id} value={v.id} disabled={!v.available}>
                      {v.title} · {fmtEur(v.priceCents / 100)}
                      {!v.available ? " · indisponible" : ""}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <label className="block">
            Contenu d’un paquet en {draft.unit.replace("€/", "")}
            <input
              required
              type="number"
              min="0.0001"
              max="100000"
              step="any"
              className="mt-1 block w-full rounded border p-2"
              value={draft.quantity}
              onChange={(e) =>
                setDraft({ ...draft, quantity: Number(e.target.value) })
              }
            />
            <span className="text-muted-foreground">
              Ex. 500 g = 0,5 kg ; un chou-fleur = 1 pièce. Vérifiez le poids
              indiqué sur le produit.
            </span>
          </label>
          <div className="flex gap-2">
            <Button
              type="submit"
              disabled={
                busy ||
                !product ||
                !product.variants.some(
                  (v) => v.id === draft.shopifyVariantId && v.available,
                )
              }
            >
              Enregistrer le choix
            </Button>
            <Button
              type="button"
              variant="default"
              disabled={busy}
              onClick={() => setDraft(null)}
            >
              Annuler
            </Button>
          </div>
        </form>
      )}
      {preview && (
        <div className="mt-4 space-y-3">
          {preview.lines.map((line) => (
            <div
              key={line.variantId}
              className="rounded border border-border p-3"
            >
              <strong>{line.name}</strong>
              <p>
                {line.ingredients.join(", ")} · besoin : {number(line.required)}{" "}
                {line.unit}
              </p>
              <p>
                {line.packs} × {number(line.packSize)} {line.unit} · surplus :{" "}
                {number(line.surplus)} {line.unit}
              </p>
              <p>{fmtEur((line.priceCents * line.packs) / 100)}</p>
            </div>
          ))}
          {preview.lines.length > 0 && (
            <p className="font-semibold">
              Sous-total catalogue : {fmtEur(preview.totalCents / 100)} ·
              livraison et frais à vérifier chez Barn
            </p>
          )}
          {preview.issues.length > 0 && (
            <p role="status">
              Résolvez les choix signalés avant d’ouvrir le panier.
            </p>
          )}
          {preview.issues
            .filter((issue) => !issue.ingredientId)
            .map((issue, index) => (
              <p role="alert" key={index} className="text-danger">
                {issue.message}
              </p>
            ))}
          <p className="text-muted-foreground">
            Relevé {new Date(preview.checkedAt).toLocaleString("fr-BE")}. Le
            prix, les stocks et les créneaux seront confirmés sur le site Barn.
            L’ouverture du lien préremplit le panier ; vérifiez aussi son
            contenu existant avant de commander.
          </p>
          {preview.cartUrl && !busy && !draft && !opened && (
            <Button
              as="a"
              href={preview.cartUrl}
              target="_blank"
              rel="noreferrer"
              onClick={() => setOpened(true)}
            >
              Ouvrir le panier Barn à vérifier ↗
            </Button>
          )}
          {opened && (
            <p role="status">
              Panier ouvert. Terminez votre commande chez Barn. La liste n’est
              pas marquée comme achetée.
            </p>
          )}
        </div>
      )}
      <div className="my-4 flex gap-2">
        <Button
          variant="default"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              setPreview(null);
              setOpened(false);
              setPreview(await api.barnBasket.preview(items));
            })
          }
        >
          Revérifier le catalogue
        </Button>
        <Button variant="default" onClick={onClose}>
          Fermer
        </Button>
      </div>
    </Dialog>
  );
}
