"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Eye, EyeOff, Loader2, LockKeyhole, UserRound } from "lucide-react";

function safeNextPath(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/";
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
    <div className="liquid-glass-card w-full max-w-[420px] rounded-[28px] p-7 sm:p-8">
      <div className="flex flex-col items-center text-center">
        <div className="w-14 h-14 rounded-2xl bg-[#FFF9EE] border border-[#F5D7A4] flex items-center justify-center shadow-sm">
          <span className="font-black text-[20px] text-[#151514]">研</span>
        </div>
        <h1 className="mt-4 text-[24px] font-black tracking-tight text-[#151514]">登录研学Agent</h1>
        <p className="mt-2 text-[13px] leading-5 text-[#8C8A84]">
          进入智能研学策划工作台
        </p>
      </div>

      <form onSubmit={submit} className="mt-7 space-y-4">
        <label className="block">
          <span className="mb-1.5 block text-[12px] font-semibold text-[#52524E]">用户名</span>
          <div className="relative">
            <UserRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A8A49B]" />
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              autoFocus
              required
              className="h-11 w-full rounded-2xl border border-[#E8E6E1] bg-white pl-10 pr-4 text-[14px] text-[#151514] outline-none transition focus:border-[#D9A45B] focus:ring-4 focus:ring-[#FFF4DE]"
              placeholder="请输入用户名"
            />
          </div>
        </label>

        <label className="block">
          <span className="mb-1.5 block text-[12px] font-semibold text-[#52524E]">密码</span>
          <div className="relative">
            <LockKeyhole className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A8A49B]" />
            <input
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
              className="h-11 w-full rounded-2xl border border-[#E8E6E1] bg-white pl-10 pr-11 text-[14px] text-[#151514] outline-none transition focus:border-[#D9A45B] focus:ring-4 focus:ring-[#FFF4DE]"
              placeholder="请输入密码"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-[#A8A49B] hover:text-[#52524E]"
              aria-label={showPassword ? "隐藏密码" : "显示密码"}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </label>

        {error && (
          <div className="rounded-2xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] font-medium text-[#B91C1C]">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting || !username.trim() || !password}
          className="liquid-btn-sky flex h-11 w-full items-center justify-center gap-2 rounded-2xl text-[14px] font-bold disabled:cursor-not-allowed disabled:opacity-55"
        >
          {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
          {submitting ? "正在登录…" : "登录"}
        </button>
      </form>

      <div className="mt-6 rounded-2xl bg-[#F7F7F5] px-4 py-3 text-center text-[12px] leading-5 text-[#8C8A84]">
        注册功能暂未开放。
        <Link href="/register" className="ml-1 font-semibold text-[#B45309] hover:text-[#92400E]">
          查看注册说明
        </Link>
      </div>
    </div>
  );
}
