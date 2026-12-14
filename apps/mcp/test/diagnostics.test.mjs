import assert from "node:assert/strict";
import { test } from "node:test";
import { diagnose } from "../src/diagnostics.mjs";

const config = {
  baseUrl: "https://example.com/api/admin",
  apiKey: "rbk_test",
  readOnly: false,
};
const lookupHost = async () => [{ address: "192.0.2.1", family: 4 }];

test("diagnostics perform only reads and verify DNS, API health, and authentication", async () => {
  const fetcher = async (url, options) => {
    assert.ok(!options.method || options.method === "GET");
    if (url.pathname === "/health") {
      assert.equal(options.headers?.authorization, undefined);
      return Response.json({ status: "ok" });
    }
    assert.equal(url.pathname, "/api/admin/settings");
    assert.equal(options.headers.authorization, "Bearer rbk_test");
    return Response.json({ bankAccount: "private response data" });
  };
  const report = await diagnose(config, {
    lookupHost,
    fetcher,
    environment: { HTTPS_PROXY: "https://private:password@proxy.example" },
  });
  assert.equal(report.ok, true);
  assert.ok(report.checks.every((item) => item.ok));
  assert.deepEqual(report.proxyVariablesPresent, ["HTTPS_PROXY"]);
  assert.ok(!JSON.stringify(report).includes("password"));
  assert.ok(!JSON.stringify(report).includes("private response data"));
  assert.ok(!JSON.stringify(report).includes(config.apiKey));
});

test("diagnostics distinguish a rejected key from DNS failure", async () => {
  const report = await diagnose(config, {
    lookupHost,
    environment: {},
    fetcher: async (url) =>
      url.pathname === "/health"
        ? Response.json({ status: "ok" })
        : Response.json({ message: config.apiKey }, { status: 401 }),
  });
  assert.equal(report.ok, false);
  assert.equal(report.checks.find((item) => item.name === "dns").ok, true);
  assert.equal(
    report.checks.find((item) => item.name === "authentication").httpStatus,
    401,
  );
  assert.ok(!JSON.stringify(report).includes(config.apiKey));
});

test("diagnostics identify a frontend URL that responds with HTML", async () => {
  const report = await diagnose(config, {
    lookupHost,
    environment: {},
    fetcher: async () => new Response("<html>Recipe Book</html>"),
  });
  assert.equal(report.ok, false);
  assert.equal(
    report.checks.find((item) => item.name === "health").code,
    "WRONG_SERVICE",
  );
  assert.equal(
    report.checks.find((item) => item.name === "authentication").code,
    "WRONG_SERVICE",
  );
});

test("diagnostics expose DNS codes without raw exception messages", async () => {
  const failure = () => {
    throw Object.assign(new Error(config.apiKey), {
      code: "ENOTFOUND",
      hostname: "example.com",
    });
  };
  const report = await diagnose(config, {
    lookupHost: failure,
    fetcher: failure,
    environment: {},
  });
  assert.equal(report.ok, false);
  assert.ok(
    report.checks.every(
      (item) => item.code === "ENOTFOUND" && item.hostname === "example.com",
    ),
  );
  assert.ok(!JSON.stringify(report).includes(config.apiKey));
});

test("successful API access through a proxy does not fail setup solely because local DNS failed", async () => {
  const report = await diagnose(config, {
    lookupHost: async () => {
      throw Object.assign(new Error(), { code: "ENOTFOUND" });
    },
    fetcher: async (url) =>
      Response.json(url.pathname === "/health" ? { status: "ok" } : {}),
    environment: { HTTPS_PROXY: "http://proxy.example" },
  });
  assert.equal(report.ok, true);
  assert.equal(report.checks.find((item) => item.name === "dns").ok, false);
});
