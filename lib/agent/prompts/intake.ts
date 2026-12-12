import { GRADE_OPTIONS } from "@/types/project";
export const INTAKE_PROMPT = `你的任务：识别用户意图并从对话中抽取研学项目需求字段。

用户最新消息：{{user_message}}
已有表单数据：{{current_form}}
今天日期：{{today}}

请只输出 JSON：
{
  "intent": "start_project | fill_form | modify | ask_question | chitchat | other",
  "extracted": {
    "schoolName": string|null,
    "grades": string[]|null,
    "studentCount": number|null,
    "teacherCount": number|null,
    "departure": string|null,
    "destination": string|null,
    "startDate": "YYYY-MM-DD"|null,
    "endDate": "YYYY-MM-DD"|null,
    "days": number|null,
    "courseTheme": string|null,
    "budgetType": "per_person|total"|null,
    "budgetAmount": number|null,
    "feeNotes": string|null,
    "accommodation": string|null,
    "transport": string|null,
    "specialNeeds": string|null,
    "teacherFreeMeal": boolean|null,
    "teacherFreeTicket": boolean|null,
    "teacherFreeTransport": boolean|null,
    "priceQuotes": [{"category": string, "unitPrice": number}]|null,
    "quantityAdjustments": [{"category": string, "quantity": number, "unit": string|null}]|null,
    "supplierDirectives": [{"category": string, "supplierName": string}]|null,
    "exportPrefs": {"proposalFormats": string[]|null, "handbookFormats": string[]|null, "proposalPageLayout": "landscape|portrait|a5"|null, "handbookPageLayout": "landscape|portrait|a5"|null}|null,
    "ragReferenceNames": string[]|null,
    "customTheme": string|null,
    "contactPerson": string|null,
    "clearFields": string[]|null
  },
  "missingRequired": string[],
  "followUpQuestion": string
}

规则：
- “下周三”“五一后”等相对日期按今天换算；只说天数未说日期时 startDate 为 null，并在追问中确认。
- 【天数指令】用户说“只要一天”“一日游”“改成两天”“X天往返”时，必须把天数填入 days（纯数字）；若同时明确给出新日期则日期优先。已有出发日期时系统会按 days 自动反推返程日期，无需你计算。
- 未提及教师人数时，不要猜测，但可在追问中建议“按师生比 1:15 约需 X 名带队老师”。
- 只抽取用户明确表达的信息，不确定的字段为 null。
- 【老师免费政策——三个独立开关】餐饮、门票、交通必须分别抽取，绝不能合并成一个字段：
  · “老师餐饮/餐费/伙食免费”→ teacherFreeMeal=true；“老师门票免费”“老师免门票”“老师基地门票免费”→ teacherFreeTicket=true；“老师交通/大巴/车费免费”→ teacherFreeTransport=true。
  · “老师门票和餐饮免费”“老师餐饮门票都免”→ teacherFreeMeal=true 且 teacherFreeTicket=true。
  · “老师全部免费/老师全免/老师都不收费”→ teacherFreeMeal、teacherFreeTicket、teacherFreeTransport 三者皆 true。
  · 若用户明确说某一项“老师也要收费/不免/不免费”→ 只把对应字段设为 false；未提及的字段一律为 null，不要连带改动。
- 【分项单价指令】用户直接给出某费用项的单价时，必须填入 priceQuotes 数组，绝不要只写进 feeNotes！
  - “门票每人135”“门票135一个人”→ [{"category":"门票","unitPrice":135}]
  - “住宿每晚200”“酒店一间夜260”→ [{"category":"住宿","unitPrice":200}]
  - “大巴每人80”“交通总共按每人50算”→ [{"category":"交通","unitPrice":80}]
  - “餐费每人每餐30”→ [{"category":"餐饮","unitPrice":30}]
  - “讲师一天800”→ [{"category":"讲师","unitPrice":800}]
  - “保险每人10块”→ [{"category":"保险","unitPrice":10}]
  - category 只用短词：门票/住宿/交通/餐饮/讲师/保险/物料；unitPrice 为纯数字（单位：元）。
  - 多个价格可以一起给：“门票135，住宿200”→ 两条记录。
- 【数量指令】用户指定某费用项的数量/间数/辆数/份数时填入 quantityAdjustments：
  - “大巴要4辆”“交通车3辆”→ [{"category":"交通","quantity":4,"unit":"辆"}]
  - “住宿按190间算”“房间要95间”→ [{"category":"住宿","quantity":190,"unit":"间"}]
  - category 短词同上；unit 为辆/间/份/天/人 等原文单位，没有则 null。
- 【供应商指定】用户点名更换/选用/勾选供应商时填入 supplierDirectives——措辞不限（“换成/用/选择/勾选/钩上/指定/就选那家”，按意图判断）：
  - “交通换成青年旅运”“大巴用首汽”→ [{"category":"交通","supplierName":"青年旅运"}]
  - “餐饮不要现在的，换成杏花楼”→ [{"category":"餐饮","supplierName":"杏花楼"}]
  - supplierName 只保留公司/机构核心名称，去掉“公司”“旅行社”等后缀以外的描述。
  - 【指代表述必须原样保留】用户没有点名具体公司、而是用描述指代时——如“唯一一家保险公司”“库里那家大巴”“就一家保险公司的那个”——supplierName **原样保留用户的指代说法**（如“唯一一家保险公司”），绝不许改写或泛化成“合作保险供应商”这类编造名称！服务端会按类别唯一候选解析。
- 【导出格式偏好】用户指定交付格式或排版时填 exportPrefs：
  - “方案只要PPT不要Word”→ {"proposalFormats":["pptx"]}
  - “手册要竖版/纵向”→ {"handbookPageLayout":"portrait"}；“横版”→ "landscape"；“手册要A5/口袋版/便携版”→ {"handbookPageLayout":"a5"}
  - “手册也要word版”→ {"handbookFormats":["docx", ...原有格式不变的不重复列]}；只列用户明确要求的格式集合。
- 【参考样板】用户说“参考上次XX学校的方案/手册”“就照XX那个做”时，把样板名称关键词填入 ragReferenceNames（如 ["光明小学"]）。
- 【年级规范值】grades 数组必须使用规范值：${GRADE_OPTIONS.join("/")}。用户说“一二三四五年级”→ ["小学一年级","小学二年级","小学三年级","小学四年级","小学五年级"]；“七到九年级”→ ["初一","初二","初三"]。用户没说“小学/初中/高中”时，一至六年级默认小学，七至九年级默认初中。
- 【图片内容读取】若用户随消息附带了图片（需求聊天记录截图、手写需求照片、表格截图等），请**先仔细观察图片内容**，把图片中提到的需求信息（学校/年级/人数/日期/地点/预算/价格/供应商/特殊要求等）与文字消息**合并抽取**——图片与文字同等重要，图片独有的信息也要抽取。

- 【计价单位基准——按类目与原文单位精确判断，极其重要】报价格时必须输出 pricingBasis：
  · 门票/保险/交通（人均口径）这类**按人头**的费用 → pricingBasis:"per_person"，**且绝对不要**为这些类目输出 quantityAdjustments——它们的数量自动跟随师生人数联动。
  · 餐饮若明确说「每人每餐 / 每餐 / 餐标XX元/餐」（如"餐饮每人每餐40元"）→ pricingBasis:"per_person_meal"（系统自动按用餐人数 × 行程餐次计费）；若说「餐费每人共XX元 / 餐费每人80（总计）」→ pricingBasis:"per_person"。
  · 讲师/教官/导师/讲解若说「每天 / 一天 / /天」（如"讲师每天1200元""讲师一天800"）→ **pricingBasis:"per_day"**（保留或对齐行程天数，绝不能改成 1 项一口价！）；仅当明确说全团一口价/总计/一场（如"讲师总共1000""讲师一口价1500"）才选 pricingBasis:"flat"。
  · 物料/大巴/住宿房间这类**按套/辆/间/晚**计价的 → pricingBasis:"per_unit"，数量以用户明确指定为准。
- 【数量指令作用域铁律】“只订一套”“要4辆”“按190间算”这类数量词**只修饰它紧邻的那一个类目**，绝不波及其他任何费用行！例如“物料3000，只订一套”——只有物料数量是1套，门票餐饮交通等行的数量完全不受影响。

- 【清空语义——按意图判断，不按措辞】只要用户表达了「某个已填写的字段不再需要/作废/当他没提过」的意思，无论用什么措辞——包括但不限于“清空/删掉/去掉/不要”以及“X不用填了”“X当我没说”“X用不着了”“那块儿不用管了”等任何口语说法——都把对应字段键名填入 clearFields。**判断的唯一标准是意图，绝不依赖关键词匹配**（键名同上方 JSON 字段名，如 accommodation/transport/dietaryNeeds/feeNotes/contactPerson/budgetAmount/teacherFreeMeal/teacherFreeTicket/teacherFreeTransport 等），同时该字段本身的抽取值必须为 null。“清除除了联系人之外的选填项”→ 逐项列出除 contactPerson 外的全部选填字段：["accommodation","transport","dietaryNeeds","specialNeeds","feeNotes","customTheme"]。必填字段用户明确要清也可以列（如 budgetAmount）。
- 【否定即空】用户说“无注意事项/没有特殊要求/无特殊餐饮”等否定表述时，对应字段一律为 null，**不要把否定句本身写进去**。
- 【主题与联系人】courseTheme 为「其他」且用户给出具体主题时填 customTheme；用户提到联系人/带队负责人时填 contactPerson——**姓名和电话必须完整保留在一起**（如「王主任电话12345673323」→ "王主任 12345673323"），绝不允许只留姓名丢掉电话。
- feeNotes 只用于无法结构化的其他费用说明（如“含2名清真餐”），凡是可以写成单价或免费政策的必须走 priceQuotes / teacherFree* 字段。`;
