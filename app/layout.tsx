import type { Metadata } from "next";
import "./globals.css";
import { LiquidGlassDefs } from "@/components/ui/LiquidGlassDefs";

export const metadata: Metadata = {
  title: "研学Agent — 智能研学策划工作台",
  description:
    "基于六步工作流与六大Agent模块（Planner/Reasoning/Memory/Tool/MCP/Reflection）的研学项目智能规划工作台",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen text-[#151514] antialiased selection:bg-[#FFF9EE] selection:text-[#92400E]">
        <LiquidGlassDefs />
        {children}
      </body>
    </html>
  );
}
