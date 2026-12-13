import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseEnv } from "node:util";
import { createApiKey } from "../../../scripts/create-api-key.mjs";
import {
  createProductionApiKey,
  PRODUCTION_API_URL,
} from "../../../scripts/create-production-api-key.mjs";

test("key generation keeps raw keys in a private local file and stores only hashes in the backend", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "recipe-book-keys-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const backendEnv = join(dir, ".env");
  const output = join(dir, ".env.mcp.local");
  writeFileSync(backendEnv, "PORT=3001\nJWT_SECRET=unchanged\n");
  const options = {
    name: "reader",
    access: "read",
    apiUrl: "http://localhost:3001/api/admin",
    backendEnv,
    output,
  };
  const result = createApiKey(options);
  const client = parseEnv(readFileSync(output, "utf8"));
  const backendText = readFileSync(backendEnv, "utf8");
  const backend = parseEnv(backendText);
  assert.match(client.RECIPE_BOOK_API_KEY, /^rbk_[a-zA-Z0-9_-]{43}$/);
  assert.equal(client.RECIPE_BOOK_READ_ONLY, "true");
  assert.equal(backend.JWT_SECRET, "unchanged");
  assert.equal(
    JSON.parse(backend.API_KEYS)[0].sha256,
    createHash("sha256").update(client.RECIPE_BOOK_API_KEY).digest("hex"),
  );
  assert.ok(!backendText.includes(client.RECIPE_BOOK_API_KEY));
  assert.ok(!JSON.stringify(result).includes(client.RECIPE_BOOK_API_KEY));
  assert.equal(statSync(output).mode & 0o777, 0o600);
  assert.equal(statSync(backendEnv).mode & 0o777, 0o600);
  assert.throws(() => createApiKey(options), /already exists/);
  assert.throws(
    () => createApiKey({ ...options, name: "writer", access: "write" }),
    /EEXIST/,
  );
  assert.equal(readFileSync(backendEnv, "utf8"), backendText);
  createApiKey({
    ...options,
    name: "writer",
    access: "write",
    output: join(dir, ".env.writer.local"),
  });
  assert.equal(
    JSON.parse(parseEnv(readFileSync(backendEnv, "utf8")).API_KEYS).length,
    2,
  );
});

test("production key issuance preserves existing hashes, activates production, and keeps the raw key local", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "recipe-book-production-keys-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sshKey = join(dir, "ssh.pem");
  const output = join(dir, ".env.person.local");
  writeFileSync(sshKey, "test fixture");
  const existing = [
    { name: "existing", sha256: "a".repeat(64), access: "read" },
  ];
  const calls = [];
  let saved;
  const execute = (command, args, input) => {
    calls.push({ command, args, input });
    if (command === "ssh") return "OK";
    assert.ok(args.includes("production"));
    if (args[0] === "ec2") return JSON.stringify(["192.0.2.1"]);
    if (args[1] === "get-parameter")
      return JSON.stringify({ Parameter: { Value: JSON.stringify(existing) } });
    if (args[1] === "put-parameter") {
      saved = JSON.parse(args[args.indexOf("--value") + 1]);
      return '{"Version":2}';
    }
    throw new Error("Unexpected command");
  };
  const result = createProductionApiKey(
    { name: "colleague", output, sshKey },
    execute,
  );
  const client = parseEnv(readFileSync(output, "utf8"));
  assert.equal(result.apiUrl, PRODUCTION_API_URL);
  assert.equal(client.RECIPE_BOOK_API_URL, PRODUCTION_API_URL);
  assert.deepEqual(saved[0], existing[0]);
  assert.equal(
    saved[1].sha256,
    createHash("sha256").update(client.RECIPE_BOOK_API_KEY).digest("hex"),
  );
  assert.equal(saved[1].access, "read");
  assert.ok(
    calls.some((call) => call.command === "ssh" && call.input?.includes("pm2")),
  );
  assert.ok(!JSON.stringify(calls).includes(client.RECIPE_BOOK_API_KEY));
  assert.equal(statSync(output).mode & 0o777, 0o600);
});

test("production key issuance stops on denied SSM access without creating credentials", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "recipe-book-denied-keys-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sshKey = join(dir, "ssh.pem");
  const output = join(dir, ".env.person.local");
  writeFileSync(sshKey, "test fixture");
  const execute = (command, args) => {
    if (command === "ssh") return "OK";
    if (args[0] === "ec2") return JSON.stringify(["192.0.2.1"]);
    throw new Error("AccessDeniedException");
  };
  assert.throws(
    () =>
      createProductionApiKey({ name: "colleague", output, sshKey }, execute),
    /AccessDeniedException/,
  );
  assert.throws(() => readFileSync(output), /ENOENT/);
});
