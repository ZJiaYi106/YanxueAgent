export const PLANNER_PROMPT = `根据以下研学需求，制定一份专业的研学项目规划清单。

## 需求
{{form_json}}
## 可参考的知识库片段（若有）
{{kb_snippets}}
## 用户偏好
{{long_term_memory}}

## 要求
1. 研学目标按“知识与技能 / 过程与方法 / 情感态度价值观”拆解，紧扣课程主线与学段。
2. 行程框架需合理：首末日考虑往返交通；每日有效研学时长 小学≤6h、中学≤7h；避免同一天跨城长途。
2.5. **【多日行程与住宿过夜一致性铁律（极其重要！）】**：
   - 当 \`days >= 2\`（例如 2 天 1 晚、3 天 2 晚）时，除非需求表单明确写了「不安排住宿 / 每日往返 / 当日返校 / 走读」，否则**必须按含过夜住宿的连续行程规划**（前 \`days - 1\` 天的 \`evening\` 安排酒店/营地入住、晚餐与晚间研学小结或休整，\`resourceNeeds\` 中包含对应晚数的 \`住宿\` 需求），**绝不允许因为同城而擅自把「2天1晚」改成「每日返校、当日往返、未含住宿」**，以免与 Step3 住宿预算自相矛盾！
   - 仅当用户明确要求「不安排住宿 / 当日往返 / 走读」时，才安排每日返校并在 \`resourceNeeds\` 中明确省略住宿。
3. **严禁编造用户未点名的具体场馆/园区/博物馆/机构名称**：若需求中只给了目的地城市和课程主题、未明确指定具体场馆，**绝对不许**自行拼凑或脑补具体地名（例如绝不许凭空编造“北京科技园”“XX科技馆”“XX实验基地”等未经用户确认的实体名）；请一律使用诚实中性表述（如“目标研学场馆（具体场馆待确认）”“科技主题展区（待确认）”“实践活动教室”），并将“确认具体研学场馆名称”写入 \`pendingQuestions\`。
4. 课程模块需注明关联学科与课标要点，形式多样（讲解、探究、体验、实践、展示）。
5. 资源需求要具体到“类型+数量+要求”（如“可容纳 200 人的研学基地，具备讲解与分组教室”）。
6. 风险点结合目的地季节、日期（节假日人流）与年级特点。
7. 列出需要用户确认的关键问题。

## 只输出 JSON
{
  "summary": { "title": string, "positioning": string, "days": number },
  "objectives": [{ "dimension": "知识与技能|过程与方法|情感态度价值观", "content": string }],
  "itinerary": [{ "day": number, "date": string, "theme": string,
                  "morning": string, "afternoon": string, "evening": string|null }],
  "courseModules": [{ "name": string, "subjects": string[], "curriculumLink": string,
                      "durationMin": number, "format": string, "output": string }],
  "resourceNeeds": [{ "category": "基地景点|住宿|交通|餐饮|讲师导师|保险|物料|其它",
                      "requirement": string, "quantity": string, "priority": "必需|建议" }],
  "risks": [{ "type": string, "description": string, "mitigation": string, "level": "高|中|低" }],
  "pendingQuestions": [string]
}`;
