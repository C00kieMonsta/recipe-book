import { Module } from "@nestjs/common";
import { AuthController } from "./auth.controller";
import { AdminGuard } from "./admin.guard";
import { AccountingGuard } from "./accounting.guard";
import { ConfigModule } from "../config/config.module";

@Module({
  imports: [ConfigModule],
  controllers: [AuthController],
  providers: [AdminGuard, AccountingGuard],
  exports: [AdminGuard, AccountingGuard],
})
export class AuthModule {}
