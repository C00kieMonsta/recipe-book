import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  UseGuards,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import {
  supplierPriceLinkSchema,
  type SupplierPriceLink,
} from "@packages/types";
import { AdminGuard } from "../auth/admin.guard";
import { DdbService } from "../shared/ddb.service";
import { IngredientsService } from "./ingredients.service";
import { productUrl } from "./supplier-product-url";

@UseGuards(AdminGuard)
@Controller("admin/supplier-prices")
export class SupplierPricesController {
  constructor(
    private ddb: DdbService,
    private ingredients: IngredientsService,
  ) {}
  private key(id: string) {
    return { settingsId: `supplier-price#${id}` };
  }
  @Get()
  async list() {
    return (await this.ddb.scanAll(this.ddb.tables.settings))
      .filter((x) => String(x.settingsId).startsWith("supplier-price#"))
      .map((x) => x.link as SupplierPriceLink);
  }
  @Post()
  async save(@Body() body: unknown) {
    const p = supplierPriceLinkSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.issues);
    try {
      productUrl(p.data.url, p.data.supplier);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    const ingredient = await this.ingredients.getOrFail(p.data.ingredientId);
    if (ingredient.unit !== p.data.unit)
      throw new BadRequestException(
        "L’unité doit correspondre à celle de l’ingrédient",
      );
    const linkId = createHash("sha256")
      .update(`${p.data.ingredientId}:${p.data.supplier}`)
      .digest("hex");
    const link: SupplierPriceLink = {
      ...p.data,
      linkId,
      updatedAt: new Date().toISOString(),
    };
    await this.ddb.put(this.ddb.tables.settings, { ...this.key(linkId), link });
    return link;
  }
}
