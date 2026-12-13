import { SupplierAccessService } from "./supplier-access.service";
import { SupplierPricesController } from "./supplier-prices.controller";
import { Module } from "@nestjs/common";
import { IngredientsController } from "./ingredients.controller";
import { IngredientsService } from "./ingredients.service";
import { AuthModule } from "../auth/auth.module";
import { SettingsModule } from "../settings/settings.module";

@Module({
  imports: [AuthModule, SettingsModule],
  controllers: [IngredientsController, SupplierPricesController],
  providers: [IngredientsService, SupplierAccessService],
  exports: [IngredientsService],
})
export class IngredientsModule {}
