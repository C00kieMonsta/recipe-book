import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs, parseEnv } from "node:util";

export function serverConfig(original, { node, server, credentials }) {
  if (/^\s*mcp_servers(?:\s*=|\.recipe-book\.)/m.test(original))
    throw new Error(
      "This config uses inline or dotted MCP settings. Register recipe-book through Codex settings instead.",
    );
  const lines = [];
  let remove = false;
  for (const line of original.split(/\r?\n/)) {
    const header = line.match(/^\s*\[\[?([^\]\n]+)\]\]?\s*(?:#.*)?$/);
    if (header)
      remove =
        /^mcp_servers\.(?:recipe-book|"recipe-book"|'recipe-book')(?:\.|$)/.test(
          header[1].trim().replace(/\s*\.\s*/g, "."),
        );
    if (!remove) lines.push(line);
  }
  return `${lines.join("\n").trimEnd()}\n\n[mcp_servers.recipe-book]\ncommand = ${JSON.stringify(node)}\nargs = ${JSON.stringify(["--use-env-proxy", server, "--credentials", credentials])}\ncwd = ${JSON.stringify(dirname(server))}\nenvironment_id = "local"\nenv_vars = ["HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy", "NODE_EXTRA_CA_CERTS"]\nenabled = true\nstartup_timeout_sec = 15\ntool_timeout_sec = 60\n`;
}

export function install(
  {
    directory = dirname(fileURLToPath(import.meta.url)),
    codexHome = process.env.CODEX_HOME || join(homedir(), ".codex"),
    checkOnly = false,
  } = {},
  execute = spawnSync,
) {
  const [major, minor, patch] = process.versions.node.split(".").map(Number);
  if (major !== 24 || minor < 22 || (minor === 22 && patch < 1))
    throw new Error(
      "Use Node.js 24.22.1 or a newer 24.x release. With nvm: nvm install 24 && nvm use 24",
    );
  const server = resolve(directory, "server.mjs");
  const credentials = resolve(directory, ".env.mcp.local");
  if (!existsSync(server) || !existsSync(credentials))
    throw new Error(
      "Keep server.mjs, setup.mjs, and .env.mcp.local in the same folder",
    );
  chmodSync(credentials, 0o600);
  const secret = parseEnv(
    readFileSync(credentials, "utf8"),
  ).RECIPE_BOOK_API_KEY;
  const checked = execute(
    process.execPath,
    ["--use-env-proxy", server, "--credentials", credentials, "--check"],
    { encoding: "utf8", timeout: 30_000, maxBuffer: 128 * 1024 },
  );
  const rawOutput = `${checked.stdout || ""}\n${checked.stderr || ""}`;
  const safeOutput = secret
    ? rawOutput.replaceAll(secret, "[redacted]")
    : rawOutput;
  if (checked.error || checked.status !== 0)
    throw new Error(
      `The connection check failed. Codex settings were not changed.\n${safeOutput.trim()}`,
    );
  let report;
  try {
    report = JSON.parse(checked.stdout);
  } catch {
    throw new Error(
      "The connection check returned an invalid report. Codex settings were not changed.",
    );
  }
  if (report.ok !== true)
    throw new Error(
      `The connection check failed. Codex settings were not changed.\n${safeOutput.trim()}`,
    );
  if (checkOnly) return { report, configured: false };
  mkdirSync(codexHome, { recursive: true, mode: 0o700 });
  const configPath = join(codexHome, "config.toml");
  const original = existsSync(configPath)
    ? readFileSync(configPath, "utf8")
    : "";
  const updated = serverConfig(original, {
    node: process.execPath,
    server,
    credentials,
  });
  if (original)
    writeFileSync(`${configPath}.before-recipe-book-${Date.now()}`, original, {
      flag: "wx",
      mode: 0o600,
    });
  const nextPath = `${configPath}.recipe-book-${Date.now()}`;
  writeFileSync(nextPath, updated, { mode: 0o600, flag: "wx" });
  renameSync(nextPath, configPath);
  return { report, configured: true, configPath };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const { values } = parseArgs({
      options: {
        "check-only": { type: "boolean", default: false },
        "codex-home": { type: "string" },
      },
    });
    const result = install({
      checkOnly: values["check-only"],
      ...(values["codex-home"] ? { codexHome: values["codex-home"] } : {}),
    });
    console.log(JSON.stringify(result, null, 2));
    if (result.configured)
      console.log(
        "Production API and key verified. Restart Codex, then use recipe-book's api_diagnostics tool to verify the app's runtime.",
      );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
