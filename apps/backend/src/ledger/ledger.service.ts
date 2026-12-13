import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from "@nestjs/common";
import { randomUUID } from "crypto";
import type {
  CreateLedgerEntryRequest,
  ImportLedgerRow,
  LedgerAttachment,
  LedgerEntry,
  LedgerEntrySource,
  LockMonthRequest,
  MonthClose,
  PatchLedgerEntryRequest,
  PurchaseImportItem,
  PurchaseImportResult,
  UnlockMonthRequest,
} from "@packages/types";
import { DdbService } from "../shared/ddb.service";
import { S3Service } from "../shared/s3.service";
import { SettingsService } from "../settings/settings.service";

const LOCKED = { code: "LOCKED", message: "Mois verrouillé" };
const ATTACHMENT_URL_SECONDS = 600;

// Fields the server writes itself; the public DTOs never carry them.
export type EntryProvenance = {
  source: LedgerEntrySource;
  attachment?: LedgerAttachment;
};

export interface ImportInvoicesResult {
  created: number;
  updated: number;
  skippedLocked: number;
  skippedExisting?: number;
}

// A typed monthly revenue is never an open invoice.
const paidOf = (body: CreateLedgerEntryRequest): boolean =>
  body.book === "ventes" ? body.kind === "ca_mensuel" || body.paid : false;

@Injectable()
export class LedgerService {
  // Resolved per call so a missing table fails the request, not the boot.
  private get table() {
    return this.ddb.requireTable("ledger");
  }

  // S3 is optional so the older specs can build the service without it.
  constructor(
    private ddb: DdbService,
    private settings: SettingsService,
    @Optional() private s3?: S3Service,
  ) {}

  async list(year?: string): Promise<LedgerEntry[]> {
    const items = (await this.ddb.scanAll(
      this.table,
    )) as unknown as LedgerEntry[];
    const selected = year ? items.filter((e) => e.ym.startsWith(year)) : items;
    return selected.sort(
      (a, b) =>
        a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt),
    );
  }

  async get(entryId: string): Promise<LedgerEntry | null> {
    const item = await this.ddb.get(this.table, { entryId });
    return item as LedgerEntry | null;
  }

  async getOrFail(entryId: string): Promise<LedgerEntry> {
    const item = await this.get(entryId);
    if (!item) throw new NotFoundException("Écriture introuvable");
    return item;
  }

  async create(body: CreateLedgerEntryRequest): Promise<LedgerEntry> {
    return this.createEntry(body);
  }

  async createEntry(
    body: CreateLedgerEntryRequest,
    provenance?: EntryProvenance,
  ): Promise<LedgerEntry> {
    await this.assertOpen(body.date.slice(0, 7));
    const now = new Date().toISOString();
    const entry: LedgerEntry = {
      ...body,
      entryId: randomUUID(),
      ym: body.date.slice(0, 7),
      paid: paidOf(body),
      createdAt: now,
      updatedAt: now,
      ...provenance,
    };
    await this.ddb.put(this.table, entry as unknown as Record<string, unknown>);
    return entry;
  }

  async replace(
    entryId: string,
    body: CreateLedgerEntryRequest,
  ): Promise<LedgerEntry> {
    return this.replaceEntry(entryId, body);
  }

  // A hand edit keeps the stored attachment and source; a provenance given by the server overrides them.
  async replaceEntry(
    entryId: string,
    body: CreateLedgerEntryRequest,
    provenance?: EntryProvenance,
  ): Promise<LedgerEntry> {
    const stored = await this.getOrFail(entryId);
    if (stored.locked) throw new ConflictException(LOCKED);
    await this.assertOpen(body.date.slice(0, 7));
    const entry: LedgerEntry = {
      ...body,
      entryId: stored.entryId,
      ym: body.date.slice(0, 7),
      paid: paidOf(body),
      createdAt: stored.createdAt,
      updatedAt: new Date().toISOString(),
      ...(stored.locked !== undefined && { locked: stored.locked }),
      ...(body.book === "achats" && stored.book === "achats" ? {
        ...(stored.dueDate && !body.dueDate ? { dueDate: stored.dueDate } : {}),
        ...(stored.expenseCategory && !body.expenseCategory ? { expenseCategory: stored.expenseCategory } : {}),
        ...(stored.odooNumber && !body.odooNumber ? { odooNumber: stored.odooNumber } : {}),
        ...(stored.supplierReference && !body.supplierReference ? { supplierReference: stored.supplierReference } : {}),
        ...(stored.supplierStatus && !body.supplierStatus ? { supplierStatus: stored.supplierStatus } : {}),
        ...(stored.vatUnallocated && !body.vatLines?.length ? { vatUnallocated: body.vatUnallocated ?? true } : {}),
        ...(body.totalTvac === stored.totalTvac ? {
          paid: stored.paid,
          paymentStatus: stored.paymentStatus,
          ...(stored.amountDue !== undefined ? { amountDue: stored.amountDue } : {}),
          ...(stored.reconciledAt ? { reconciledAt: stored.reconciledAt } : {}),
          ...(stored.paymentMethod ? { paymentMethod: stored.paymentMethod } : {}),
          ...(stored.paidAt ? { paidAt: stored.paidAt } : {}),
        } : { paid: false, paymentStatus: "unknown" as const }),
      } : {}),
      ...(stored.attachment && { attachment: stored.attachment }),
      ...(stored.source && { source: stored.source }),
      ...provenance,
    };
    await this.ddb.put(this.table, entry as unknown as Record<string, unknown>);
    if (stored.attachment && stored.attachment.key !== entry.attachment?.key)
      await this.deleteObject(stored.attachment.key);
    return entry;
  }

  async patch(
    entryId: string,
    body: PatchLedgerEntryRequest,
  ): Promise<LedgerEntry> {
    const stored = await this.getOrFail(entryId);
    const { paid, paymentMethod, paidAt, description, dueDate, amountDue, expenseCategory, expectedUpdatedAt } = body;
    if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== stored.updatedAt) {
      throw new ConflictException("La facture a changé depuis l’aperçu. Rechargez avant de confirmer.");
    }
    if (stored.book !== "achats" && (amountDue !== undefined || dueDate !== undefined || expenseCategory !== undefined)) {
      throw new BadRequestException("Ces champs sont réservés aux factures fournisseurs.");
    }
    if (stored.reversed && (paid !== undefined || paymentMethod !== undefined || paidAt !== undefined)) {
      throw new BadRequestException("Une facture extournée ne peut pas être marquée payée.");
    }
    if (amountDue !== undefined && (stored.creditNote || stored.totalTvac < amountDue || (paid !== undefined && paid !== (amountDue === 0)))) {
      throw new BadRequestException("Solde fournisseur incompatible avec le total ou le statut de paiement.");
    }
    const nextPaid = amountDue !== undefined ? amountDue === 0 : paid;
    const nextDue = amountDue ?? (stored.book === "achats" && !stored.creditNote && paid !== undefined ? (paid ? 0 : stored.totalTvac) : undefined);
    const now = new Date().toISOString();
    await this.ddb.update(
      this.table,
      { entryId },
      {
        paid: nextPaid,
        ...(nextPaid !== undefined ? { paymentStatus: "confirmed" } : {}),
        paymentMethod: nextPaid === false && stored.book === "achats" ? null : paymentMethod,
        paidAt: nextPaid === false && stored.book === "achats" ? null : paidAt,
        description,
        dueDate,
        amountDue: nextDue,
        expenseCategory,
        ...(amountDue !== undefined ? { reconciledAt: now } : paid !== undefined && stored.book === "achats" ? { reconciledAt: null } : {}),
        updatedAt: now,
      },
      expectedUpdatedAt === undefined ? {} : { condition: "#expectedUpdatedAt = :expectedUpdatedAt", names: { "#expectedUpdatedAt": "updatedAt" }, values: { ":expectedUpdatedAt": expectedUpdatedAt } },
    );
    return this.getOrFail(entryId);
  }

  // Import expenses, not bank transactions. Never replace an attached original's figures.
  async importPurchases(items: PurchaseImportItem[]): Promise<PurchaseImportResult[]> {
    const entries = (await this.list()).filter(e => e.book === "achats");
    const settings = await this.settings.get();
    const key = (value?: string) => (value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const results: PurchaseImportResult[] = [];
    for (const {entry,amountDue} of items) {
      const number = entry.number!;
      const conflict = (reason:string): PurchaseImportResult => ({number,state:"conflict",reason});
      const supplier = key(entry.supplier);
      const sameSupplier = entries.filter(e => [e.supplier,e.label].some(s => key(s) === supplier));
      const ref = key(entry.supplierReference ?? number);
      const internal = key(entry.odooNumber);
      const sameRef = sameSupplier.filter(e => [e.supplierReference,e.number].some(s => !!s && key(s) === ref));
      const matched = sameSupplier.filter(e => (internal && [e.odooNumber,e.number].some(s => !!s && key(s) === internal)) || (sameRef.includes(e) && e.date === entry.date));
      if (matched.length > 1) {results.push(conflict("Plusieurs écritures possibles"));continue;}
      const existing = matched[0];
      if (!existing && sameRef.some(e => !internal || !e.odooNumber || key(e.odooNumber) === internal)) {results.push(conflict("Référence déjà présente à une autre date"));continue;}
      if (!existing && settings.monthCloses?.[entry.date.slice(0,7)]?.lockedAt) {results.push(conflict("Mois verrouillé"));continue;}
      if (existing && (Math.abs(existing.totalTvac-entry.totalTvac) > 0.011 || Math.abs(existing.htva-entry.htva) > 0.011)) {results.push(conflict("Montants différents de la pièce enregistrée"));continue;}
      if (existing?.paid && amountDue !== undefined && amountDue > 0) {results.push(conflict("Pièce déjà indiquée réglée ; solde Odoo à rapprocher"));continue;}
      try {
        const now = new Date().toISOString();
        const metadata = { ...(entry.odooNumber ? {odooNumber:entry.odooNumber}:{}), ...(entry.supplierReference ? {supplierReference:entry.supplierReference}:{}), ...(entry.dueDate ? {dueDate:entry.dueDate}:{}), supplierStatus:entry.supplierStatus };
        const payment = amountDue === undefined ? {} : { amountDue, paid: amountDue === 0, paymentStatus:"confirmed" as const, reconciledAt:now, ...(amountDue > 0 ? {paidAt:null,paymentMethod:null}: {}) };
        if (existing) {
          const comparable = {...metadata, ...payment};
          const changed = Object.entries(comparable).some(([k,v]) => k !== "reconciledAt" && ((existing as unknown as Record<string,unknown>)[k] ?? null) !== (v ?? null));
          if (!changed) {results.push({number,state:"unchanged",entryId:existing.entryId});continue;}
          await this.ddb.update(this.table,{entryId:existing.entryId},{...metadata,...payment,updatedAt:now}, {condition:"#expectedUpdatedAt = :expectedUpdatedAt",names:{"#expectedUpdatedAt":"updatedAt"},values:{":expectedUpdatedAt":existing.updatedAt}});
          const fresh = await this.getOrFail(existing.entryId); entries[entries.indexOf(existing)] = fresh;
          results.push({number,state:"updated",entryId:fresh.entryId});
        } else {
          const {paidAt: _paidAt, paymentMethod:_method, ...newPayment} = payment as typeof payment & {paidAt?:null;paymentMethod?:null};
          const record:LedgerEntry = {...entry,...newPayment,entryId:randomUUID(),ym:entry.date.slice(0,7),paid:amountDue===0,paymentStatus:amountDue===undefined?"unknown":"confirmed",source:"import_csv",createdAt:now,updatedAt:now};
          await this.ddb.put(this.table,record as unknown as Record<string,unknown>);entries.push(record);
          results.push({number,state:"created",entryId:record.entryId});
        }
      } catch (err) {results.push(conflict(err instanceof Error ? err.message : "Écriture impossible"));}
    }
    return results;
  }

  // Invoices issued elsewhere, keyed by their number: a known number updates the entry, a new one creates a facture.
  async importInvoices(rows: ImportLedgerRow[]): Promise<ImportInvoicesResult> {
    const settings = await this.settings.get();
    const items = (await this.ddb.scanAll(
      this.table,
    )) as unknown as LedgerEntry[];
    const byNumber = new Map<string, LedgerEntry>();
    const normalizedNumber = (s:string) => s.normalize("NFD").toUpperCase().replace(/[^A-Z0-9]/g,"");
    const protectedNumbers = new Set<string>();
    for (const e of items) {
      if(e.book !== "ventes" || !e.number) continue;
      const n=normalizedNumber(e.number);
      if(e.imported === true && !byNumber.has(n)) byNumber.set(n,e);
      else protectedNumbers.add(n);
    }
    const result: ImportInvoicesResult = {
      created: 0,
      updated: 0,
      skippedLocked: 0,
    };
    for (const row of rows) {
      const ym = row.date.slice(0, 7);
      const n=normalizedNumber(row.number);
      if(protectedNumbers.has(n)){result.skippedExisting=(result.skippedExisting??0)+1;continue;}
      const stored = byNumber.get(n);
      if (settings.monthCloses?.[ym]?.lockedAt || stored?.locked) {
        result.skippedLocked += 1;
        continue;
      }
      const now = new Date().toISOString();
      const fields = {
        book: "ventes" as const,
        kind: row.totalTvac < 0 ? "note_de_credit" as const : "facture" as const,
        imported: true,
        source: "import_csv" as const,
        number: row.number,
        date: row.date,
        ym,
        label: row.label,
        htva: row.htva,
        vatRate: row.vatRate,
        vatAmount: row.vatAmount,
        ...(row.roundingAdjustment !== undefined
          ? { roundingAdjustment: row.roundingAdjustment }
          : {}),
        ...(row.vatLines ? { vatLines: row.vatLines } : {}),
        ...(row.vatUnallocated ? {vatUnallocated:true} : {}),
        totalTvac: row.totalTvac,
        paid: row.paid,
        ...(row.reversed ? { reversed:true } : {}),
        ...(row.paymentStatus ? { paymentStatus:row.paymentStatus } : {}),
        updatedAt: now,
      };
      const entry: LedgerEntry = stored
        ? {
            ...stored,
            ...fields,
            entryId: stored.entryId,
            createdAt: stored.createdAt,
          }
        : { entryId: randomUUID(), ...fields, createdAt: now };
      if (row.paidAt) entry.paidAt = row.paidAt;
      else delete entry.paidAt;
      if (!row.reversed) delete entry.reversed;
      if (!row.vatUnallocated) delete entry.vatUnallocated;
      if (!row.vatLines && stored && (stored.htva !== row.htva || stored.vatAmount !== row.vatAmount)) delete entry.vatLines;
      if (row.prestationType) entry.prestationType = row.prestationType;
      await this.ddb.put(
        this.table,
        entry as unknown as Record<string, unknown>,
      );
      byNumber.set(n, entry);
      if (stored) result.updated += 1;
      else result.created += 1;
    }
    return result;
  }

  async remove(entryId: string): Promise<void> {
    const stored = await this.getOrFail(entryId);
    if (stored.locked) throw new ConflictException(LOCKED);
    await this.ddb.delete(this.table, { entryId });
    if (stored.attachment) await this.deleteObject(stored.attachment.key);
  }

  async attachmentUrl(entryId: string): Promise<{ url: string }> {
    const stored = await this.getOrFail(entryId);
    if (!stored.attachment) throw new NotFoundException("Aucune pièce jointe");
    if (!this.s3)
      throw new ServiceUnavailableException("Stockage indisponible");
    return {
      url: await this.s3.presignedUrl(stored.attachment.key, {
        filename: stored.attachment.name,
        expiresIn: ATTACHMENT_URL_SECONDS,
      }),
    };
  }

  async lockMonth({
    ym,
    mpSource,
    rawMaterial,
    note,
  }: LockMonthRequest): Promise<{ locked: number }> {
    const entries = await this.monthEntries(ym);
    const now = new Date().toISOString();
    for (const e of entries) {
      await this.ddb.update(
        this.table,
        { entryId: e.entryId },
        { locked: true, updatedAt: now },
      );
    }
    const settings = await this.settings.get();
    const monthCloses = { ...(settings.monthCloses ?? {}) };
    monthCloses[ym] = {
      ...(monthCloses[ym] ?? { mpSource: "calcule" }),
      ...(mpSource && { mpSource }),
      ...(rawMaterial !== undefined && { rawMaterial }),
      ...(note && { note }),
      lockedAt: now,
    };
    await this.settings.update({ monthCloses });
    return { locked: entries.length };
  }

  async unlockMonth({
    ym,
    reason,
  }: UnlockMonthRequest): Promise<{ unlocked: number }> {
    const entries = await this.monthEntries(ym);
    const now = new Date().toISOString();
    for (const e of entries) {
      await this.ddb.update(
        this.table,
        { entryId: e.entryId },
        { locked: null, updatedAt: now },
      );
    }
    const settings = await this.settings.get();
    const monthCloses = { ...(settings.monthCloses ?? {}) };
    const previous: MonthClose = {
      ...(monthCloses[ym] ?? { mpSource: "calcule" }),
    };
    delete previous.lockedAt;
    const note = previous.note
      ? `${previous.note} · Déverrouillé : ${reason}`
      : `Déverrouillé : ${reason}`;
    monthCloses[ym] = { ...previous, unlockedAt: now, note };
    await this.settings.update({ monthCloses });
    return { unlocked: entries.length };
  }

  // A locked month refuses new entries and entries moved into it.
  private async assertOpen(ym: string): Promise<void> {
    const settings = await this.settings.get();
    if (settings.monthCloses?.[ym]?.lockedAt)
      throw new ConflictException(LOCKED);
  }

  private async monthEntries(ym: string): Promise<LedgerEntry[]> {
    const items = (await this.ddb.scanAll(
      this.table,
    )) as unknown as LedgerEntry[];
    return items.filter((e) => e.ym === ym);
  }

  // Best-effort: a missing object must not block the entry write.
  private async deleteObject(key: string): Promise<void> {
    try {
      await this.s3?.delete(key);
    } catch (err) {
      console.warn(
        JSON.stringify({
          action: "ledger:deleteAttachmentObject",
          key,
          error: String(err),
        }),
      );
    }
  }
}
