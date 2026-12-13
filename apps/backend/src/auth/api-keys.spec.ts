import { createHash } from "node:crypto";
import {
  ForbiddenException,
  UnauthorizedException,
  type ExecutionContext,
} from "@nestjs/common";
import type { ConfigService } from "../config/config.service";
import { AdminGuard } from "./admin.guard";
import { AuthController } from "./auth.controller";

const readKey = "rbk_read-key-for-tests";
const writeKey = "rbk_write-key-for-tests";
const entries = [
  {
    name: "reader",
    sha256: createHash("sha256").update(readKey).digest("hex"),
    access: "read",
  },
  {
    name: "writer",
    sha256: createHash("sha256").update(writeKey).digest("hex"),
    access: "write",
  },
];
const config = {
  get: (name: string) =>
    name === "API_KEYS"
      ? entries
      : "test-secret-with-at-least-thirty-two-characters",
} as unknown as ConfigService;

function context(token: string, method: string): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        method,
        headers: { authorization: `Bearer ${token}` },
      }),
    }),
  } as unknown as ExecutionContext;
}

describe("API key authentication", () => {
  const guard = new AdminGuard(config);

  it.each(["GET", "HEAD", "OPTIONS"])("accepts a read key for %s", (method) => {
    expect(guard.canActivate(context(readKey, method))).toBe(true);
  });

  it.each(["POST", "PATCH", "PUT", "DELETE"])(
    "rejects a read key for %s",
    (method) => {
      expect(() => guard.canActivate(context(readKey, method))).toThrow(
        ForbiddenException,
      );
    },
  );

  it.each(["GET", "POST", "PATCH", "PUT", "DELETE"])(
    "accepts a write key for %s",
    (method) => {
      expect(guard.canActivate(context(writeKey, method))).toBe(true);
    },
  );

  it.each([
    "rbk_wrong",
    `${writeKey}x`,
    writeKey.slice(0, -1),
    entries[1].sha256,
  ])("rejects an incorrect key or a stored hash", (token) => {
    expect(() => guard.canActivate(context(token, "GET"))).toThrow(
      UnauthorizedException,
    );
  });

  it("revokes access when the hash is removed", () => {
    const revoked = new AdminGuard({
      get: () => [],
    } as unknown as ConfigService);
    expect(() => revoked.canActivate(context(writeKey, "GET"))).toThrow(
      UnauthorizedException,
    );
  });

  it("does not exchange an API key for an unrestricted JWT", () => {
    const controller = new AuthController(config);
    expect(() =>
      controller.refresh({
        headers: { authorization: `Bearer ${readKey}` },
      } as never),
    ).toThrow(UnauthorizedException);
  });
});
