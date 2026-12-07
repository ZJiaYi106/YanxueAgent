#!/usr/bin/env node
/**
 * WorkBuddy / CodeBuddy 按需单页生图小工具（直连 gpt-image-2.6）
 * 用法：node scripts/generate-slide-image.mjs --prompt "..." --out "/tmp/slide.png" --size "1536x1024"
 */
import fs from "fs";
import path from "path";

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf-8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[k]) process.env[k] = v;
  }
}

loadEnvLocal();

const args = process.argv.slice(2);
const getArg = (flag, fallback = "") => {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
};

const prompt = getArg("--prompt");
const outPath = getArg("--out");
const size = getArg("--size", "1536x1024");
const model = getArg("--model", process.env.NYRO_IMAGE_MODEL || "gpt-image-2.6");
const baseUrl = (process.env.NYRO_IMAGE_BASE_URL || "https://sapi.nyro.lol").replace(/\/+$/, "");
const apiKey = process.env.NYRO_IMAGE_API_KEY || "";

if (!prompt || !outPath) {
  console.error("Usage: node scripts/generate-slide-image.mjs --prompt \"...\" --out \"/tmp/out.png\" [--size 1536x1024]");
  process.exit(1);
}
if (!apiKey) {
  console.error("Missing NYRO_IMAGE_API_KEY");
  process.exit(1);
}

const res = await fetch(`${baseUrl}/images/generations`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
  },
  body: JSON.stringify({ model, prompt, size, n: 1 }),
});

if (!res.ok) {
  console.error(`HTTP ${res.status}:`, (await res.text()).slice(0, 300));
  process.exit(1);
}

const json = await res.json();
const item = json.data?.[0];
if (!item) {
  console.error("Empty image response");
  process.exit(1);
}

fs.mkdirSync(path.dirname(outPath), { recursive: true });
if (item.b64_json) {
  fs.writeFileSync(outPath, Buffer.from(item.b64_json, "base64"));
} else if (item.url) {
  const imgRes = await fetch(item.url);
  if (!imgRes.ok) {
    console.error(`Download image failed: HTTP ${imgRes.status}`);
    process.exit(1);
  }
  fs.writeFileSync(outPath, Buffer.from(await imgRes.arrayBuffer()));
} else {
  console.error("No url or b64_json returned");
  process.exit(1);
}

const stat = fs.statSync(outPath);
console.log(JSON.stringify({ ok: true, outPath, bytes: stat.size, model, size }));
