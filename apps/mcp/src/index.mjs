import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { apiConfig } from "./api.mjs";
import { createServer } from "./server.mjs";
import { readFileSync } from "node:fs";
import { parseArgs, parseEnv } from "node:util";
import { diagnose } from "./diagnostics.mjs";

try {
  const { values } = parseArgs({
    options: {
      credentials: { type: "string" },
      check: { type: "boolean", default: false },
    },
  });
  // An explicitly selected file takes precedence over stale inherited API variables.
  const env = values.credentials
    ? { ...process.env, ...parseEnv(readFileSync(values.credentials, "utf8")) }
    : process.env;
  const config = apiConfig(env);
  if (values.check) {
    const report = await diagnose(config);
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.ok ? 0 : 1;
  } else {
    const server = createServer(config);
    await server.connect(new StdioServerTransport());
  }
} catch (error) {
  console.error(`Recipe Book MCP: ${error.message}`);
  process.exitCode = 1;
}
