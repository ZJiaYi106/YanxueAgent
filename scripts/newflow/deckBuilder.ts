import { Canvas, Palette, SlideModel, SLIDE_W, fallbackPalette } from "./primitiveRenderer";

export interface ContentFact { label: string; value: string }
export interface ContentBlock { heading: string; text: string }
export interface ContentPage {
  page: number;
  role: string;
  title: string;
  subtitle: string;
  keyMessage: string;
  bullets: string[];
  facts: ContentFact[];
  body: ContentBlock[];
  visualFocus: string;
  imagePrompt?: string;
}

export interface VisualSpecPage {
  page: number;
  layoutType: string;
  imageRequired: boolean;
  imagePrompt?: string;
  componentType?: string;
  accentColor?: string;
  visualWeight?: string;
}

const FONT = "PingFang SC";

function withAlpha(hex: string) {
  return hex.replace(/^#/, "").toUpperCase();
}

function txt(c: Canvas, text: string, x: number, y: number, w: number, h: number, size: number, color: string, opts: Partial<Parameters<Canvas["text"]>[0]> = {}) {
  c.text({ x, y, w, h, text, fontSize: size, color: withAlpha(color), fontFace: FONT, ...opts });
}

function rect(c: Canvas, x: number, y: number, w: number, h: number, fill: string, opts: Partial<Parameters<Canvas["rect"]>[0]> = {}) {
  c.rect({ x, y, w, h, fill: withAlpha(fill), ...opts });
}

function line(c: Canvas, x1: number, y1: number, x2: number, y2: number, color: string, width = 1, dash: "dash" | "dot" | "solid" = "solid") {
  c.line(x1, y1, x2, y2, withAlpha(color), width, dash);
}

function image(c: Canvas, path: string | undefined, x: number, y: number, w: number, h: number, radius = 0.12, allowsText = false) {
  if (path) {
    c.image({ path, x, y, w, h, radius, allowsText, role: "photo" });
  } else {
    rect(c, x, y, w, h, "D9E0DC", { radius, role: "image_placeholder", allowsText });
    line(c, x + 0.25, y + h - 0.4, x + w - 0.25, y + 0.35, "9BA8A3", 1.4);
    line(c, x + 0.25, y + 0.35, x + w - 0.25, y + h - 0.4, "9BA8A3", 1.4);
  }
}

function header(c: Canvas, p: ContentPage, pal: Palette, section: string, dark = false) {
  const ink = dark ? pal.white : pal.ink;
  const muted = dark ? pal.mist : "667085";
  rect(c, 0.65, 0.48, 0.46, 0.07, pal.accent, { role: "decor", container: true });
  txt(c, section, 1.22, 0.34, 2.8, 0.28, 9.5, pal.accent, { bold: true, charSpacing: 1.2 });
  txt(c, p.title, 0.65, 0.72, 8.7, 0.55, 24, ink, { bold: true });
  if (p.subtitle) txt(c, p.subtitle, 9.35, 0.78, 3.3, 0.45, 10.5, muted, { align: "right" });
  line(c, 0.65, 1.35, 12.68, 1.35, dark ? "546074" : "D7D0C4", 0.8);
}

function footer(c: Canvas, page: number, pal: Palette, dark = false) {
  line(c, 0.65, 7.08, 12.68, 7.08, dark ? "46546A" : "D8D0C2", 0.7);
  txt(c, "西安古都文明与考古科技三日研学", 0.65, 7.15, 3.9, 0.18, 7.5, dark ? "AEB8C7" : "7A746A");
  txt(c, `${page} / 15`, 11.75, 7.15, 0.9, 0.18, 7.5, dark ? "AEB8C7" : "7A746A", { align: "right" });
}

function pill(c: Canvas, text: string, x: number, y: number, w: number, pal: Palette, dark = false) {
  rect(c, x, y, w, 0.34, dark ? "263149" : "FFFFFF", { radius: 0.17, line: dark ? "53627A" : "D9D0C2", lineWidth: 0.7, container: true, role: "pill" });
  txt(c, text, x + 0.12, y + 0.08, w - 0.24, 0.16, 8.2, dark ? pal.mist : pal.ink, { align: "center", bold: true });
}

function bulletList(c: Canvas, bullets: string[], x: number, y: number, w: number, itemH: number, pal: Palette, dark = false, maxItems = 3) {
  bullets.slice(0, maxItems).forEach((b, i) => {
    const yy = y + i * itemH;
    rect(c, x, yy + 0.08, 0.09, 0.09, pal.accent, { shape: "ellipse", role: "decor", container: true });
    txt(c, b, x + 0.22, yy, w - 0.22, itemH - 0.03, 10.5, dark ? pal.mist : pal.ink, { lineSpacingMultiple: 1.12 });
  });
}

function metricCard(c: Canvas, label: string, value: string, x: number, y: number, w: number, h: number, pal: Palette, dark = false) {
  rect(c, x, y, w, h, dark ? "253047" : "FFFFFF", { radius: 0.14, line: dark ? "53627A" : "E0D7C9", lineWidth: 0.7, container: true, role: "metric_card" });
  txt(c, value, x + 0.18, y + 0.18, w - 0.36, h * 0.42, 24, pal.accent, { bold: true, valign: "mid" });
  txt(c, label, x + 0.18, y + h * 0.58, w - 0.36, h * 0.28, 9.2, dark ? pal.mist : "667085", { align: "left" });
}

function normalizePage(p: Partial<ContentPage> | undefined, page: number): ContentPage {
  return {
    page,
    role: p?.role || "content",
    title: p?.title || `第 ${page} 页`,
    subtitle: p?.subtitle || "",
    keyMessage: p?.keyMessage || "把现场观察转化为可表达的学习成果。",
    bullets: p?.bullets?.length ? p.bullets : ["观察真实文物与遗址证据", "用任务卡记录关键发现", "小组协作完成成果表达"],
    facts: p?.facts?.length ? p.facts : [{ label: "师生规模", value: "96+12" }, { label: "课程天数", value: "3天" }],
    body: p?.body?.length ? p.body : [{ heading: "核心任务", text: "围绕真实场景完成观察、记录、讨论与表达。" }],
    visualFocus: p?.visualFocus || "博物馆与古城文化场景",
    imagePrompt: p?.imagePrompt,
  };
}

function bodyBlock(page: ContentPage, idx: number, fallbackHeading: string, fallbackText: string) {
  return {
    heading: page.body[idx]?.heading || fallbackHeading,
    text: page.body[idx]?.text || fallbackText,
  };
}

export function buildDeckModels(params: {
  pages: Partial<ContentPage>[];
  palette?: Partial<Palette>;
  images: Record<number, string | undefined>;
  visualPages?: VisualSpecPage[];
}): SlideModel[] {
  const pal: Palette = { ...fallbackPalette };
  for (const [k, v] of Object.entries(params.palette || {})) {
    if (typeof v === "string") (pal as any)[k] = withAlpha(v);
  }
  const rawPages = Array.from({ length: 15 }, (_, i) => normalizePage(params.pages.find((p) => p.page === i + 1) || params.pages[i], i + 1));
  const slides: SlideModel[] = [];

  // P01 沉浸式封面
  {
    const p = rawPages[0];
    const c = new Canvas(1, p.title, pal.dark);
    image(c, params.images[1], 0, 0, SLIDE_W, 7.5, 0, true);
    rect(c, 0, 0, SLIDE_W, 7.5, pal.dark, { transparency: 32, role: "background", container: true, allowsText: true });
    rect(c, 0, 0, 4.2, 7.5, pal.dark, { transparency: 18, role: "background", container: true, allowsText: true });
    rect(c, 0.78, 0.72, 0.08, 0.72, pal.accent, { role: "decor", container: true });
    txt(c, "FIELD STUDY · XI'AN", 1.02, 0.75, 3.5, 0.25, 9.5, pal.gold, { bold: true, charSpacing: 2 });
    txt(c, p.title || "西安古都文明\n与考古科技研学", 0.92, 1.42, 7.5, 1.65, 34, pal.white, { bold: true, lineSpacingMultiple: 1.08 });
    txt(c, p.subtitle || "三天，走进中华文明的证据现场", 0.96, 3.24, 6.6, 0.48, 15, pal.mist);
    txt(c, p.keyMessage, 0.96, 4.02, 5.9, 0.74, 11.5, pal.mist, { lineSpacingMultiple: 1.2 });
    pill(c, "天津南开第一中学", 0.96, 6.08, 1.9, pal, true);
    pill(c, "小学五/六年级", 3.02, 6.08, 1.62, pal, true);
    pill(c, "2027.04.12—04.14", 4.8, 6.08, 2.05, pal, true);
    txt(c, "西周 · 秦 · 汉 · 唐", 12.15, 1.0, 0.38, 4.8, 10.5, pal.gold, { rotate: 90, charSpacing: 3, align: "center", allowsOverlap: true });
    slides.push(c.model());
  }

  // P02 为什么是西安
  {
    const p = rawPages[1];
    const c = new Canvas(2, p.title, pal.paper);
    rect(c, 0, 0, 0.18, 7.5, pal.primary, { role: "decor" });
    txt(c, "01", 0.72, 0.6, 0.6, 0.35, 13, pal.accent, { bold: true });
    txt(c, p.title || "为什么\n是西安？", 0.72, 1.02, 4.25, 1.45, 30, pal.ink, { bold: true, lineSpacingMultiple: 1.06 });
    txt(c, p.keyMessage, 0.76, 2.72, 3.95, 1.15, 13, "4B5563", { lineSpacingMultiple: 1.25 });
    rect(c, 0.76, 4.22, 3.7, 0.06, pal.accent, { role: "decor" });
    txt(c, "一座城市，就是一部可以行走阅读的中国史。", 0.76, 4.52, 3.8, 0.82, 15, pal.primary, { bold: true, lineSpacingMultiple: 1.2 });
    const blocks = [0, 1, 2].map((i) => bodyBlock(p, i, ["文明层积", "证据思维", "创造表达"][i] || "课程价值", ["从周秦汉唐的层叠遗存理解城市演进。", "用文物、遗址和考古记录训练证据意识。", "把观察转化为海报、报告与快闪表达。"][i] || "完成从观察到表达的学习闭环。"));
    blocks.forEach((b, i) => {
      const x = 5.08 + i * 2.58;
      rect(c, x, 1.05, 2.28, 4.75, i === 1 ? "E8EFEA" : "FFFFFF", { radius: 0.16, line: "DDD4C5", lineWidth: 0.8, container: true, role: "value_card" });
      txt(c, `0${i + 1}`, x + 0.18, 1.28, 0.52, 0.35, 15, pal.accent, { bold: true });
      txt(c, b.heading, x + 0.18, 1.82, 1.86, 0.55, 16, pal.ink, { bold: true });
      line(c, x + 0.18, 2.56, x + 2.02, 2.56, pal.gold, 1.1);
      txt(c, b.text, x + 0.18, 2.82, 1.88, 2.25, 10.5, "4B5563", { lineSpacingMultiple: 1.22 });
    });
    footer(c, 2, pal);
    slides.push(c.model());
  }

  // P03 三日叙事地图
  {
    const p = rawPages[2];
    const c = new Canvas(3, p.title, pal.dark);
    header(c, p, pal, "COURSE MAP", true);
    txt(c, p.keyMessage, 0.68, 1.52, 7.5, 0.42, 11.5, pal.mist);
    // 星图式动线
    line(c, 1.3, 2.25, 11.95, 2.25, "59677F", 1.2, "dash");
    const xs = [1.35, 5.05, 8.75];
    const dates = ["04.12", "04.13", "04.14"];
    const themes = ["古都城市格局", "秦俑与考古科技", "盛唐美学与发布"];
    xs.forEach((x, i) => {
      rect(c, x, 2.08, 0.34, 0.34, i === 1 ? pal.accent : pal.gold, { shape: "ellipse", role: "decor", container: true });
      rect(c, x - 0.42, 2.62, 3.2, 3.12, i === 1 ? "27334B" : "202B40", { radius: 0.18, line: "53627A", lineWidth: 0.8, container: true, role: "day_card" });
      txt(c, `DAY ${i + 1}`, x - 0.18, 2.86, 1.0, 0.24, 9, pal.gold, { bold: true, charSpacing: 1.5 });
      txt(c, dates[i], x + 1.72, 2.86, 0.8, 0.24, 9, "AEB8C7", { align: "right" });
      txt(c, themes[i], x - 0.18, 3.28, 2.55, 0.62, 16, pal.white, { bold: true });
      const day = [rawPages[3], rawPages[5], rawPages[8]][i];
      bulletList(c, day.bullets, x - 0.18, 4.08, 2.55, 0.48, pal, true, 3);
    });
    txt(c, "城市史 → 考古学 → 盛唐美学 → 学生创造", 0.72, 6.28, 6.8, 0.35, 12, pal.gold, { bold: true });
    footer(c, 3, pal, true);
    slides.push(c.model());
  }

  // P04 Day1 日程页
  {
    const p = rawPages[3];
    const c = new Canvas(4, p.title, pal.paper);
    image(c, params.images[4], 0, 0, 5.05, 7.5, 0, false);
    rect(c, 4.82, 0, 0.23, 7.5, pal.accent, { role: "decor" });
    txt(c, "DAY 1", 5.55, 0.52, 1.2, 0.28, 10, pal.accent, { bold: true, charSpacing: 1.6 });
    txt(c, p.title, 5.55, 0.88, 6.7, 0.58, 23, pal.ink, { bold: true });
    txt(c, p.subtitle, 5.55, 1.48, 6.5, 0.36, 10.5, "667085");
    const items = [
      ["上午", "天津集合，高铁先导课"],
      ["午后", "西安博物院 / 小雁塔片区"],
      ["下午", "城市纹样与古都轴线观察"],
      ["晚间", "开营仪式与手册导读"],
    ];
    line(c, 5.93, 2.05, 5.93, 5.92, pal.gold, 1.8);
    items.forEach(([time, label], i) => {
      const y = 2.02 + i * 0.95;
      rect(c, 5.78, y + 0.06, 0.3, 0.3, i === 1 ? pal.primary : pal.gold, { shape: "ellipse", container: true, role: "timeline_node" });
      txt(c, time, 6.28, y, 0.8, 0.26, 10.5, pal.primary, { bold: true });
      txt(c, label, 7.12, y, 2.05, 0.52, 9.8, pal.ink, { bold: i === 1, lineSpacingMultiple: 1.1 });
    });
    rect(c, 9.55, 2.18, 2.85, 3.48, "E7EFEA", { radius: 0.16, line: "CBD8D2", lineWidth: 0.8, container: true, role: "message_card" });
    txt(c, "本页核心", 9.82, 2.48, 1.1, 0.26, 9, pal.secondary, { bold: true, charSpacing: 1.2 });
    txt(c, p.keyMessage, 9.82, 2.92, 2.28, 1.75, 13, pal.ink, { bold: true, lineSpacingMultiple: 1.22 });
    line(c, 5.55, 7.08, 12.68, 7.08, "D8D0C2", 0.7);
    txt(c, "西安古都文明与考古科技三日研学", 5.55, 7.15, 3.9, 0.18, 7.5, "7A746A");
    txt(c, "4 / 15", 11.75, 7.15, 0.9, 0.18, 7.5, "7A746A", { align: "right" });
    slides.push(c.model());
  }

  // P05 博物馆观察方法
  {
    const p = rawPages[4];
    const c = new Canvas(5, p.title, pal.paper);
    header(c, p, pal, "MUSEUM METHOD");
    txt(c, p.keyMessage, 0.68, 1.52, 8.3, 0.42, 11, "667085");
    const steps = [
      ["看", "先看整体形制，再看局部纹样"],
      ["问", "追问年代、用途、材料与使用者"],
      ["证", "把猜想写进证据链，而非凭印象"],
      ["说", "用 60 秒讲清一个文物的价值"],
    ];
    steps.forEach(([zh, desc], i) => {
      const x = 0.72 + (i % 2) * 3.55;
      const y = 2.05 + Math.floor(i / 2) * 1.72;
      rect(c, x, y, 3.18, 1.36, "FFFFFF", { radius: 0.14, line: "DED5C7", lineWidth: 0.8, container: true, role: "method_card" });
      rect(c, x + 0.18, y + 0.2, 0.55, 0.55, i % 2 ? pal.secondary : pal.primary, { shape: "ellipse", container: true, role: "method_icon" });
      txt(c, zh, x + 0.18, y + 0.28, 0.55, 0.28, 14, pal.white, { bold: true, align: "center", allowsOverlap: true });
      txt(c, desc, x + 0.92, y + 0.24, 1.98, 0.74, 10.5, pal.ink, { bold: true, lineSpacingMultiple: 1.18 });
    });
    rect(c, 8.15, 1.9, 4.38, 4.55, pal.secondary, { radius: 0.18, container: true, role: "inquiry_panel" });
    txt(c, "文物侦探任务单", 8.52, 2.24, 2.8, 0.38, 17, pal.white, { bold: true });
    txt(c, "选择一件你最想追问的文物，完成三项记录：", 8.52, 2.82, 3.35, 0.54, 10.5, pal.mist);
    bulletList(c, p.bullets, 8.52, 3.55, 3.35, 0.62, pal, true, 3);
    rect(c, 8.52, 5.55, 3.25, 0.44, "FFFFFF", { radius: 0.22, transparency: 8, container: true, role: "output_badge" });
    txt(c, "产出：古都城市变迁观察单", 8.72, 5.67, 2.82, 0.18, 8.5, pal.secondary, { bold: true, align: "center" });
    footer(c, 5, pal);
    slides.push(c.model());
  }

  // P06 秦俑军阵
  {
    const p = rawPages[5];
    const c = new Canvas(6, p.title, pal.paper);
    header(c, p, pal, "DAY 2 · QIN");
    image(c, params.images[6], 0.68, 1.55, 11.98, 3.08, 0.16, true);
    rect(c, 0.68, 1.55, 11.98, 3.08, pal.dark, { radius: 0.16, transparency: 55, role: "image_scrim", container: true, allowsText: true });
    txt(c, "DAY 2", 1.02, 1.88, 1.0, 0.26, 10, pal.gold, { bold: true, charSpacing: 1.8 });
    txt(c, p.keyMessage, 1.02, 2.28, 6.3, 1.0, 20, pal.white, { bold: true, lineSpacingMultiple: 1.12 });
    const cards = [
      ["观察", "军阵排列、兵种差异与秦代制度"],
      ["追问", "谁制造了他们？如何标准化生产？"],
      ["连接", "从文物实证理解统一国家的组织能力"],
    ];
    cards.forEach(([h, b], i) => {
      const x = 0.72 + i * 4.08;
      rect(c, x, 5.0, 3.65, 1.35, i === 1 ? "E8EFEA" : "FFFFFF", { radius: 0.14, line: "DED5C7", lineWidth: 0.8, container: true, role: "qin_card" });
      txt(c, `0${i + 1} ${h}`, x + 0.22, 5.2, 1.3, 0.28, 11, pal.primary, { bold: true });
      txt(c, b, x + 0.22, 5.62, 3.05, 0.46, 10, "4B5563");
    });
    footer(c, 6, pal);
    slides.push(c.model());
  }

  // P07 考古实验室
  {
    const p = rawPages[6];
    const c = new Canvas(7, p.title, pal.paper);
    header(c, p, pal, "ARCHAEOLOGY LAB");
    txt(c, p.keyMessage, 0.68, 1.5, 5.05, 0.52, 11.5, "667085");
    const steps = ["地层观察", "编号提取", "现场记录", "清理修复", "证据阐释"];
    line(c, 1.05, 2.18, 1.05, 6.12, pal.gold, 1.7);
    steps.forEach((st, i) => {
      const y = 2.04 + i * 0.86;
      rect(c, 0.82, y, 0.46, 0.46, i === 2 ? pal.primary : pal.secondary, { shape: "ellipse", container: true, role: "process_node" });
      txt(c, String(i + 1), 0.82, y + 0.1, 0.46, 0.2, 9, pal.white, { bold: true, align: "center", allowsOverlap: true });
      txt(c, st, 1.52, y - 0.02, 1.55, 0.28, 11.5, pal.ink, { bold: true });
      txt(c, p.body[i]?.text || ["理解考古层位不是挖土，而是阅读时间。", "每一件遗物都有身份编号与坐标。", "记录比速度更重要，证据先于结论。", "用竹签、毛刷与修复石膏体验保护。", "把碎片还原为可以讲述的历史。"][i], 1.52, y + 0.32, 3.55, 0.34, 8.8, "667085");
    });
    image(c, params.images[7], 6.02, 1.78, 6.56, 4.7, 0.18, true);
    rect(c, 6.02, 5.84, 6.56, 0.64, pal.dark, { radius: 0.12, transparency: 18, container: true, allowsText: true, role: "caption_band" });
    txt(c, "产出：考古记录表 + 陶片修复作品", 6.35, 6.04, 4.6, 0.2, 9.5, pal.white, { bold: true });
    footer(c, 7, pal);
    slides.push(c.model());
  }

  // P08 文物保护科技
  {
    const p = rawPages[7];
    const c = new Canvas(8, p.title, pal.dark);
    header(c, p, pal, "CONSERVATION TECH", true);
    txt(c, p.keyMessage, 0.68, 1.5, 7.4, 0.42, 11, pal.mist);
    // 中央保护核与四象限科技卡
    rect(c, 5.35, 2.7, 2.65, 2.65, pal.secondary, { shape: "ellipse", container: true, role: "tech_core" });
    rect(c, 5.72, 3.07, 1.91, 1.91, pal.dark, { shape: "ellipse", line: pal.gold, lineWidth: 1.5, container: true, role: "tech_core_inner" });
    txt(c, "保护", 5.72, 3.52, 1.91, 0.48, 22, pal.gold, { bold: true, align: "center", allowsOverlap: true });
    const cards = [
      ["数字扫描", "建立毫米级三维档案", 0.8, 2.0],
      ["环境监测", "温湿度与光照实时预警", 9.65, 2.0],
      ["修复档案", "每一步处理都可追溯", 0.8, 4.85],
      ["预防保护", "让损伤发生在之前被避免", 9.65, 4.85],
    ] as const;
    cards.forEach(([h, b, x, y], i) => {
      rect(c, x, y, 2.9, 1.25, "222E44", { radius: 0.14, line: "53627A", lineWidth: 0.8, container: true, role: "tech_card" });
      txt(c, h, x + 0.22, y + 0.2, 2.1, 0.28, 13, pal.gold, { bold: true });
      txt(c, b, x + 0.22, y + 0.62, 2.34, 0.36, 9.5, pal.mist);
    });
    footer(c, 8, pal, true);
    slides.push(c.model());
  }

  // P09 盛唐美学
  {
    const p = rawPages[8];
    const c = new Canvas(9, p.title, pal.paper);
    image(c, params.images[9], 7.45, 0, 5.883, 7.5, 0, true);
    rect(c, 0, 0, 7.45, 7.5, pal.paper, { role: "background", container: true });
    txt(c, "DAY 3", 0.72, 0.55, 1.15, 0.28, 10, pal.accent, { bold: true, charSpacing: 1.6 });
    txt(c, p.title, 0.72, 0.94, 5.75, 0.68, 25, pal.ink, { bold: true });
    txt(c, p.keyMessage, 0.72, 1.84, 5.55, 0.78, 13, "4B5563", { lineSpacingMultiple: 1.22 });
    const lenses = [
      ["形制", "宫殿轴线与空间秩序"],
      ["色彩", "朱、金、青绿的盛唐气象"],
      ["纹样", "宝相花与联珠纹的再设计"],
    ];
    lenses.forEach(([h, b], i) => {
      const y = 3.0 + i * 1.05;
      rect(c, 0.72, y, 0.12, 0.72, i === 1 ? pal.gold : pal.primary, { role: "decor", container: true });
      txt(c, h, 1.04, y, 0.78, 0.28, 12, pal.primary, { bold: true });
      txt(c, b, 1.86, y, 4.35, 0.42, 10.5, pal.ink);
    });
    rect(c, 0.72, 6.18, 5.6, 0.52, "E8EFEA", { radius: 0.26, container: true, role: "creative_badge" });
    txt(c, "创意任务：把盛唐纹样重构成一枚未来徽章", 0.98, 6.34, 5.08, 0.18, 9, pal.secondary, { bold: true, align: "center" });
    footer(c, 9, pal);
    slides.push(c.model());
  }

  // P10 城墙测量
  {
    const p = rawPages[9];
    const c = new Canvas(10, p.title, pal.paper);
    header(c, p, pal, "CITY WALL LAB");
    txt(c, p.keyMessage, 0.68, 1.52, 6.7, 0.42, 11, "667085");
    // 城墙剖面测量图
    rect(c, 0.85, 3.4, 6.95, 1.0, "A6543D", { radius: 0.04, container: true, role: "wall_body" });
    rect(c, 0.85, 3.02, 6.95, 0.38, "C27A52", { radius: 0.04, container: true, role: "wall_top" });
    for (let i = 0; i < 9; i++) {
      rect(c, 1.05 + i * 0.74, 2.78, 0.34, 0.24, "C27A52", { container: true, role: "crenel" });
    }
    line(c, 0.95, 4.72, 7.7, 4.72, pal.ink, 1.2);
    for (let i = 0; i <= 10; i++) line(c, 0.95 + i * 0.675, 4.62, 0.95 + i * 0.675, 4.82, pal.ink, 0.8);
    txt(c, "步测 / 尺测 / 估算：把一段城墙变成数学问题", 0.95, 5.02, 6.3, 0.36, 11, pal.primary, { bold: true });
    const tasks = ["测量城砖长宽并估算误差", "计算小队步幅与城墙距离", "解释城防结构与数学的关系"];
    tasks.forEach((t, i) => {
      rect(c, 0.95 + i * 2.25, 5.62, 1.95, 0.7, "FFFFFF", { radius: 0.12, line: "DDD4C5", lineWidth: 0.7, container: true, role: "math_task" });
      txt(c, t, 1.08 + i * 2.25, 5.78, 1.69, 0.34, 8.6, pal.ink, { align: "center", bold: true });
    });
    image(c, params.images[10], 8.35, 1.72, 4.15, 4.65, 0.18, true);
    rect(c, 8.35, 5.74, 4.15, 0.63, pal.dark, { radius: 0.12, transparency: 15, container: true, allowsText: true, role: "caption_band" });
    txt(c, "用身体、工具与证据认识城市尺度", 8.66, 5.95, 3.48, 0.18, 9, pal.white, { bold: true, align: "center" });
    footer(c, 10, pal);
    slides.push(c.model());
  }

  // P11 跨学科课程矩阵
  {
    const p = rawPages[10];
    const c = new Canvas(11, p.title, pal.paper);
    header(c, p, pal, "COURSE MATRIX");
    txt(c, p.keyMessage, 0.68, 1.52, 8.2, 0.4, 11, "667085");
    const rows = [
      ["文物里的城市史", "历史 × 地理", "城市变迁观察单", pal.primary],
      ["考古学家的一天", "历史 × 科学 × 劳动", "考古记录表 + 修复作品", pal.secondary],
      ["盛唐美学与工程智慧", "美术 × 数学 × 工程", "纹样重构徽章 + 城墙测量", pal.gold],
    ];
    rows.forEach(([name, subj, output, color], i) => {
      const y = 2.0 + i * 1.32;
      rect(c, 0.76, y, 11.8, 1.05, "FFFFFF", { radius: 0.14, line: "DDD4C5", lineWidth: 0.8, container: true, role: "matrix_row" });
      rect(c, 0.76, y, 0.16, 1.05, String(color), { radius: 0.08, container: true, role: "matrix_color_bar" });
      txt(c, String(name), 1.18, y + 0.2, 3.0, 0.3, 14, pal.ink, { bold: true });
      txt(c, String(subj), 4.55, y + 0.22, 2.55, 0.28, 10, pal.primary, { bold: true });
      line(c, 7.35, y + 0.22, 7.35, y + 0.83, "DDD4C5", 0.7);
      txt(c, String(output), 7.68, y + 0.22, 4.25, 0.46, 10, "4B5563");
    });
    rect(c, 0.76, 6.15, 11.8, 0.48, pal.secondary, { radius: 0.24, container: true, role: "matrix_summary" });
    txt(c, "课程闭环：真实情境 → 学科工具 → 证据记录 → 创造表达", 1.05, 6.29, 11.1, 0.18, 9.5, pal.white, { bold: true, align: "center" });
    footer(c, 11, pal);
    slides.push(c.model());
  }

  // P12 安全与组织
  {
    const p = rawPages[11];
    const c = new Canvas(12, p.title, pal.paper);
    header(c, p, pal, "SAFETY SYSTEM");
    txt(c, p.keyMessage, 0.68, 1.5, 7.8, 0.4, 11, "667085");
    // 左：三层防护网
    rect(c, 0.72, 2.0, 3.65, 4.25, "FFFFFF", { radius: 0.16, line: "DDD4C5", lineWidth: 0.8, container: true, role: "safety_left" });
    txt(c, "三层防护网", 1.02, 2.26, 2.2, 0.3, 15, pal.ink, { bold: true });
    const rings = [
      ["前置预防", "名单、保险、分组、行前教育", pal.primary],
      ["现场执行", "三次点名、双人复核、前后夹队", pal.secondary],
      ["应急响应", "医疗联动、极端天气与走失预案", pal.gold],
    ];
    rings.forEach(([h, b, col], i) => {
      const y = 2.82 + i * 1.0;
      rect(c, 1.02, y, 0.42, 0.42, String(col), { shape: "ellipse", container: true, role: "safety_ring" });
      txt(c, String(i + 1), 1.02, y + 0.1, 0.42, 0.18, 8.5, pal.white, { bold: true, align: "center", allowsOverlap: true });
      txt(c, String(h), 1.66, y - 0.02, 1.3, 0.25, 10.5, pal.ink, { bold: true });
      txt(c, String(b), 1.66, y + 0.32, 2.2, 0.34, 8.3, "667085");
    });
    // 中：组织数字
    rect(c, 4.68, 2.0, 3.65, 4.25, "E8EFEA", { radius: 0.16, line: "CBD8D2", lineWidth: 0.8, container: true, role: "safety_mid" });
    txt(c, "组织分工", 4.98, 2.26, 2.0, 0.3, 15, pal.ink, { bold: true });
    metricCard(c, "学生 / 教师", "96+12", 4.98, 2.78, 1.38, 1.28, pal);
    metricCard(c, "小组规模", "8-10", 6.62, 2.78, 1.38, 1.28, pal);
    txt(c, "每个小组固定组长、联络员、安全员；每次转场执行组长报数、教师复核、总带队确认。", 4.98, 4.38, 2.95, 0.92, 10.2, pal.ink, { lineSpacingMultiple: 1.2 });
    // 右：应急流程
    rect(c, 8.65, 2.0, 3.92, 4.25, "FFFFFF", { radius: 0.16, line: "DDD4C5", lineWidth: 0.8, container: true, role: "safety_right" });
    txt(c, "应急响应四步", 8.95, 2.26, 2.2, 0.3, 15, pal.ink, { bold: true });
    const flow = ["发现与报告", "就地安全隔离", "联系医疗/场馆/家长", "记录复盘与更新预案"];
    flow.forEach((f, i) => {
      const y = 2.84 + i * 0.78;
      rect(c, 8.95, y, 0.34, 0.34, i === 0 ? pal.primary : pal.secondary, { shape: "chevron", container: true, role: "flow_icon" });
      txt(c, f, 9.48, y + 0.02, 2.35, 0.3, 9.6, pal.ink, { bold: i === 0 });
      if (i < flow.length - 1) line(c, 9.12, y + 0.38, 9.12, y + 0.72, pal.gold, 1);
    });
    footer(c, 12, pal);
    slides.push(c.model());
  }

  // P13 预算与价值
  {
    const p = rawPages[12];
    const c = new Canvas(13, p.title, pal.paper);
    header(c, p, pal, "VALUE & BUDGET");
    txt(c, p.keyMessage, 0.68, 1.5, 7.6, 0.42, 11, "667085");
    rect(c, 0.76, 2.02, 3.5, 4.25, pal.primary, { radius: 0.18, container: true, role: "budget_hero" });
    txt(c, "目标预算", 1.1, 2.42, 1.3, 0.26, 10, pal.mist, { charSpacing: 1.2 });
    txt(c, "¥1680", 1.08, 2.92, 2.5, 0.72, 34, pal.white, { bold: true });
    txt(c, "学生人均\n（最终按实际询价核算）", 1.1, 3.82, 2.45, 0.62, 11, pal.mist, { lineSpacingMultiple: 1.15 });
    line(c, 1.1, 4.75, 3.6, 4.75, pal.gold, 1.1);
    txt(c, "高价值来自课程设计，而不是堆砌项目。", 1.1, 5.04, 2.5, 0.72, 13, pal.white, { bold: true, lineSpacingMultiple: 1.2 });
    const bars = [
      ["交通与保险", 34, pal.secondary],
      ["场馆与课程", 30, pal.primary],
      ["住宿与餐饮", 24, pal.gold],
      ["导师与物料", 12, "6B7C78"],
    ] as const;
    bars.forEach(([label, pct, color], i) => {
      const y = 2.18 + i * 0.95;
      txt(c, String(label), 4.82, y, 1.55, 0.26, 10, pal.ink, { bold: true });
      rect(c, 6.55, y + 0.02, 4.95, 0.28, "E7E1D6", { radius: 0.14, container: true, role: "bar_bg" });
      rect(c, 6.55, y + 0.02, 4.95 * Number(pct) / 40, 0.28, String(color), { radius: 0.14, container: true, role: "bar_fg" });
      txt(c, `${pct}%`, 11.72, y, 0.55, 0.24, 9.5, pal.primary, { bold: true, align: "right" });
    });
    rect(c, 4.82, 6.05, 7.7, 0.42, "FFFFFF", { radius: 0.21, line: "DDD4C5", lineWidth: 0.7, container: true, role: "budget_note" });
    txt(c, "注：本页为预算结构示意，分项单价需在供应商询价确认后更新，严禁虚构合同价。", 5.05, 6.17, 7.22, 0.18, 8.2, "667085", { align: "center" });
    footer(c, 13, pal);
    slides.push(c.model());
  }

  // P14 成果与评价
  {
    const p = rawPages[13];
    const c = new Canvas(14, p.title, pal.paper);
    header(c, p, pal, "OUTCOMES & ASSESSMENT");
    image(c, params.images[14], 8.15, 1.55, 4.42, 2.72, 0.16, false);
    txt(c, p.keyMessage, 0.68, 1.52, 7.0, 0.44, 11, "667085");
    const outcomes = [
      ["观察单", "古都城市变迁观察单", pal.primary],
      ["考古档案", "地层编号与修复记录", pal.secondary],
      ["美学徽章", "盛唐纹样未来重构", pal.gold],
      ["快闪发布", "60秒小组证据表达", "6B7C78"],
    ] as const;
    outcomes.forEach(([h, b, col], i) => {
      const x = 0.74 + (i % 2) * 3.58;
      const y = 2.1 + Math.floor(i / 2) * 1.42;
      rect(c, x, y, 3.22, 1.12, "FFFFFF", { radius: 0.14, line: "DDD4C5", lineWidth: 0.8, container: true, role: "outcome_card" });
      rect(c, x + 0.18, y + 0.19, 0.38, 0.38, String(col), { shape: "diamond", container: true, role: "outcome_icon" });
      txt(c, String(h), x + 0.74, y + 0.18, 1.6, 0.26, 11.5, pal.ink, { bold: true });
      txt(c, String(b), x + 0.74, y + 0.58, 2.14, 0.3, 9.2, "667085");
    });
    rect(c, 0.74, 5.35, 11.84, 1.05, pal.secondary, { radius: 0.16, container: true, role: "rubric_band" });
    txt(c, "三维评价", 1.02, 5.66, 1.1, 0.25, 11, pal.gold, { bold: true });
    txt(c, "过程参与 40%  ·  证据记录 35%  ·  创造表达 25%", 2.35, 5.64, 5.45, 0.28, 12, pal.white, { bold: true });
    txt(c, "自评 + 互评 + 师评，最后汇入学生研学成长档案", 8.35, 5.67, 3.45, 0.24, 9, pal.mist, { align: "right" });
    footer(c, 14, pal);
    slides.push(c.model());
  }

  // P15 封底
  {
    const p = rawPages[14];
    const c = new Canvas(15, p.title, pal.dark);
    image(c, params.images[15], 0, 0, SLIDE_W, 7.5, 0, true);
    rect(c, 0, 0, SLIDE_W, 7.5, pal.dark, { transparency: 30, role: "background", container: true, allowsText: true });
    txt(c, "CLOSING", 0.9, 0.72, 2.0, 0.28, 10, pal.gold, { bold: true, charSpacing: 2 });
    txt(c, p.title || "把长安\n装进行囊", 0.9, 1.35, 6.5, 1.55, 34, pal.white, { bold: true, lineSpacingMultiple: 1.08 });
    txt(c, p.keyMessage || "愿每一次凝视文物，都成为理解中国的一次开始。", 0.94, 3.28, 5.8, 0.62, 14, pal.mist, { lineSpacingMultiple: 1.2 });
    const badges = ["看见文明", "学会追问", "完成创造"];
    badges.forEach((b, i) => pill(c, b, 0.94 + i * 1.52, 4.52, 1.22, pal, true));
    line(c, 0.94, 6.22, 5.4, 6.22, pal.gold, 1.2);
    txt(c, "THANK YOU · 西安古都文明与考古科技三日研学", 0.94, 6.45, 5.6, 0.24, 9.5, pal.gold, { bold: true, charSpacing: 1 });
    txt(c, "15 / 15", 11.6, 6.72, 0.8, 0.18, 8, pal.mist, { align: "right" });
    slides.push(c.model());
  }

  return slides;
}
