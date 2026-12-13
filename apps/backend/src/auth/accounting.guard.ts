import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { verify, type JwtPayload } from "jsonwebtoken";
import type { Request } from "express";
import { ConfigService } from "../config/config.service";

@Injectable()
export class AccountingGuard implements CanActivate {
  constructor(private config: ConfigService) {}
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    const raw = req.headers.authorization?.replace(/^Bearer /, "");
    if (!raw) throw new UnauthorizedException("Session required");
    // API keys are separately scoped and checked by AdminGuard; this role only restricts human logins.
    if (raw.startsWith("rbk_")) return true;
    try {
      const payload = verify(raw, this.config.get("JWT_SECRET")) as JwtPayload;
      if (payload.accounting === false) throw new ForbiddenException("Accounting access required");
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      throw new UnauthorizedException("Invalid or expired token");
    }
  }
}
