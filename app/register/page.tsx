import type { Metadata } from "next";
import { RegisterForm } from "@/components/auth/RegisterForm";

export const metadata: Metadata = {
  title: "注册 — 研学Agent",
};

export default function RegisterPage() {
  return (
    <main className="min-h-screen bg-[#F7F7F5] px-4 py-8 flex items-center justify-center">
      <RegisterForm />
    </main>
  );
}
