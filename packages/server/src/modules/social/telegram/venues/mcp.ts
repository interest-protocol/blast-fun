import { z } from "zod";

import { concurrencyFromEnvironment, createSemaphore } from "@blast/server/lib/concurrency.ts";

// Stateless in-process MCP transport. No session, arbitrary endpoint or tool registration by clients.
const revision = "2026-07-28";
const versionKey = "io.modelcontextprotocol/protocolVersion";
const capabilitiesKey = "io.modelcontextprotocol/clientCapabilities";
const meta = z.object({
  [versionKey]: z.string().max(32),
  [capabilitiesKey]: z.object({}),
  "io.modelcontextprotocol/clientInfo": z
    .object({
      name: z.string().max(128),
      version: z.string().max(64),
    })
    .optional(),
});
const rpc = z.strictObject({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.int(), z.string().max(128)]),
  method: z.string().min(1).max(64),
  params: z.unknown(),
});
const common = z.strictObject({ _meta: meta });
const callParams = common.extend({
  name: z.string().min(1).max(64),
  arguments: z.record(z.string(), z.unknown()).optional(),
});

class VenueReadError extends Error {
  override readonly name = "VenueReadError";
}

export function readTool<Input extends z.ZodObject, Output extends z.ZodObject>(
  name: string,
  description: string,
  input: Input,
  output: Output,
  run: (args: z.output<Input>) => Promise<z.input<Output>>,
) {
  return {
    name,
    input,
    output,
    descriptor: {
      name,
      description,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
      inputSchema: z.toJSONSchema(input, { io: "input" }),
      outputSchema: z.toJSONSchema(output),
    },
    async execute(args: unknown) {
      return output.parse(await run(input.parse(args)));
    },
  };
}

type Tool = ReturnType<typeof readTool>;

export function createToolServer(tools: Tool[], env: Readonly<Record<string, string | undefined>>) {
  const capacity = createSemaphore(
    concurrencyFromEnvironment(env, "BLAST_TELEGRAM_VENUE_CONCURRENCY", 8, 64),
  );
  const registry = new Map(tools.map((tool) => [tool.name, tool]));
  if (registry.size !== tools.length) {
    throw new VenueReadError();
  }

  async function request(message: unknown) {
    const packet = rpc.safeParse(message);
    const id = packet.success ? packet.data.id : null;
    const envelope = { jsonrpc: "2.0", id } as const;
    function error(code: number, message: string, data?: object) {
      return { ...envelope, error: { code, message, ...(data ? { data } : {}) } };
    }
    function complete<T extends object>(value: T) {
      return { ...envelope, result: { resultType: "complete", ...value } };
    }

    if (!packet.success) {
      return error(-32600, "Invalid Request");
    }
    const { method, params } = packet.data;
    const parsed = common.strip().safeParse(params);
    if (!parsed.success) {
      return error(-32602, "Invalid params");
    }
    const requested = parsed.data._meta[versionKey];
    if (requested !== revision) {
      return error(-32022, "Unsupported protocol version", { requested, supported: [revision] });
    }
    if (
      (method === "server/discover" || method === "tools/list") &&
      !common.safeParse(params).success
    ) {
      return error(-32602, "Invalid params");
    }
    if (method === "server/discover") {
      return complete({ supportedVersions: [revision], capabilities: { tools: {} } });
    }
    if (method === "tools/list") {
      return complete({ tools: tools.map((tool) => structuredClone(tool.descriptor)) });
    }
    if (method !== "tools/call") {
      return error(-32601, "Method not found");
    }

    const input = callParams.safeParse(params);
    if (!input.success) {
      return error(-32602, "Invalid params");
    }
    const tool = registry.get(input.data.name);
    if (!tool) {
      return error(-32602, "Unknown tool");
    }
    const release = await capacity.acquire(0).catch(() => null);
    try {
      if (!release) {
        throw new VenueReadError();
      }
      const structuredContent = await tool.execute(input.data.arguments ?? {});
      return complete({
        structuredContent,
        content: [{ type: "text", text: JSON.stringify(structuredContent) }],
      });
    } catch (cause) {
      const text =
        cause instanceof z.ZodError
          ? "Invalid input or market data. Check the asset and amount."
          : "Fresh venue data unavailable. Try again shortly.";
      return complete({ isError: true, content: [{ type: "text", text }] });
    } finally {
      release?.();
    }
  }

  let sequence = 0;
  async function call<I extends z.ZodObject, O extends z.ZodObject>(
    tool: ReturnType<typeof readTool<I, O>>,
    args: z.input<I>,
  ): Promise<z.output<O>> {
    const id = ++sequence;
    const response = await request({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: {
        _meta: {
          [versionKey]: revision,
          [capabilitiesKey]: {},
          "io.modelcontextprotocol/clientInfo": { name: "blast-telegram", version: "1" },
        },
        name: tool.name,
        arguments: args,
      },
    });
    if (
      response.id !== id ||
      !("result" in response) ||
      !("structuredContent" in response.result)
    ) {
      throw new VenueReadError();
    }
    return tool.output.parse(response.result.structuredContent);
  }

  return { request, call };
}
