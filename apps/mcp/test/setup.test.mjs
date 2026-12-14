import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { install, serverConfig } from "../client/setup.mjs";

test("portable configuration uses destination paths and removes stale settings for this server", () => {
  const original =
    'model = "existing-model"\n[mcp_servers.recipe-book]\ncommand = "/old/node"\n[mcp_servers.recipe-book.env]\nRECIPE_BOOK_API_URL = "https://stale.example/api/admin"\n[mcp_servers.other]\ncommand = "keep-me"\n';
  const updated = serverConfig(original, {
    node: "/her/node",
    server: "/her/folder/server.mjs",
    credentials: "/her/folder/.env.mcp.local",
  });
  assert.ok(updated.includes('model = "existing-model"'));
  assert.ok(updated.includes('command = "keep-me"'));
  assert.ok(updated.includes('command = "/her/node"'));
  assert.ok(updated.includes('environment_id = "local"'));
  assert.ok(!updated.includes("/old/node"));
  assert.ok(!updated.includes("stale.example"));
  assert.equal(updated.match(/\[mcp_servers.recipe-book\]/g).length, 1);
});

test("setup only writes configuration after a successful connection check and keeps a backup", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "recipe-book-setup-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "server.mjs"), "");
  writeFileSync(
    join(dir, ".env.mcp.local"),
    "RECIPE_BOOK_API_KEY=rbk_private\n",
  );
  writeFileSync(join(dir, "config.toml"), 'model = "preserve-me"\n');
  const options = { directory: dir, codexHome: dir };
  assert.throws(
    () =>
      install(options, () => ({ status: 1, stdout: "ENOTFOUND rbk_private" })),
    (error) => {
      assert.match(error.message, /ENOTFOUND \[redacted\]/);
      return true;
    },
  );
  assert.equal(
    readFileSync(join(dir, "config.toml"), "utf8"),
    'model = "preserve-me"\n',
  );
  const execute = (node, args) => {
    assert.equal(node, process.execPath);
    assert.ok(args.includes("--credentials"));
    return { status: 0, stdout: '{"ok":true}' };
  };
  assert.equal(
    install({ ...options, checkOnly: true }, execute).configured,
    false,
  );
  assert.equal(
    readdirSync(dir).filter((file) => file.includes("before-recipe-book"))
      .length,
    0,
  );
  assert.equal(install(options, execute).configured, true);
  const text = readFileSync(join(dir, "config.toml"), "utf8");
  assert.ok(text.includes("preserve-me"));
  assert.ok(!text.includes("rbk_private"));
  assert.equal(
    readdirSync(dir).filter((file) => file.includes("before-recipe-book"))
      .length,
    1,
  );
  assert.equal(existsSync(join(dir, ".env.mcp.local")), true);
});
