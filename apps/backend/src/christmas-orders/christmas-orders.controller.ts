import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, Put, Post, UseGuards } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { christmasOrderSchema, christmasOrderUpdateSchema, type ChristmasOrder } from "@packages/types";
import { AdminGuard } from "../auth/admin.guard";
import { DdbService } from "../shared/ddb.service";

const PREFIX = "christmas-2026#";
const isConflict = (e: unknown) => (e as { name?: string }).name === "ConditionalCheckFailedException";
@UseGuards(AdminGuard)
@Controller("admin/christmas-orders")
export class ChristmasOrdersController {
  constructor(private readonly ddb: DdbService) {}
  private get table() { return this.ddb.tables.settings; }
  private key(id: string) { return { settingsId: PREFIX + id }; }
  private async get(id: string): Promise<ChristmasOrder> {
    const item = await this.ddb.get(this.table, this.key(id));
    if (!item || !item.order) throw new NotFoundException("Commande introuvable");
    return item.order as ChristmasOrder;
  }
  @Get()
  async list(): Promise<ChristmasOrder[]> {
    const rows = await this.ddb.scanAll(this.table);
    return rows.filter(row => String(row.settingsId).startsWith(PREFIX) && row.order).map(row => row.order as ChristmasOrder);
  }
  @Post()
  async create(@Body() body: unknown): Promise<ChristmasOrder> {
    const parsed = christmasOrderSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const input = parsed.data;
    const orderId = input.sourceKey ? createHash("sha256").update(input.sourceKey).digest("hex") : randomUUID();
    const now = new Date().toISOString();
    const order: ChristmasOrder = { ...input, orderId, createdAt: now, updatedAt: now };
    try { await this.ddb.putIfAbsent(this.table, { ...this.key(orderId), order, updatedAt: now }, "settingsId"); }
    catch (e) { if (isConflict(e)) return this.get(orderId); throw e; }
    return order;
  }
  @Put(":id")
  async update(@Param("id") id: string, @Body() body: unknown): Promise<ChristmasOrder> {
    const parsed = christmasOrderUpdateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const current = await this.get(id);
    if (current.updatedAt !== parsed.data.expectedUpdatedAt) throw new ConflictException("La commande a changé. Rechargez-la.");
    const now = new Date().toISOString();
    const order: ChristmasOrder = { ...parsed.data.order, sourceKey: current.sourceKey ?? parsed.data.order.sourceKey, orderId: id, createdAt: current.createdAt, updatedAt: now };
    try { await this.ddb.update(this.table, this.key(id), { order, updatedAt: now }, { condition: "#ua = :expected", names: { "#ua": "updatedAt" }, values: { ":expected": current.updatedAt } }); }
    catch (e) { if (isConflict(e)) throw new ConflictException("La commande a changé. Rechargez-la."); throw e; }
    return order;
  }
}
