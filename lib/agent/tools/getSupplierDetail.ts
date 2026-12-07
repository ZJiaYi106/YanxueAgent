import { AgentToolDefinition } from "../mcp/registry";
import { getSupplierConnector } from "../mcp/connectors";

export const getSupplierDetailTool: AgentToolDefinition<{ supplierId: string }> = {
  name: "get_supplier_detail",
  description: "获取供应商详情（资质、价格政策、联系方式、图片）",
  parameters: {
    type: "object",
    properties: {
      supplierId: { type: "string" },
    },
    required: ["supplierId"],
  },
  handler: async (args, ctx) => {
    const connector = getSupplierConnector(ctx?.connectorConfig);
    return connector.getSupplierDetail(args.supplierId);
  },
};
