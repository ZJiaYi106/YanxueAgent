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
const assert = require("node:assert/strict");
const Pptx = require("pptxgenjs");
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pptx-surgical-e2e-"));
process.env.WORKBUDDY_SYNC_DIR = path.join(tmpRoot, "sync");
process.chdir(tmpRoot);
global.fetch = async () => { throw new Error("E2E 禁止网络调用"); };
const jobs = require("@/lib/workbuddy/jobs");
jobs.detectWorkBuddyCli = async () => ({ available: false });
const { getOrderedSlideParts } = require("@/lib/workbuddy/pptxSlideOrder");
const { stampWorkBuddyArtifactsProject } = require("@/lib/workbuddy/bridge");
const { deletePptxSlidesFromProject } = require("@/lib/workbuddy/pptxSlideDeleter");
const { surgicalEditPptxSlideXml, restoreSlideFromBackup } = require("@/lib/workbuddy/pptxXmlSurgicalEditor");
const project = { id: "e2e", name: "合成项目", form: {}, messages: [], currentStep: 5 };
const fileName = "合成项目_研学手册.pptx";
const params = { project, preferredFileName: fileName };
await jobs.ensureWorkBuddyDirs();
const filePath = path.join(jobs.getWorkBuddyPaths().inboxDir, fileName);
const ppt = new Pptx();
for (const text of ["A", "B", "C"]) ppt.addSlide().addText(text, { x: 1, y: 1, w: 2, h: 1 });
fs.writeFileSync(filePath, await ppt.write({ outputType: "nodebuffer" }));
await stampWorkBuddyArtifactsProject([fileName], project.id);
async function pages() {
  const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
  return Promise.all((await getOrderedSlideParts(zip)).map(async part => ({
    xml: await zip.file(part.slidePath).async("string"), rels: await zip.file(part.relsPath).async("string"),
  })));
}
const before = await pages();
const edit = (text, slideNumber) => surgicalEditPptxSlideXml({
  ...params, slideNumber, instruction: '在页面中新增“' + text + '”',
  llmConfig: { baseUrl: "http://mock.local", apiKey: "mock", model: "mock" },
});
let calls;
function simulate(text, emptyResponses) {
  calls = 0;
  llm.callLLMJson = async ({ schema }) => schema.parse(++calls <= emptyResponses
    ? { changeSummary: "仅声称已执行" }
    : { changeSummary: "新增文本", expectedAddedTexts: [text], addPrimitiveElements: [
        { kind: "text", text, x: 2, y: 3, w: 2, h: 0.4, fontSizePt: 12 },
      ] });
}
simulate("手机", 2);
const original = fs.readFileSync(filePath);
await assert.rejects(edit("手机", 2), /两次均未输出/);
assert.equal(calls, 2);
assert.deepEqual(fs.readFileSync(filePath), original);
console.log("PASS E2E 连续空补丁拒写，原文稿字节未变");

simulate("iPad", 1);
assert.equal((await edit("iPad", 2)).primitiveAddedCount, 1);
assert.equal(calls, 2);
assert.match((await pages())[1].xml, /iPad/);
console.log("PASS E2E 模型重试后写入真实新增元素");

await deletePptxSlidesFromProject({ ...params, slideNumbers: [1] });
await assert.rejects(restoreSlideFromBackup({ ...params, slideNumber: 2 }), /快照/);
await restoreSlideFromBackup({ ...params, slideNumber: 1 });
assert.deepEqual(await pages(), before.slice(1));
console.log("PASS E2E 删页后拒绝错页恢复，原页换位后可恢复，关系文件不变");

simulate("座右铭", 0);
await edit("座右铭", 2);
assert.equal(calls, 1);
const edited = await pages();
assert.match(edited[1].xml, /座右铭/);
assert.deepEqual(edited[0], before[1]);
console.log("PASS E2E 按实际放映顺序写入，其他页面不变");
