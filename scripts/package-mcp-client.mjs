import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, parseEnv } from "node:util";

const root = fileURLToPath(new URL("../", import.meta.url));
const { values } = parseArgs({
  options: {
    credentials: { type: "string", default: ".env.mcp.local" },
    output: { type: "string", default: "logs/recipe-book-mcp-client" },
  },
});
const output = resolve(values.output);
if (existsSync(output) || existsSync(output + ".zip"))
  throw new Error(
    "The output folder or archive already exists. Choose another --output path.",
  );
const credentials = parseEnv(readFileSync(resolve(values.credentials), "utf8"));
if (
  !credentials.RECIPE_BOOK_API_URL ||
  !/^rbk_[A-Za-z0-9_-]{43}$/.test(credentials.RECIPE_BOOK_API_KEY || "")
)
  throw new Error(
    "The credential file must contain the production API URL and an API key",
  );
const url = new URL(credentials.RECIPE_BOOK_API_URL);
if (
  url.href.replace(/\/$/, "") !==
  "https://d1vq7za6dlbnsc.cloudfront.net/api/admin"
)
  throw new Error("This package must target the production API");
const frontend = createRequire(
  new URL("../apps/frontend/package.json", import.meta.url),
);
const vite = createRequire(frontend.resolve("vite/package.json"));
const { build } = vite("esbuild");
const backend = createRequire(
  new URL("../apps/backend/package.json", import.meta.url),
);
const { zipSync } = backend("fflate");
mkdirSync(output, { recursive: true, mode: 0o700 });
await build({
  absWorkingDir: root,
  entryPoints: [join(root, "apps/mcp/src/index.mjs")],
  outfile: join(output, "server.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  banner: {
    js: 'import { createRequire as recipeBookRequire } from "node:module"; const require = recipeBookRequire(import.meta.url);',
  },
  logLevel: "silent",
});
copyFileSync(
  join(root, "apps/mcp/client/setup.mjs"),
  join(output, "setup.mjs"),
);
const cleanEnv = `RECIPE_BOOK_API_URL=${url.href.replace(/\/$/, "")}\nRECIPE_BOOK_API_KEY=${credentials.RECIPE_BOOK_API_KEY}\nRECIPE_BOOK_READ_ONLY=${credentials.RECIPE_BOOK_READ_ONLY === "true"}\n`;
writeFileSync(join(output, ".env.mcp.local"), cleanEnv, {
  mode: 0o600,
  flag: "wx",
});
const readme = `Recipe Book MCP\n\nThis folder includes a private API key. Transfer it only to the intended person.\n\n1. Keep this folder in a permanent location on the other laptop.\n2. Use Node.js 24.22.1 or a newer 24.x release.\n3. Open Terminal in this folder and run: node setup.mjs\n4. Restart Codex. Ask it to call recipe-book's api_diagnostics tool.\n\nThe setup checks this laptop's DNS, production API, and API key before registering the MCP. It uses this laptop's paths and keeps a backup of existing Codex settings. No Git checkout or pnpm install is needed. It does not import or change recipes.\n\nIf setup reports a connection failure, send its report. The report does not include the API key.\nTo check without changing configuration: node setup.mjs --check-only\n\nFrontend: https://dhtfquexi7ws4.cloudfront.net\nAPI: https://d1vq7za6dlbnsc.cloudfront.net/api/admin\nThe API hostname must be reachable from the MCP runtime.\n`;
writeFileSync(join(output, "README.txt"), readme);
const files = ["server.mjs", "setup.mjs", ".env.mcp.local", "README.txt"];
const archive = zipSync(
  Object.fromEntries(
    files.map((file) => [
      "recipe-book-mcp-client/" + file,
      [
        new Uint8Array(readFileSync(join(output, file))),
        { attrs: (0o100600 << 16) >>> 0 },
      ],
    ]),
  ),
);
writeFileSync(output + ".zip", archive, { mode: 0o600, flag: "wx" });
chmodSync(join(output, ".env.mcp.local"), 0o600);
console.log(`Portable MCP client created: ${output + ".zip"}`);
console.log(
  "Includes the selected private credential file. No credentials were printed. Run node setup.mjs on the destination laptop.",
);
