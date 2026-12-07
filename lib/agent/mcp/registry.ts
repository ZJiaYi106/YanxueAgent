import { ToolCallLog } from "@/types/project";
import { generateId } from "@/lib/utils";
import { ConnectorRuntimeConfig } from "./connectors/types";

export interface ToolContext {
  connectorConfig?: ConnectorRuntimeConfig;
  onToolLog?: (log: ToolCallLog) => void;
}

export interface AgentToolDefinition<TArgs = Record<string, unknown>, TResult = unknown> {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  handler: (args: TArgs, ctx?: ToolContext) => Promise<TResult>;
}

export class ToolRegistry {
  private tools = new Map<string, AgentToolDefinition<any, any>>();

  register<TArgs, TResult>(tool: AgentToolDefinition<TArgs, TResult>): void {
    this.tools.set(tool.name, tool);
  }

  list(): AgentToolDefinition[] {
    return Array.from(this.tools.values());
  }

  getSchemas(): Array<{ name: string; description: string; parameters: Record<string, unknown> }> {
    return this.list().map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    }));
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  async call<TResult = unknown>(
    name: string,
    args: Record<string, unknown>,
    ctx?: ToolContext
  ): Promise<{ result: TResult; log: ToolCallLog }> {
    const tool = this.tools.get(name);
    const start = Date.now();
    if (!tool) {
      const errorLog: ToolCallLog = {
        id: generateId("tool"),
        tool: name,
        input: args,
        output: { error: `未找到注册工具: ${name}` },
        durationMs: 0,
        status: "error",
        timestamp: new Date().toISOString(),
      };
      ctx?.onToolLog?.(errorLog);
      throw new Error(`未找到注册工具: ${name}`);
    }

    try {
      const result = (await tool.handler(args, ctx)) as TResult;
      const log: ToolCallLog = {
        id: generateId("tool"),
        tool: name,
        input: args,
        output: result,
        durationMs: Math.max(1, Date.now() - start),
        status: "success",
        timestamp: new Date().toISOString(),
      };
      ctx?.onToolLog?.(log);
      return { result, log };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      const log: ToolCallLog = {
        id: generateId("tool"),
        tool: name,
        input: args,
        output: { error: message },
        durationMs: Math.max(1, Date.now() - start),
        status: "error",
        timestamp: new Date().toISOString(),
      };
      ctx?.onToolLog?.(log);
      throw err;
    }
  }
}

export const globalToolRegistry = new ToolRegistry();
