import { AgentToolDefinition } from "../mcp/registry";
import { getMapConnector } from "../mcp/connectors";

export const estimateTravelTimeTool: AgentToolDefinition<{
  from: string;
  to: string;
  mode?: "大巴" | "高铁" | "飞机" | "步行";
}> = {
  name: "estimate_travel_time",
  description: "调用高德开放平台 Web 服务实时查询两地间公路里程、行驶时长与安全行车提示（需配置高德 Web 服务 Key）",
  parameters: {
    type: "object",
    properties: {
      from: { type: "string", description: "出发地名称或地址，如 天津市南开中学" },
      to: { type: "string", description: "目的地名称或地址，如 北京国家博物馆" },
      mode: { type: "string", enum: ["大巴", "高铁", "飞机", "步行"] },
    },
    required: ["from", "to"],
  },
  handler: async (args, ctx) => {
    const connector = getMapConnector(ctx?.connectorConfig);
    return connector.estimateTravelTime(args.from, args.to, args.mode || "大巴");
  },
};
