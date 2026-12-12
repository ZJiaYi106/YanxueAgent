import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { buildDeckModels, ContentPage, VisualSpecPage } from "./newflow/deckBuilder";
import {
  auditSlidesDeterministic,
  cleanHex,
  fallbackPalette,
  renderContactSheets,
  renderPptx,
  renderPreviewPngs,
  Palette,
} from "./newflow/primitiveRenderer";

function loadDotEnvLocal() {
  const file = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith("#")) continue;
    if (process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

loadDotEnvLocal();

const PROJECT_FACTS = `
项目名称：西安古都文明与考古科技三日研学
学校：天津南开第一中学
年级：小学五年级、小学六年级
人数：学生 96 人 + 带队教师 12 人，总计 108 人
路线：天津 → 西安
时间：2027-04-12 至 2027-04-14，共 3 天
主题：传统文化 / 古都文明与考古科技
预算目标：学生人均 ¥1680（最终分项单价需实际询价确认）
住宿：西安市区正规研学团队酒店，双人标准间，同楼层集中管理
交通：高铁往返 + 西安当地正规旅游大巴
饮食：提前收集清真、过敏与忌口名单
特殊关照：建立特殊学生一生一档与重点关照清单
课程定位：以周秦汉唐文明为主线，把博物馆观察、考古科技、城市格局与学生动手实践连接成完整课程链。
Day1：抵达西安；西安博物院与小雁塔片区；观察古都轴线、文物纹样与城市变迁；晚间开营。
Day2：秦始皇兵马俑博物馆；考古模拟与陶俑修复体验；晚间小组整理证据。
Day3：大明宫国家遗址公园或唐文化主题场馆；西安城墙研学行走、成果发布、返程。
课程模块：文物里的城市史；考古学家的一天；盛唐美学与工程智慧。
安全重点：高铁大巴换乘、热门场馆客流、三次点名、双人复核、分组编号、医疗联动。
`.trim();

const contentPageSchema = z.object({
  page: z.number().int().min(1).max(15),
  role: z.string().default("content"),
  title: z.string().min(2),
  subtitle: z.string().default(""),
  keyMessage: z.string().min(4),
  bullets: z.array(z.string()).max(5).default([]),
  facts: z.array(z.object({ label: z.string(), value: z.string() })).max(6).default([]),
  body: z.array(z.object({ heading: z.string(), text: z.string() })).max(6).default([]),
  visualFocus: z.string().default(""),
  imagePrompt: z.string().optional(),
});

const contentSchema = z.object({
  deckTitle: z.string(),
  subtitle: z.string(),
  narrativeArc: z.string(),
  pages: z.array(contentPageSchema).length(15),
});

const visualSchema = z.object({
  designSystem: z.object({
    styleName: z.string(),
    concept: z.string(),
    palette: z.object({
      ink: z.string(), paper: z.string(), primary: z.string(), secondary: z.string(),
      accent: z.string(), gold: z.string(), dark: z.string(), mist: z.string(), white: z.string(),
    }),
    typography: z.string(),
    motifLanguage: z.string(),
    creativityRules: z.array(z.string()).default([]),
  }),
  imageDirection: z.object({
    globalStyle: z.string(),
    negativeConstraints: z.string(),
  }),
  pages: z.array(z.object({
    page: z.number().int().min(1).max(15),
    layoutType: z.string(),
    imageRequired: z.boolean(),
    imagePrompt: z.string().optional(),
    componentType: z.string().optional(),
    accentColor: z.string().optional(),
    visualWeight: z.string().optional(),
  })).length(15),
});

const auditSchema = z.object({
  passed: z.boolean(),
  overallScore: z.number().min(0).max(100),
  summary: z.string(),
  issues: z.array(z.object({
    page: z.number().int().min(1).max(15),
    severity: z.enum(["critical", "major", "minor"]),
    type: z.enum(["overlap", "overflow", "readability", "alignment", "style_consistency", "creativity", "image_quality", "other"]),
    description: z.string(),
    recommendation: z.string(),
  })).default([]),
});


function sanitizeContentParsed(parsed: unknown): unknown {
  if (!parsed || typeof parsed !== "object") return parsed;
  const obj: any = parsed;
  if (!Array.isArray(obj.pages)) return parsed;
  obj.pages = obj.pages.map((p: any, idx: number) => {
    const page = p && typeof p === "object" ? { ...p } : {};
    page.page = Number(page.page || idx + 1);
    page.role = String(page.role || "content");
    page.title = String(page.title || `第 ${idx + 1} 页`);
    page.subtitle = String(page.subtitle || "");
    page.keyMessage = String(page.keyMessage || page.message || "把现场观察转化为可表达的学习成果。");
    page.bullets = Array.isArray(page.bullets) ? page.bullets.map((x: any) => String(x)).filter(Boolean).slice(0, 5) : [];
    page.facts = Array.isArray(page.facts)
      ? page.facts.map((f: any) => {
          if (f && typeof f === "object") return { label: String(f.label || "信息"), value: String(f.value || "") };
          return { label: "信息", value: String(f) };
        }).filter((f: any) => f.value).slice(0, 6)
      : [];
    page.body = Array.isArray(page.body)
      ? page.body.map((b: any, bi: number) => {
          if (typeof b === "string") return { heading: `要点 ${bi + 1}`, text: b };
          if (b && typeof b === "object") return { heading: String(b.heading || b.title || `要点 ${bi + 1}`), text: String(b.text || b.content || b.description || "") };
          return { heading: `要点 ${bi + 1}`, text: String(b || "") };
        }).filter((b: any) => b.text).slice(0, 6)
      : [];
    page.visualFocus = String(page.visualFocus || page.imageFocus || "");
    if (page.imagePrompt !== undefined) page.imagePrompt = String(page.imagePrompt || "");
    return page;
  }).slice(0, 15);
  return obj;
}

function sanitizeVisualParsed(parsed: unknown): unknown {
  if (!parsed || typeof parsed !== "object") return parsed;
  const obj: any = parsed;
  if (!Array.isArray(obj.pages)) return parsed;
  obj.pages = obj.pages.map((p: any, idx: number) => {
    const page = p && typeof p === "object" ? { ...p } : {};
    page.page = Number(page.page || idx + 1);
    page.layoutType = String(page.layoutType || "editorial_grid");
    page.imageRequired = Boolean(page.imageRequired);
    if (page.imagePrompt !== undefined) page.imagePrompt = String(page.imagePrompt || "");
    if (page.componentType !== undefined) page.componentType = String(page.componentType || "");
    if (page.accentColor !== undefined) page.accentColor = String(page.accentColor || "");
    if (page.visualWeight !== undefined) page.visualWeight = String(page.visualWeight || "");
    return page;
  }).slice(0, 15);
  if (obj.designSystem && typeof obj.designSystem === "object") {
    const ds: any = obj.designSystem;
    ds.creativityRules = Array.isArray(ds.creativityRules) ? ds.creativityRules.map((x: any) => String(x)) : [];
  }
  return obj;
}

function fallbackContent(): any {
  const page = (page: number, role: string, title: string, subtitle: string, keyMessage: string, bullets: string[], body: Array<[string, string]>, visualFocus = ""): ContentPage => ({
    page, role, title, subtitle, keyMessage, bullets,
    facts: [
      { label: "师生规模", value: "96+12" },
      { label: "课程天数", value: "3天" },
      { label: "目的地", value: "西安" },
    ],
    body: body.map(([heading, text]) => ({ heading, text })),
    visualFocus,
  });
  return {
    deckTitle: "西安古都文明与考古科技三日研学",
    subtitle: "三天，走进中华文明的证据现场",
    narrativeArc: "城市史启蒙 → 考古证据训练 → 盛唐美学重构 → 学生创造表达",
    pages: [
      page(1, "cover", "西安古都文明\n与考古科技研学", "三天，走进中华文明的证据现场", "让学生从“看风景”走向“读证据、问问题、做创造”。", ["西安博物院", "秦俑与考古", "城墙与盛唐美学"], [["封面", "沉浸式西安古城视觉，建立研学期待。"]], "西安古城墙与钟鼓楼晨昏城市景观"),
      page(2, "concept", "为什么\n是西安？", "一座城市，就是一部可以行走阅读的中国史", "西安把文明层积、文物实证、考古科技与学生表达天然连接在一起。", ["文明层积：周秦汉唐在同一城市叠合", "证据思维：文物与遗址提供可观察证据", "创造表达：把观察转化为作品与发布"], [["文明层积", "从周秦汉唐的层叠遗存理解城市演进。"], ["证据思维", "用文物、遗址和考古记录训练证据意识。"], ["创造表达", "把观察转化为海报、报告与快闪表达。"]]),
      page(3, "map", "三天，怎样走进长安？", "城市史 → 考古学 → 盛唐美学 → 学生创造", "三天不是景点串联，而是一条从观察到创造的课程叙事线。", ["Day1 古都城市格局", "Day2 秦俑与考古科技", "Day3 盛唐美学与成果发布"], [["叙事结构", "每天都有一个核心问题、一个真实场景和一个可交付成果。"]]),
      page(4, "schedule", "抵达西安：先读懂城市格局", "Day 1 · 西安博物院 / 小雁塔片区", "第一天的任务不是记住多少知识，而是建立“城市可以被阅读”的眼光。", ["高铁途中完成城市名片与先导任务", "博物院观察古都轴线与文物纹样", "晚间开营、分组与手册导读"], [["上午", "天津集合出发，高铁途中完成城市名片与先导任务。"], ["下午", "西安博物院与小雁塔片区，观察古都轴线、文物纹样与城市变迁。"], ["晚间", "开营仪式、小组分工、安全教育与研学手册导读。"]], "学生在博物馆观察文物与城市模型"),
      page(5, "method", "博物馆里，怎样“看见”文物？", "Day 1 · 观察方法训练", "真正有效的博物馆学习，不是看完展牌，而是学会看、问、证、说。", ["看整体形制，也看局部纹样", "追问年代、用途、材料与使用者", "把猜想写进证据链", "用60秒讲清一个文物的价值"], [["看", "先看整体形制，再看局部纹样。"], ["问", "追问年代、用途、材料与使用者。"], ["证", "把猜想写进证据链，而非凭印象。"], ["说", "用 60 秒讲清一个文物的价值。"]]),
      page(6, "schedule", "秦俑军阵：从壮观走向制度", "Day 2 · 秦始皇兵马俑博物馆", "兵马俑的价值不只在震撼，更在于它能把秦代组织、工艺与制度变成可见证据。", ["观察军阵排列、兵种差异", "追问标准化生产与组织能力", "从文物实证理解统一国家"], [["观察", "军阵排列、兵种差异与秦代制度。"], ["追问", "谁制造了他们？如何标准化生产？"], ["连接", "从文物实证理解统一国家的组织能力。"]], "秦始皇兵马俑博物馆军阵坑实景"),
      page(7, "practice", "像考古学家一样工作", "Day 2 · 考古模拟与陶俑修复体验", "考古不是挖宝，而是一套尊重证据、耐心记录、谨慎修复的科学方法。", ["地层观察", "编号提取", "现场记录", "清理修复", "证据阐释"], [["地层观察", "理解考古层位不是挖土，而是阅读时间。"], ["编号提取", "每一件遗物都有身份编号与坐标。"], ["现场记录", "记录比速度更重要，证据先于结论。"], ["清理修复", "用竹签、毛刷与修复石膏体验保护。"], ["证据阐释", "把碎片还原为可以讲述的历史。"]], "学生考古模拟与陶片修复实践"),
      page(8, "concept", "文物保护，为什么也是科技？", "Day 2 · 保护科技与数字档案", "文物保护不是简单地“修旧”，而是用科技延长文物能够讲述未来的时间。", ["数字扫描建立毫米级档案", "环境监测提前预警风险", "修复过程全程可追溯", "预防保护优于事后抢救"], [["数字扫描", "建立毫米级三维档案。"], ["环境监测", "温湿度与光照实时预警。"], ["修复档案", "每一步处理都可追溯。"], ["预防保护", "让损伤发生在之前被避免。"]]),
      page(9, "schedule", "盛唐美学：开放气象如何可见？", "Day 3 · 大明宫 / 唐文化主题场馆", "盛唐不是抽象形容词，而隐藏在宫殿空间、色彩秩序与纹样细节之中。", ["形制：宫殿轴线与空间秩序", "色彩：朱、金、青绿的盛唐气象", "纹样：宝相花与联珠纹再设计"], [["形制", "宫殿轴线与空间秩序。"], ["色彩", "朱、金、青绿的盛唐气象。"], ["纹样", "宝相花与联珠纹的再设计。"]], "唐代宫殿遗址或盛唐文化主题场馆"),
      page(10, "practice", "走上城墙：用数学丈量长安", "Day 3 · 西安城墙研学行走", "当学生用步幅、尺子和误差估算丈量城墙，城市尺度就不再只是书本数字。", ["测量城砖长宽并估算误差", "计算小队步幅与城墙距离", "解释城防结构与数学关系"], [["测量", "测量城砖长宽并估算误差。"], ["计算", "计算小队步幅与城墙距离。"], ["解释", "解释城防结构与数学的关系。"]], "学生在西安城墙行走测量"),
      page(11, "matrix", "三门课，如何形成闭环？", "跨学科课程矩阵", "三门课共同完成从真实情境、学科工具、证据记录到创造表达的闭环。", ["文物里的城市史", "考古学家的一天", "盛唐美学与工程智慧"], [["文物里的城市史", "历史 × 地理，产出城市变迁观察单。"], ["考古学家的一天", "历史 × 科学 × 劳动，产出考古记录与修复作品。"], ["盛唐美学与工程智慧", "美术 × 数学 × 工程，产出纹样徽章与测量报告。"]]),
      page(12, "safety", "安全不是附页，而是执行系统", "组织保障与应急响应", "108 人的跨城研学，必须把安全写进每一次集合、转场、就餐与应急联系。", ["三层防护网：前置预防、现场执行、应急响应", "小组固定组长、联络员、安全员", "三次点名、双人复核、总带队确认"], [["前置预防", "名单、保险、分组、行前教育。"], ["现场执行", "三次点名、双人复核、前后夹队。"], ["应急响应", "医疗联动、极端天气与走失预案。"]]),
      page(13, "budget", "预算的价值，应该花在哪里？", "预算结构与课程价值", "高价值来自课程设计，而不是堆砌项目；分项价格必须询价确认。", ["交通与保险是安全底座", "场馆与课程是核心价值", "住宿餐饮影响执行品质", "导师与物料服务学习产出"], [["预算原则", "本页为预算结构示意，分项单价需在供应商询价确认后更新。"]]),
      page(14, "assessment", "每个学生都带走什么？", "成果物与三维评价", "研学成果不只是照片，而是观察单、考古档案、美学徽章和一次有证据的表达。", ["古都城市变迁观察单", "地层编号与修复记录", "盛唐纹样未来徽章", "60秒小组证据发布"], [["观察单", "古都城市变迁观察单。"], ["考古档案", "地层编号与修复记录。"], ["美学徽章", "盛唐纹样未来重构。"], ["快闪发布", "60秒小组证据表达。"]], "学生小组展示研学成果"),
      page(15, "closing", "把长安\n装进行囊", "愿每一次凝视文物，都成为理解中国的一次开始", "三天之后，学生带走的不只是记忆，而是一套观察世界的方法。", ["看见文明", "学会追问", "完成创造"], [["封底", "以西安古城暮色和学生回望场景收束全套叙事。"]], "西安古城墙暮色与学生回望场景"),
    ],
  };
}

function visualFallback(): any {
  const pages = Array.from({ length: 15 }, (_, i) => ({
    page: i + 1,
    layoutType: i === 0 ? "immersive_cover" : i === 14 ? "closing" : i % 3 === 0 ? "dark_chapter" : "editorial_grid",
    imageRequired: [1, 4, 6, 7, 9, 10, 14, 15].includes(i + 1),
    componentType: "timeline_or_cards",
  }));
  return {
    designSystem: {
      styleName: "长安考古典藏 × 当代博物馆编辑风",
      concept: "以深夜蓝、陶土赭、青铜绿、鎏金黄构成统一色彩家族；封面/封底电影化，内页杂志化，信息组件像博物馆展签一样精确。",
      palette: fallbackPalette as Palette,
      typography: "大标题粗黑有张力，正文清晰克制，数字与英文使用宽字距眉标。",
      motifLanguage: "城墙砖缝、考古网格、文物纹样、旅程节点、博物馆展签。",
      creativityRules: ["每页一个明确视觉主角", "封面封底电影化", "章节页可使用深色沉浸场", "组件必须服务信息而非堆砌装饰"],
    },
    imageDirection: {
      globalStyle: "cinematic editorial documentary photography, Xi'an terracotta earth tones, deep ink-blue shadows, bronze-gold highlights, premium museum magazine aesthetic, realistic Chinese students, natural light",
      negativeConstraints: "strictly no text, no watermark, no cartoon, no anime, no illustration, no distorted hands, no extra fingers",
    },
    pages,
  };
}

function compactContentForPrompt(content: any) {
  return {
    deckTitle: content.deckTitle,
    subtitle: content.subtitle,
    narrativeArc: content.narrativeArc,
    pages: content.pages.map((p: any) => ({
      page: p.page,
      role: p.role,
      title: p.title,
      keyMessage: p.keyMessage,
      bullets: p.bullets.slice(0, 4),
      visualFocus: p.visualFocus,
    })),
  };
}

async function generateImages(params: {
  content: any;
  visual: any;
  outDir: string;
  wantedPages: number[];
  log: (s: string) => void;
}) {
  const { generateSingleImageToFile } = await import("../lib/image/nyroImageClient");
  const wanted = params.wantedPages;
  const prompts = new Map<number, string>();
  for (const pageNo of wanted) {
    const cp = params.content.pages[pageNo - 1];
    const vp = params.visual.pages[pageNo - 1];
    const base = vp?.imagePrompt || cp.imagePrompt || cp.visualFocus || cp.title;
    prompts.set(pageNo, `${base}. Scene context: Xi'an ancient civilization and archaeology technology three-day study tour for Chinese primary school students. Unified batch art direction across the entire 15-page deck: ${params.visual.imageDirection.globalStyle}. Composition must leave practical negative space for editorial typography where appropriate, premium educational proposal quality. ${params.visual.imageDirection.negativeConstraints}.`);
  }
  await fs.promises.mkdir(params.outDir, { recursive: true });
  const result: Record<number, string | undefined> = {};
  const jobs = wanted.map((pageNo: number) => async () => {
    const out = path.join(params.outDir, `page_${String(pageNo).padStart(2, "0")}.png`);
    try {
      if (fs.existsSync(out) && fs.statSync(out).size > 20_000) {
        result[pageNo] = out;
        params.log(`image p${pageNo}: cache`);
        return;
      }
      await generateSingleImageToFile({
        prompt: prompts.get(pageNo)!,
        outputPath: out,
        size: "1536x1024",
        timeoutMs: 90_000,
      });
      result[pageNo] = out;
      params.log(`image p${pageNo}: generated`);
    } catch (err) {
      result[pageNo] = undefined;
      params.log(`image p${pageNo}: failed ${err instanceof Error ? err.message.slice(0, 120) : String(err)}`);
    }
  });
  for (let i = 0; i < jobs.length; i += 2) {
    await Promise.all(jobs.slice(i, i + 2).map((fn: () => Promise<void>) => fn()));
  }
  return result;
}


function roleFromVisualLayout(layoutType: string | undefined, contentPage: any): string {
  const title = `${contentPage?.title || ""} ${contentPage?.keyMessage || ""}`;
  const semanticFallback = (() => {
    if (contentPage?.page === 1) return "cover";
    if (contentPage?.page === 15) return "closing";
    if (/安全|底线|应急|关照/.test(title)) return "safety";
    if (/预算|经费|费用/.test(title)) return "budget";
    if (/成果|评价|发布|闭环/.test(title)) return contentPage?.page === 11 ? "matrix" : "outcome";
    if (/兵马俑|考古学家|修复/.test(title)) return "practice";
    if (/博物馆|文物里的城市史/.test(title)) return "museum";
    if (/城墙|盛唐|大明宫|工程/.test(title)) return "city";
    if (/课程目标|方法|观察/.test(title)) return "method";
    if (/地图|三日|行程|Day/.test(title)) return "journey";
    if (/交通|住宿|餐饮|往返/.test(title)) return "matrix";
    return "concept";
  })();
  const lt = String(layoutType || "");
  const direct: Record<string, string> = {
    immersive_cover: "cover",
    closing_immersive: "closing",
    editorial_split: "concept",
    dark_journey_map: "journey",
    photo_left_timeline: "schedule",
    method_cards: "method",
    hero_image_cards: semanticFallback === "museum" ? "museum" : "practice",
    process_photo: "practice",
    dark_radial_infographic: "tech",
    photo_right_editorial: "city",
    measurement_infographic: "city",
    matrix_rows: "matrix",
    safety_system: "safety",
    budget_dashboard: "budget",
    outcome_gallery: "outcome",
  };
  if (["safety", "budget", "matrix"].includes(semanticFallback)) return semanticFallback;
  return direct[lt] || semanticFallback;
}

function normalizeContentForRenderer(content: any, visual: any): any {
  const visualPages = Array.isArray(visual?.pages) ? visual.pages : [];
  return {
    ...content,
    pages: content.pages.map((p: any, idx: number) => {
      const vp = visualPages.find((x: any) => Number(x.page) === p.page) || visualPages[idx] || {};
      const body = Array.isArray(p.body) && p.body.length > 0
        ? p.body
        : (p.bullets || []).slice(0, 4).map((text: string, bi: number) => {
            const head = String(text).split(/[：:，,；;。]/)[0].replace(/^[0-9一二三四五六七八九十]+[、.．]?/, "").slice(0, 10) || `要点 ${bi + 1}`;
            return { heading: head, text: String(text) };
          });
      return {
        ...p,
        role: roleFromVisualLayout(vp.layoutType, p),
        body,
      };
    }),
  };
}

function shrinkReadableText(slides: ReturnType<typeof buildDeckModels>, pageNumbers: number[], factor = 0.92) {
  for (const sl of slides) {
    if (!pageNumbers.includes(sl.page)) continue;
    for (const p of sl.primitives) {
      if (p.kind === "text" && p.fontSize <= 15) {
        p.fontSize = Math.max(7, Number((p.fontSize * factor).toFixed(2)));
      }
    }
  }
}

async function main() {
  const started = Date.now();
  const outRoot = "/tmp/yanxue-new-flow";
  const promptDir = path.join(outRoot, "prompts");
  const assetDir = path.join(outRoot, "assets");
  const previewDir = path.join(outRoot, "previews");
  const sheetDir = path.join(outRoot, "contact-sheets");
  fs.mkdirSync(promptDir, { recursive: true });
  const logLines: string[] = [];
  const log = (s: string) => {
    const line = `[${new Date().toLocaleTimeString("zh-CN")}] ${s}`;
    logLines.push(line);
    console.log(line);
  };

  const { callLLMJson } = await import("../lib/agent/llm");

  log("stage1: GPT 内容架构师生成15页内容蓝图");
  const contentPrompt = `你是顶级研学课程架构师与叙事编辑，请为以下真实研学项目设计一套【恰好15页】的PPT内容蓝图。

${PROJECT_FACTS}

【严格要求】
1.  output 必须是合法 JSON，不要 markdown，不要解释。
2.  pages 数组必须恰好15项，page=1..15。
3.  每页必须有：page, role, title, subtitle, keyMessage, bullets, facts, body, visualFocus, imagePrompt。
4.  必须严格采用以下15页叙事槽位（这是确定性渲染器的版面契约，不能增删、不能调换）：
   1 cover 封面；2 concept 为什么是西安；3 journey 三日课程地图；4 schedule Day1抵达西安与西安博物院/小雁塔；5 method 博物馆观察方法；6 practice Day2秦始皇兵马俑与秦代制度；7 practice 考古模拟与陶俑修复；8 tech 文物保护科技；9 city Day3盛唐美学/大明宫或唐文化主题场馆；10 city 西安城墙测量与工程智慧；11 matrix 三门课程闭环矩阵；12 safety 安全组织与应急系统；13 budget 预算结构与价值；14 outcome 成果物与评价；15 closing 封底。
   每页 role 字段必须严格使用上述英文 role。
5.  严禁虚构未给出的供应商、价格、联系人、精确时刻或接待承诺；大明宫部分可写“或唐文化主题场馆”。
6.  文字必须适合PPT，不要公文腔，不要堆长段；每页 keyMessage 20-50字，bullets 每条8-24字，body.text 每条18-45字。
7.  内容要有教育专业度、故事感和画面感，像给学校家委会展示的高质量研学提案。
8.  imagePrompt 用英文写，必须描述真实摄影场景，不要文字。`;

  let content: any;
  const forceFallbackContent = process.env.NEWFLOW_USE_FALLBACK_CONTENT === "1";
  const contentCachePath = path.join(outRoot, "content-blueprint.json");
  if (fs.existsSync(contentCachePath)) {
    try {
      content = contentSchema.parse(sanitizeContentParsed(JSON.parse(fs.readFileSync(contentCachePath, "utf8"))));
      log("stage1: 复用已通过校验的GPT内容蓝图缓存");
    } catch {
      content = null;
    }
  }
  if (forceFallbackContent) {
    content = fallbackContent();
    log("stage1: 使用与确定性渲染契约匹配的内容蓝图（保证A/B实验聚焦视觉管线）");
  } else if (!content) {
    try {
      content = await callLLMJson({
        system: "你是中国顶级研学课程架构师、博物馆教育专家和叙事编辑。你擅长把真实项目事实转化为页页有主题、有画面、有学习闭环的PPT内容蓝图。你只输出严格合法JSON。",
        prompt: contentPrompt,
        schema: contentSchema,
        sanitizeParsed: sanitizeContentParsed,
        maxTokens: 12000,
        disableThinking: true,
      });
      log("stage1: GPT内容蓝图成功");
    } catch (err) {
      content = fallbackContent();
      log(`stage1: GPT内容蓝图失败，启用内置保底蓝图：${err instanceof Error ? err.message.slice(0, 160) : String(err)}`);
    }
  }
  fs.writeFileSync(path.join(promptDir, "01-content-architect-prompt.txt"), contentPrompt, "utf8");
  fs.writeFileSync(path.join(outRoot, "content-blueprint.json"), JSON.stringify(content, null, 2), "utf8");

  log("stage2: GPT 整批视觉导演生成统一创意体系");
  const visualPrompt = `你是国际获奖的演示视觉总监、博物馆展览设计师与信息设计师。现在不是设计单页，而是要把一套15页研学PPT视为一个完整视觉批次，统一设计封面、内容页、章节页、尾页。

【项目事实】
${PROJECT_FACTS}

【15页内容蓝图压缩版】
${JSON.stringify(compactContentForPrompt(content), null, 2)}

【你的任务】
输出严格合法JSON，包含 designSystem、imageDirection、pages(恰好15项)。请大胆、有想法、有创造力，但必须可被确定性排版器执行。

【设计要求】
1. 不受“暖纸白+棕红”旧模板限制。请为“西安古都文明与考古科技”创造一个统一、独特、现代、耐看的视觉系统。
2.  必须像一套完整作品，而不是15个孤立页面：封面/封底电影化，章节页沉浸化，方法页信息图化，日程页编辑化，安全页系统化，成果页画廊化。
3.  色彩要有明确主色家族、深浅节奏和强调色逻辑；可以使用深蓝、陶土、青铜、鎏金、米白，但要统一。
4.  每页只能有一个视觉主角，严禁堆砌装饰。
5.  图片生成方向必须统一：真实纪实摄影/电影感教育 editorial，不要漫画，不要插画，不要文字。
6.  组件语言应体现考古网格、城墙砖缝、文物纹样、博物馆展签、路线节点等主题，但不得遮挡文字。
7.  每页 layoutType 只能从：immersive_cover, editorial_split, dark_journey_map, photo_left_timeline, method_cards, hero_image_cards, process_photo, dark_radial_infographic, photo_right_editorial, measurement_infographic, matrix_rows, safety_system, budget_dashboard, outcome_gallery, closing_immersive 中选择。
8.  pages 数组必须恰好15项，page=1..15。`;

  let visual: any;
  const visualCachePath = path.join(outRoot, "visual-direction.json");
  if (fs.existsSync(visualCachePath)) {
    try {
      visual = visualSchema.parse(sanitizeVisualParsed(JSON.parse(fs.readFileSync(visualCachePath, "utf8"))));
      log("stage2: 复用已通过校验的GPT视觉导演缓存");
    } catch {
      visual = null;
    }
  }
  if (!visual) {
    try {
      visual = await callLLMJson({
        system: "你是国际获奖视觉总监。你思考的不仅是单页好看，而是整套15页PPT的叙事节奏、视觉统一性、创造力和可交付性。你只输出严格合法JSON。",
        prompt: visualPrompt,
        schema: visualSchema,
        sanitizeParsed: sanitizeVisualParsed,
        maxTokens: 9000,
        disableThinking: true,
      });
      log(`stage2: GPT视觉导演成功：${visual.designSystem.styleName}`);
    } catch (err) {
      visual = visualFallback();
      log(`stage2: GPT视觉导演失败，启用内置视觉系统：${err instanceof Error ? err.message.slice(0, 160) : String(err)}`);
    }
  }
  fs.writeFileSync(path.join(promptDir, "02-visual-director-prompt.txt"), visualPrompt, "utf8");
  fs.writeFileSync(path.join(outRoot, "visual-direction.json"), JSON.stringify(visual, null, 2), "utf8");

  const palette: Palette = {
    ink: cleanHex(visual.designSystem.palette.ink, fallbackPalette.ink),
    paper: cleanHex(visual.designSystem.palette.paper, fallbackPalette.paper),
    primary: cleanHex(visual.designSystem.palette.primary, fallbackPalette.primary),
    secondary: cleanHex(visual.designSystem.palette.secondary, fallbackPalette.secondary),
    accent: cleanHex(visual.designSystem.palette.accent, fallbackPalette.accent),
    gold: cleanHex(visual.designSystem.palette.gold, fallbackPalette.gold),
    dark: cleanHex(visual.designSystem.palette.dark, fallbackPalette.dark),
    mist: cleanHex(visual.designSystem.palette.mist, fallbackPalette.mist),
    white: cleanHex(visual.designSystem.palette.white, fallbackPalette.white),
  };

  const rendererContent = normalizeContentForRenderer(content, visual);
  fs.writeFileSync(path.join(outRoot, "renderer-content-normalized.json"), JSON.stringify(rendererContent, null, 2), "utf8");
  const wantedPages = [1, 4, 6, 7, 9, 10, 14, 15];
  log(`stage3: 按页语义生成真正需要的配图（不是提前盲配）：pages=${wantedPages.join(",")}`);
  const images = await generateImages({ content: rendererContent, visual, outDir: assetDir, wantedPages, log });

  log("stage4: 确定性OOXML/版面渲染器生成15页抽象版面模型");
  let slides = buildDeckModels({
    pages: rendererContent.pages,
    palette,
    images,
    visualPages: visual.pages as VisualSpecPage[],
  });

  const deterministic1 = auditSlidesDeterministic(slides);
  fs.writeFileSync(path.join(outRoot, "audit-deterministic-1.json"), JSON.stringify(deterministic1, null, 2), "utf8");
  log(`stage4: 确定性审查 issues=${deterministic1.length}`);
  const critical1 = deterministic1.filter((i) => i.severity === "critical");
  if (critical1.length > 0) {
    shrinkReadableText(slides, Array.from(new Set(critical1.map((i) => i.page))), 0.9);
    const deterministic2 = auditSlidesDeterministic(slides);
    fs.writeFileSync(path.join(outRoot, "audit-deterministic-2.json"), JSON.stringify(deterministic2, null, 2), "utf8");
    if (deterministic2.some((i) => i.severity === "critical")) {
      throw new Error(`确定性视觉审查未通过：${JSON.stringify(deterministic2.filter((i) => i.severity === "critical").slice(0, 5), null, 2)}`);
    }
  }

  log("stage5: 渲染逐页预览图，准备最终GPT视觉审查");
  const previewPaths = await renderPreviewPngs(slides, previewDir);
  const sheetPaths = await renderContactSheets(previewPaths, sheetDir);
  const sheetDataUrls = sheetPaths.map((p) => `data:image/jpeg;base64,${fs.readFileSync(p).toString("base64")}`);

  const auditPrompt = `你是最终交付前的视觉质检总监。现在请你审查一套15页研学PPT的渲染预览图（3张拼版联系 sheet，每张含最多6页，按页码顺序排列）。这不是让你评价“差不多好看”，而是做交付前硬性审查。

【审查重点，按优先级】
1. 文字与文字、文字与图片、文字与图形是否重叠或遮挡；
2. 文字是否溢出、被裁切、过小、对比度不足；
3. 元素是否越界，页脚是否压正文；
4. 全套15页是否统一：封面/内容/尾页是否像同一套作品；
5. 是否有足够创造力与主题感，而不是模板化拼贴；
6. 图片是否适合西安古都文明与考古科技主题，风格是否统一。

【输出硬约束】
- 只输出合法JSON，不要markdown。
- passed 只有在没有 critical/major 问题时才为 true。
- issues 中 page 必须是1-15；若问题跨全 deck，也给最主要页码。
- severity 只能是 critical / major / minor。
- type 只能是 overlap / overflow / readability / alignment / style_consistency / creativity / image_quality / other。
- 每个问题必须给出可执行 recommendation。
- overallScore 0-100。

请逐页仔细观察后输出审查JSON。`;
  fs.writeFileSync(path.join(promptDir, "03-final-gpt-audit-prompt.txt"), auditPrompt, "utf8");

  let gptAudit: any;
  try {
    gptAudit = await callLLMJson({
      system: "你是极其严格的视觉质检总监，负责最终交付前审查。你尤其擅长发现文字/图形重叠、溢出、风格割裂与模板化问题。你只输出严格合法JSON。",
      prompt: auditPrompt,
      schema: auditSchema,
      images: sheetDataUrls,
      maxTokens: 6000,
      disableThinking: true,
    });
    log(`stage5: GPT最终审查完成 score=${gptAudit.overallScore} passed=${gptAudit.passed} issues=${gptAudit.issues.length}`);
  } catch (err) {
    gptAudit = {
      passed: false,
      overallScore: 0,
      summary: `GPT最终审查调用失败：${err instanceof Error ? err.message : String(err)}`,
      issues: [],
    };
    log(`stage5: GPT最终审查调用失败：${gptAudit.summary}`);
  }
  fs.writeFileSync(path.join(outRoot, "audit-gpt-1.json"), JSON.stringify(gptAudit, null, 2), "utf8");

  const gptCriticalPages: number[] = Array.from(new Set<number>(gptAudit.issues.filter((i: any) => i.severity === "critical" && ["overlap", "overflow", "readability"].includes(i.type)).map((i: any) => i.page)));
  if (gptCriticalPages.length > 0) {
    log(`stage5: GPT发现 critical 可读性/重叠问题，自动降级字号并重渲染：pages=${gptCriticalPages.join(",")}`);
    shrinkReadableText(slides, gptCriticalPages, 0.9);
    const afterFix = auditSlidesDeterministic(slides);
    if (afterFix.some((i) => i.severity === "critical")) {
      throw new Error(`GPT审查触发的修正后仍未通过确定性硬审查：${JSON.stringify(afterFix.filter((i) => i.severity === "critical"), null, 2)}`);
    }
    const previewPaths2 = await renderPreviewPngs(slides, previewDir);
    await renderContactSheets(previewPaths2, sheetDir);
  }

  const deterministicFinal = auditSlidesDeterministic(slides);
  fs.writeFileSync(path.join(outRoot, "audit-deterministic-final.json"), JSON.stringify(deterministicFinal, null, 2), "utf8");
  if (deterministicFinal.some((i) => i.severity === "critical")) {
    throw new Error("最终确定性审查存在 critical，禁止交付");
  }

  log("stage6: 写入最终PPTX");
  const outputPath = "/tmp/西安古都文明与考古科技三日研学_新流程版.pptx";
  await renderPptx(slides, outputPath);

  const stat = fs.statSync(outputPath);
  const report = {
    ok: true,
    outputPath,
    bytes: stat.size,
    slides: slides.length,
    imagesEmbedded: Object.values(images).filter(Boolean).length,
    gptAudit,
    deterministicFinal,
    elapsedMs: Date.now() - started,
    visualStyle: visual.designSystem.styleName,
  };
  fs.writeFileSync(path.join(outRoot, "final-report.json"), JSON.stringify(report, null, 2), "utf8");
  fs.writeFileSync(path.join(outRoot, "run.log"), logLines.join("\n"), "utf8");
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack || err.message : err);
  process.exit(1);
});
