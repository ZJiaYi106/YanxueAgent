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

loadDotEnvLocal();

const briefPath = path.join(process.cwd(), "workbuddy-sync/context/current-project-brief.json");
const brief = JSON.parse(fs.readFileSync(briefPath, "utf8"));
const project = {
  id: brief.projectId,
  name: brief.projectName,
  currentStep: 4,
  form: {
    grades: [],
    teacherFreeTransport: false,
    ...brief.form,
  },
  plan: brief.plan,
  budget: brief.budget,
  userDirectives: [],
};

const instruction = `这是「内容优先 · 视觉后增强」原型实验。请严格基于研学方案 PPT 第 18 页现有真实内容进行整页视觉增强：
1. 100% 保留本页关于安全保障、组织分工、三次点名、行前倒计时、161 人组织的全部事实信息，严禁删减或编造；
2. 严格遵循全套 PPT 的暖纸白底色、深棕黑标题、橙棕强调色、细线条卡片、杂志式留白风格；
3. 本页当前没有任何配图，请生成并加入 2-3 张真实纪实摄影风格配图：教师核对点名名单、学生有序排队上下车、出发前安全检查/交接场景，人物自然、教育研学场景、不得漫画或插画；
4. 同时加入可视化组件：三次点名流程节点、161 人组织分工卡、行前倒计时小时间轴，组件必须可编辑且不得遮挡正文；
5. 保持横版 16:9 页面边界安全，所有文字清晰可读，不允许溢出。`;

const pptxPath = path.join(process.cwd(), "workbuddy-sync/inbox/未命名研学项目_研学方案.pptx");
const backupPath = pptxPath.replace(/\.pptx$/i, `.before-content-first-visual-${Date.now()}.pptx`);
fs.copyFileSync(pptxPath, backupPath);
console.log(`[backup] ${backupPath}`);

const { editMultiplePptxSlides } = await import("../lib/workbuddy/pptxSlideEditor.ts");
const results = await editMultiplePptxSlides({
  project,
  slideNumbers: [18],
  instruction,
  recentMessages: [],
  photoMode: "auto",
});
console.log(JSON.stringify(results, null, 2));
