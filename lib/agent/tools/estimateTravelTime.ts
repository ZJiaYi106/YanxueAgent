import { AgentToolDefinition } from "../mcp/registry";
import { getMapConnector } from "../mcp/connectors";

export const estimateTravelTimeTool: AgentToolDefinition<{
  from: string;
  to: string;
  mode?: "大巴" | "高铁" | "飞机" | "步行";
}> = {
  name: "estimate_travel_time",
  description: "估算两地间车程时间与距离",
  parameters: {
    type: "object",
    properties: {
      from: { type: "string" },
      to: { type: "string" },
      mode: { type: "string", enum: ["大巴", "高铁", "飞机", "步行"] },
    },
    required: ["from", "to"],
  },
  handler: async (args, ctx) => {
    const connector = getMapConnector(ctx?.connectorConfig);
    return connector.estimateTravelTime(args.from, args.to, args.mode || "大巴");
  },
};
