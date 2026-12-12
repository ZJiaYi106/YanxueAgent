import fs from "node:fs";
import path from "node:path";

function loadDotEnvLocal() {
  const file = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith("#")) continue;
    if (process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

function makePlanItem(id: string, fields: Record<string, unknown>) {
  return { id, checked: true, ...fields } as any;
}

async function main() {
  loadDotEnvLocal();
  const syncDir = "/tmp/yanxue-original-flow-sync";
  process.env.WORKBUDDY_SYNC_DIR = syncDir;
  fs.rmSync(syncDir, { recursive: true, force: true });
  fs.mkdirSync(syncDir, { recursive: true });

  const { dispatchToWorkBuddy } = await import("../lib/workbuddy/dispatch");
  const { readDispatchJobs } = await import("../lib/workbuddy/jobs");

  const now = new Date().toISOString();
  const project: any = {
    id: `proj_original_flow_${Date.now().toString(36)}`,
    name: "西安古都文明与考古科技三日研学",
    status: "in_progress",
    currentStep: 4,
    stepStatuses: { 1: "done", 2: "done", 3: "done", 4: "doing", 5: "todo", 6: "todo" },
    form: {
      schoolName: "天津南开第一中学",
      grades: ["小学五年级", "小学六年级"],
      studentCount: 96,
      teacherCount: 12,
      departure: "天津",
      destination: "西安",
      startDate: "2027-04-12",
      endDate: "2027-04-14",
      days: 3,
      courseTheme: "传统文化",
      customTheme: "古都文明与考古科技",
      budgetType: "per_person",
      budgetAmount: 1680,
      teacherFreeMeal: true,
      teacherFreeTicket: true,
      teacherFreeTransport: false,
      accommodation: "西安市区正规研学团队酒店，双人标准间，同楼层集中管理",
      transport: "高铁往返 + 西安当地正规旅游大巴",
      dietaryNeeds: "提前收集清真、过敏与忌口名单",
      specialStudents: "建立特殊学生一生一档与重点关照清单",
      contactPerson: "王主任 12323234563",
      remarks: "面向学校家委会汇报，需突出课程价值、组织安全与古都文化体验",
    },
    missingFields: [],
    plan: {
      summary: {
        title: "西安古都文明与考古科技三日研学规划",
        positioning: "以周秦汉唐文明为主线，把博物馆观察、考古科技、城市格局与学生动手实践连接成完整课程链。",
        days: 3,
      },
      objectives: [
        makePlanItem("obj1", { dimension: "知识与技能", content: "理解西安作为十三朝古都的城市演进、文物实证与考古研究基本方法。" }),
        makePlanItem("obj2", { dimension: "过程与方法", content: "通过观察记录、任务卡探究、考古模拟、小组汇报形成证据意识与表达能力。" }),
        makePlanItem("obj3", { dimension: "情感态度价值观", content: "增强中华文明认同感，理解文物保护与科技传承的时代意义。" }),
      ],
      itinerary: [
        makePlanItem("day1", { day: 1, date: "2027-04-12", theme: "抵达西安 · 古都城市格局启蒙", morning: "天津集合出发，高铁途中完成城市名片与先导任务", afternoon: "西安博物院与小雁塔片区参观，观察古都轴线、文物纹样与城市变迁", evening: "开营仪式、小组分工、 hotel 安全教育与研学手册导读" }),
        makePlanItem("day2", { day: 2, date: "2027-04-13", theme: "秦俑军阵 · 考古现场与文物保护科技", morning: "秦始皇兵马俑博物馆分批参观，完成军阵观察与秦代制度任务卡", afternoon: "考古模拟与陶俑修复体验，学习地层、编号、提取、记录与保护流程", evening: "小组整理访谈与观察证据，准备成果快闪分享" }),
        makePlanItem("day3", { day: 3, date: "2027-04-14", theme: "盛唐气象 · 城墙回望与成果发布", morning: "大明宫国家遗址公园或唐文化主题场馆参访，理解盛唐宫殿格局与开放气象", afternoon: "西安城墙研学行走、成果发布、结营评价，返程天津", evening: null }),
      ],
      courseModules: [
        makePlanItem("course1", { name: "文物里的城市史", subjects: ["历史", "地理"], curriculumLink: "统编历史教材中国古代史与城市发展", durationMin: 90, format: "博物馆任务卡探究", output: "古都城市变迁观察单" }),
        makePlanItem("course2", { name: "考古学家的一天", subjects: ["历史", "科学", "劳动"], curriculumLink: "科学探究与劳动实践课程要求", durationMin: 120, format: "考古模拟与修复实践", output: "考古记录表与修复作品" }),
        makePlanItem("course3", { name: "盛唐美学与工程智慧", subjects: ["美术", "数学", "工程"], curriculumLink: "艺术审美与数学测量实践", durationMin: 90, format: "遗址观察与城墙测量", output: "盛唐纹样重构海报" }),
      ],
      resourceNeeds: [],
      risks: [
        makePlanItem("risk1", { type: "交通安全", description: "高铁、大巴换乘与城区道路出行存在走散风险", mitigation: "三次点名、双人复核、分组编号、固定集合点与紧急联络卡", level: "中" }),
        makePlanItem("risk2", { type: "场馆客流", description: "热门博物馆客流密集，学生易脱节", mitigation: "小班化分组、错峰入馆、教师前后夹队、15分钟巡查", level: "中" }),
      ],
      pendingQuestions: [],
    },
    resources: { selections: [], matchedAt: now },
    budget: null,
    proposal: null,
    handbooks: {},
    exportPreferences: {
      proposalFormats: ["pptx"],
      handbookFormats: ["pptx"],
      proposalPageLayout: "landscape_16_9",
      handbookPageLayout: "portrait_a4",
      proposalPageCount: 15,
      proposalReferenceIds: [],
    },
    userDirectives: [
      "本次为原始流程对照实验：严格按照现有系统默认的先批量生成配图、再由 CodeBuddy/WorkBuddy 编排 PPT 的方式执行。",
      "总页数必须恰好 15 页，主题为西安古都文明与考古科技三日研学。",
    ],
    review: null,
    messages: [],
    reasoningTraces: [],
    toolLogs: [],
    reflectionLogs: [],
    createdAt: now,
    updatedAt: now,
  };

  const settings: any = {
    baseUrl: process.env.LLM_BASE_URL || "",
    apiKey: process.env.LLM_API_KEY || "",
    model: process.env.LLM_MODEL || "",
    orgName: "新未来（天津）教育科技有限公司",
    orgLogo: "",
    orgQualification: "",
    orgStyle: "严谨规范、课标闭环、安全兜底、面向校方与家委会汇报",
    contactPhone: "",
    dataSource: "mock",
    supplierApiBase: "",
    kbApiBase: "",
    apiToken: "",
    primaryRatio: 8,
    middleRatio: 10,
    maxDailyHoursPrimary: 6,
    maxDailyHoursMiddle: 8,
    imageGenEnabled: true,
    imageGenBaseUrl: process.env.NYRO_IMAGE_BASE_URL || "",
    imageGenApiKey: process.env.NYRO_IMAGE_API_KEY || "",
    imageGenModel: process.env.NYRO_IMAGE_MODEL || "gpt-image-2.6",
    workBuddyDispatchMode: "cli",
    workBuddyCliCommand: "codebuddy",
    workBuddyCliArgsTemplate: "-p {{prompt}} -y",
  };

  console.log(`[original-flow] dispatching project=${project.id}`);
  const job = await dispatchToWorkBuddy({
    project,
    settings,
    target: "proposal",
    formats: ["pptx"],
    mode: "cli",
    customNote: "原始流程对照实验：恰好15页，先批量配图再编排完整PPT。",
    referenceDocIds: [],
    visualRemodel: false,
  });
  console.log(`[original-flow] job=${job.id} initial=${job.status}`);

  const jobsPath = path.join(syncDir, "tasks", "jobs.json");
  const started = Date.now();
  let lastDetail = "";
  while (Date.now() - started < 15 * 60 * 1000) {
    await new Promise((r) => setTimeout(r, 5000));
    const jobs = await readDispatchJobs().catch(() => [] as any[]);
    const cur = jobs.find((j) => j.id === job.id) || job;
    if ((cur.detail || "") !== lastDetail) {
      lastDetail = cur.detail || "";
      console.log(`[original-flow] ${cur.status}: ${lastDetail}`);
    }
    if (cur.status === "completed") {
      const outName = (cur.outputFileNames || []).find((n: string) => n.endsWith(".pptx"));
      if (!outName) throw new Error("任务完成但没有 pptx 输出文件");
      const src = path.join(syncDir, "inbox", outName);
      const dst = "/tmp/西安古都文明与考古科技三日研学_原始流程版.pptx";
      fs.copyFileSync(src, dst);
      console.log(JSON.stringify({ ok: true, jobId: job.id, outName, dst, bytes: fs.statSync(dst).size }, null, 2));
      return;
    }
    if (cur.status === "failed") {
      throw new Error(`原始流程生成失败：${cur.detail}\n${cur.cliLog?.slice(-1500) || ""}`);
    }
  }
  throw new Error("原始流程等待超时");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack || err.message : err);
  process.exit(1);
});
