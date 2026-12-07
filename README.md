# 研学 Agent — 研学旅行项目智能规划与联调联控工作台

面向研学机构、旅行社计调与学校研学课程设计师的一站式智能规划助手。通过 **六步递进工作流** 与 **六大 Agent 核心架构模块**，实现从一句自然语言需求录入，到共享商库联调报价、11 章《研学方案》在线精修、学生/教师双版《研学手册》翻页编撰，再到 Reflection 反思质检与 Word/PDF/Excel/ZIP 全套打包交付的闭环。

---

## 一、快速启动

```bash
# 1. 安装依赖
npm install

# 2. （可选）复制环境变量并填写大模型 Key；不配置 Key 时自动启用完整智能 Mock 模式，可无障碍演示全部六步流程
cp .env.example .env.local

# 3. 启动本地开发服务器
npm run dev
```

打开浏览器访问 `http://localhost:3000` 即可使用（推荐桌面宽屏 ≥1280px）。你也可以随时在页面右上角点击 **「设置」** 动态配置大模型 `BASE_URL / API_KEY / MODEL`（支持 DeepSeek、通义千问、Kimi、OpenAI 等兼容接口）及机构页眉档案。

---

## 二、六步工作流与 Agent 六大架构对应关系

| 步骤 | 工作区核心卡片 | 核心交互与能力 | 对应代码模块 |
| :--- | :--- | :--- | :--- |
| **① 需求采集** | `components/steps/Step1Form.tsx` | 对话框自然语言抽取预填表单、高亮缺失必填项、师生比合规实时计算、样板一键载入 | `lib/agent/intake.ts`、`lib/agent/prompts/intake.ts` |
| **② 智能规划** | `components/steps/Step2Plan.tsx` | 六维可勾选/编辑/排序清单；对话提出局部修改（如“把第二天下午换成科技馆”）自动局部更新并高亮 | `lib/agent/planner.ts`、`lib/agent/reasoning.ts` |
| **③ 资源匹配** | `components/steps/Step3Resources.tsx` | 调用共享商库与知识库匹配基地/住宿/交通/餐饮/导师/保险/物料候选，切换候选实时重算预算表，超支自动标红与一键降本 | `lib/agent/mcp/registry.ts`、`lib/agent/tools/*` |
| **④ 研学方案** | `components/steps/Step4Proposal.tsx` | 11 个标准章节逐段流式生成，集成 TipTap 富文本与 Markdown 双模编辑，支持单章重写/扩写/精简及上游变更增量同步 | `lib/agent/generator.ts`、`lib/agent/prompts/proposal.ts` |
| **⑤ 研学手册** | `components/steps/Step5Handbook.tsx` | 学生版（探究任务单/观察记录/安全守则）与教师带队版（15分钟流程表/点名与应急图）仿真小册子翻页预览 | `lib/agent/generator.ts`、`lib/agent/prompts/handbook.ts` |
| **⑥ 校验交付** | `components/steps/Step6Review.tsx` | 硬规则（师生比/预算差额/周一闭馆/必备章节）+ 软审查五维评分，支持问题项「一键修复」（最多2轮），导出 `.docx` / `PDF` / `.xlsx` / `.zip` 并归档写入长期记忆 | `lib/agent/reflection.ts`、`lib/export/exporter.ts`、`lib/agent/memory.ts` |

---

## 三、目录结构

```text
├── app/
│   ├── page.tsx                        # 三栏主工作台（对话区 25% | 工作区 45% | Agent透视面板 30%）
│   ├── api/chat/route.ts               # 流式对话、意图抽取与局部规划修改接口
│   ├── api/agent/step/route.ts         # 各步骤结构化生成、ReAct 推理与 Reflection 修复接口
│   └── api/export/route.ts             # Word (.docx) / Excel (.xlsx) / ZIP 打包导出接口
├── components/
│   ├── chat/ChatPanel.tsx              # 流式消息流、智能确认按钮与快捷指令栏
│   ├── workflow/                       # TopNav 顶栏、Stepper 六步进度条、设置与历史项目弹窗
│   ├── steps/                          # Step1Form ~ Step6Review + TipTapSectionEditor
│   └── inspector/AgentInspector.tsx    # Planner / Reasoning / Tool / Memory / Reflection 五栏透视
├── lib/
│   ├── agent/
│   │   ├── prompts/                    # C1~C9 集中化提示词模板
│   │   ├── mcp/                        # ToolRegistry 与 Supplier/Knowledge/Weather/Map 连接器
│   │   ├── tools/                      # 7 个标准工具定义（search_supplier / calc_budget 等）
│   │   ├── llm.ts                      # OpenAI 兼容模型封装 + Zod 结构化校验自动重试
│   │   ├── intake.ts / planner.ts / reasoning.ts / generator.ts / reflection.ts / memory.ts
│   ├── export/exporter.ts              # 带封面、目录、机构页眉页脚与表格样式的 docx/xlsx/zip 生成器
│   └── store/projectStore.ts           # Zustand 持久化状态与上下游过期传播逻辑
├── mock/
│   ├── suppliers.json                  # 北京 / 西安 / 杭州 / 全国 多品类实操级共享商库数据
│   └── knowledge.json                  # 教育部研学政策、2022新课标、LB/T 054 安全规范与历史优秀案例
└── types/                              # 全局 TypeScript 类型与 Zod Schema
```

---

## 四、接入真实「共享商库」与「知识库」步骤

业务代码完全解耦于底层数据源，只依赖 `lib/agent/mcp/registry.ts` 中的 `ToolRegistry`。对接真实后端接口时无需修改任何 Agent 逻辑与前端组件：

1. 在 `.env.local` 或右上角 **「设置 → 共享商库 & 知识库连接器」** 中将数据源切换为 `http`：
   ```env
   DATA_SOURCE=http
   SUPPLIER_API_BASE=https://your-domain.com/supplier/v1
   KB_API_BASE=https://your-domain.com/kb/v1
   API_TOKEN=your_bearer_token
   ```
2. 按需在 `lib/agent/mcp/connectors/supplierConnector.ts`（`HttpSupplierConnector`）与 `knowledgeConnector.ts`（`HttpKnowledgeConnector`）中核对字段映射：
   - **共享商库检索**：`GET {SUPPLIER_API_BASE}/suppliers?category=&city=&keywords=&capacityMin=&tags=&size=`
   - **供应商详情**：`GET {SUPPLIER_API_BASE}/suppliers/{id}`
   - **档期与联控报价**：`POST {SUPPLIER_API_BASE}/suppliers/{id}/availability`
   - **资源预占 / 释放**：`POST {SUPPLIER_API_BASE}/holds`、`DELETE {SUPPLIER_API_BASE}/holds/{holdId}`
   - **知识库向量检索**：`POST {KB_API_BASE}/search`

---

## 五、接入 WorkBuddy 桌面端（实时回显方案与手册）

本项目内置 **本地共享目录监听 + 标准 MCP 连接器 + Outbound Webhook + Skill 模板** 全通道协同引擎，支持在 WorkBuddy 中生成 **Word (`.docx`) / PPT (`.pptx`) / PDF (`.pdf`) / Markdown (`.md`)** 研学方案与手册并在网页端实时渲染预览：

1. **方式一：零配置本地目录协同（推荐快速上手）**
   - 点击页面顶栏 **「⚡ WorkBuddy」** 按钮 → 点击 **「同步项目需求给 WorkBuddy」**（自动导出到 `workbuddy-sync/context/current-project-brief.md`）。
   - 在 WorkBuddy 中授权 `workbuddy-sync` 目录并复制弹窗内生成的任务指令；WorkBuddy 将生成的 `.docx` / `.pptx` / `.pdf` / `.md` 保存至 `workbuddy-sync/inbox/` 后，网页端每 2.5 秒自动解析并在第四步/第五步画布实时展示。
2. **方式二：自定义 MCP 连接器（双向工具调用）**
   - 在 WorkBuddy「连接器 → 自定义连接器 / `mcp.json`」中填入：
     ```json
     {
       "mcpServers": {
         "study-tour-agent": {
           "command": "node",
           "args": ["/绝对路径/mcp-server/workbuddy-mcp.mjs"]
         }
       }
     }
     ```
   - 接入后 WorkBuddy 自动拥有 `get_study_tour_project`、`push_study_tour_proposal`、`push_study_tour_handbook`、`list_synced_deliverables` 四个原生工具。
3. **方式三：导入技能与 Webhook 推送**
   - 可将 `workbuddy-sync/SKILL.md` 直接导入 WorkBuddy「技能」中心，或通过 `POST http://localhost:3000/api/workbuddy/webhook` 直接推送 Markdown 或 Base64 二进制文档。

