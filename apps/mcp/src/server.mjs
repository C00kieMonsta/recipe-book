import { readFile, stat } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createApi } from "./api.mjs";
import { catalogue } from "./catalogue.mjs";
import { diagnose } from "./diagnostics.mjs";

const result = (data) => ({
  content: [{ type: "text", text: JSON.stringify(data) }],
});
const pathField = z
  .string()
  .describe(
    "Relative path from api_routes. Replace :id with the actual id. Example: /ingredients",
  );
const queryField = z
  .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
  .optional();
const readAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export function createServer(config, fetcher) {
  const api = createApi(config, fetcher);
  const server = new McpServer(
    { name: "recipe-book", version: "1.0.0" },
    {
      instructions:
        "Manage La Table d'Amélie through its API. Start with api_routes for routes and input schemas. Read existing records before editing. Ingredients use storage=fresh or dry; frozen food belongs with fresh, pantry goods with dry. Use PATCH for partial changes. Tool errors are failures. Never retry a write without checking its result. Credentials stay in local configuration. Respect the user's requested scope.",
    },
  );
  const handle = (fn) => async (args, extra) => {
    try {
      return result(await fn(args, extra));
    } catch (error) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: error.message.replaceAll(config.apiKey, "[redacted]"),
          },
        ],
      };
    }
  };
  server.registerTool(
    "api_diagnostics",
    {
      description:
        "Check the actual MCP runtime's DNS, API health, and API key authentication. Reports the configured hostname and network error codes without credentials. Use this tool when a connection fails. A successful check performs no writes.",
      inputSchema: z.object({}),
      annotations: readAnnotations,
    },
    handle(() => diagnose(config, { fetcher })),
  );
  server.registerTool(
    "api_routes",
    {
      description:
        "Discover supported API operations and their request schemas. Filter by resource (ingredients, recipes, events, grocery-lists, clients, offers, offer-documents, ledger, stock, planning, settings).",
      inputSchema: z.object({
        resource: z.string().optional(),
        includeSchemas: z.boolean().default(false),
      }),
      annotations: readAnnotations,
    },
    handle(({ resource, includeSchemas }) => ({
      apiUrl: config.baseUrl,
      readOnly: config.readOnly,
      routes: catalogue(resource, includeSchemas, config.readOnly),
    })),
  );
  server.registerTool(
    "api_get",
    {
      description:
        "Read data from the Recipe Book API. Use api_routes to discover paths. Query parameters are passed separately.",
      inputSchema: z.object({ path: pathField, query: queryField }),
      annotations: readAnnotations,
    },
    handle(({ path, query }, { signal }) =>
      api("GET", path, { query, signal }),
    ),
  );
  if (!config.readOnly) {
    server.registerTool(
      "api_write",
      {
        description:
          "Create or update records, import data, or invoke actions. Use api_routes with includeSchemas=true before writing. PATCH updates fields; PUT replaces data. POST actions may create records, consume stock, merge ingredients, or lock accounting months.",
        inputSchema: z.object({
          method: z.enum(["POST", "PATCH", "PUT"]),
          path: pathField,
          query: queryField,
          body: z.unknown().optional(),
        }),
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      handle(({ method, path, query, body }, { signal }) =>
        api(method, path, { query, body, signal }),
      ),
    );
    server.registerTool(
      "api_delete",
      {
        description:
          "Delete a record or attachment. Check its id and the user's intent before deleting.",
        inputSchema: z.object({ path: pathField }),
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      handle(({ path }, { signal }) => api("DELETE", path, { signal })),
    );
    server.registerTool(
      "api_upload",
      {
        description:
          "Upload a local file as multipart form-data. Supports recipe photos, event attachments, brand images, invoice inbox uploads, and brochure PDF templates. Backend file limits apply.",
        inputSchema: z.object({
          path: pathField,
          file: z.string().describe("Absolute path to the local file"),
          contentType: z
            .string()
            .describe("MIME type, for example application/pdf or image/png"),
        }),
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      handle(async ({ path, file, contentType }, { signal }) => {
        if (!isAbsolute(file))
          throw new Error("Use an absolute local file path");
        const info = await stat(file);
        if (!info.isFile() || info.size > 20 * 1024 * 1024)
          throw new Error("Choose a regular file no larger than 20 MiB");
        const form = new FormData();
        form.append(
          "file",
          new Blob([await readFile(file)], { type: contentType }),
          basename(file),
        );
        return api("POST", path, { form, signal });
      }),
    );
  }
  return server;
}
