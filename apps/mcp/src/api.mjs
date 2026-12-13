import { findRoute } from "./catalogue.mjs";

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
    { query = {}, body, form, signal } = {},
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
          AbortSignal.timeout(45_000),
          ...(signal ? [signal] : []),
        ]),
      });
    } catch {
      throw new Error(
        `API request failed: ${method} ${path}. Check the API URL, connection, and backend status. Writes are not retried automatically.`,
      );
    }
    const text = (await response.text()).replaceAll(
      config.apiKey,
      "[redacted]",
    );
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
