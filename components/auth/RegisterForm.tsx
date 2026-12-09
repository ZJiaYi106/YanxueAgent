"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Eye, EyeOff, Loader2, LockKeyhole, ShieldAlert, UserPlus, UserRound } from "lucide-react";
import { SpotlightCard } from "@/components/ui/spotlight-card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export function RegisterForm() {
  const router = useRouter();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/register", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled) setEnabled(Boolean(data?.enabled));
      })
      .catch(() => {
        if (!cancelled) setEnabled(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const localValidationError = (): string | null => {
    if (username.trim().length < 2) return "用户名长度至少为 2 个字符";
    if (password.length < 8) return "密码长度至少为 8 个字符";
    if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "密码需同时包含字母和数字";
    if (password !== confirmPassword) return "两次输入的密码不一致";
    return null;
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting || !enabled) return;
    const validation = localValidationError();
    if (validation) {
      setError(validation);
      return;
    }
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password, displayName: displayName || undefined }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setError(data?.error || "注册失败，请稍后再试");
        return;
      }
      setSuccess("注册成功，正在返回登录页…");
      setTimeout(() => router.replace("/login"), 900);
    } catch {
      setError("网络异常，请确认本地服务已启动");
    } finally {
      setSubmitting(false);
    }
  };

  const disabled = enabled !== true;
  const inputClass =
    "h-11 w-full rounded-2xl border border-input bg-background pl-10 pr-4 text-[14px] text-foreground outline-none transition-[border-color,box-shadow] focus:border-ring focus:ring-4 focus:ring-accent-border/40 disabled:cursor-not-allowed disabled:bg-secondary disabled:text-[#A8A49B]";

  return (
    <SpotlightCard
      spotlightColor="rgba(217, 154, 78, 0.14)"
      spotlightSize={320}
      className="w-full max-w-[440px] rounded-[28px] bg-white/92 backdrop-blur-xl border-border/90 p-7 sm:p-8 shadow-[0_18px_46px_-24px_rgba(21,21,20,0.22)]"
    >
      <div className="flex flex-col items-center text-center">
        <div className="w-12 h-12 rounded-2xl bg-accent border border-accent-border flex items-center justify-center shadow-xs">
          <UserPlus className="h-6 w-6 text-accent-foreground" strokeWidth={1.75} aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-[22px] font-black tracking-tight text-foreground">注册工作台账号</h1>
        <div className="mt-2">
          <Badge variant={enabled ? "success" : "amber"}>
            {enabled === null ? "检查注册状态" : enabled ? "当前已开放注册" : "受控邀请制"}
          </Badge>
        </div>
      </div>

      <div className="mt-5 flex items-start gap-2.5 rounded-2xl border border-accent-border bg-accent px-4 py-3 text-[12.5px] leading-5 text-[#92400E]">
        <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-accent-foreground" strokeWidth={1.75} aria-hidden="true" />
        <span>
          {enabled === null
            ? "正在检查系统注册开放状态…"
            : enabled
            ? "注册当前已开放，请设置包含字母和数字的 8 位以上密码。"
            : "注册功能暂未对外开放，请联系管理员开通账号或使用已有账号登录。"}
        </span>
      </div>

      <form onSubmit={submit} className="mt-5 space-y-4">
        <label className="block">
          <span className="mb-1.5 block text-[12px] font-semibold text-[#52524E]">用户名</span>
          <div className="relative">
            <UserRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A8A49B]" strokeWidth={1.75} aria-hidden="true" />
            <input value={username} onChange={(e) => setUsername(e.target.value)} disabled={disabled} autoComplete="username" className={inputClass} placeholder="2-32 个字符" />
          </div>
        </label>

        <label className="block">
          <span className="mb-1.5 block text-[12px] font-semibold text-[#52524E]">显示名称（可选）</span>
          <div className="relative">
            <UserRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A8A49B]" strokeWidth={1.75} aria-hidden="true" />
            <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} disabled={disabled} className={inputClass} placeholder="默认与用户名相同" />
          </div>
        </label>

        <label className="block">
          <span className="mb-1.5 block text-[12px] font-semibold text-[#52524E]">密码</span>
          <div className="relative">
            <LockKeyhole className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A8A49B]" strokeWidth={1.75} aria-hidden="true" />
            <input type={showPassword ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} disabled={disabled} autoComplete="new-password" className={`${inputClass} pr-11`} placeholder="至少 8 位，含字母和数字" />
            <button type="button" onClick={() => setShowPassword((v) => !v)} disabled={disabled} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-[#A8A49B] hover:text-[#52524E]" aria-label={showPassword ? "隐藏密码" : "显示密码"}>
              {showPassword ? <EyeOff className="h-4 w-4" strokeWidth={1.75} /> : <Eye className="h-4 w-4" strokeWidth={1.75} />}
            </button>
          </div>
        </label>

        <label className="block">
          <span className="mb-1.5 block text-[12px] font-semibold text-[#52524E]">确认密码</span>
          <div className="relative">
            <LockKeyhole className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A8A49B]" strokeWidth={1.75} aria-hidden="true" />
            <input type={showPassword ? "text" : "password"} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} disabled={disabled} autoComplete="new-password" className={inputClass} placeholder="再次输入密码" />
          </div>
        </label>

        {error && (
          <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] font-medium text-rose-700">
            {error}
          </div>
        )}
        {success && (
          <div role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[13px] font-medium text-emerald-700">
            {success}
          </div>
        )}

        <Button type="submit" size="lg" disabled={disabled || submitting} className="w-full">
          {submitting && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />}
          {enabled ? (submitting ? "正在注册…" : "立即注册") : "暂未开放注册"}
        </Button>
      </form>

      <div className="mt-6 text-center text-[13px] text-muted-foreground">
        <Link
          href="/login"
          className="inline-flex items-center gap-1.5 font-semibold text-accent-foreground hover:text-[#92400E] transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
          返回登录页
        </Link>
      </div>
    </SpotlightCard>
  );
}
