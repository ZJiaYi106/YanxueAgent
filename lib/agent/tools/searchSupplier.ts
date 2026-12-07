import { AgentToolDefinition } from "../mcp/registry";
import { getSupplierConnector, SearchSupplierParams } from "../mcp/connectors";

export const searchSupplierTool: AgentToolDefinition<SearchSupplierParams> = {
  name: "search_supplier",
  description: "在真实合作单位与供应商库中检索匹配供应商",
  parameters: {
    type: "object",
    properties: {
      category: {
        type: "string",
        enum: ["基地景点", "旅行社", "住宿", "交通", "餐饮", "讲师导师", "保险", "物料"],
      },
      city: { type: "string" },
      keywords: { type: "string" },
      tags: { type: "array", items: { type: "string" }, description: "如 红色教育/科技创新/自然生态" },
      limit: { type: "integer", default: 10 },
    },
  },
  handler: async (args, ctx) => {
    const connector = getSupplierConnector(ctx?.connectorConfig);
    return connector.searchSuppliers(args);
  },
};
