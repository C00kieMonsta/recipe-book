import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import * as XLSX from "xlsx";
import {
  fmtEur,
  invoicePriceName,
  invoicePriceSupplier,
  parseOdooIngredientExport,
  type Ingredient,
  type InvoicePriceImportLine,
  type InvoicePricePreview,
  type InvoicePriceSource,
} from "@packages/types";
import { useAuth } from "@/contexts/AuthContext";
import { api } from "@/lib/api";
import { Button, PageHeader } from "@/components/ui";
import { useTopTitle } from "@/components/admin/AdminLayout";

export default function InvoicePrices() {
  useTopTitle("Prix des factures");
  const { canAccessAccounting } = useAuth();
  const [data, setData] = useState<InvoicePricePreview | null>(null);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [drafts, setDrafts] = useState<
    Record<string, { ingredientId: string; quantity: string }>
  >({});
  const [importLines, setImportLines] = useState<
    InvoicePriceImportLine[] | null
  >(null);
  const [supplier, setSupplier] = useState("");
  const [query, setQuery] = useState("");
  const [history, setHistory] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  async function load() {
    const [preview, items] = await Promise.all([
      api.invoicePrices.list(),
      api.ingredients.list(),
    ]);
    setData(preview);
    setIngredients(items);
  }
  useEffect(() => {
    if (!canAccessAccounting) return;
    load().catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [canAccessAccounting]);
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  function draft(s: InvoicePriceSource) {
    const ingredientId =
      drafts[s.sourceId]?.ingredientId ??
      (s.matches.length === 1 ? s.matches[0] : "");
    const i = ingredients.find((i) => i.ingredientId === ingredientId);
    const quantity =
      drafts[s.sourceId]?.quantity ??
      (i && s.normalized?.unit === i.unit ? String(s.normalized.quantity) : "");
    return { ingredientId, quantity };
  }
  const suppliers = [
    ...new Set([
      ...(data?.sources ?? []).map((s) => s.supplier),
      ...(data?.missingLines ?? []).map((s) => s.supplier),
    ]),
  ].sort((a, b) => a.localeCompare(b, "fr"));
  const sources = useMemo(() => {
    const latest = new Map<string, string>();
    return (data?.sources ?? []).filter((s) => {
      const key =
        invoicePriceSupplier(s.supplier) + ":" + invoicePriceName(s.line.label);
      if (!latest.has(key)) latest.set(key, s.date);
      return (
        (history || latest.get(key) === s.date) &&
        (!supplier || s.supplier === supplier) &&
        s.line.label.toLowerCase().includes(query.toLowerCase())
      );
    });
  }, [data, supplier, query, history]);
  if (!canAccessAccounting) return <Navigate to="/ingredients/prix" replace />;
  return (
    <div className="mx-auto max-w-wide">
      <PageHeader title="Prix depuis les factures" icon="🧾" />
      <div className="mb-4 flex flex-wrap gap-2">
        <Button as={Link} to="/ingredients/prix" variant="default">
          Retour aux prix
        </Button>
        <Button as={Link} to="/comptes/depot" variant="default">
          Ajouter des factures PDF
        </Button>
        <Button disabled={busy} onClick={() => file.current?.click()}>
          Importer les lignes Odoo
        </Button>
        <Button
          disabled={busy}
          variant="default"
          onClick={() => void run(load)}
        >
          Actualiser
        </Button>
        <Button
          disabled={busy || !data?.missingLines.some((s) => s.hasPdf)}
          variant="default"
          onClick={() =>
            void run(async () => {
              const invoices =
                data?.missingLines.filter(
                  (s) => s.hasPdf && (!supplier || s.supplier === supplier),
                ) ?? [];
              let count = 0;
              const failures: string[] = [];
              for (const [index, invoice] of invoices.entries()) {
                setMessage(
                  `Lecture ${index + 1}/${invoices.length} : ${invoice.supplier} · ${invoice.number}`,
                );
                try {
                  setData(await api.invoicePrices.read(invoice.entryId));
                  count++;
                } catch (e) {
                  failures.push(
                    `${invoice.number} : ${e instanceof Error ? e.message : String(e)}`,
                  );
                }
              }
              setMessage(
                `${count} PDF lus. Les prix proposés restent à confirmer.`,
              );
              if (failures.length) setError(failures.join(" · "));
            })
          }
        >
          Lire les PDF disponibles
        </Button>
        <input
          ref={file}
          type="file"
          accept=".csv,.xlsx,.xls"
          className="hidden"
          aria-label="Export détaillé Odoo"
          onChange={(e) => {
            const selected = e.target.files?.[0];
            e.target.value = "";
            if (!selected) return;
            void run(async () => {
              if (selected.size > 20 * 1024 * 1024)
                throw new Error("Fichier trop volumineux (20 Mo maximum).");
              const book = XLSX.read(await selected.arrayBuffer(), {
                type: "array",
                raw: true,
              });
              const rows = XLSX.utils.sheet_to_json<unknown[]>(
                book.Sheets[book.SheetNames[0]],
                { header: 1, defval: "", raw: false },
              );
              setImportLines(parseOdooIngredientExport(rows));
            });
          }}
        />
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        Prix HTVA après remise, calculé sur la quantité totale achetée. Vérifiez
        le produit et le conditionnement avant d’appliquer. La facture d’origine
        est conservée.
      </p>
      {error && (
        <p role="alert" className="mb-4 text-danger">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="mb-4">
          {message}
        </p>
      )}
      {importLines && (
        <div className="mb-4 rounded border p-4">
          <p>
            {importLines.length} lignes prêtes à importer. Aucun prix ne sera
            modifié à cette étape.
          </p>
          <div className="my-2 max-h-60 overflow-auto">
            <table className="table w-full text-sm">
              <thead>
                <tr>
                  <th>Facture</th>
                  <th>Produit</th>
                  <th>Quantité</th>
                  <th>HTVA ligne</th>
                </tr>
              </thead>
              <tbody>
                {importLines.map((l, n) => (
                  <tr key={n}>
                    <td>
                      {l.supplier} · {l.number} · {l.date}
                    </td>
                    <td>{l.label}</td>
                    <td>
                      {l.quantity} {l.unit}
                    </td>
                    <td>{fmtEur(l.htva)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                setData(await api.invoicePrices.import({ lines: importLines }));
                setImportLines(null);
                setMessage(
                  "Lignes importées. Vérifiez les correspondances avant d’appliquer les prix.",
                );
              })
            }
          >
            Confirmer l’import des lignes
          </Button>
          <Button
            variant="default"
            disabled={busy}
            onClick={() => setImportLines(null)}
          >
            Annuler
          </Button>
        </div>
      )}
      <details className="mb-4 rounded border p-3">
        <summary>Colonnes à exporter dans Odoo</summary>
        <p className="mt-2 text-sm">
          Exportez les factures fournisseurs comptabilisées avec : Numéro,
          Fournisseur (ou Partenaire), Date de facturation, Type (Facture
          fournisseur), Statut, Devise (EUR), Lignes de facture/Libellé, Lignes
          de facture/Quantité, Lignes de facture/Unité de mesure et Lignes de
          facture/Sous-total. Les avoirs et brouillons sont exclus.
        </p>
      </details>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <select
          aria-label="Fournisseur"
          disabled={busy}
          value={supplier}
          onChange={(e) => setSupplier(e.target.value)}
          className="rounded border p-2"
        >
          <option value="">Tous les fournisseurs</option>
          {suppliers.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <input
          aria-label="Chercher un produit"
          placeholder="Chercher un produit"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="rounded border p-2"
        />
        <label className="flex gap-2">
          <input
            type="checkbox"
            checked={history}
            onChange={(e) => setHistory(e.target.checked)}
          />
          Afficher aussi les anciennes factures
        </label>
      </div>
      {data && !sources.length && (
        <p className="mb-4 rounded border p-4">
          Aucune ligne détaillée disponible pour cette sélection. Relisez un PDF
          ci-dessous ou importez les lignes Odoo.
        </p>
      )}
      {!data && !error && <p>Chargement des factures…</p>}
      {!!sources.length && (
        <div className="overflow-x-auto">
          <table className="table w-full text-sm">
            <thead>
              <tr>
                <th>Produit facturé</th>
                <th>Ingrédient</th>
                <th>Quantité totale</th>
                <th>Prix HTVA</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {sources.map((s) => {
                const d = draft(s);
                const i = ingredients.find(
                  (i) => i.ingredientId === d.ingredientId,
                );
                const qty = Number(d.quantity.replace(",", "."));
                const price = qty > 0 ? s.line.htva! / qty : null;
                const choices = ingredients
                  .filter(
                    (i) =>
                      invoicePriceSupplier(i.supplier ?? "") ===
                      invoicePriceSupplier(s.supplier),
                  )
                  .sort((a, b) => a.name.localeCompare(b.name, "fr"));
                return (
                  <tr key={s.sourceId}>
                    <td>
                      <strong>{s.line.label}</strong>
                      <div>
                        {s.supplier} · {s.date}
                      </div>
                      <div>
                        {s.entryId ? (
                          <Link
                            className="text-primary"
                            to={`/comptes/journal?book=achats&ym=${s.date.slice(0, 7)}&entry=${encodeURIComponent(s.entryId)}`}
                          >
                            {s.number}
                          </Link>
                        ) : (
                          s.number
                        )}
                      </div>
                      <div>
                        {s.line.quantity ?? "?"}{" "}
                        {s.line.unit ?? "unité inconnue"} ·{" "}
                        {fmtEur(s.line.htva!)} HTVA la ligne
                      </div>
                    </td>
                    <td>
                      <select
                        disabled={busy}
                        aria-label={`Ingrédient pour ${s.line.label}`}
                        className="max-w-64 rounded border p-2"
                        value={d.ingredientId}
                        onChange={(e) => {
                          const selected = ingredients.find(
                            (i) => i.ingredientId === e.target.value,
                          );
                          setDrafts((old) => ({
                            ...old,
                            [s.sourceId]: {
                              ingredientId: e.target.value,
                              quantity:
                                s.normalized?.unit === selected?.unit
                                  ? String(s.normalized!.quantity)
                                  : "",
                            },
                          }));
                        }}
                      >
                        <option value="">Choisir un ingrédient</option>
                        {choices.map((i) => (
                          <option key={i.ingredientId} value={i.ingredientId}>
                            {i.name}
                          </option>
                        ))}
                      </select>
                      {s.matches.length !== 1 && (
                        <div className="text-muted-foreground">
                          Correspondance à confirmer
                        </div>
                      )}
                      {!choices.length && (
                        <div>Aucun ingrédient de ce fournisseur.</div>
                      )}
                    </td>
                    <td>
                      <input
                        aria-label={`Quantité totale pour ${s.line.label}`}
                        type="number"
                        min="0.000001"
                        step="any"
                        disabled={busy || !i}
                        value={d.quantity}
                        className="w-28 rounded border p-2"
                        onChange={(e) =>
                          setDrafts((old) => ({
                            ...old,
                            [s.sourceId]: { ...d, quantity: e.target.value },
                          }))
                        }
                      />
                      <div>
                        {i?.unit.replace("€/", "") ?? "Choisissez l’ingrédient"}
                      </div>
                      {!s.normalized && (
                        <div className="text-muted-foreground">
                          Colis : confirmer le contenu total
                        </div>
                      )}
                    </td>
                    <td>
                      {i && price !== null && Number.isFinite(price) ? (
                        <>
                          <strong>
                            {fmtEur(price)} {i.unit}
                          </strong>
                          <div>Actuel : {fmtEur(i.price)}</div>
                        </>
                      ) : (
                        "Quantité à confirmer"
                      )}
                    </td>
                    <td>
                      {s.applied && (
                        <div>Appliqué : {fmtEur(s.applied.price)}</div>
                      )}
                      <Button
                        size="sm"
                        disabled={
                          busy ||
                          !i ||
                          !price ||
                          !Number.isFinite(price) ||
                          !!s.applied
                        }
                        onClick={() =>
                          void run(async () => {
                            if (!i) return;
                            const updated = await api.invoicePrices.apply({
                              sourceId: s.sourceId,
                              fingerprint: s.fingerprint,
                              ingredientId: i.ingredientId,
                              quantity: qty,
                              expectedPrice: i.price,
                              expectedUpdatedAt: i.updatedAt,
                            });
                            setIngredients((old) =>
                              old.map((item) =>
                                item.ingredientId === updated.ingredientId
                                  ? updated
                                  : item,
                              ),
                            );
                            setData(await api.invoicePrices.list());
                            setMessage(
                              `Prix mis à jour pour ${updated.name} : ${fmtEur(updated.price)} ${updated.unit} HTVA.`,
                            );
                          })
                        }
                      >
                        Appliquer le prix
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {!!data?.missingLines.length && (
        <details className="mt-6 rounded border p-4" open={!sources.length}>
          <summary>
            {data.missingLines.length} factures fournisseurs sans lignes
            détaillées
          </summary>
          <div className="mt-3 max-h-96 overflow-auto">
            <table className="table w-full text-sm">
              <thead>
                <tr>
                  <th>Fournisseur</th>
                  <th>Facture</th>
                  <th>Date</th>
                  <th>Détail</th>
                </tr>
              </thead>
              <tbody>
                {data.missingLines
                  .filter((s) => !supplier || s.supplier === supplier)
                  .map((s) => (
                    <tr key={s.entryId}>
                      <td>{s.supplier}</td>
                      <td>{s.number}</td>
                      <td>{s.date}</td>
                      <td>
                        {s.hasPdf ? (
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                setMessage("Lecture du PDF en cours…");
                                setData(
                                  await api.invoicePrices.read(s.entryId),
                                );
                                setMessage(
                                  "PDF lu. Confirmez les ingrédients et quantités avant d’appliquer les prix.",
                                );
                              })
                            }
                          >
                            Lire les lignes du PDF
                          </Button>
                        ) : (
                          "PDF ou export détaillé à ajouter"
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
