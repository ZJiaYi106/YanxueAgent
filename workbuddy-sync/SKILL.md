---
name: study-tour-web-sync
description: 自动接单并执行「研学Agent」网页端提交的研学生成任务，将 WorkBuddy 生成的《研学方案》《研学手册》（Word / PPT / PDF / Markdown）实时同步回显至网页工作台。
---

# 研学 Agent 网页端协同交付技能（WorkBuddy Skill）

当用户通过「研学Agent」网页端点击**「提交给 WorkBuddy 生成」**（或直接向你下达研学方案/手册生成指令）时，严格按以下步骤执行闭环交付：

## 一、接单与获取最新项目上下文
1. **自动接单（推荐配合 `/loop` 监听）**：
   - 若已挂载 MCP 连接器 `study-tour-agent`：优先调用工具 `get_pending_workbuddy_task` 检查网页端新提交的待办任务；若返回 `NO_PENDING_TASK` 则结束本次轮询，不做多余输出。
   - 若采用本地目录模式：读取 `workbuddy-sync/tasks/pending-task.json`（及 `pending-task.md`）。当 `status` 为 `"pending"` 或 `"dispatched"` 时开始处理。
2. **读取完整项目上下文**：
   - 调用 MCP 工具 `get_study_tour_project`，或直接读取 `workbuddy-sync/context/current-project-brief.md` 与 `current-project-brief.json`（包含学校、年级、人数、老师减免政策、路线日期、智能规划与商库预算明细）。

## 二、高质量生成方案与手册
1. **《研学方案》**：涵盖项目概述、设计理念、三维目标、课标对应课程表、详细行程表、组织师资、六维安全应急预案、后勤保障、费用预算、评价体系、附件共 11 个标准模块；数字必须与项目上下文严格一致。
2. **《学生研学手册》**：语言适龄活泼，含致同学的一封信、行前物品清单、行程一览、每日探究任务单与观察记录表、安全守则及成果评价页（Markdown 用 `---` 分页）。
3. **《教师带队手册》**：含组织分工表、应急通讯录、15 分钟颗粒度流程表、分车点名表、应急处置流程图与学生评价量表。
4. 按照任务单中的 `formats` 要求生成 **Word (`.docx`)、PPT 汇报稿 (`.pptx`)、PDF (`.pdf`) 或 Markdown (`.md`)**。

## 三、回传至网页端实时展示并完成核销
- **方式 A（推荐 · MCP 工具推送）**：
  - 方案调用 `push_study_tour_proposal`（可传 `content` 或本地生成的 `.docx`/`.pptx`/`.pdf` 的 `localFilePath`）。
  - 手册调用 `push_study_tour_handbook`（指定 `version: "student" | "teacher"`）。
  - 全部推送完毕后调用 `complete_workbuddy_task` 标记任务 `completed`。
- **方式 B（本地共享收件箱直写）**：
  - 直接将生成的文件保存到 `workbuddy-sync/inbox/` 目录，文件名包含关键词：
    - 方案：`{项目名}_研学方案.docx` / `.pptx` / `.pdf` / `.md`
    - 学生手册：`{项目名}_学生研学手册.docx` / `.pptx` / `.pdf` / `.md`
    - 教师手册：`{项目名}_教师带队手册.docx` / `.pptx` / `.pdf` / `.md`
  - 网页端将在 2.5 秒内自动核销任务完成状态，并在第四步/第五步画布中实时渲染展示！
