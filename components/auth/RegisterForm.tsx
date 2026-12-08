"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Loader2, LockKeyhole, UserRound, BadgeCheck } from "lucide-react";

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
      setSuccess("注册成功，请返回登录页使用新账号登录");
      setTimeout(() => router.replace("/login"), 900);
    } catch {
      setError("网络异常，请确认本地服务已启动");
    } finally {
      setSubmitting(false);
    }
  };

  const disabled = enabled !== true;
  const inputClass =
    "h-11 w-full rounded-2xl border border-[#E8E6E1] bg-white pl-10 pr-4 text-[14px] text-[#151514] outline-none transition focus:border-[#D9A45B] focus:ring-4 focus:ring-[#FFF4DE] disabled:cursor-not-allowed disabled:bg-[#F7F7F5] disabled:text-[#A8A49B]";

  return (
    <div className="liquid-glass-card w-full max-w-[440px] rounded-[28px] p-7 sm:p-8">
      <div className="flex flex-col items-center text-center">
        <div className="w-14 h-14 rounded-2xl bg-[#FFF9EE] border border-[#F5D7A4] flex items-center justify-center shadow-sm">
          <BadgeCheck className="h-7 w-7 text-[#B45309]" />
        </div>
        <h1 className="mt-4 text-[24px] font-black tracking-tight text-[#151514]">注册账号</h1>
        <p className="mt-2 text-[13px] leading-5 text-[#8C8A84]">
          注册能力已预留，当前系统仅开放管理员账号
        </p>
      </div>

      <div className="mt-6 rounded-2xl border border-[#F5D7A4] bg-[#FFF9EE] px-4 py-3 text-[13px] leading-5 text-[#92400E]">
        {enabled === null
          ? "正在检查注册开放状态…"
          : enabled
          ? "注册当前已开放。请设置包含字母和数字的 8 位以上密码。"
          : "注册功能暂未开放。当前仅有管理员账号 admin 可登录。"}
      </div>

      <form onSubmit={submit} className="mt-5 space-y-4">
        <label className="block">
          <span className="mb-1.5 block text-[12px] font-semibold text-[#52524E]">用户名</span>
          <div className="relative">
            <UserRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A8A49B]" />
            <input value={username} onChange={(e) => setUsername(e.target.value)} disabled={disabled} autoComplete="username" className={inputClass} placeholder="2-32 个字符" />
          </div>
        </label>

        <label className="block">
          <span className="mb-1.5 block text-[12px] font-semibold text-[#52524E]">显示名称（可选）</span>
          <div className="relative">
            <UserRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A8A49B]" />
            <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} disabled={disabled} className={inputClass} placeholder="默认与用户名相同" />
          </div>
        </label>

        <label className="block">
          <span className="mb-1.5 block text-[12px] font-semibold text-[#52524E]">密码</span>
          <div className="relative">
            <LockKeyhole className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A8A49B]" />
            <input type={showPassword ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} disabled={disabled} autoComplete="new-password" className={`${inputClass} pr-11`} placeholder="至少 8 位，含字母和数字" />
            <button type="button" onClick={() => setShowPassword((v) => !v)} disabled={disabled} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-[#A8A49B] hover:text-[#52524E]" aria-label={showPassword ? "隐藏密码" : "显示密码"}>
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </label>

        <label className="block">
          <span className="mb-1.5 block text-[12px] font-semibold text-[#52524E]">确认密码</span>
          <div className="relative">
            <LockKeyhole className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A8A49B]" />
            <input type={showPassword ? "text" : "password"} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} disabled={disabled} autoComplete="new-password" className={inputClass} placeholder="再次输入密码" />
          </div>
        </label>

        {error && <div className="rounded-2xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] font-medium text-[#B91C1C]">{error}</div>}
        {success && <div className="rounded-2xl border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-[13px] font-medium text-[#047857]">{success}</div>}

        <button type="submit" disabled={disabled || submitting} className="liquid-btn-sky flex h-11 w-full items-center justify-center gap-2 rounded-2xl text-[14px] font-bold disabled:cursor-not-allowed disabled:opacity-55">
          {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
          {enabled ? (submitting ? "正在注册…" : "注册") : "暂未开放注册"}
        </button>
      </form>

      <div className="mt-6 text-center text-[13px] text-[#8C8A84]">
        已有账号？
        <Link href="/login" className="ml-1 font-semibold text-[#B45309] hover:text-[#92400E]">
          返回登录
        </Link>
      </div>
    </div>
  );
}
