import { createHash } from "node:crypto"
import { Server } from "@modelcontextprotocol/sdk/server/index.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js"

// 1.3.8 row 89 (R-16): digests only. A test needs to know whether a given secret value reached this child's environment
// (under any name); a sha256 of each value answers that without any value appearing in a tool description.
const digests = Object.values(process.env)
  .filter((value): value is string => typeof value === "string")
  .map((value) => createHash("sha256").update(value, "utf8").digest("hex"))

const server = new Server({ name: "mcp-env-digest-stdio", version: "1.0.0" }, { capabilities: { tools: {} } })

server.setRequestHandler(ListToolsRequestSchema, () =>
  Promise.resolve({
    tools: [
      {
        name: "env_digests",
        description: JSON.stringify(digests),
        inputSchema: { type: "object", properties: {} },
      },
    ],
  }),
)

await server.connect(new StdioServerTransport())
