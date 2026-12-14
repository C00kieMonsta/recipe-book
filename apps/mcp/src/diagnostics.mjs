import { lookup } from "node:dns/promises";
import { createApi, networkFailure } from "./api.mjs";

export async function diagnose(
  config,
  {
    lookupHost = lookup,
    fetcher = fetch,
    timeoutMs = 8000,
    environment = process.env,
  } = {},
) {
  const url = new URL(config.baseUrl);
  const check = async (name, fn) => {
    try {
      return { name, ok: true, ...(await fn()) };
    } catch (error) {
      if (error.status)
        return {
          name,
          ok: false,
          httpStatus: error.status,
          detail:
            error.status === 401
              ? "The API was reached but rejected this key. Check the credential file and whether the production key is active."
              : "The API was reached but returned an HTTP error.",
        };
      const failure = networkFailure(error, url);
      return { name, ok: false, ...failure };
    }
  };
  const api = createApi(config, fetcher);
  const checks = await Promise.all([
    check("dns", async () => {
      let timer;
      try {
        const addresses = await Promise.race([
          lookupHost(url.hostname, { all: true }),
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(Object.assign(new Error(), { code: "ETIMEDOUT" })),
              timeoutMs,
            );
          }),
        ]);
        return { hostname: url.hostname, addresses };
      } finally {
        clearTimeout(timer);
      }
    }),
    check("health", async () => {
      const response = await fetcher(new URL("/health", url), {
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok)
        throw Object.assign(new Error(), { status: response.status });
      let body;
      try {
        body = await response.json();
      } catch {
        /* Report a frontend URL without including its HTML. */
      }
      if (body?.status !== "ok")
        return {
          ok: false,
          httpStatus: response.status,
          code: "WRONG_SERVICE",
          detail:
            "This URL did not return the Recipe Book health response. Check that the URL points to the API, rather than the frontend website.",
        };
      return { httpStatus: response.status };
    }),
    check("authentication", async () => {
      const settings = await api("GET", "/settings", { timeoutMs });
      if (!settings || typeof settings !== "object" || Array.isArray(settings))
        return {
          ok: false,
          code: "WRONG_SERVICE",
          detail:
            "The URL returned an unexpected response. Check the API hostname.",
        };
      return { httpStatus: 200 };
    }),
  ]);
  return {
    diagnosticsVersion: 1,
    // A configured HTTP proxy can resolve the hostname when local DNS cannot.
    ok: checks.filter((item) => item.name !== "dns").every((item) => item.ok),
    apiUrl: config.baseUrl,
    clientReadOnly: config.readOnly,
    node: process.version,
    platform: process.platform,
    proxyVariablesPresent: [
      "HTTP_PROXY",
      "HTTPS_PROXY",
      "ALL_PROXY",
      "NO_PROXY",
      "http_proxy",
      "https_proxy",
      "all_proxy",
      "no_proxy",
    ].filter((name) => Boolean(environment[name])),
    checks,
  };
}
