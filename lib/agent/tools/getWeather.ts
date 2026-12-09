import { AgentToolDefinition } from "../mcp/registry";
import { getWeatherConnector } from "../mcp/connectors";

export const getWeatherTool: AgentToolDefinition<{
  city: string;
  dateFrom: string;
  dateTo?: string;
}> = {
  name: "get_weather",
  description: "调用和风天气 QWeather 实时查询目的地 7 日逐日天气预报、官方气象灾害预警与法定节假日安排（需配置和风 API Key）",
  parameters: {
    type: "object",
    properties: {
      city: { type: "string", description: "目的地城市或区县名，如 北京 / 天津 / 杭州" },
      dateFrom: { type: "string", description: "出发日期，YYYY-MM-DD" },
      dateTo: { type: "string", description: "返程日期，YYYY-MM-DD（可选）" },
    },
    required: ["city", "dateFrom"],
  },
  handler: async (args, ctx) => {
    const connector = getWeatherConnector(ctx?.connectorConfig);
    return connector.getWeather(args.city, args.dateFrom, args.dateTo);
  },
};
