import {
  BadRequestException,
  Controller,
  Get,
  Query,
  UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import { AdminGuard } from "../auth/admin.guard";
import { BackendLogsService } from "../shared/backend-logs.service";

@UseGuards(AdminGuard)
@Controller("admin/settings/logs")
export class BackendLogsController {
  constructor(private readonly logs: BackendLogsService) {}

  @Get()
  list(@Query() query: unknown) {
    const parsed = z
      .object({
        level: z.enum(["info", "warn", "error"]).optional(),
        q: z.string().max(200).default(""),
        limit: z.coerce.number().int().min(1).max(2000).default(200),
      })
      .safeParse(query);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.logs.list(parsed.data.level, parsed.data.q, parsed.data.limit);
  }
}
