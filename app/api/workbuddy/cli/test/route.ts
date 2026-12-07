import os from "os";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import { NextRequest, NextResponse } from "next/server";
import { detectWorkBuddyCli } from "@/lib/workbuddy/jobs";

const execFileAsync = promisify(execFile);

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      cliCommand?: string;
      model?: string;
    };

    const detected = await detectWorkBuddyCli(body.cliCommand?.trim() || "codebuddy", true);
    if (!detected.available || !detected.detectedCommand) {
      return NextResponse.json({
        ok: false,
        installed: false,
        message: "未在本机检测到 codebuddy CLI，请先运行 npm install -g @tencent-ai/codebuddy-code",
      });
    }

    const home = os.homedir();
    const enrichedPath = [
      path.join(home, ".local", "bin"),
      "/opt/homebrew/bin",
      "/usr/local/bin",
      process.env.PATH || "",
    ]
      .filter(Boolean)
      .join(":");

    const args = ["-p", "请只回复两个字母：OK", "--no-session-persistence", "--tools", ""];
    if (body.model && body.model !== "default-model") {
      args.push("--model", body.model);
    }

    try {
      const { stdout, stderr } = await execFileAsync(detected.detectedCommand, args, {
        timeout: 25_000,
        env: { ...process.env, PATH: enrichedPath },
      });
      const reply = stdout.trim();
      const combined = `${reply}\n${stderr}`.trim();
      const looksUnauthed =
        /not logged in|please login|unauthorized|authentication|未登录|请先登录|扫码登录|login required/i.test(
          combined
        );

      if (looksUnauthed || !reply) {
        return NextResponse.json({
          ok: false,
          installed: true,
          loggedIn: false,
          detectedCommand: detected.detectedCommand,
          version: detected.version,
          message:
            "已检测到 codebuddy CLI，但当前尚未登录账号。请打开电脑终端运行 `codebuddy` 并用您的 WorkBuddy 同账号登录一次即可共享积分！",
          output: combined.slice(0, 400),
        });
      }

      return NextResponse.json({
        ok: true,
        installed: true,
        loggedIn: true,
        detectedCommand: detected.detectedCommand,
        version: detected.version,
        message: `✅ 登录态正常！已连通 CodeBuddy CLI v${detected.version || ""}（共享您的 WorkBuddy 积分），回复：「${reply.slice(0, 40)}」`,
        output: reply.slice(0, 200),
      });
    } catch (err: unknown) {
      const e = err as { message?: string; stdout?: string; stderr?: string; killed?: boolean };
      const detail = `${e.stderr || ""}\n${e.stdout || ""}\n${e.message || ""}`.trim();
      const looksUnauthed =
        /not logged in|please login|unauthorized|authentication|未登录|请先登录|扫码登录|login required/i.test(
          detail
        );
      return NextResponse.json({
        ok: false,
        installed: true,
        loggedIn: false,
        detectedCommand: detected.detectedCommand,
        version: detected.version,
        message: looksUnauthed
          ? "已安装 codebuddy，但还未登录账号：请打开终端输入 `codebuddy`，用您的 WorkBuddy 同账号完成一次登录即可！"
          : e.killed
          ? "检测超时（很可能是 CLI 在等待交互式登录）：请先在终端直接运行 `codebuddy` 完成一次账号登录！"
          : `CLI 测试调用返回错误：${detail.slice(0, 220)}`,
        output: detail.slice(0, 500),
      });
    }
  } catch (err: unknown) {
    return NextResponse.json(
      { ok: false, message: err instanceof Error ? err.message : "CLI 连通检测异常" },
      { status: 500 }
    );
  }
}
