import { Module } from "@nestjs/common";
import { BackendLogsController } from "./backend-logs.controller";
import { SettingsController } from "./settings.controller";
import { SettingsService } from "./settings.service";
import { AuthModule } from "../auth/auth.module";

@Module({
  imports: [AuthModule],
  controllers: [SettingsController, BackendLogsController],
  providers: [SettingsService],
  exports: [SettingsService],
})
export class SettingsModule {}
