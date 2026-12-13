import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { FileSpreadsheet, Paperclip } from "lucide-react";
import * as XLSX from "xlsx";
import type { LedgerEntry } from "@packages/types";
import {
  fmtEur,
  isOdooPurchaseExport,
  parseOdooPurchaseExport,
  type OdooPurchasePreview,
  type PurchaseImportItem,
} from "@packages/types";
import { api, errorReason } from "@/lib/api";
import { todayIso } from "@/lib/dates";
import { useReportInputs } from "@/lib/use-report-inputs";
import { fmtDateFr, monthLabel } from "@/lib/accounting";
import {
  CATEGORY_LABEL,
  expenseCategory,
  supplierDueDate,
  supplierPayment,
  supplierSummary,
  previewSupplierExport,
  reconciliationPatch,
  type SupplierPreview,
} from "@/lib/supplier-tracking";
import {
  Button,
  Callout,
  DateNav,
  MoneyTile,
  Section,
  Tag,
  Toolbar,
} from "@/components/ui";
import { openLedgerAttachment } from "@/components/comptes/LedgerEntryForm";
import { useTouchScreen } from "@/hooks/use-touch-screen";

const shiftMonth = (ym: string, n: number) =>
  new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1))
    .toISOString()
    .slice(0, 7);
const statusLabel = {
  credit: "Avoir",
  paid: "Réglée",
  due: "À payer · confirmé",
  automatic: "Prélèvement à vérifier",
  unknown: "Paiement à vérifier",
} as const;
const statusColour = {
  credit: "blue",
  paid: "green",
  due: "red",
  automatic: "gray",
  unknown: "yellow",
} as const;
const invoiceLink = (e: LedgerEntry) =>
  `/comptes/journal?book=achats&ym=${e.date.slice(0, 7)}&entry=${encodeURIComponent(e.entryId)}`;

export default function SuiviFournisseurs() {
  const current = todayIso().slice(0, 7);
  const [ym, setYm] = useState(current);
  const { entries, loading, error, notConfigured, reload } = useReportInputs(
    ym.slice(0, 4),
    true,
  );
  const summary = useMemo(() => supplierSummary(entries, ym), [entries, ym]);
  const [filter, setFilter] = useState<"pending" | "due" | "unknown" | "month">(
    "pending",
  );
  const [preview, setPreview] = useState<SupplierPreview[] | null>(null);
  const [purchasePreview, setPurchasePreview] = useState<
    OdooPurchasePreview[] | null
  >(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const touch = useTouchScreen();
  const shown =
    filter === "month"
      ? summary.purchases
      : summary.pending.filter(
          (e) =>
            filter === "pending" ||
            (filter === "due"
              ? supplierPayment(e) === "due"
              : supplierPayment(e) !== "due"),
        );
  const ready = (preview ?? []).filter((r) => reconciliationPatch(r));

  const read = async (f?: File) => {
    if (!f) return;
    setPreview(null);
    setPurchasePreview(null);
    setNotice(null);
    try {
      if (f.size > 10 * 1024 * 1024)
        throw new Error("Export trop volumineux (10 Mo maximum).");
      const workbook = XLSX.read(await f.arrayBuffer(), {
        type: "array",
        raw: true,
      });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      if (!sheet) throw new Error("Aucune feuille à lire.");
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        defval: "",
        raw: false,
      });
      if (isOdooPurchaseExport(rows[0] ?? []))
        setPurchasePreview(parseOdooPurchaseExport(rows, ym.slice(0, 4)));
      else setPreview(previewSupplierExport(rows, entries));
    } catch (err) {
      setNotice(errorReason(err) || "Impossible de lire cet export.");
    }
  };
  const apply = async () => {
    if (busy || !ready.length) return;
    setBusy(true);
    setNotice(null);
    let success = 0;
    const failures: string[] = [];
    for (const row of ready) {
      const patch = reconciliationPatch(row);
      if (!patch || !row.entry) continue;
      try {
        await api.ledger.patch(row.entry.entryId, patch);
        success++;
      } catch (err) {
        failures.push(`${row.reference} : ${errorReason(err) || "échec"}`);
      }
    }
    setPreview(null);
    setBusy(false);
    reload();
    setNotice(
      `${success} statut(s) de règlement rapproché(s). ${failures.length ? `À revoir : ${failures.join(" ; ")}` : "Aucun paiement déclenché."}`,
    );
  };
  const importPurchasePreview = async () => {
    const items = (purchasePreview ?? []).flatMap((r) =>
      r.item ? [r.item] : [],
    ) as PurchaseImportItem[];
    if (!items.length || busy) return;
    setBusy(true);
    setNotice(null);
    const counts = { created: 0, updated: 0, unchanged: 0, conflict: 0 };
    const failures: string[] = [];
    for (let i = 0; i < items.length; i += 50) {
      const batch = items.slice(i, i + 50);
      try {
        const result = await api.ledger.importPurchases(batch);
        for (const r of result.results) {
          counts[r.state]++;
          if (r.state === "conflict")
            failures.push(`${r.number} : ${r.reason ?? "à vérifier"}`);
        }
      } catch (err) {
        failures.push(
          `Lot ${i / 50 + 1} : ${errorReason(err) || "échec"}. Rechargez et réimportez le CSV pour reprendre sans doublon.`,
        );
        break;
      }
    }
    setBusy(false);
    setPurchasePreview(null);
    reload();
    setNotice(
      `${counts.created} facture(s) ajoutée(s), ${counts.updated} rapprochée(s), ${counts.unchanged} déjà à jour. ${failures.length ? `À vérifier : ${failures.join(" ; ")}` : "Aucun paiement déclenché."}`,
    );
  };
  const classify = async (entry: LedgerEntry, value: string) => {
    try {
      await api.ledger.patch(entry.entryId, {
        expenseCategory:
          value === "materiel" || value === "frais_generaux" ? value : null,
        expectedUpdatedAt: entry.updatedAt,
      });
      reload();
    } catch (err) {
      setNotice(errorReason(err) || "Classement impossible.");
    }
  };
  return (
    <div>
      <Toolbar
        left={
          <DateNav
            label={monthLabel(ym)}
            value={ym}
            pickerType="month"
            onPrev={() => setYm(shiftMonth(ym, -1))}
            onNext={() => setYm(shiftMonth(ym, 1))}
            onPick={setYm}
            isToday={ym === current}
            onToday={() => setYm(current)}
            todayLabel="Ce mois"
          />
        }
        right={
          <>
            <Button
              as={Link}
              to={`/comptes/journal?book=achats&ym=${ym}`}
              variant="subtle"
              size="sm"
            >
              Journal détaillé
            </Button>
            <Button
              icon={<FileSpreadsheet />}
              size="sm"
              variant="primary"
              disabled={loading || busy}
              onClick={() => file.current?.click()}
            >
              Importer ou rapprocher un CSV Odoo
            </Button>
            <input
              ref={file}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                void read(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </>
        }
      />
      {notConfigured && (
        <Callout tone="warning">Comptabilité non configurée.</Callout>
      )}
      {error && <Callout tone="danger">{error}</Callout>}
      {loading ? (
        <p className="text-muted-foreground">Chargement des comptes…</p>
      ) : (
        !error &&
        !notConfigured && (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <MoneyTile
                label="Dépenses enregistrées · HTVA"
                value={fmtEur(summary.expenses)}
                sub={`Mois précédent : ${fmtEur(summary.previousExpenses)} · brouillons inclus : ${fmtEur(summary.draftExpenses)}`}
              />
              <MoneyTile
                label="À payer · solde confirmé"
                value={fmtEur(summary.dueTotal)}
                sub={`${summary.due.length} facture(s) · toutes périodes`}
              />
              <MoneyTile
                label="Paiements à vérifier"
                value={summary.unknownCount}
                sub="Dont prélèvements, non compris dans le solde confirmé"
              />
              <MoneyTile
                label="CA moins achats saisis · HTVA"
                value={fmtEur(summary.difference)}
                sub={`CA : ${fmtEur(summary.revenue)} · indicateur partiel, pas un bénéfice net`}
                to={`/comptes/resultats?year=${ym.slice(0, 4)}`}
              />
            </div>
            <Section title="Répartition des dépenses" meta={monthLabel(ym)}>
              <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
                {summary.groups.map((g) => (
                  <MoneyTile
                    key={g.key}
                    label={CATEGORY_LABEL[g.key]}
                    value={fmtEur(g.amount)}
                  />
                ))}
              </div>
            </Section>
            <Section
              title="Factures fournisseurs"
              meta={`${shown.length} ligne(s)`}
              action={
                <select
                  className="input-field"
                  aria-label="Filtre des factures"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value as typeof filter)}
                >
                  <option value="pending">À traiter · toutes dates</option>
                  <option value="due">Soldes confirmés</option>
                  <option value="unknown">À vérifier</option>
                  <option value="month">Tous les achats du mois</option>
                </select>
              }
            >
              <div className="overflow-auto rounded-lg border border-divider">
                <table className="w-full min-w-[720px] text-sm">
                  <thead className="bg-surface text-left text-muted-foreground">
                    <tr>
                      {[
                        "Fournisseur / facture",
                        "Échéance",
                        "Catégorie",
                        "Total TVAC",
                        "Paiement",
                        "Reste dû",
                        "Pièce",
                      ].map((h) => (
                        <th key={h} className="p-2 font-medium">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((e) => {
                      const payment = supplierPayment(e);
                      const due = supplierDueDate(e);
                      return (
                        <tr key={e.entryId} className="border-t border-divider">
                          <td className="p-2">
                            <Link
                              className="font-medium hover:underline"
                              to={invoiceLink(e)}
                            >
                              {e.label}
                            </Link>
                            <div className="text-muted-foreground">
                              {e.number ?? "Sans référence"} ·{" "}
                              {fmtDateFr(e.date)}
                            </div>
                          </td>
                          <td className="p-2">
                            {due ? (
                              <span
                                className={
                                  payment === "due" && due < todayIso()
                                    ? "text-danger"
                                    : ""
                                }
                              >
                                {fmtDateFr(due)}
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="p-2">
                            {e.kind === "autre" ? (
                              <select
                                className="input-field"
                                aria-label={`Catégorie ${e.label}`}
                                value={expenseCategory(e)}
                                onChange={(v) =>
                                  void classify(e, v.target.value)
                                }
                              >
                                <option value="autre">À classer</option>
                                <option value="materiel">Matériel</option>
                                <option value="frais_generaux">
                                  Frais généraux
                                </option>
                              </select>
                            ) : (
                              CATEGORY_LABEL[expenseCategory(e)]
                            )}
                          </td>
                          <td className="p-2 tabular-nums text-right">
                            {fmtEur(e.totalTvac)}
                          </td>
                          <td className="p-2">
                            <Tag colour={statusColour[payment]}>
                              {statusLabel[payment]}
                            </Tag>
                            {e.supplierStatus === "draft" && (
                              <Tag colour="gray">Brouillon Odoo</Tag>
                            )}
                            {e.vatUnallocated && (
                              <Tag colour="yellow">TVA à ventiler</Tag>
                            )}
                          </td>
                          <td className="p-2 tabular-nums text-right">
                            {payment === "paid"
                              ? fmtEur(0)
                              : payment === "due"
                                ? fmtEur(e.amountDue ?? e.totalTvac)
                                : "—"}
                          </td>
                          <td className="p-2">
                            {e.attachment && (
                              <Button
                                icon={<Paperclip />}
                                size="sm"
                                variant="subtle"
                                onClick={() =>
                                  void openLedgerAttachment(
                                    e.entryId,
                                    touch,
                                  ).then((ok) => {
                                    if (!ok)
                                      setNotice(
                                        "Impossible d’ouvrir la pièce.",
                                      );
                                  })
                                }
                              >
                                PDF
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {!shown.length && (
                      <tr>
                        <td colSpan={7} className="p-4 text-muted-foreground">
                          Aucune facture dans cette sélection.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Section>
            <Section title="Rapprochement Odoo" meta="facultatif, sans API">
              <Callout title="Le statut Odoo ne vient pas des e-mails">
                Dans Odoo, exportez les factures fournisseurs avec Numéro, Nom
                d’affichage du partenaire de la facture, Date de facturation,
                Date d’échéance, Référence, Total signé en devises, Montant hors
                taxes, Montant dû et Statut en cours de paiement. Le CSV complet
                permet d’ajouter les factures absentes et de rapprocher les
                existantes sans écraser leur PDF. Les brouillons restent à
                vérifier ; la TVA sans taux fiable reste à ventiler.
              </Callout>
              {purchasePreview && (
                <div className="mt-3 space-y-3">
                  <p className="font-medium">
                    {purchasePreview.filter((r) => r.item).length} facture(s)
                    valides pour l’exercice {ym.slice(0, 4)}. Les
                    correspondances sont contrôlées à l’enregistrement.
                  </p>
                  <div className="max-h-[26rem] overflow-auto rounded-lg border border-divider">
                    <table className="w-full text-sm">
                      <thead className="bg-surface text-left">
                        <tr>
                          <th className="p-2">Référence</th>
                          <th className="p-2">Fournisseur</th>
                          <th className="p-2">Total TVAC</th>
                          <th className="p-2">Statut / contrôle</th>
                        </tr>
                      </thead>
                      <tbody>
                        {purchasePreview.map((r) => (
                          <tr key={r.row} className="border-t border-divider">
                            <td className="p-2">{r.reference}</td>
                            <td className="p-2">{r.supplier}</td>
                            <td className="p-2">
                              {r.item ? fmtEur(r.item.entry.totalTvac) : "—"}
                            </td>
                            <td className="p-2">
                              {r.reason ? (
                                <Tag colour="yellow">{r.reason}</Tag>
                              ) : (
                                <>
                                  {r.item?.entry.supplierStatus === "draft"
                                    ? "Brouillon · paiement à vérifier"
                                    : r.item?.entry.supplierStatus === "paid"
                                      ? "Payé"
                                      : r.item?.amountDue !== undefined
                                        ? `Solde : ${fmtEur(r.item.amountDue)}`
                                        : "À vérifier"}
                                  {r.item?.entry.vatUnallocated && (
                                    <Tag colour="yellow">TVA à ventiler</Tag>
                                  )}
                                </>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="subtle"
                      disabled={busy}
                      onClick={() => setPurchasePreview(null)}
                    >
                      Annuler
                    </Button>
                    <Button
                      variant="primary"
                      disabled={busy || !purchasePreview.some((r) => r.item)}
                      onClick={() => void importPurchasePreview()}
                    >
                      Confirmer l’import et le rapprochement
                    </Button>
                  </div>
                </div>
              )}
              {preview && (
                <div className="mt-3 space-y-3">
                  <p className="font-medium">
                    {ready.length} rapprochement(s) possible(s) sur{" "}
                    {preview.length}
                  </p>
                  <div className="max-h-[28rem] overflow-auto rounded-lg border border-divider">
                    <table className="w-full text-sm">
                      <thead className="bg-surface text-left">
                        <tr>
                          <th className="p-2">Référence</th>
                          <th className="p-2">Fournisseur</th>
                          <th className="p-2">Solde Odoo</th>
                          <th className="p-2">Vérification</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.map((r) => (
                          <tr key={r.row} className="border-t border-divider">
                            <td className="p-2">{r.reference}</td>
                            <td className="p-2">{r.supplier}</td>
                            <td className="p-2">
                              {r.amountDue === undefined
                                ? "—"
                                : fmtEur(r.amountDue)}
                            </td>
                            <td className="p-2">
                              {r.reason ? (
                                <Tag colour="yellow">{r.reason}</Tag>
                              ) : (
                                <Tag colour="green">
                                  Correspondance vérifiée
                                </Tag>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="subtle"
                      disabled={busy}
                      onClick={() => setPreview(null)}
                    >
                      Annuler
                    </Button>
                    <Button
                      variant="primary"
                      disabled={busy || !ready.length}
                      onClick={() => void apply()}
                    >
                      Confirmer {ready.length} rapprochement(s)
                    </Button>
                  </div>
                </div>
              )}
            </Section>
          </>
        )
      )}
      {notice && <Callout className="mt-3">{notice}</Callout>}
    </div>
  );
}
