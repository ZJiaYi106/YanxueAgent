import fs from "fs/promises";
import fsSync from "fs";
import path from "path";

function readEnv(key) {
  if (process.env[key]) return process.env[key];
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fsSync.existsSync(envPath)) return "";
  for (const line of fsSync.readFileSync(envPath, "utf-8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    if (t.slice(0, eq).trim() === key) {
      return t.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    }
  }
  return "";
}

const BASE_URL = (readEnv("NYRO_IMAGE_BASE_URL") || "https://sapi.nyro.lol").replace(/\/+$/, "");
const API_KEY = readEnv("NYRO_IMAGE_API_KEY");
const MODEL = readEnv("NYRO_IMAGE_MODEL") || "gpt-image-2.6";

if (!API_KEY) {
  console.error("Missing NYRO_IMAGE_API_KEY in .env.local");
  process.exit(1);
}

const OUT_DIR = path.join(process.cwd(), "public", "ui-icons");

const ASSETS = [
  {
    file: "brand-logo.png",
    size: "1024x1024",
    prompt:
      "Minimalist Apple iOS 27 Liquid Glass app icon, pure bright porcelain-white and icy pale-aqua translucent crystal square canvas filling the entire frame edge-to-edge (NO black corners, NO dark border), featuring a sculpted luminous bright-cyan (#41F8FF and #06B6D4) 3D glass compass star in the center with crisp white specular glass refraction and ONE tiny glowing berry-pink (#FF4290) crystal gem dot at the top-right tip of the compass, ultra-fresh clean airy white-and-cyan studio aesthetic. Strictly NO text, NO letters, NO numbers.",
  },
  {
    file: "ai-copilot.png",
    size: "1024x1024",
    prompt:
      "Minimalist Apple iOS 27 Liquid Glass AI assistant orb icon, full-bleed bright airy white and pale-mint-cyan luminous backdrop (NO dark edges), featuring a pure translucent crystal water-glass sphere infused with vibrant bright cyan (#41F8FF and #06B6D4) swirling silk light ribbons, crisp white glossy specular highlight, and a tiny delicate hot-pink (#FF4290) starlight sparkle accent floating inside, ultra-clean fresh luminous studio 3D glass icon. Strictly NO text, NO letters, NO face.",
  },
  {
    file: "workbuddy.png",
    size: "1024x1024",
    prompt:
      "Minimalist Apple iOS 27 Liquid Glass icon, full-bleed bright airy ice-white and soft aqua backdrop (NO black corners), featuring a sleek sculpted 3D luminous cyan (#41F8FF to #06B6D4) crystal lightning prism bolt in the center with pure glass refraction, bright white specular highlights, and ONE tiny glowing magenta-pink (#FF4290) droplet accent near the corner, crisp clean modern UI icon. Strictly NO text, NO letters.",
  },
  {
    file: "knowledge-base.png",
    size: "1024x1024",
    prompt:
      "Minimalist Apple iOS 27 Liquid Glass icon, full-bleed clean white and soft icy cyan backdrop (NO dark corners), featuring a refined translucent 3D bright-cyan (#41F8FF and #06B6D4) open crystal book with two floating glass cyan spheres and ONE tiny radiant pink (#FF4290) crystal orb accent orbiting above, sharp glossy white glass edges, ultra-clean fresh editorial Apple icon style. Strictly NO text, NO letters.",
  },
  {
    file: "stage-cinema.png",
    size: "1024x1024",
    prompt:
      "Minimalist Apple iOS 27 Liquid Glass icon, full-bleed crisp porcelain-white and light aqua glass backdrop (NO dark corners), featuring layered translucent bright-cyan (#41F8FF and #06B6D4) frosted presentation slide cards with a delicate glowing berry-pink (#FF4290) glass play triangle gem at center-right, luminous white specular glass edges, fresh clean studio 3D icon. Strictly NO text, NO letters.",
  },
];

async function generateOne(spec) {
  const outPath = path.join(OUT_DIR, spec.file);
  const start = Date.now();
  const res = await fetch(`${BASE_URL}/images/generations`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${API_KEY}`,
    },
    body: JSON.stringify({
      model: MODEL,
      prompt: spec.prompt,
      size: spec.size,
      n: 1,
    }),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`${spec.file}: HTTP ${res.status} ${txt.slice(0, 180)}`);
  }
  const json = await res.json();
  const item = json.data?.[0];
  if (!item) throw new Error(`${spec.file}: empty response`);
  await fs.mkdir(OUT_DIR, { recursive: true });
  if (item.b64_json) {
    await fs.writeFile(outPath, Buffer.from(item.b64_json, "base64"));
  } else if (item.url) {
    const imgRes = await fetch(item.url);
    if (!imgRes.ok) throw new Error(`${spec.file}: download HTTP ${imgRes.status}`);
    await fs.writeFile(outPath, Buffer.from(await imgRes.arrayBuffer()));
  } else {
    throw new Error(`${spec.file}: no url/b64`);
  }
  const st = await fs.stat(outPath);
  console.log(`OK ${spec.file} (${(st.size / 1024).toFixed(1)} KB, ${((Date.now() - start) / 1000).toFixed(1)}s)`);
}

console.log(`Regenerating ${ASSETS.length} Cyan+Pink crystal icons via ${MODEL}...`);
const results = await Promise.allSettled(ASSETS.map((s) => generateOne(s)));
let failed = 0;
for (const r of results) {
  if (r.status === "rejected") {
    failed++;
    console.error("FAIL:", r.reason?.message || r.reason);
  }
}
process.exit(failed > 0 ? 1 : 0);
