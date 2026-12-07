#!/usr/bin/env node
import fs from "fs";
import path from "path";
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

const {
  parseSpTreeDirectElements,
  autoCompleteMissingAdditionPatch,
  applySurgicalPatchToSlideXml,
} = require(path.join(buildRoot, "lib/workbuddy/pptxXmlSurgicalEditor.js"));

const fixturePath = path.join(root, "scripts/fixtures/pptx-slide11-before-phone.xml");
const fixtureXml = fs.readFileSync(fixturePath, "utf8");
const SLIDE_W = 8.27;
const SLIDE_H = 11.69;
const CHECKLIST_LABELS = ["手册", "作品", "香囊", "帽子", "随身物品"];

let passed = 0;
let failed = 0;
const failures = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function textCount(xml, text) {
  return xml.split(text).length - 1;
}

function shapeIds(xml) {
  return Array.from(xml.matchAll(/<p:cNvPr\b[^>]*\bid="(\d+)"/g)).map((m) => Number(m[1]));
}

function checklistTexts(elements) {
  return elements
    .filter((el) => el.yIn > 9 && CHECKLIST_LABELS.concat(["手机", "耳机"]).includes(el.text.trim()))
    .map((el) => el.text.trim());
}

function runCase(instruction, mutatePatch, inputXml = fixtureXml) {
  const elements = parseSpTreeDirectElements(inputXml).elements;
  const patch = { changeSummary: "模型只声称已新增，但没有给出任何可执行指令" };
  if (mutatePatch) mutatePatch(patch, elements);
  const auto = autoCompleteMissingAdditionPatch({
    patch,
    elements,
    normalizedInstruction: instruction,
    slideWidthIn: SLIDE_W,
    slideHeightIn: SLIDE_H,
  });
  let out = null;
  let error = null;
  try {
    out = applySurgicalPatchToSlideXml({
      origSlideXml: inputXml,
      patch,
      normalizedInstruction: instruction,
      elements,
    });
  } catch (err) {
    error = err;
  }
  return {
    patch,
    auto,
    out,
    error,
    inputXml,
    updatedXml: out?.updatedXml || inputXml,
    updatedElements: out ? parseSpTreeDirectElements(out.updatedXml).elements : elements,
  };
}

function expectAdded(r, term) {
  assert(!r.error, `不应失败但失败了：${r.error?.message || r.error}`);
  assert(
    textCount(r.updatedXml, term) > textCount(r.inputXml, term),
    `「${term}」必须真实写入 XML，before=${textCount(r.inputXml, term)} after=${textCount(r.updatedXml, term)}`
  );
}

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`✓ ${String(passed + failed).padStart(2, "0")} ${name}`);
  } catch (err) {
    failed += 1;
    failures.push({ name, message: err?.message || String(err) });
    console.error(`✗ ${String(passed + failed).padStart(2, "0")} ${name}\n  ${err?.message || err}`);
  }
}

function findChecklistLabel(elements, text) {
  return elements.find((el) => el.text.trim() === text && el.yIn > 9);
}
function findChecklistBoxNear(elements, label) {
  return elements
    .filter((el) => !el.text.trim() && el.yIn > 9.35 && el.yIn < 9.55 && el.wIn < 0.3 && el.hIn < 0.3 && el.xIn < label.xIn)
    .sort((a, b) => b.xIn - a.xIn)[0];
}

// A. 直接复现“模型理解了但完全没有落地手段/没有输出操作”：系统必须自动解决，而不是失败。
const omissionCases = [
  ["手机", "在第11页底部「离场检查」清单中再新增一个“手机”勾选项"],
  ["充电宝", "在离场检查清单中再添加一个充电宝"],
  ["水杯", "在离场检查清单中再加上一个水杯"],
  ["相机", "在离场检查清单中新增一个“相机”"],
  ["身份证", "在离场检查清单中补充一个身份证"],
  ["iPad", "在离场检查清单中再新增一个 iPad"],
  ["耳机", "在离场检查清单中再增加一个“耳机”"],
  ["手机", "在离场检查清单中再新增一个手机，不带引号"],
  ["手机", "在离场检查清单中加一个手机"],
  ["手机", "在离场检查清单中再补一个手机"],
  ["手机", "在离场检查清单中再新增一个手机勾选项"],
];
omissionCases.forEach(([term, instruction], i) => {
  test(`A${i + 1} 模型零操作时自动补齐新增「${term}」`, () => {
    const r = runCase(instruction);
    expectAdded(r, term);
    assert(r.auto.autoCompleted, "必须触发自动补齐，而不是依赖模型 summary");
    assert(r.out.duplicatedCount >= 2, `清单场景应复制勾选框+文字，实际 duplicated=${r.out.duplicatedCount}`);
  });
});

// B. 模型输出残缺/错误/不完整时，系统必须修复执行计划。
test("B1 只复制文字但漏写目标文本：自动写入并补齐勾选框", () => {
  const r = runCase("在离场检查清单中再新增一个“手机”勾选项", (patch, elements) => {
    const label = findChecklistLabel(elements, "随身物品");
    patch.duplicateElements = [{ sourceIdx: label.idx, x: 6.72, y: 9.4, w: 0.9, h: 0.2 }];
  });
  expectAdded(r, "手机");
  assert(r.auto.strategy === "existing_duplicate_retrofit", `strategy=${r.auto.strategy}`);
  assert(r.out.primitiveAddedCount >= 1, "应补一个原生勾选框");
});

test("B2 只复制勾选框但漏配文字：自动补齐文字标签", () => {
  const r = runCase("在离场检查清单中再新增一个“手机”勾选项", (patch, elements) => {
    const label = findChecklistLabel(elements, "随身物品");
    const box = findChecklistBoxNear(elements, label);
    patch.duplicateElements = [{ sourceIdx: box.idx, x: 6.48, y: 9.43, w: 0.16, h: 0.16 }];
  });
  expectAdded(r, "手机");
  assert(r.auto.strategy === "existing_checkbox_completion", `strategy=${r.auto.strategy}`);
});

test("B3 sourceIdx 指向不存在元素：自动改用清单行克隆", () => {
  const r = runCase("在离场检查清单中再新增一个“手机”勾选项", (patch) => {
    patch.duplicateElements = [{ sourceIdx: 9999, x: 6.4, y: 9.43, newText: "" }];
  });
  expectAdded(r, "手机");
  assert(r.auto.strategy === "checklist_row_clone", `strategy=${r.auto.strategy}`);
});

test("B4 模型误删源元素时，不得从已删除元素复制", () => {
  let deletedIdx = null;
  const r = runCase("在离场检查清单中再新增一个“手机”勾选项", (patch, elements) => {
    const label = findChecklistLabel(elements, "随身物品");
    deletedIdx = label.idx;
    patch.deleteIndices = [label.idx];
    patch.duplicateElements = [{ sourceIdx: label.idx, x: 6.7, y: 9.4, newText: "" }];
  });
  // 虽然该混合指令删除了一个旧标签，但新增仍必须通过其他可用模板落地。
  expectAdded(r, "手机");
  assert(!(r.patch.duplicateElements || []).some((d) => d.sourceIdx === deletedIdx && d.newText === "手机"), "不能继续使用已删除源元素作为手机模板");
});

test("B5 把原有标签改名为手机不等于新增：仍需保留原标签并真实新增", () => {
  const r = runCase("在离场检查清单中再新增一个“手机”勾选项", (patch, elements) => {
    const label = findChecklistLabel(elements, "手册");
    patch.updateTexts = [{ idx: label.idx, newText: "手机" }];
  });
  expectAdded(r, "手机");
  assert(textCount(r.updatedXml, "手册") >= 1, "不能把“手册”改名冒充新增");
  assert(r.auto.autoCompleted, "必须识别改名不是新增并自动补齐");
});

test("B6 只有 moveResize 没有新增操作：自动补齐而不是失败", () => {
  const r = runCase("在离场检查清单中再新增一个“手机”勾选项", (patch, elements) => {
    const label = findChecklistLabel(elements, "手册");
    patch.moveResize = [{ idx: label.idx, x: 0.8 }];
  });
  expectAdded(r, "手机");
  assert(r.auto.autoCompleted, "moveResize 不能替代新增，必须自动补齐");
});

test("B7 只有填充/渐变操作没有新增操作：自动补齐而不是失败", () => {
  const r = runCase("在离场检查清单中再新增一个“手机”勾选项", (patch, elements) => {
    const label = findChecklistLabel(elements, "手册");
    patch.updateFills = [{ idx: label.idx, solidHex: "FFFFFF" }];
  });
  expectAdded(r, "手机");
  assert(r.auto.autoCompleted, "填充修改不能替代新增，必须自动补齐");
});

test("B8 对无文本节点的小方框执行 updateTexts 写不进去：自动改用真实新增", () => {
  const r = runCase("在离场检查清单中再新增一个“手机”勾选项", (patch, elements) => {
    const label = findChecklistLabel(elements, "随身物品");
    const box = findChecklistBoxNear(elements, label);
    patch.updateTexts = [{ idx: box.idx, newText: "手机" }];
  });
  expectAdded(r, "手机");
  assert(r.auto.autoCompleted, "无文本节点的假更新不能算作真实新增");
});

// C. 原生新增能力：模型即使不用复制，也有真实工具可以落地。
test("C1 显式 addPrimitiveElements 文本可直接真实新增", () => {
  const r = runCase("在离场检查清单中再新增一个“手机”勾选项", (patch) => {
    patch.addPrimitiveElements = [{ kind: "text", x: 6.7, y: 9.4, w: 0.8, h: 0.2, text: "手机", fontSizePt: 10 }];
  });
  expectAdded(r, "手机");
  assert(!r.auto.autoCompleted, "已有真实新增指令时不应重复自动补齐");
  assert(r.out.primitiveAddedCount === 1, `primitive=${r.out.primitiveAddedCount}`);
});

test("C2 显式原生勾选框+文字成组新增", () => {
  const r = runCase("在离场检查清单中再新增一个“手机”勾选项", (patch) => {
    patch.addPrimitiveElements = [
      { kind: "checkbox", x: 6.45, y: 9.43, w: 0.16, h: 0.16 },
      { kind: "text", x: 6.7, y: 9.4, w: 0.8, h: 0.2, text: "手机", fontSizePt: 10 },
    ];
  });
  expectAdded(r, "手机");
  assert(r.out.primitiveAddedCount === 2, `primitive=${r.out.primitiveAddedCount}`);
});

test("C3 非清单场景也能创建原生文本，而不是伪报", () => {
  const r = runCase("在页面中添加一句“座右铭”");
  expectAdded(r, "座右铭");
  assert(r.auto.strategy === "primitive_fallback", `strategy=${r.auto.strategy}`);
  assert(r.out.primitiveAddedCount === 1, `primitive=${r.out.primitiveAddedCount}`);
});

test("C4 中文引号外的新词可通过兜底文本真实新增", () => {
  const r = runCase("在页面中补充一个“红色问题”");
  expectAdded(r, "红色问题");
  assert(r.auto.strategy === "primitive_fallback", `strategy=${r.auto.strategy}`);
});

test("C5 中英文混合新词 iPad2代 可真实新增", () => {
  const r = runCase("在离场检查清单中再新增一个“iPad2代”");
  expectAdded(r, "iPad2代");
});

// D. XML 结构、布局、幂等与页面完整性。
test("D1 新增后六项均在页面右侧安全边距内", () => {
  const r = runCase("在离场检查清单中再新增一个“手机”勾选项");
  expectAdded(r, "手机");
  const labels = r.updatedElements.filter((el) => el.yIn > 9 && CHECKLIST_LABELS.concat("手机").includes(el.text.trim()));
  assert(labels.length === 6, `应保留6个标签，实际${labels.length}`);
  for (const el of labels) {
    assert(el.xIn + el.wIn <= SLIDE_W - 0.45, `${el.text} 超出右边距：right=${el.xIn + el.wIn}`);
  }
});

test("D2 新增元素 shape id 全页唯一", () => {
  const r = runCase("在离场检查清单中再新增一个“手机”勾选项");
  const ids = shapeIds(r.updatedXml);
  assert(ids.length === new Set(ids).size, "cNvPr id 存在冲突");
});

test("D3 未修改页脚 XML 字节级保持不变", () => {
  const beforeElements = parseSpTreeDirectElements(fixtureXml).elements;
  const beforeFooter = beforeElements.find((el) => el.text.includes("红色教育 1 日研学 · 学生研学手册"));
  const r = runCase("在离场检查清单中再新增一个“手机”勾选项");
  const afterFooter = r.updatedElements.find((el) => el.text.includes("红色教育 1 日研学 · 学生研学手册"));
  assert(beforeFooter && afterFooter, "页脚必须存在");
  assert(afterFooter.rawXml === beforeFooter.rawXml, "页脚 rawXml 被意外改变");
});

test("D4 原有五个清单标签全部保留", () => {
  const r = runCase("在离场检查清单中再新增一个“手机”勾选项");
  const texts = checklistTexts(r.updatedElements);
  for (const t of CHECKLIST_LABELS) assert(texts.includes(t), `缺少原标签 ${t}`);
});

test("D5 自动补齐不删除任何元素且净增加两个元素", () => {
  const beforeCount = parseSpTreeDirectElements(fixtureXml).elements.length;
  const r = runCase("在离场检查清单中再新增一个“手机”勾选项");
  assert(r.out.deletedCount === 0, `deleted=${r.out.deletedCount}`);
  assert(r.updatedElements.length === beforeCount + 2, `元素数应为+2，实际${r.updatedElements.length - beforeCount}`);
});

test("D6 新文字标签插入在源标签之后，保持合理 z-order", () => {
  const r = runCase("在离场检查清单中再新增一个“手机”勾选项");
  const sourceIdx = r.updatedElements.findIndex((el) => el.text.trim() === "随身物品" && el.yIn > 9);
  const phoneIdx = r.updatedElements.findIndex((el) => el.text.trim() === "手机" && el.yIn > 9);
  assert(sourceIdx >= 0 && phoneIdx > sourceIdx, `z-order错误 source=${sourceIdx} phone=${phoneIdx}`);
});

test("D7 同一页继续新增第二项“耳机”也能成功并保持边界", () => {
  const first = runCase("在离场检查清单中再新增一个“手机”勾选项");
  const second = runCase("在离场检查清单中再新增一个“耳机”勾选项", null, first.updatedXml);
  expectAdded(second, "耳机");
  const labels = second.updatedElements.filter((el) => el.yIn > 9 && CHECKLIST_LABELS.concat(["手机", "耳机"]).includes(el.text.trim()));
  assert(labels.length === 7, `应有7项，实际${labels.length}`);
  for (const el of labels) assert(el.xIn + el.wIn <= SLIDE_W - 0.42, `${el.text} 超出边界`);
});

test("D8 手机已存在时用户明确要求再加，仍允许真实再增加一个", () => {
  const first = runCase("在离场检查清单中再新增一个“手机”勾选项");
  const second = runCase("在离场检查清单中再新增一个“手机”勾选项", null, first.updatedXml);
  assert(textCount(second.updatedXml, "手机") === textCount(first.updatedXml, "手机") + 1, "重复新增次数没有真实增加");
});

test("D9 非新增改名单元操作不会误触发新增补齐", () => {
  const r = runCase("把离场检查中的手册改成通行证", (patch, elements) => {
    const label = findChecklistLabel(elements, "手册");
    patch.updateTexts = [{ idx: label.idx, newText: "通行证" }];
  });
  assert(!r.error, `普通改名不应失败：${r.error?.message}`);
  assert(!r.auto.autoCompleted, "非新增意图不应触发自动补齐");
  assert(textCount(r.updatedXml, "通行证") === 1, "改名未生效");
});

test("D10 自动补齐后的所有新元素均不超出画布", () => {
  const r = runCase("在离场检查清单中再新增一个“手机”勾选项");
  for (const el of r.updatedElements) {
    if (!el.hasCoords) continue;
    assert(el.xIn >= -0.05 && el.yIn >= -0.05, `元素越出左上边界 ${el.text || el.tag}`);
    assert(el.xIn + el.wIn <= SLIDE_W + 0.05, `元素越出右边界 ${el.text || el.tag}`);
    assert(el.yIn + el.hIn <= SLIDE_H + 0.05, `元素越出底边界 ${el.text || el.tag}`);
  }
});

console.log(`\n结果：${passed} 通过，${failed} 失败，共 ${passed + failed} 条`);
if (failures.length) {
  console.error("\n失败明细：");
  for (const f of failures) console.error(`- ${f.name}: ${f.message}`);
  process.exit(1);
}
