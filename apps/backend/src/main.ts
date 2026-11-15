import "dotenv/config";
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomUUID } from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { BackendLogsService } from "./shared/backend-logs.service";
import { BackendExceptionFilter } from "./shared/backend-exception.filter";
import { AppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    bufferLogs: true,
  });
  const logs = app.get(BackendLogsService);
  app.useLogger(logs);
  logs.captureConsole();
  app.enableShutdownHooks();
  app.useGlobalFilters(new BackendExceptionFilter(logs));
  app.use((req: Request, res: Response, next: NextFunction) => {
    const requestId = randomUUID();
    const started = Date.now();
    res.setHeader("X-Request-Id", requestId);
    logs.context.run({ requestId }, () => {
      res.once("finish", () => {
        if (req.path === "/api/admin/settings/logs" || req.path.endsWith("/health")) return;
        const entry = { action: "request:completed", requestId, method: req.method, path: req.path, status: res.statusCode, durationMs: Date.now() - started };
        if (res.statusCode >= 500) logs.error(entry);
        else if (res.statusCode >= 400) logs.warn(entry);
        else logs.log(entry);
      });
      next();
    });
  });
  // A full CSV import is one body; the default 100 kB cap refused it with a bare 413.
  app.useBodyParser("json", { limit: "2mb" });
  app.useBodyParser("urlencoded", { extended: true, limit: "2mb" });

  app.setGlobalPrefix("api", { exclude: ["health", "api/health"] });

  const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(",").map((o) => o.trim())
    : [];

  app.enableCors({
    origin: (origin, callback) => {
      // Allow requests with no origin (curl, mobile apps, same-origin)
      if (!origin) return callback(null, true);
      // Always allow localhost in dev
      if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return callback(null, true);
      // Allow any *.cloudfront.net domain
      if (/\.cloudfront\.net$/.test(origin)) return callback(null, true);
      // Allow explicit origins from env (e.g. custom domains)
      if (allowedOrigins.includes(origin)) return callback(null, true);
      callback(new Error(`CORS: origin not allowed — ${origin}`));
    },
    credentials: true,
  });

  const port = process.env.PORT || 3001;
  await app.listen(port);
  console.log(JSON.stringify({ event: "server:started", port }));
}

bootstrap();
