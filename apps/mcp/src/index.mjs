import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { apiConfig } from "./api.mjs";
import { createServer } from "./server.mjs";

try {
  const server = createServer(apiConfig());
  await server.connect(new StdioServerTransport());
} catch (error) {
  console.error(`Recipe Book MCP: ${error.message}`);
  process.exitCode = 1;
}
