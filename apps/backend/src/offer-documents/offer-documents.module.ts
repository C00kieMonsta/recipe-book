import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { OffersModule } from "../offers/offers.module";
import { SettingsModule } from "../settings/settings.module";
import { OfferDocumentsController } from "./offer-documents.controller";
import { OfferDocumentsService } from "./offer-documents.service";
import { SharedModule } from "../shared/shared.module";

@Module({
  imports: [AuthModule, OffersModule, SettingsModule, SharedModule],
  controllers: [OfferDocumentsController],
  providers: [OfferDocumentsService],
  exports: [OfferDocumentsService],
})
export class OfferDocumentsModule {}
