import type { Metadata } from "next";
import { RegisterForm } from "@/components/auth/RegisterForm";
import { PaperShaderCanvas } from "@/components/ui/paper-shader-canvas";

export const metadata: Metadata = {
  title: "注册 — 研学Agent",
};

export default function RegisterPage() {
  return (
    <main className="relative min-h-screen overflow-hidden bg-secondary px-4 py-10 flex items-center justify-center">
      <div className="fixed inset-0 z-0">
        <PaperShaderCanvas preset="editorial" speed={0.38} grain={0.026} />
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 opacity-[0.22]"
        style={{
          backgroundImage:
            "radial-gradient(rgba(140, 138, 132, 0.35) 1px, transparent 1px)",
          backgroundSize: "24px 24px",
        }}
      />
      <div className="relative z-10 w-full flex justify-center">
        <RegisterForm />
      </div>
    </main>
  );
}
