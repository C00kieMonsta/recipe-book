import { findRoute } from "./catalogue.mjs";

export function networkFailure(error, url) {
  const causes = [error, error?.cause, ...(error?.cause?.errors ?? [])].filter(
    Boolean,
  );
  const codes = new Set([
    "ENOTFOUND",
    "EAI_AGAIN",
    "ECONNREFUSED",
    "ECONNRESET",
    "ETIMEDOUT",
    "ENETUNREACH",
    "EHOSTUNREACH",
    "EPERM",
    "EACCES",
    "UND_ERR_CONNECT_TIMEOUT",
    "UND_ERR_SOCKET",
    "CERT_HAS_EXPIRED",
    "DEPTH_ZERO_SELF_SIGNED_CERT",
    "SELF_SIGNED_CERT_IN_CHAIN",
    "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
    "ERR_TLS_CERT_ALTNAME_INVALID",
  ]);
  const cause = causes.find((item) => codes.has(item.code));
  const code =
    cause?.code ??
    (error?.name === "TimeoutError"
      ? "ETIMEDOUT"
      : error?.name === "AbortError"
        ? "ABORTED"
        : "NETWORK_ERROR");
  const hostname =
    typeof cause?.hostname === "string" &&
    /^[a-zA-Z0-9.:[\]_-]{1,253}$/.test(cause.hostname)
      ? cause.hostname
      : url.hostname;
  let detail =
    "The connection failed. Check this computer's connection and the MCP process's network settings.";
  if (["ENOTFOUND", "EAI_AGAIN"].includes(code))
    detail =
      "DNS lookup failed. Check the hostname, this computer's DNS resolver, and the MCP process's network settings. This error alone does not prove sandbox blocking.";
  else if (["EPERM", "EACCES"].includes(code))
    detail =
      "The runtime denied a network operation. Check the permissions of the process running this MCP.";
  else if (["ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT"].includes(code))
    detail =
      "The connection timed out. Check routing, firewall, VPN, and proxy settings.";
  else if (code === "ABORTED") detail = "The request was cancelled.";
  else if (code.includes("CERT") || code.includes("SELF_SIGNED"))
    detail =
      "TLS certificate verification failed. Check the certificate and any HTTPS inspection proxy.";
  return { code, hostname, detail };
}

export function apiConfig(env = process.env) {
  if (!env.RECIPE_BOOK_API_URL || !env.RECIPE_BOOK_API_KEY)
    throw new Error(
      "Set RECIPE_BOOK_API_URL and RECIPE_BOOK_API_KEY in your local MCP environment file",
    );
  const url = new URL(env.RECIPE_BOOK_API_URL);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))
    throw new Error("Use HTTPS for remote APIs");
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname.replace(/\/$/, "") !== "/api/admin"
  )
    throw new Error(
      "RECIPE_BOOK_API_URL must end in /api/admin, without credentials, query or fragment",
    );
  if (
    env.RECIPE_BOOK_READ_ONLY !== undefined &&
    !["true", "false"].includes(env.RECIPE_BOOK_READ_ONLY)
  )
    throw new Error("RECIPE_BOOK_READ_ONLY must be true or false");
  return {
    baseUrl: url.href.replace(/\/$/, ""),
    apiKey: env.RECIPE_BOOK_API_KEY,
    readOnly: env.RECIPE_BOOK_READ_ONLY === "true",
  };
}

export function createApi(config, fetcher = fetch) {
  return async function request(
    method,
    path,
    { query = {}, body, form, signal, timeoutMs = 45_000 } = {},
  ) {
    const route = findRoute(method, path);
    if (config.readOnly && method !== "GET")
      throw new Error("This MCP connection has read access only");
    if (route.upload !== Boolean(form))
      throw new Error(
        route.upload
          ? "Use api_upload for this route"
          : "This route accepts JSON, not a file",
      );
    if (route.schema) {
      // Validate against the same DTOs as the backend, but send the original input.
      const parsed = route.schema.safeParse(body);
      if (!parsed.success)
        throw new Error(
          `Invalid request body: ${JSON.stringify(parsed.error.issues)}`,
        );
    } else if (body !== undefined)
      throw new Error("This route does not accept a JSON body");
    const url = new URL(config.baseUrl + path);
    for (const [key, value] of Object.entries(query))
      url.searchParams.set(key, String(value));
    let response;
    let responseText;
    try {
      response = await fetcher(url, {
        method,
        headers: {
          authorization: `Bearer ${config.apiKey}`,
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
        redirect: "error",
        signal: AbortSignal.any([
          AbortSignal.timeout(timeoutMs),
          ...(signal ? [signal] : []),
        ]),
      });
      responseText = await response.text();
    } catch (cause) {
      const { code, hostname, detail } = networkFailure(cause, url);
      const error = new Error(
        `API request failed: ${method} ${path}. ${code} for ${hostname}. ${detail} Writes are not retried automatically.`.replaceAll(
          config.apiKey,
          "[redacted]",
        ),
      );
      error.code = code;
      error.hostname = hostname;
      throw error;
    }
    const text = responseText.replaceAll(config.apiKey, "[redacted]");
    let data;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!response.ok) {
      const error = new Error(
        `API HTTP ${response.status}: ${typeof data === "string" ? data : JSON.stringify(data)}`,
      );
      error.status = response.status;
      throw error;
    }
    return data;
  };
}
