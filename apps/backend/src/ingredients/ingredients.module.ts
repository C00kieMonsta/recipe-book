import { InvoicePricesController } from "./invoice-prices.controller";
import { BarnBasketController } from "./barn-basket.controller";
import { SupplierPricesController } from "./supplier-prices.controller";
import { LedgerModule } from "../ledger/ledger.module";
import { Module } from "@nestjs/common";
import { IngredientsController } from "./ingredients.controller";
import { IngredientsService } from "./ingredients.service";
import { AuthModule } from "../auth/auth.module";
import { SettingsModule } from "../settings/settings.module";

@Module({
  imports: [AuthModule, SettingsModule, LedgerModule],
  controllers: [IngredientsController, SupplierPricesController, InvoicePricesController, BarnBasketController],
  providers: [IngredientsService],
  exports: [IngredientsService],
})
export class IngredientsModule {}
