import type { Metadata } from "next";
import { Suspense } from "react";
import { Compass, Layers, ShieldCheck } from "lucide-react";
import { LoginForm } from "@/components/auth/LoginForm";
import { PaperShaderCanvas } from "@/components/ui/paper-shader-canvas";
import { LiquidIcon } from "@/components/ui/LiquidIcon";
import { BlurText } from "@/components/ui/blur-text";
import { Badge } from "@/components/ui/badge";

export const metadata: Metadata = {
  title: "登录 — 研学Agent",
};

const HIGHLIGHTS = [
  {
    icon: Compass,
    title: "六步闭环工作流",
    desc: "从一句自然语言需求，到行程规划、供应商核价与方案手册交付。",
  },
  {
    icon: Layers,
    title: "视觉演播厅与原位精修",
    desc: "支持实景图文 PPTX / PDF 预览，并按页局部编辑排版、配色与配图。",
  },
  {
    icon: ShieldCheck,
    title: "合规反思质检",
    desc: "自动核验师生比、预算差额、周一闭馆规则与完整交付包结构。",
  },
];

export default function LoginPage() {
  return (
    <main className="relative min-h-screen overflow-hidden bg-secondary px-4 py-10 flex items-center justify-center">
      {/* Paper Shaders 暖调宣纸微光背景 */}
      <div className="fixed inset-0 z-0">
        <PaperShaderCanvas preset="editorial" speed={0.42} grain={0.026} />
      </div>

      {/* 极淡纸面网格纹理，提升编辑工作室层次 */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 opacity-[0.22]"
        style={{
          backgroundImage:
            "radial-gradient(rgba(140, 138, 132, 0.35) 1px, transparent 1px)",
          backgroundSize: "24px 24px",
        }}
      />

      <div className="relative z-10 w-full max-w-[960px] grid grid-cols-1 lg:grid-cols-[1.05fr_420px] items-center gap-8 lg:gap-12">
        {/* 左侧：桌面端编辑风格品牌导览 */}
        <section className="hidden lg:flex flex-col justify-between space-y-8 pr-2">
          <div className="space-y-5">
            <div className="flex items-center gap-3">
              <LiquidIcon name="brand" size={40} />
              <div>
                <div className="text-[15px] font-extrabold tracking-tight text-foreground">
                  研学 Agent
                </div>
                <div className="text-[11px] font-medium text-muted-foreground">
                  Study Tour Planning & Delivery Studio
                </div>
              </div>
              <Badge variant="amber" className="ml-auto">
                智能研学策划工作台
              </Badge>
            </div>

            <div className="space-y-3 pt-2">
              <BlurText
                text="把每一次研学策划，打磨成可交付的精品方案。"
                as="h1"
                delayStepMs={24}
                className="text-[32px] font-black leading-[1.24] tracking-tight text-foreground"
              />
              <p className="text-[14px] leading-relaxed text-[#52524E] max-w-[440px]">
                专为研学机构、课程设计师与计调团队打造的一体化协同画布，兼顾严谨合规与高审美视觉输出。
              </p>
            </div>
          </div>

          <div className="space-y-3">
            {HIGHLIGHTS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="flex items-start gap-3.5 rounded-2xl border border-border/80 bg-white/72 backdrop-blur-md px-4 py-3.5 shadow-[0_2px_12px_-6px_rgba(21,21,20,0.08)]"
                >
                  <div className="w-9 h-9 rounded-xl bg-accent border border-accent-border text-accent-foreground flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13px] font-bold text-foreground">{item.title}</div>
                    <p className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">
                      {item.desc}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* 右侧：居中登录卡片 */}
        <div className="flex justify-center">
          <Suspense fallback={null}>
            <LoginForm />
          </Suspense>
        </div>
      </div>
    </main>
  );
}
