import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BackendLogsService, redactLog } from "./backend-logs.service";

describe("backend logs", () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "recipe-logs-"));
    process.env.BACKEND_LOG_DIR = directory;
  });
  afterEach(async () => {
    delete process.env.BACKEND_LOG_DIR;
    await rm(directory, { recursive: true, force: true });
  });

  it("redacts bearer tokens, credentials, signed URLs and documents", () => {
    const result = redactLog(
      'Authorization: Bearer private-token api_key="private-key" password=hidden https://s3.test/invoice?X-Amz-Credential=secret data:application/pdf;base64,c2VjcmV0 sk-test-secret',
    );
    for (const secret of [
      "private-token",
      "private-key",
      "hidden",
      "X-Amz-Credential",
      "c2VjcmV0",
      "sk-test-secret",
    ])
      expect(result).not.toContain(secret);
    expect(result).toContain("[REDACTED]");
  });

  it("persists request IDs across service instances and filters newest first", async () => {
    const logs = new BackendLogsService();
    logs.log("startup");
    logs.context.run({ requestId: "invoice-request" }, () =>
      logs.error("invoice failure"),
    );
    await logs.onModuleDestroy();
    const restarted = new BackendLogsService();
    expect((await restarted.list("error", "invoice-request")).entries).toEqual([
      expect.objectContaining({
        level: "error",
        requestId: "invoice-request",
        message: "invoice failure",
      }),
    ]);
    expect((await restarted.list(undefined, "", 1)).entries[0].message).toBe(
      "invoice failure",
    );
  });

  it("rotates full files and retains recent errors", async () => {
    await writeFile(
      join(directory, "backend.jsonl"),
      " ".repeat(2 * 1024 * 1024),
    );
    const logs = new BackendLogsService();
    logs.warn("after rotation");
    await logs.onModuleDestroy();
    expect(await readdir(directory)).toContain("backend.jsonl.1");
    expect((await logs.list()).entries[0].message).toBe("after rotation");
  });
});
