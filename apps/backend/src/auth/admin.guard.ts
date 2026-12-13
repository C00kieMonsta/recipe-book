import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { createHash, timingSafeEqual } from "node:crypto";
import { verify, type JwtPayload } from "jsonwebtoken";
import type { Request } from "express";
import { ConfigService } from "../config/config.service";

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private config: ConfigService) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    const authHeader = req.headers.authorization;

    if (!authHeader?.startsWith("Bearer ")) throw new UnauthorizedException("Missing token");

    const token = authHeader.slice(7);
    if (token.startsWith("rbk_")) {
      const digest = createHash("sha256").update(token).digest();
      const key = this.config.get("API_KEYS").find((entry) =>
        timingSafeEqual(digest, Buffer.from(entry.sha256, "hex")),
      );
      if (!key) throw new UnauthorizedException("Invalid API key");
      if (key.access === "read" && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
        throw new ForbiddenException("This API key has read access only");
      }
      return true;
    }
    let payload: string | JwtPayload;
    try {
      payload = verify(token, this.config.get("JWT_SECRET"));
    } catch {
      throw new UnauthorizedException("Invalid or expired token");
    }
    // A backup ticket is signed with the same secret but opens one download, not a session.
    if (typeof payload === "object" && "scope" in payload) throw new UnauthorizedException("Invalid or expired token");
    return true;
  }
}
