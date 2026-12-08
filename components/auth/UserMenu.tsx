"use client";

import React, { useEffect, useState } from "react";
import { LogOut, UserRound } from "lucide-react";

interface UserInfo {
  username: string;
  displayName: string;
  role: "admin" | "user";
}

export function UserMenu() {
  const [user, setUser] = useState<UserInfo | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/me", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.user) setUser(data.user);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const logout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.href = "/login";
    }
  };

  return (
    <div className="flex items-center gap-1.5 shrink-0">
      <div
        className="hidden lg:flex items-center gap-1.5 h-8 px-2.5 rounded-full bg-[#F7F7F5] border border-[#E8E6E1] text-xs font-semibold text-[#52524E]"
        title={user ? `当前登录账号：${user.username}` : "当前登录账号"}
      >
        <span className="w-5 h-5 rounded-full bg-[#FFF9EE] border border-[#F5D7A4] flex items-center justify-center">
          <UserRound className="w-3 h-3 text-[#B45309]" />
        </span>
        <span className="max-w-[72px] truncate">{user?.displayName || user?.username || "账号"}</span>
      </div>
      <button
        onClick={logout}
        disabled={loggingOut}
        className="liquid-btn-ghost inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-60"
        title="退出登录"
      >
        <LogOut className="w-3.5 h-3.5 text-[#52524E] shrink-0" />
        <span className="hidden md:inline">{loggingOut ? "退出中…" : "退出"}</span>
      </button>
    </div>
  );
}
