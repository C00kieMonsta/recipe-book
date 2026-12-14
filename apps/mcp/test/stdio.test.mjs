import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const entrypoint = fileURLToPath(new URL("../src/index.mjs", import.meta.url));
const payload = (response) => JSON.parse(response.content[0].text);

async function connect(t, readOnly = false, credentialFile = false) {
  const requests = [];
  const http = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({
      method: req.method,
      url: req.url,
      headers: req.headers,
      body: Buffer.concat(chunks).toString(),
    });
    res.setHeader("content-type", "application/json");
    if (req.headers.authorization !== "Bearer rbk_stdio-test") {
      res.writeHead(401).end('{"error":"unauthorized"}');
      return;
    }
    res.end(
      JSON.stringify(
        req.method === "GET"
          ? [{ ingredientId: "i-1", name: "Farine", storage: "dry" }]
          : { ok: true },
      ),
    );
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  t.after(() => new Promise((resolve) => http.close(resolve)));
  const env = {
    RECIPE_BOOK_API_URL: `http://127.0.0.1:${http.address().port}/api/admin`,
    RECIPE_BOOK_API_KEY: "rbk_stdio-test",
    RECIPE_BOOK_READ_ONLY: String(readOnly),
  };
  const args = [entrypoint];
  if (credentialFile) {
    const dir = await mkdtemp(join(tmpdir(), "recipe-book-credentials-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const file = join(dir, ".env.mcp.local");
    await writeFile(
      file,
      Object.entries(env)
        .map(([key, value]) => `${key}=${value}`)
        .join("\n"),
      { mode: 0o600 },
    );
    args.push("--credentials", file);
    env.RECIPE_BOOK_API_URL = "https://stale-host.invalid/api/admin";
    env.RECIPE_BOOK_API_KEY = "rbk_stale";
  }
  const transport = new StdioClientTransport({
    command: process.execPath,
    args,
    env,
    stderr: "pipe",
  });
  const client = new Client({ name: "recipe-book-tests", version: "1.0.0" });
  t.after(() => client.close());
  await client.connect(transport);
  return { client, requests };
}

test("MCP initializes over stdio, discovers schemas, reads and writes through the API", async (t) => {
  const { client, requests } = await connect(t);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), [
    "api_delete",
    "api_diagnostics",
    "api_get",
    "api_routes",
    "api_upload",
    "api_write",
  ]);
  assert.equal(
    tools.find((tool) => tool.name === "api_get").annotations.readOnlyHint,
    true,
  );
  assert.equal(
    tools.find((tool) => tool.name === "api_write").annotations.destructiveHint,
    true,
  );
  const routes = await client.callTool({
    name: "api_routes",
    arguments: { resource: "ingredients", includeSchemas: true },
  });
  assert.ok(
    payload(routes).routes.find((route) => route.method === "PATCH").bodySchema
      .properties.storage,
  );
  const read = await client.callTool({
    name: "api_get",
    arguments: { path: "/ingredients" },
  });
  assert.equal(payload(read)[0].name, "Farine");
  const write = await client.callTool({
    name: "api_write",
    arguments: {
      method: "PATCH",
      path: "/ingredients/i-1",
      body: { storage: "fresh" },
    },
  });
  assert.equal(payload(write).ok, true);
  assert.deepEqual(JSON.parse(requests[1].body), { storage: "fresh" });
  const invalid = await client.callTool({
    name: "api_write",
    arguments: {
      method: "PATCH",
      path: "/ingredients/i-1",
      body: { storage: "freezer" },
    },
  });
  assert.equal(invalid.isError, true);
  assert.equal(requests.length, 2);
});

test("MCP read connections expose only discovery and read tools", async (t) => {
  const { client } = await connect(t, true);
  assert.deepEqual(
    (await client.listTools()).tools.map((tool) => tool.name).sort(),
    ["api_diagnostics", "api_get", "api_routes"],
  );
  const routes = payload(
    await client.callTool({ name: "api_routes", arguments: {} }),
  );
  assert.ok(routes.routes.every((route) => route.method === "GET"));
});

test("an explicit credential file overrides stale inherited API variables", async (t) => {
  const { client, requests } = await connect(t, false, true);
  const response = await client.callTool({
    name: "api_get",
    arguments: { path: "/ingredients" },
  });
  assert.equal(payload(response)[0].name, "Farine");
  assert.equal(requests[0].headers.authorization, "Bearer rbk_stdio-test");
});

test("MCP uploads a local file using multipart form-data", async (t) => {
  const { client, requests } = await connect(t);
  const temp = await mkdtemp(join(tmpdir(), "recipe-book-upload-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const file = join(temp, "invoice.pdf");
  await writeFile(file, "%PDF-test");
  const response = await client.callTool({
    name: "api_upload",
    arguments: {
      path: "/ledger/inbox/upload",
      file,
      contentType: "application/pdf",
    },
  });
  assert.equal(payload(response).ok, true);
  assert.match(
    requests[0].headers["content-type"],
    /multipart\/form-data; boundary=/,
  );
  assert.match(requests[0].body, /name="file"; filename="invoice.pdf"/);
  assert.match(requests[0].body, /%PDF-test/);
});
