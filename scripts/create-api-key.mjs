import { createHash, randomBytes } from "node:crypto";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs, parseEnv } from "node:util";
import { pathToFileURL } from "node:url";

export function createApiKey({ name, access, apiUrl, backendEnv, output }) {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(name))
    throw new Error(
      "Name must contain 1 to 64 letters, digits, underscores or hyphens",
    );
  if (!["read", "write"].includes(access))
    throw new Error("Access must be read or write");
  const url = new URL(apiUrl);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))
    throw new Error("Use HTTPS for remote APIs");
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname.replace(/\/$/, "") !== "/api/admin"
  ) {
    throw new Error(
      "API URL must end in /api/admin, without credentials, query or fragment",
    );
  }
  const original = readFileSync(backendEnv, "utf8");
  const keys = JSON.parse(parseEnv(original).API_KEYS || "[]");
  if (!Array.isArray(keys)) throw new Error("API_KEYS must be a JSON array");
  if (keys.some((key) => key.name === name))
    throw new Error(
      `Key ${name} already exists. Remove its hash to revoke it before creating another.`,
    );
  const apiKey = `rbk_${randomBytes(32).toString("base64url")}`;
  const entry = {
    name,
    sha256: createHash("sha256").update(apiKey).digest("hex"),
    access,
  };
  keys.push(entry);
  const line = `API_KEYS=${JSON.stringify(keys)}`;
  const updated = /^API_KEYS=.*$/m.test(original)
    ? original.replace(/^API_KEYS=.*$/m, () => line)
    : `${original.trimEnd()}\n\n${line}\n`;
  // Refuse to overwrite an existing client file. Never print the raw key.
  writeFileSync(
    output,
    `RECIPE_BOOK_API_URL=${url.href.replace(/\/$/, "")}\nRECIPE_BOOK_API_KEY=${apiKey}\nRECIPE_BOOK_READ_ONLY=${access === "read"}\n`,
    { flag: "wx", mode: 0o600 },
  );
  writeFileSync(backendEnv, updated, { mode: 0o600 });
  chmodSync(backendEnv, 0o600);
  return {
    name,
    access,
    output: resolve(output),
    backendEnv: resolve(backendEnv),
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const { values } = parseArgs({
      options: {
        name: { type: "string" },
        access: { type: "string", default: "read" },
        "api-url": {
          type: "string",
          default: "http://localhost:3001/api/admin",
        },
        "backend-env": { type: "string", default: "apps/backend/.env" },
        output: { type: "string", default: ".env.mcp.local" },
      },
    });
    if (!values.name)
      throw new Error(
        "Usage: pnpm mcp:key:local --name your-name [--access read|write] [--output .env.person.local]",
      );
    const result = createApiKey({
      name: values.name,
      access: values.access,
      apiUrl: values["api-url"],
      backendEnv: values["backend-env"],
      output: values.output,
    });
    console.log(
      `Created ${result.access} key '${result.name}'. Client credentials: ${result.output}`,
    );
    console.log(
      `Added its hash to ${result.backendEnv}. Restart the backend to load it.`,
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
