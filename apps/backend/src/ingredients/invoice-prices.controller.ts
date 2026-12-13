import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import {
  invoiceIngredientMatches,
  invoicePriceApplySchema,
  invoicePriceImportSchema,
  invoicePriceSupplier,
  invoicePriceName,
  invoiceQuantity,
  usablePriceInvoice,
  type Ingredient,
  type InvoicePricePreview,
  type InvoicePriceSource,
  type LedgerEntry,
} from "@packages/types";
import { InboxService } from "../ledger/inbox/inbox.service";
import { AdminGuard } from "../auth/admin.guard";
import { AccountingGuard } from "../auth/accounting.guard";
import { DdbService } from "../shared/ddb.service";
import { IngredientsService } from "./ingredients.service";

const hash = (v: unknown) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
type SourceRow = Omit<
  InvoicePriceSource,
  "matches" | "normalized" | "applied"
> & { entryUpdatedAt?: string };

@UseGuards(AdminGuard, AccountingGuard)
@Controller("admin/invoice-prices")
export class InvoicePricesController {
  constructor(
    private ddb: DdbService,
    private ingredients: IngredientsService,
    private inbox: InboxService,
  ) {}

  private async sources() {
    const [entries, settings] = await Promise.all([
      this.ddb.scanAll(this.ddb.requireTable("ledger")),
      this.ddb.scanAll(this.ddb.tables.settings),
    ]);
    const invoices = (entries as unknown as LedgerEntry[]).filter(
      usablePriceInvoice,
    );
    const sources: SourceRow[] = [];
    for (const e of invoices)
      for (const line of e.purchaseItems ?? []) {
        if (
          !line.label ||
          !e.supplier ||
          line.htva === null ||
          !Number.isFinite(line.htva) ||
          line.htva <= 0
        )
          continue;
        const sourceId = hash([e.entryId, line.lineId]);
        const row = {
          sourceId,
          entryId: e.entryId,
          entryUpdatedAt: e.updatedAt,
          supplier: e.supplier,
          number: e.number ?? e.entryId,
          date: e.date,
          line,
        };
        sources.push({ ...row, fingerprint: hash(row) });
      }
    const identity = (s: SourceRow) =>
      JSON.stringify([
        invoicePriceSupplier(s.supplier),
        s.number.trim().toLowerCase(),
        s.date,
      ]);
    const ledgerInvoices = new Set(sources.map(identity));
    for (const s of settings)
      if (
        String(s.settingsId).startsWith("invoice-price-source#") &&
        s.source
      ) {
        const source = s.source as SourceRow;
        if (
          source.entryId &&
          !invoices.some(
            (e) =>
              e.entryId === source.entryId &&
              e.updatedAt === source.entryUpdatedAt,
          )
        )
          continue;
        if (
          (entries as unknown as LedgerEntry[]).some(
            (e) =>
              e.book === "achats" &&
              e.supplier &&
              invoicePriceSupplier(e.supplier) ===
                invoicePriceSupplier(source.supplier) &&
              e.date === source.date &&
              [e.number, e.odooNumber, e.supplierReference].includes(
                source.number,
              ) &&
              !usablePriceInvoice(e),
          )
        )
          continue;
        if (!ledgerInvoices.has(identity(source))) sources.push(source);
      }
    const applied = new Map(
      settings
        .filter((s) =>
          String(s.settingsId).startsWith("invoice-price-applied#"),
        )
        .map((s) => [
          s.sourceId as string,
          {
            fingerprint: s.fingerprint as string,
            applied: s.applied as InvoicePriceSource["applied"],
          },
        ]),
    );
    const mappings = settings
      .filter(
        (s) =>
          String(s.settingsId).startsWith("invoice-price-applied#") &&
          s.source &&
          s.applied,
      )
      .map((s) => ({
        supplier: (s.source as { supplier: string }).supplier,
        label: (s.source as { label: string }).label,
        ingredientId: (s.applied as { ingredientId: string }).ingredientId,
      }));
    return { sources, applied, invoices, mappings };
  }
  @Get()
  async preview(): Promise<InvoicePricePreview> {
    const [data, ingredients] = await Promise.all([
      this.sources(),
      this.ingredients.getAll(),
    ]);
    const missing = data.invoices.filter(
      (e) =>
        !e.purchaseItems?.length &&
        !data.sources.some((s) => s.entryId === e.entryId) &&
        ingredients.some(
          (i) =>
            invoicePriceSupplier(i.supplier ?? "") ===
            invoicePriceSupplier(e.supplier ?? ""),
        ),
    );
    return {
      invoices: data.invoices.length,
      invoicesWithoutLines: missing.length,
      missingLines: missing
        .sort((a, b) => b.date.localeCompare(a.date))
        .map((e) => ({
          entryId: e.entryId,
          supplier: e.supplier ?? "",
          number: e.number ?? e.entryId,
          date: e.date,
          hasPdf: !!e.attachment,
        })),
      sources: data.sources
        .sort(
          (a, b) =>
            b.date.localeCompare(a.date) ||
            a.line.label.localeCompare(b.line.label, "fr"),
        )
        .map((s) => {
          const { entryUpdatedAt, ...source } = s;
          return {
            ...source,
            matches: [
              ...new Set([
                ...invoiceIngredientMatches(
                  s.line,
                  s.supplier,
                  ingredients,
                ).map((i) => i.ingredientId),
                ...data.mappings
                  .filter(
                    (m) =>
                      invoicePriceSupplier(m.supplier) ===
                        invoicePriceSupplier(s.supplier) &&
                      invoicePriceName(m.label) ===
                        invoicePriceName(s.line.label) &&
                      ingredients.some(
                        (i) =>
                          i.ingredientId === m.ingredientId &&
                          invoicePriceSupplier(i.supplier ?? "") ===
                            invoicePriceSupplier(s.supplier),
                      ),
                  )
                  .map((m) => m.ingredientId),
              ]),
            ],
            normalized: invoiceQuantity(s.line.quantity, s.line.unit),
            applied:
              data.applied.get(s.sourceId)?.fingerprint === s.fingerprint
                ? data.applied.get(s.sourceId)?.applied
                : undefined,
          };
        }),
    };
  }
  @Post("read/:entryId")
  async readPdf(@Param("entryId") entryId: string) {
    const e = (await this.ddb.get(this.ddb.requireTable("ledger"), {
      entryId,
    })) as unknown as LedgerEntry | null;
    if (!e || !usablePriceInvoice(e) || !e.supplier)
      throw new BadRequestException("Facture fournisseur active requise.");
    const x = await this.inbox.readPurchaseLines(entryId);
    const reference = (value: string) => {
      const normalized = invoicePriceName(value);
      // Odoo/Gmail keeps the VDS file prefix; the printed N° Document contains digits only.
      return invoicePriceSupplier(e.supplier!) === "vds"
        ? normalized.replace(/^3fact(?=\d)/, "")
        : normalized;
    };
    const sameNumber = [e.number, e.supplierReference, e.odooNumber].some(
      (n) => n && reference(n) === reference(x.number ?? ""),
    );
    if (
      x.confidence < 0.7 ||
      !sameNumber ||
      x.date !== e.date ||
      x.htva === null ||
      Math.abs(x.htva - e.htva) > 0.02 ||
      x.currency?.toUpperCase() !== "EUR" ||
      x.documentStatus === "reversed" ||
      x.kindGuess === "note_de_credit"
    )
      throw new BadRequestException(
        `Le PDF ne correspond pas avec certitude à cette facture. Lecture : n° ${x.number ?? "?"}, date ${x.date ?? "?"}, HTVA ${x.htva ?? "?"} ${x.currency ?? "?"}. Vérifiez le document dans la comptabilité.`,
      );
    if (!x.items?.length)
      throw new BadRequestException(
        "Aucune ligne détaillée lisible dans ce PDF. Importez un export Odoo détaillé.",
      );
    for (const [index, item] of x.items.entries()) {
      if (
        item.htva === null ||
        item.htva <= 0 ||
        (item.quantity !== null && item.quantity <= 0)
      )
        continue;
      const sourceId = hash([entryId, "pdf", index]);
      const row = {
        sourceId,
        entryId,
        entryUpdatedAt: e.updatedAt,
        supplier: e.supplier,
        number: e.number ?? entryId,
        date: e.date,
        line: { ...item, lineId: String(index + 1) },
      };
      await this.ddb.put(this.ddb.tables.settings, {
        settingsId: `invoice-price-source#${sourceId}`,
        source: { ...row, fingerprint: hash(row) },
      });
    }
    return this.preview();
  }
  @Post("import")
  async importLines(@Body() body: unknown) {
    const p = invoicePriceImportSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.issues);
    const rows = p.data.lines.map((l) => {
      const sourceId = hash(l);
      const source: SourceRow = {
        sourceId,
        fingerprint: hash(l),
        supplier: l.supplier,
        number: l.number,
        date: l.date,
        line: {
          lineId: sourceId,
          label: l.label,
          quantity: l.quantity,
          unit: l.unit,
          htva: l.htva,
        },
      };
      return {
        settingsId: `invoice-price-source#${sourceId}`,
        source,
      };
    });
    await this.ddb.batchWrite(this.ddb.tables.settings, [
      ...new Map(rows.map((row) => [row.settingsId, row])).values(),
    ]);
    return this.preview();
  }
  @Post("apply")
  async apply(@Body() body: unknown): Promise<Ingredient> {
    const p = invoicePriceApplySchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.issues);
    const {
      sourceId,
      fingerprint,
      ingredientId,
      quantity,
      expectedPrice,
      expectedUpdatedAt,
    } = p.data;
    const data = await this.sources();
    const source = data.sources.find((s) => s.sourceId === sourceId);
    if (!source || source.fingerprint !== fingerprint)
      throw new ConflictException(
        "La facture a changé. Rechargez les propositions.",
      );
    const ingredient = await this.ingredients.getOrFail(ingredientId);
    if (
      invoicePriceSupplier(ingredient.supplier ?? "") !==
      invoicePriceSupplier(source.supplier)
    )
      throw new BadRequestException(
        "Choisissez un ingrédient du même fournisseur.",
      );
    if (ingredient.priceInvoice && ingredient.priceInvoice.date > source.date)
      throw new ConflictException(
        "Un prix provenant d’une facture plus récente est déjà enregistré.",
      );
    if (source.date > new Date().toISOString().slice(0, 10))
      throw new BadRequestException("La facture est datée dans le futur.");
    const price = Math.round((source.line.htva! / quantity) * 10000) / 10000;
    if (!Number.isFinite(price) || price <= 0)
      throw new BadRequestException("Prix HTVA invalide.");
    const now = new Date().toISOString();
    const priceInvoice = {
      sourceId,
      number: source.number,
      date: source.date,
      supplier: source.supplier,
      label: source.line.label,
      quantity,
      htva: source.line.htva!,
      unit: ingredient.unit,
    };
    const table = this.ddb.tables.ingredients;
    try {
      await this.ddb.transactWrite([
        ...(source.entryId
          ? [
              {
                ConditionCheck: {
                  TableName: this.ddb.requireTable("ledger"),
                  Key: { entryId: source.entryId },
                  ConditionExpression: "#u = :u",
                  ExpressionAttributeNames: { "#u": "updatedAt" },
                  ExpressionAttributeValues: { ":u": source.entryUpdatedAt },
                },
              },
            ]
          : []),
        {
          Update: {
            TableName: table,
            Key: { ingredientId },
            UpdateExpression:
              "SET #p = :p, #u = :now, priceUpdatedAt = :now, priceInvoice = :source",
            ConditionExpression: "#p = :expected AND #u = :updated",
            ExpressionAttributeNames: { "#p": "price", "#u": "updatedAt" },
            ExpressionAttributeValues: {
              ":p": price,
              ":now": now,
              ":source": { sourceId, date: source.date },
              ":expected": expectedPrice,
              ":updated": expectedUpdatedAt,
            },
          },
        },
        {
          Put: {
            TableName: this.ddb.tables.settings,
            Item: {
              settingsId: `invoice-price-applied#${sourceId}`,
              sourceId,
              fingerprint,
              applied: { ingredientId, price, appliedAt: now },
              source: priceInvoice,
              previousPrice: ingredient.price,
            },
          },
        },
      ]);
    } catch (e) {
      if (
        [
          "TransactionCanceledException",
          "ConditionalCheckFailedException",
        ].includes((e as Error).name)
      )
        throw new ConflictException(
          "La facture ou l’ingrédient a changé. Rechargez avant de réessayer.",
        );
      throw e;
    }
    return this.ingredients.getOrFail(ingredientId);
  }
}
