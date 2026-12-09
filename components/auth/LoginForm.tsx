"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, Eye, EyeOff, Loader2, LockKeyhole, UserRound } from "lucide-react";
import { LiquidIcon } from "@/components/ui/LiquidIcon";
import { SpotlightCard } from "@/components/ui/spotlight-card";
import { Button } from "@/components/ui/button";

function safeNextPath(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) {
    return "/";
  }
  return value;
}

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setError(data?.error || "登录失败，请稍后再试");
        return;
      }
      const target = safeNextPath(searchParams.get("next"));
      router.replace(target);
      router.refresh();
    } catch {
      setError("网络异常，请确认本地服务已启动");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SpotlightCard
      spotlightColor="rgba(217, 154, 78, 0.16)"
      spotlightSize={320}
      className="w-full max-w-[420px] rounded-[28px] bg-white/92 backdrop-blur-xl border-border/90 p-7 sm:p-8 shadow-[0_18px_46px_-24px_rgba(21,21,20,0.22)]"
    >
      <div className="flex flex-col items-center text-center">
        <LiquidIcon name="brand" size={50} />
        <h2 className="mt-4 text-[22px] font-black tracking-tight text-foreground">
          欢迎回到研学 Agent
        </h2>
        <p className="mt-1.5 text-[13px] leading-5 text-muted-foreground">
          请使用工作台账号登录继续策划
        </p>
      </div>

      <form onSubmit={submit} className="mt-7 space-y-4">
        <label className="block">
          <span className="mb-1.5 block text-[12px] font-semibold text-[#52524E]">用户名</span>
          <div className="relative">
            <UserRound
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A8A49B]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              autoFocus
              required
              className="h-11 w-full rounded-2xl border border-input bg-background pl-10 pr-4 text-[14px] text-foreground outline-none transition-[border-color,box-shadow] focus:border-ring focus:ring-4 focus:ring-accent-border/40"
              placeholder="请输入用户名"
            />
          </div>
        </label>

        <label className="block">
          <span className="mb-1.5 block text-[12px] font-semibold text-[#52524E]">密码</span>
          <div className="relative">
            <LockKeyhole
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A8A49B]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <input
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
              className="h-11 w-full rounded-2xl border border-input bg-background pl-10 pr-11 text-[14px] text-foreground outline-none transition-[border-color,box-shadow] focus:border-ring focus:ring-4 focus:ring-accent-border/40"
              placeholder="请输入密码"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-[#A8A49B] hover:text-[#52524E] transition-colors"
              aria-label={showPassword ? "隐藏密码" : "显示密码"}
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" strokeWidth={1.75} />
              ) : (
                <Eye className="h-4 w-4" strokeWidth={1.75} />
              )}
            </button>
          </div>
        </label>

        {error && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] font-medium text-rose-700"
          >
            {error}
          </div>
        )}

        <Button
          type="submit"
          size="lg"
          disabled={submitting || !username.trim() || !password}
          className="w-full mt-1"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
              正在登录…
            </>
          ) : (
            <>
              进入工作台
              <ArrowRight className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            </>
          )}
        </Button>
      </form>

      <div className="mt-6 rounded-2xl bg-secondary/90 border border-border/70 px-4 py-3 text-center text-[12px] leading-5 text-muted-foreground">
        注册功能暂未开放。
        <Link
          href="/register"
          className="ml-1 font-semibold text-accent-foreground hover:text-[#92400E] transition-colors"
        >
          查看注册说明
        </Link>
      </div>
    </SpotlightCard>
  );
}
