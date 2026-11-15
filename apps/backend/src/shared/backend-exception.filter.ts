import {
  ArgumentsHost,
  Catch,
  HttpException,
  type ExceptionFilter,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { BackendLogsService } from "./backend-logs.service";

@Catch()
export class BackendExceptionFilter implements ExceptionFilter {
  constructor(private readonly logs: BackendLogsService) {}

  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const request = http.getRequest<Request>();
    const status = error instanceof HttpException ? error.getStatus() : 500;
    const requestId =
      this.logs.context.getStore()?.requestId ??
      String(response.getHeader("X-Request-Id") ?? "");
    if (status >= 500)
      this.logs.error({
        action: "request:failed",
        method: request.method,
        path: request.path,
        status,
        requestId,
        error:
          error instanceof Error
            ? (error.stack ?? error.message)
            : String(error),
        awsRequestId: (error as { $metadata?: { requestId?: string } } | null)
          ?.$metadata?.requestId,
      });
    if (response.headersSent) return;
    const body =
      error instanceof HttpException
        ? error.getResponse()
        : {
            statusCode: status,
            message: `Erreur serveur. Consultez Paramètres › Journaux. Référence : ${requestId}`,
          };
    response
      .status(status)
      .json({
        ...(typeof body === "string"
          ? { statusCode: status, message: body }
          : body),
        requestId,
      });
  }
}
