import { AgentToolDefinition } from "../mcp/registry";
import { getKnowledgeConnector, SearchKnowledgeParams } from "../mcp/connectors";

export const searchKnowledgeTool: AgentToolDefinition<SearchKnowledgeParams> = {
  name: "search_knowledge",
  description: "检索研学知识库：课程标准、课程案例、安全规范、政策文件、历史方案",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string" },
      type: {
        type: "string",
        enum: ["课标", "课程案例", "安全规范", "政策", "历史方案", "目的地资料", "全部"],
      },
      grade: { type: "string" },
      topK: { type: "integer", default: 5 },
    },
    required: ["query"],
  },
  handler: async (args, ctx) => {
    const connector = getKnowledgeConnector(ctx?.connectorConfig);
    return connector.search(args);
  },
};
