import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginForm } from "@/components/auth/LoginForm";

export const metadata: Metadata = {
  title: "登录 — 研学Agent",
};

export default function LoginPage() {
  return (
    <main className="min-h-screen bg-[#F7F7F5] px-4 py-8 flex items-center justify-center">
      <Suspense fallback={null}>
        <LoginForm />
      </Suspense>
    </main>
  );
}
