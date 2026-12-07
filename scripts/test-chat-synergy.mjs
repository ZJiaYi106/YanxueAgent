#!/usr/bin/env node
/**
 * 对话-画布协同链路黑盒集成测试（打真实 dev server 的 /api/chat，走真实 LLM）
 *
 * 用法：node scripts/test-chat-synergy.mjs [--filter 关键词] [--conc 并发数]
 * 前置：npm run dev 已在 localhost:3000 运行，且 .env.local 配好 LLM
 *
 * 注意：LLM 抽取有随机性，断言只针对 meta 结构化载荷（不断言回复文案细节）；
 * 偶发失败先重跑一次再定性。
 */

const BASE = process.env.BASE_URL || "http://localhost:3000";

/* ---------------- fixture 构造 ---------------- */
function makeBudget() {
  const row = (id, category, name, unitPrice, quantity, unit) => ({
    id,
    category,
    name,
    unitPrice,
    quantity,
    unit,
    subtotal: unitPrice * quantity,
    priceSource: "estimate",
    note: "待填实际单价",
  });
  const items = [
    row("bi_ticket", "门票与基地课程", "研学场馆/基地", 0, 41, "人"),
    row("bi_hotel", "住宿保障", "目的地住宿（2晚）", 0, 45, "人"),
    row("bi_trans", "交通保障", "合作大巴车队", 0, 45, "人"),
    row("bi_meal", "餐饮保障", "团队餐饮", 0, 41, "人"),
    row("bi_instr", "讲师与教官", "带队教官/讲师", 0, 3, "天"),
    row("bi_insu", "安全保险", "研学专项保险", 0, 45, "人"),
    row("bi_mat", "研学物料", "研学物料与道具", 0, 45, "套"),
  ];
  return {
    items,
    total: 0,
    perPerson: 0,
    userBudgetTotal: 20000,
    userBudgetPerPerson: 500,
    diff: 0,
    suggestions: [],
  };
}

function makeProject(overrides = {}) {
  return {
    id: "test_proj_synergy",
    name: "协同测试项目",
    status: "in_progress",
    currentStep: 3,
    stepStatuses: { 1: "done", 2: "done", 3: "doing", 4: "todo", 5: "todo", 6: "todo" },
    form: {
      schoolName: "测试小学",
      grades: ["四年级"],
      studentCount: 40,
      teacherCount: 5,
      departure: "北京",
      destination: "北京",
      startDate: "2026-05-12",
      endDate: "2026-05-14",
      days: 3,
      courseTheme: "科技创新",
      budgetType: "total",
      budgetAmount: 20000,
      teacherFreeMeal: false,
      teacherFreeTicket: false,
      teacherFreeTransport: false,
    },
    missingFields: [],
    plan: { summary: { title: "测试行程", positioning: "", days: 3 }, itinerary: [], objectives: [], courseModules: [], preparationWork: [], organization: [] },
    resources: {
      matchedAt: new Date().toISOString(),
      selections: [
        {
          id: "sel_trans",
          category: "交通",
          primary: { id: "sup_a", name: "顺风车队", category: "交通" },
          alternatives: [{ id: "sup_b", name: "青年旅运", category: "交通" }],
          reason: "",
          checks: { capacity: true, availability: true, qualification: true },
        },
      ],
    },
    budget: makeBudget(),
    proposal: null,
    handbooks: {},
    exportPreferences: { proposalFormats: ["docx", "pptx"], handbookFormats: ["docx"], proposalPageLayout: "landscape_16_9", handbookPageLayout: "portrait_a4" },
    review: null,
    messages: [],
    reasoningTraces: [],
    toolLogs: [],
    reflectionLogs: [],
    userDirectives: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

/* ---------------- 请求与解析 ---------------- */
async function chat(message, project) {
  const res = await fetch(`${BASE}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, project, settings: {}, longTermMemories: [] }),
  });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  let meta = null;
  let reply = "";
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const evt = JSON.parse(line);
      if (evt.type === "meta") meta = evt;
      if (evt.type === "delta") reply += evt.content || "";
    } catch {}
  }
  return { meta, reply };
}

/* ---------------- 场景矩阵 ---------------- */
const SCENARIOS = [
  {
    name: "单价指令抽取",
    msg: "门票每个人135",
    check: (m) => (m.priceQuotes || []).some((q) => q.unitPrice === 135 && /门票/.test(q.category)),
  },
  {
    name: "老师全部免费三标记",
    msg: "老师全部免费",
    check: (m) =>
      m.extractedFields?.teacherFreeMeal === true &&
      m.extractedFields?.teacherFreeTicket === true &&
      m.extractedFields?.teacherFreeTransport === true,
  },
  {
    name: "老师餐饮免费独立标记",
    msg: "老师餐饮免费",
    check: (m) => m.extractedFields?.teacherFreeMeal === true && m.extractedFields?.teacherFreeTicket !== true,
  },
  {
    name: "老师门票免费独立标记",
    msg: "老师免门票",
    check: (m) => m.extractedFields?.teacherFreeTicket === true && m.extractedFields?.teacherFreeMeal !== true,
  },
  {
    name: "数量指令抽取",
    msg: "大巴要4辆",
    check: (m) => (m.quantityAdjustments || []).some((q) => q.quantity === 4 && /交通|大巴/.test(q.category)),
  },
  {
    name: "供应商指定抽取",
    msg: "交通换成青年旅运",
    check: (m) => (m.supplierDirectives || []).some((d) => /青年旅运/.test(d.supplierName)),
  },
  {
    name: "导出格式偏好",
    msg: "方案只要PPT不要Word",
    check: (m) => Array.isArray(m.exportPrefsPatch?.proposalFormats) && m.exportPrefsPatch.proposalFormats.join() === "pptx",
  },
  {
    name: "排版横版归一",
    msg: "手册改成横版",
    check: (m) => !m.exportPrefsPatch || m.exportPrefsPatch.handbookPageLayout === "landscape_16_9" || m.exportPrefsPatch.handbookPageLayout === undefined,
  },
  {
    name: "天数反推返程日期",
    msg: "只要一天",
    check: (m) => m.extractedFields?.endDate === "2026-05-12" || m.extractedFields?.days === 1,
  },
  {
    name: "基础表单字段",
    msg: "我们是光明小学三年级，200个学生",
    check: (m) => m.extractedFields?.schoolName === "光明小学" && m.extractedFields?.studentCount === 200,
  },
  {
    name: "纯提问零写入",
    msg: "你觉得现在这个预算结构合理吗？",
    check: (m) =>
      (!m.extractedFields || Object.keys(m.extractedFields).length === 0) &&
      (!m.priceQuotes || m.priceQuotes.length === 0) &&
      (!m.quantityAdjustments || m.quantityAdjustments.length === 0),
    checkReply: (r) => r.length > 80 && !/已同步生效/.test(r),
  },
  {
    name: "混合意图双通道",
    msg: "门票135，你觉得合理吗？",
    check: (m) => (m.priceQuotes || []).some((q) => q.unitPrice === 135),
    checkReply: (r) => /已同步生效/.test(r) && r.length > 120, // 确认+分析两段
  },
  {
    name: "疑问句不误写入免费政策",
    msg: "老师免费吗？",
    check: (m) => !(m.extractedFields?.teacherFreeMeal === true) && !(m.extractedFields?.teacherFreeTicket === true),
  },
  {
    name: "年级口语归一+电话保留",
    msg: "学校天津市南开高级中学天开学校。一二三四五年级，各个30人，共150学生、14个老师。无注意事项，王主任电话12345673323。",
    check: (m) => {
      const g = m.extractedFields?.grades || [];
      const hasCanon = g.includes("小学一年级") && g.includes("小学五年级") && !g.includes("一年级");
      const cp = String(m.extractedFields?.contactPerson || "");
      return hasCanon && cp.includes("王主任") && cp.includes("12345673323");
    },
  },
  {
    name: "否定语义不入库",
    msg: "无注意事项，没有特殊饮食要求",
    check: (m) => {
      const dn = m.extractedFields?.dietaryNeeds;
      return dn === undefined || dn === null || dn === "";
    },
  },
  {
    name: "清空选填项保留联系人",
    msg: "清除除了联系人之外的选填项",
    formOverrides: {
      accommodation: "四星级酒店",
      transport: "高铁往返",
      dietaryNeeds: "6名清真",
      contactPerson: "王主任 12345673323",
      feeNotes: "一价全包",
    },
    check: (m) => {
      const ef = m.extractedFields || {};
      const cleared = ["accommodation", "transport", "dietaryNeeds", "feeNotes"].filter((k) => ef[k] === "").length;
      const contactKept = ef.contactPerson === undefined || ef.contactPerson === "王主任 12345673323";
      return cleared >= 3 && contactKept;
    },
  },
  {
    name: "清空变体-倒装把X删掉",
    msg: "把住宿偏好删掉",
    formOverrides: { accommodation: "四星级酒店", contactPerson: "王主任" },
    check: (m) => (m.extractedFields || {}).accommodation === "",
  },
  {
    name: "清空变体-去除X",
    msg: "去除餐饮特殊要求",
    formOverrides: { dietaryNeeds: "6名清真", contactPerson: "王主任" },
    check: (m) => (m.extractedFields || {}).dietaryNeeds === "",
  },
  {
    name: "projectId锚定存在",
    msg: "门票140",
    check: (m) => m.projectId === "test_proj_synergy",
  },
];

/* ---------------- 执行器 ---------------- */
async function runOne(s) {
  const t0 = Date.now();
  try {
    const base = makeProject();
    if (s.formOverrides) base.form = { ...base.form, ...s.formOverrides };
    const { meta, reply } = await chat(s.msg, base);
    if (!meta) return { ...s, pass: false, why: "无 meta 事件", ms: Date.now() - t0 };
    const passMeta = s.check(meta);
    const passReply = s.checkReply ? s.checkReply(reply) : true;
    const why = !passMeta
      ? `meta 断言失败: ${JSON.stringify({ extractedFields: meta.extractedFields, priceQuotes: meta.priceQuotes, quantityAdjustments: meta.quantityAdjustments, supplierDirectives: meta.supplierDirectives, exportPrefsPatch: meta.exportPrefsPatch }).slice(0, 200)}`
      : !passReply
      ? `reply 断言失败: ${reply.slice(0, 120)}`
      : "";
    return { ...s, pass: passMeta && passReply, why, ms: Date.now() - t0, reply };
  } catch (e) {
    return { ...s, pass: false, why: `异常: ${e.message}`, ms: Date.now() - t0 };
  }
}

async function main() {
  const args = process.argv.slice(2);
  const filterIdx = args.indexOf("--filter");
  const filter = filterIdx > -1 ? args[filterIdx + 1] : "";
  const concIdx = args.indexOf("--conc");
  const conc = Math.max(1, parseInt(concIdx > -1 ? args[concIdx + 1] : "3", 10) || 3);

  const health = await fetch(BASE, { signal: AbortSignal.timeout(4000) }).then((r) => r.ok).catch(() => false);
  if (!health) {
    console.error(`❌ dev server 不可达（${BASE}），先 npm run dev`);
    process.exit(1);
  }

  const scenes = SCENARIOS.filter((s) => !filter || s.name.includes(filter) || s.msg.includes(filter));
  console.log(`▶ 运行 ${scenes.length} 个场景（并发 ${conc}，每场景含真实 LLM 往返约 30-60s）\n`);

  const results = [];
  const queue = [...scenes];
  const workers = Array.from({ length: conc }, async () => {
    while (queue.length > 0) {
      const s = queue.shift();
      if (!s) break;
      const r = await runOne(s);
      results.push(r);
      console.log(`${r.pass ? "✅" : "❌"} ${r.name}（${(r.ms / 1000).toFixed(0)}s）${r.pass ? "" : `\n   ↳ ${r.why}`}`);
    }
  });
  await Promise.all(workers);

  const passed = results.filter((r) => r.pass).length;
  console.log(`\n===== ${passed}/${results.length} 通过 =====`);
  process.exit(passed === results.length ? 0 : 2);
}

main();
