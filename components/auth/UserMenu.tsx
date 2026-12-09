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
    <div className="inline-flex items-center h-8 pl-1.5 pr-1 rounded-full bg-secondary/90 border border-border shrink-0 gap-1">
      <div
        className="flex items-center gap-1.5 pr-1 text-xs font-semibold text-[#52524E]"
        title={user ? `当前登录账号：${user.username}` : "当前登录账号"}
      >
        <span className="w-5 h-5 rounded-full bg-accent border border-accent-border flex items-center justify-center shrink-0">
          <UserRound className="w-3 h-3 text-accent-foreground" strokeWidth={1.9} />
        </span>
        <span className="hidden md:inline max-w-[68px] truncate">
          {user?.displayName || user?.username || "账号"}
        </span>
      </div>
      <span className="hidden md:inline h-3.5 w-px bg-border shrink-0" aria-hidden="true" />
      <button
        type="button"
        onClick={logout}
        disabled={loggingOut}
        className="inline-flex items-center justify-center gap-1 h-6 px-2 rounded-full text-[11px] font-semibold text-[#52524E] hover:bg-white hover:text-rose-600 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
        title="退出登录"
        aria-label="退出登录"
      >
        <LogOut className="w-3.5 h-3.5 shrink-0" strokeWidth={1.85} />
        <span className="hidden 2xl:inline">{loggingOut ? "退出中…" : "退出"}</span>
      </button>
    </div>
  );
}
