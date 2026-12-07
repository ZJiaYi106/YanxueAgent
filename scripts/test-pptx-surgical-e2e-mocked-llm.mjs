#!/usr/bin/env node
import fs from "fs";
import path from "path";
import os from "os";
import { execFileSync } from "child_process";
import { createRequire } from "module";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const buildRoot = "/tmp/pptx-surgical-test-build";

execFileSync("npx", ["tsc", "-p", "scripts/tsconfig.surgical-tests.json"], {
  cwd: root,
  stdio: "pipe",
});

const require = createRequire(import.meta.url);
const Module = require("module");
process.env.NODE_PATH = path.join(root, "node_modules");
Module._initPaths();
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith("@/")) request = path.join(buildRoot, request.slice(2));
  return originalResolve.call(this, request, parent, isMain, options);
};

const JSZip = require("jszip");
const llm = require(path.join(buildRoot, "lib/agent/llm.js"));
// 关键：强制模拟“大模型理解了，但只汇报、不输出任何执行指令”的最坏情况。
llm.callLLMJson = async () => ({ changeSummary: "模型声称已新增，但完全没有输出任何执行指令" });

const {
  surgicalEditPptxSlideXml,
  parseSpTreeDirectElements,
} = require(path.join(buildRoot, "lib/workbuddy/pptxXmlSurgicalEditor.js"));

const sourcePptx = path.join(root, "workbuddy-sync/inbox/天津市南开高级中学天开学校赴天津红色教育1日研学_研学手册.pptx");
const fixtureXml = fs.readFileSync(path.join(root, "scripts/fixtures/pptx-slide11-before-phone.xml"), "utf8");
const fileName = "天津市南开高级中学天开学校赴天津红色教育1日研学_研学手册.pptx";

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
async function runE2E(name, instruction, expectedText, expectKind) {
  try {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pptx-surgical-e2e-"));
    process.env.WORKBUDDY_SYNC_DIR = path.join(tmpRoot, "sync");
    fs.mkdirSync(path.join(process.env.WORKBUDDY_SYNC_DIR, "inbox"), { recursive: true });
    const target = path.join(process.env.WORKBUDDY_SYNC_DIR, "inbox", fileName);

    const zip = await JSZip.loadAsync(fs.readFileSync(sourcePptx));
    zip.file("ppt/slides/slide11.xml", fixtureXml);
    const buf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    fs.writeFileSync(target, buf);

    const project = {
      name: "天津市南开高级中学天开学校赴天津红色教育1日研学",
      currentStep: 5,
      userDirectives: [],
      form: { schoolName: "天津市南开高级中学天开学校", departure: "天津", destination: "天津", days: 1, courseTheme: "红色教育" },
    };
    const result = await surgicalEditPptxSlideXml({
      project,
      slideNumber: 11,
      instruction,
      llmConfig: { baseUrl: "http://mock.local", apiKey: "mock", model: "mock" },
    });

    const outZip = await JSZip.loadAsync(fs.readFileSync(target));
    const outXml = await outZip.file("ppt/slides/slide11.xml").async("string");
    const outElements = parseSpTreeDirectElements(outXml).elements;
    assert(outXml.includes(expectedText), `目标文字 ${expectedText} 未真实写入`);
    if (expectKind === "duplicate") assert(result.duplicatedCount >= 2, `应复制新增至少2个元素，实际${result.duplicatedCount}`);
    if (expectKind === "primitive") assert(result.primitiveAddedCount >= 1, `应原生新增至少1个元素，实际${result.primitiveAddedCount}`);
    assert(outElements.length > parseSpTreeDirectElements(fixtureXml).elements.length, "元素数量没有真实增加");
    passed += 1;
    console.log(`✓ E2E-${passed} ${name}（duplicate=${result.duplicatedCount}, primitive=${result.primitiveAddedCount}, moved=${result.movedCount}）`);
  } catch (err) {
    failed += 1;
    console.error(`✗ ${name}: ${err?.message || err}`);
  }
}

await runE2E(
  "模型零操作时仍真实新增手机勾选项",
  "在第11页底部「离场检查」清单中再新增一个“手机”勾选项",
  "手机",
  "duplicate"
);
await runE2E(
  "模型零操作时仍真实新增中英文混合 iPad",
  "在离场检查清单中再新增一个 iPad",
  "iPad",
  "duplicate"
);
await runE2E(
  "模型零操作时仍真实创建非清单原生文本",
  "在页面中添加一句“座右铭”",
  "座右铭",
  "primitive"
);

console.log(`\nE2E 结果：${passed} 通过，${failed} 失败`);
if (failed) process.exit(1);
