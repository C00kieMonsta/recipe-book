import assert from "node:assert/strict";
import { test } from "node:test";
import { apiConfig, createApi } from "../src/api.mjs";
import { catalogue } from "../src/catalogue.mjs";

const config = {
  baseUrl: "https://example.com/api/admin",
  apiKey: "rbk_test",
  readOnly: false,
};

test("only sends the API key to the configured origin and rejects redirects", async () => {
  let called = 0;
  const api = createApi(config, async (url, options) => {
    called++;
    assert.equal(
      url.href,
      "https://example.com/api/admin/ingredients?mode=prices",
    );
    assert.equal(options.headers.authorization, "Bearer rbk_test");
    assert.equal(options.redirect, "error");
    return Response.json([]);
  });
  assert.deepEqual(
    await api("GET", "/ingredients", { query: { mode: "prices" } }),
    [],
  );
  for (const path of [
    "https://evil.example/ingredients",
    "//evil.example/ingredients",
    "/../auth",
    "/ingredients/../settings",
    "/ingredients/%2e%2e",
    "/ingredients?token=bad",
    "/auth/refresh",
  ]) {
    await assert.rejects(api("GET", path));
  }
  assert.equal(called, 1);
});

test("validates partial ingredient edits before sending a write", async () => {
  let called = 0;
  const api = createApi(config, async (_url, options) => {
    called++;
    assert.equal(options.method, "PATCH");
    assert.deepEqual(JSON.parse(options.body), { storage: "fresh" });
    return Response.json({ ingredientId: "i-1", storage: "fresh" });
  });
  assert.equal(
    (await api("PATCH", "/ingredients/i-1", { body: { storage: "fresh" } }))
      .storage,
    "fresh",
  );
  await assert.rejects(
    api("PATCH", "/ingredients/i-1", { body: { storage: "frozen" } }),
    /Invalid request body/,
  );
  assert.equal(called, 1);
});

test("rejects writes on a read connection before network access", async () => {
  const api = createApi({ ...config, readOnly: true }, () => {
    throw new Error("must not send");
  });
  await assert.rejects(api("DELETE", "/ingredients/i-1"), /read access only/);
  await assert.rejects(
    api("PATCH", "/settings", { body: {} }),
    /read access only/,
  );
  assert.ok(
    catalogue(undefined, false, true).every((route) => route.method === "GET"),
  );
});

test("reports HTTP errors as failures and redacts keys in responses", async () => {
  const api = createApi(config, async () =>
    Response.json({ message: config.apiKey }, { status: 403 }),
  );
  await assert.rejects(api("GET", "/ingredients"), (error) => {
    assert.equal(error.status, 403);
    assert.match(error.message, /\[redacted\]/);
    assert.ok(!error.message.includes(config.apiKey));
    return true;
  });
});

test("does not retry a write when the connection fails", async () => {
  let called = 0;
  const api = createApi(config, async () => {
    called++;
    throw new Error(config.apiKey);
  });
  await assert.rejects(
    api("PATCH", "/ingredients/i-1", { body: { storage: "dry" } }),
    /not retried/,
  );
  assert.equal(called, 1);
});

test("DNS errors identify the failed hostname without asserting a sandbox cause or exposing keys", async () => {
  const api = createApi(config, async () => {
    throw new TypeError(config.apiKey, {
      cause: Object.assign(new Error(config.apiKey), {
        code: "ENOTFOUND",
        hostname: "example.com",
      }),
    });
  });
  await assert.rejects(api("GET", "/ingredients"), (error) => {
    assert.equal(error.code, "ENOTFOUND");
    assert.equal(error.hostname, "example.com");
    assert.match(error.message, /ENOTFOUND for example.com/);
    assert.match(error.message, /does not prove sandbox blocking/);
    assert.ok(!error.message.includes(config.apiKey));
    return true;
  });
});

test("a failed response body is reported without retrying the request", async () => {
  let requests = 0;
  const api = createApi(config, async () => {
    requests++;
    return {
      text: async () => {
        throw Object.assign(new Error(), { code: "ECONNRESET" });
      },
    };
  });
  await assert.rejects(
    api("GET", "/ingredients"),
    /ECONNRESET for example.com/,
  );
  assert.equal(requests, 1);
});

test("rejects missing credentials, insecure remote URLs and malformed base URLs", () => {
  assert.throws(() => apiConfig({}), /Set RECIPE_BOOK/);
  for (const url of [
    "http://remote.example/api/admin",
    "https://example.com/api",
    "https://user:pass@example.com/api/admin",
    "https://example.com/api/admin?secret=1",
  ]) {
    assert.throws(() =>
      apiConfig({
        RECIPE_BOOK_API_URL: url,
        RECIPE_BOOK_API_KEY: config.apiKey,
      }),
    );
  }
  assert.equal(
    apiConfig({
      RECIPE_BOOK_API_URL: "http://localhost:3001/api/admin/",
      RECIPE_BOOK_API_KEY: config.apiKey,
    }).baseUrl,
    "http://localhost:3001/api/admin",
  );
});

test("generates request schemas from the API DTOs", () => {
  const routes = catalogue("ingredients", true);
  const update = routes.find((route) => route.method === "PATCH");
  assert.deepEqual(update.bodySchema.properties.storage.enum, [
    "fresh",
    "dry",
    "unclassified",
  ]);
  assert.ok(!update.bodySchema.required?.includes("name"));
  assert.ok(catalogue(undefined, true).length > 60);
});
