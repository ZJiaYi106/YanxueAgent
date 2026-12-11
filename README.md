# 研学 Agent（Study Tour Studio）

面向研学机构、旅行社计调与课程设计师的**全栈智能研学策划与多模态交付工作台**（Next.js 14 前后端一体应用）。  
系统坚持**全链路真实数据（零模拟数据）**原则，通过 **六步递进工作流**、**统一大模型语义总控路由**、**无损 OOXML PPTX 手术式精修引擎** 与 **WorkBuddy 全通道协同**，打通从自然语言需求录入、真实合作单位匹配报价、双版方案/手册生成精修，到 Reflection 质检与多格式打包交付的完整闭环。

---

## 一、核心特性

### 1. 六步递进工作流与实时联动
- **① 需求采集 → ② 智能规划 → ③ 资源报价 → ④ 研学方案 → ⑤ 研学手册 → ⑥ 质检交付**，支持自然语言边聊边改、跨步状态同步与过期提示。
- 支持顶部项目切换与 **Apple 堆叠通知式历史项目卡片**，以及 **数字协作工坊（试验品）** 多角色实时协同可视化面板。

### 2. LLM-First 语义总控路由 + 多模态截图 + 展播厅聚焦偏向
- **12 类语义意图统一路由**（`lib/agent/intentRouter.ts`）：自动识别表单写入、单价/数量/供应商指定、行程/物料局部修改、PPTX 手术精修、整页删除、配色换肤、局部修图/重画、版本撤销、预算咨询等意图，容错口语与语音错别字。
- **多模态截图交互**：侧边栏支持粘贴/拖拽截图（双分辨率压缩 + 灯箱放大预览），结合每页完整元素大纲精准定位模块；**最新截图视觉主体优先于历史对话**，避免被旧轮次带偏。
- **展播厅视口聚焦偏向**：实时追踪右侧展播厅「单页放映」当前页或「全部页纵向平铺」中屏幕占比最大的页面（`lib/store/stageViewportStore.ts`），未明写页码时自动偏向当前视口页，并支持随时暂停/恢复锁定。

### 3. 无损 OOXML 幻灯片手术式精修引擎
- **严格按真实放映序解析**：通过 `ppt/presentation.xml` 的 `sldIdLst` 解析页码（`lib/workbuddy/pptxSlideOrder.ts`），绝不错误假设视觉页码等于 `slideN.xml`。
- **原位局部精修（`lib/workbuddy/pptxXmlSurgicalEditor.ts`）**：
  - 原子级区块上下互换/整体平移（`swapVerticalBands` / `shiftBands`），完整携带无文字下划线与底卡且保持总高度守恒；
  - 原位修改文字字体/字号/颜色/加粗/对齐（`updateTextStyles`），内置跨平台书法字体回退链（如 `STXingkai` → macOS `Xingkai SC` / `Kaiti SC`）；
  - 精细填充、平滑渐变层（`addGradientRects`）与发丝细线描边精调（`removeBorder` / `borderWidthPt` / 最低 `0.2pt` 高度）；
  - 自动检测并标注**容器/画布超界**、**文字两两重叠**（「字重了」多音词自动消歧）与 **`[⚠️粗双描边线条]` / `[已极细无描边]`**；
  - **0 字节真实变更守卫 + 单轮大模型自检纠偏**：未产生真实 XML 改动时自动纠偏，仍无变更则诚实中止，杜绝虚假成功汇报；
  - 每次真实写入前自动留存快照（每页保留近 5 份），随时支持自然语言「撤销第 N 页」一键无损还原。
- **原图局部保真编辑（`lib/workbuddy/pptxImageEditor.ts` + `lib/image/nyroImageClient.ts`）**：由大模型自动判断 `in_place_edit`（保留原图画风构图、仅改局部物体/颜色）或 `fresh_generate`（换新画面）；调用 `/images/edits` 前自动转 PNG 并匹配原图比例，支持视觉理解引导提示词与主/备生图号池自动容灾。

### 4. 全链路真实外部数据接入（零模拟数据）
- **真实合作单位库**：基于 `data/suppliers.json`（真实合作单位资质、别称、地区与分类检索，无模拟兜底）。
- **和风天气（QWeather）**：实时获取目的地天气与出行建议（`app/api/weather/live` + `LiquidWeatherCard`）。
- **高德开放平台（Amap Web 服务）**：真实地理编码、行车距离与通行时长测算（`mapConnector.ts`）。
- **研学智库外部 RAG（PageIndex + LLM Wiki）**：实时检索政策/案例/样板文档，内置交互式 Obsidian 风格知识图谱（`ObsidianKnowledgeGraph.tsx`）与方案/手册参考样板选择器。
- **LLM & 图像双通道容灾**：主通道遇到 `401/402/429/5xx/超时` 自动无感切换至 Fallback 通道。

### 5. 安全与访问控制
- 内置管理员登录认证（`middleware.ts` + `lib/auth/`）：`scrypt` 盐值哈希口令校验、HMAC 签名 HTTP-only 会话 Cookie、登录速率限制；`AUTH_REGISTRATION_ENABLED=false` 时服务端强制关闭注册接口。

---

## 二、系统架构概览

```mermaid
flowchart LR
    U["用户对话 / 粘贴截图 / 展播厅视口"] --> C["StudioChatSidebar + stageViewportStore"]
    C --> R["POST /api/chat (LLM 语义总控路由)"]
    R --> F["表单 & 规划写入 (intake / planner / chatWrites)"]
    R --> P["无损 PPTX 精修集群 (Surgical / Image / Style / Deleter / Undo)"]
    R --> T["MCP 工具注册中心 (ToolRegistry)"]
    T --> S["真实合作单位库 (data/suppliers.json)"]
    T --> W["和风天气 QWeather"]
    T --> M["高德地图 Amap"]
    T --> K["外部 RAG 研学智库"]
    P --> WB["WorkBuddy 协同引擎 (WMA / 本地目录 / MCP / Webhook)"]
    WB --> V["PptxVisualViewer / PdfPresentationStage / 交付导出"]
```

---

## 三、六步工作流与核心模块映射

| 步骤 | 前端核心组件 | 核心交互与能力 | 后端 / 引擎模块 |
| :--- | :--- | :--- | :--- |
| **① 需求采集** | `components/steps/Step1Form.tsx` | 自然语言抽取预填表单、文档导入解析、缺失项高亮、师生比合规测算、导出格式偏好 | `lib/agent/intake.ts`、`app/api/intake/import/` |
| **② 智能规划** | `components/steps/Step2Plan.tsx` | 三维目标、日程安排、课程模块、采购资源清单与风险预案；对话直接局部增删改并高亮 | `lib/agent/planner.ts`、`lib/agent/reasoning.ts` |
| **③ 资源报价** | `components/steps/Step3Resources.tsx` | 检索真实合作单位库、勾选/指定供应商、填报单价与老师免单政策、预算实时联动与降本建议 | `lib/agent/mcp/registry.ts`、`lib/agent/tools/*`、`lib/agent/priceQuotes.ts` |
| **④ 研学方案** | `components/steps/Step4Proposal.tsx` | 参考样板选取、WorkBuddy 实时进度卡、横版 PPTX 展播厅预览、TipTap 富文本与说改就改原位精修 | `lib/agent/generator.ts`、`lib/workbuddy/dispatch.ts`、`lib/workbuddy/pptxXmlSurgicalEditor.ts` |
| **⑤ 研学手册** | `components/steps/Step5Handbook.tsx` | 竖版学生/教师《研学手册》PPTX/PDF 演播舞台、单页/平铺视口聚焦偏向、截图局部修图与排版精修 | `components/workbuddy/PptxVisualViewer.tsx`、`lib/workbuddy/pptxImageEditor.ts` |
| **⑥ 质检交付** | `components/steps/Step6Review.tsx` | 硬规则校验（师生比/预算/闭馆/必备项）+ 软审查五维评分、一键修复、`.pptx`/`.docx`/`.pdf`/`.xlsx`/`.zip` 交付与长期记忆归档 | `lib/agent/reflection.ts`、`lib/export/exporter.ts`、`lib/agent/memory.ts` |

---

## 四、快速启动

### 环境要求
- Node.js `>= 18.18`（推荐 Node.js 20 LTS）
- npm `>= 9`

### 1. 安装依赖

```bash
npm install
```

### 2. 配置环境变量

```bash
cp .env.example .env.local
```

生成管理员密码哈希与会话密钥并填入 `.env.local`：

```bash
# 生成 scrypt 密码散列（填入 AUTH_ADMIN_PASSWORD_HASH）
node scripts/hash-auth-password.mjs '你的管理员密码'

# 生成会话签名密钥（填入 AUTH_SECRET）
openssl rand -base64 48
```

按需在 `.env.local` 中补全大模型、生图引擎、和风天气、高德地图、RAG 知识库与 WorkBuddy 配置（详见下方配置表；严禁将 `.env.local` 提交到 Git）。

### 3. 启动前后端一体服务

```bash
npm run dev -- -p 3000
```

打开浏览器访问 `http://localhost:3000`（推荐使用桌面宽屏 `≥ 1280px`），使用管理员账号登录后即可开始使用。大模型、机构档案与外部连接器也可在页面右上角 **「设置」** 中动态查看与覆盖。

> **重要构建提示**：请勿在 `npm run dev` 运行期间执行 `npm run build`。完整生产构建前请先停止 dev server，再执行 `npm run build`，最后重新启动服务，避免 `.next` 开发与生产缓存混杂导致前端 chunk 404 或页面无法 hydration。

---

## 五、环境变量说明（`.env.example`）

| 分类 | 关键变量 | 说明 |
| :--- | :--- | :--- |
| **登录认证（必填）** | `AUTH_ADMIN_USERNAME`、`AUTH_ADMIN_DISPLAY_NAME`、`AUTH_ADMIN_PASSWORD_HASH`、`AUTH_SECRET`、`AUTH_REGISTRATION_ENABLED` | 管理员登录认证；密码必须使用 `scrypt:N:r:p:salt:hash` 格式，默认 `AUTH_REGISTRATION_ENABLED=false` 关闭公开注册 |
| **大模型主/备通道** | `LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL`、`LLM_FALLBACK_*` | OpenAI 兼容接口（DeepSeek / 通义千问 / Kimi / GPT 等），主通道异常自动切容灾通道 |
| **AI 视觉生图主/备通道** | `NYRO_IMAGE_BASE_URL`、`NYRO_IMAGE_API_KEY`、`NYRO_IMAGE_MODEL`、`NYRO_IMAGE_FALLBACK_*` | 支持 `/images/generations` 与 `/images/edits` 局部原图编辑（默认 `gpt-image-2.6`） |
| **实时气象（和风天气）** | `QWEATHER_API_HOST`、`QWEATHER_API_KEY` | 在和风天气控制台创建项目并填写专属 API Host（如 `xxx.re.qweatherapi.com`） |
| **地理与车程（高德地图）** | `AMAP_WEB_SERVICE_KEY` | 高德开放平台「Web 服务」类型 Key，用于地点解析与车程估算 |
| **研学智库（外部 RAG）** | `RAG_BASE_URL`、`RAG_API_TOKEN` | 外部 PageIndex + LLM Wiki 知识库接口 |
| **WorkBuddy 协同** | `WORKBUDDY_WMA_*`、`WORKBUDDY_SYNC_DIR`、`WORKBUDDY_WEBHOOK_TOKEN` | 企业版 WMA OpenAPI、本地共享目录路径（默认 `./workbuddy-sync`）与 Webhook Bearer Token |
| **默认机构档案（可选）** | `ORG_NAME`、`ORG_QUALIFICATION`、`ORG_CONTACT_PHONE` | 服务端默认主机构信息，可在网页「设置」中覆盖 |

---

## 六、项目目录结构

```text
├── app/
│   ├── page.tsx                              # 主工作台入口（侧边对话 + 六步画布 + 顶部工具胶囊）
│   ├── login/ & register/                    # 认证登录与受控注册页面
│   └── api/
│       ├── chat/route.ts                     # 多模态对话、语义路由与 PPTX/规划/表单统一执行入口
│       ├── agent/{step,meta,health}/         # 分步生成、ReAct 推理、Reflection 修复与健康检查
│       ├── auth/{login,logout,me,register}/  # 会话认证与限流保护接口
│       ├── workbuddy/{sync,file,dispatch,context,enterprise,cli,webhook,pdf-slides,claim-legacy}/
│       ├── rag/{documents,wiki-page}/        # 研学智库文档检索与 Wiki 页读取
│       ├── weather/live/                     # 和风天气实时气象代理
│       ├── suppliers/ & intake/import/       # 合作单位库接口与需求文档导入解析
│       ├── memory/long-term/ & settings/org/ # 长期记忆归档与机构档案持久化
│       └── export/route.ts                   # Word (.docx) / Excel (.xlsx) / ZIP 打包导出
├── components/
│   ├── chat/StudioChatSidebar.tsx            # 多模态对话栏、粘贴截图压缩、灯箱放大与展播厅聚焦指示条
│   ├── workflow/                             # TopHeader、Apple 堆叠通知 HistoryModal、SettingsModal
│   ├── steps/                                # Step1Form ~ Step6Review、TipTapSectionEditor、FormatOptionsBar
│   ├── workbuddy/                            # PptxVisualViewer、PdfPresentationStage、进度卡、样板选择器、WorkBuddyModal
│   ├── inspector/                            # AgentInspector 与 AgentHoverCapsule（实时运行态胶囊）
│   ├── rag/                                  # ObsidianKnowledgeGraph、RagKnowledgeShowcaseModal
│   ├── studio/                               # DigitalStudioModal（数字协作工坊 · 试验品）
│   ├── auth/                                 # LoginForm、RegisterForm、UserMenu
│   └── ui/                                   # Liquid Glass 流体动效组件（LiquidGooMenu、LiquidWeatherCard 等）
├── lib/
│   ├── agent/
│   │   ├── intentRouter.ts                   # 12 类意图统一大模型路由器（含多模态与视口聚焦偏向）
│   │   ├── llm.ts                            # OpenAI 兼容封装、多模态消息、Zod 校验重试与主备容灾
│   │   ├── intake.ts / planner.ts / reasoning.ts / generator.ts / reflection.ts / memory.ts
│   │   ├── chatWrites.ts / priceQuotes.ts    # 对话数据写入与分项报价解析
│   │   ├── prompts/                          # 集中化提示词模板（含自然中文写作红线 copywriting.ts）
│   │   ├── mcp/                              # ToolRegistry 及 Supplier / Knowledge / Weather / Map 连接器
│   │   └── tools/                            # 7 个标准工具（查商库/详单/算预算/查天气/估车程/查知识库等）
│   ├── workbuddy/                            # OOXML 手术精修、局部修图、主题换色、删页、放映序解析与桥接
│   ├── image/nyroImageClient.ts              # 图像生成与 /images/edits 局部编辑客户端（含 sharp 转码与容灾）
│   ├── rag/                                  # 外部 RAG 客户端与参考样板结构抽取
│   ├── auth/                                 # scrypt 口令、HMAC 会话、速率限制与请求安全校验
│   ├── export/                               # docx / xlsx / zip 导出与矢量打印布局
│   ├── motion/liquidGlass.ts                 # 流体玻璃动效参数
│   └── store/                                # projectStore（Zustand 持久化）与 stageViewportStore（视口聚焦）
├── data/
│   └── suppliers.json                        # 真实合作单位与供应商资质数据
├── mcp-server/
│   └── workbuddy-mcp.mjs                     # 供 WorkBuddy 桌面端接入的标准 MCP Server
├── scripts/                                  # 密码哈希工具、PDF 渲染工具与 PPTX 手术编辑回归测试
├── types/                                    # Project / WorkBuddy / Zod 全局类型定义
└── middleware.ts                             # 路由鉴权中间件
```

---

## 七、WorkBuddy 全通道协同接入

系统内置 **企业版 WMA OpenAPI + 本地共享目录监听 + 标准 MCP Server + Outbound Webhook** 四种协同方式，生成或编辑后的 `.pptx` / `.docx` / `.pdf` / `.md` 会在网页展播厅自动刷新：

1. **方式一：企业版 WMA OpenAPI（推荐）**  
   在 `.env.local` 配置 `WORKBUDDY_WMA_*`（或在顶栏 **「⚡ WorkBuddy → 企业版 WMA 配置」** 填写），网页端点击生成即可实时追踪任务进度并自动回填展播厅。
2. **方式二：本地共享目录热同步**  
   点击顶栏 **「⚡ WorkBuddy」→「同步项目需求给 WorkBuddy」**，导出需求简报至 `workbuddy-sync/context/current-project-brief.md`；WorkBuddy 将成品写入 `workbuddy-sync/inbox/` 后，前端自动按变更令牌增量同步解析。
3. **方式三：自定义 MCP 连接器（双向调用）**  
   在 WorkBuddy 的 MCP 配置中加入：
   ```json
   {
     "mcpServers": {
       "study-tour-agent": {
         "command": "node",
         "args": ["/你的项目绝对路径/mcp-server/workbuddy-mcp.mjs"]
       }
     }
   }
   ```
   接入后可用工具：`get_study_tour_project`、`push_study_tour_proposal`、`push_study_tour_handbook`、`list_synced_deliverables`。
4. **方式四：Webhook 推送**  
   通过 `POST http://localhost:3000/api/workbuddy/webhook` 推送 Markdown 或 Base64 二进制文档（若配置 `WORKBUDDY_WEBHOOK_TOKEN`，请求头需附带 `Authorization: Bearer <TOKEN>`）。

---

## 八、验证与测试命令

```bash
# TypeScript 静态类型检查
npx tsc --noEmit

# 运行 PPTX 原位手术编辑器自动化测试（含新增元素与模拟 LLM 端到端用例）
npm run test:pptx-additions

# 代码规范检查
npm run lint

# 生产构建（注意：执行前请先停止运行中的 npm run dev）
npm run build
```

---

## 九、技术栈

- **框架与语言**：Next.js `14.2`（App Router）、React `18`、TypeScript `5`、Tailwind CSS `3`
- **状态与表单**：Zustand（持久化）、React Hook Form、Zod、`jsonrepair`
- **富文本与文档处理**：TipTap、`pptxgenjs`、`docx`、`xlsx`、`jszip`、`sharp`、`marked`、`react-markdown`
- **AI 与协同协议**：OpenAI-compatible LLM & Vision/Image API、Vercel AI SDK、Model Context Protocol（MCP）
