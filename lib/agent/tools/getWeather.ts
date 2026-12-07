import { AgentToolDefinition } from "../mcp/registry";
import { getWeatherConnector } from "../mcp/connectors";

export const getWeatherTool: AgentToolDefinition<{
  city: string;
  dateFrom: string;
  dateTo?: string;
}> = {
  name: "get_weather",
  description: "查询目的地在指定日期的天气/气候与节假日信息",
  parameters: {
    type: "object",
    properties: {
      city: { type: "string" },
      dateFrom: { type: "string" },
      dateTo: { type: "string" },
    },
    required: ["city", "dateFrom"],
  },
  handler: async (args, ctx) => {
    const connector = getWeatherConnector(ctx?.connectorConfig);
    return connector.getWeather(args.city, args.dateFrom, args.dateTo);
  },
};
