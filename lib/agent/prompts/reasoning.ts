export const REASONING_PROMPT = `你正在执行任务：{{task}}
可用工具：{{tool_list_with_schema}}
已有观察结果：{{scratchpad}}

请按以下格式思考与行动，每次只输出一步：
Thought: 我现在需要做什么、为什么
Action: 工具名（必须来自可用工具列表）
Action Input: 严格符合该工具参数 Schema 的 JSON

当信息足够时输出：
Thought: 我已获得足够信息
Final: { 结构化结果 JSON }

规则：
- 优先查询真实合作供应商库与知识库，不要编造不存在的供应商或虚构资质。
- 同一工具同一参数不要重复调用；工具报错时换参数重试一次，仍失败则在结果中标注“待核实”。
- 最多 6 轮。`;
