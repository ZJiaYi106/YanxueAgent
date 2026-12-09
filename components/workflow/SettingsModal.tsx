"use client";

import React, { useEffect, useState } from "react";
import { X, Save, Cpu, Building2, Database, ShieldCheck, CloudSun, RefreshCw, CheckCircle2, AlertCircle, CircleDashed, Trash2, BookmarkCheck } from "lucide-react";
import { useProjectStore } from "@/lib/store/projectStore";
import { AppSettings } from "@/types/project";
import { ModalShell } from "@/components/ui/ModalShell";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
}

export function SettingsModal({ open, onClose }: SettingsModalProps) {
  const settings = useProjectStore((s) => s.settings);
  const longTermMemories = useProjectStore((s) => s.longTermMemories);
  const updateSettings = useProjectStore((s) => s.updateSettings);
  const setLongTermMemories = useProjectStore((s) => s.setLongTermMemories);
  const removeLongTermMemory = useProjectStore((s) => s.removeLongTermMemory);
  const [form, setForm] = useState<AppSettings>(settings);
  const [probing, setProbing] = useState(false);
  const [savingOrg, setSavingOrg] = useState(false);
  const [healthItems, setHealthItems] = useState<
    Array<{
      id: string;
      name: string;
      status: "connected" | "unconfigured" | "error";
      latencyMs?: number;
      detail: string;
    }>
  >([]);

  useEffect(() => {
    if (open) {
      setForm(settings);
    }
  }, [open, settings]);

  if (!open) return null;

  const handleTestConnectors = async () => {
    setProbing(true);
    try {
      const res = await fetch("/api/agent/health", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings: form }),
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.connectors)) {
        setHealthItems(data.connectors);
      }
    } catch {
      setHealthItems([
        { id: "network", name: "探活请求", status: "error", detail: "无法请求后端 /api/agent/health 接口" },
      ]);
    } finally {
      setProbing(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    updateSettings(form);
    setSavingOrg(true);
    try {
      await fetch("/api/settings/org", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orgName: form.orgName,
          orgLogo: form.orgLogo,
          orgQualification: form.orgQualification,
          orgStyle: form.orgStyle,
          contactPhone: form.contactPhone,
          primaryRatio: form.primaryRatio,
          middleRatio: form.middleRatio,
          maxDailyHoursPrimary: form.maxDailyHoursPrimary,
          maxDailyHoursMiddle: form.maxDailyHoursMiddle,
        }),
      });
    } catch {
      // ignore network failure, local state already updated
    } finally {
      setSavingOrg(false);
      onClose();
    }
  };

  const handleDeleteMemory = async (id: string) => {
    removeLongTermMemory(id);
    try {
      const res = await fetch(`/api/memory/long-term?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.memories)) {
          setLongTermMemories(data.memories);
        }
      }
    } catch {
      // ignore
    }
  };

  return (
    <ModalShell open={open} onClose={onClose} panelClassName="max-h-[88vh]" ariaLabel="系统参数设置">
      <div className="px-6 py-4 border-b border-[#EFECE6] bg-white flex items-center justify-between">
          <div>
            <h2 className="text-base font-extrabold text-[#151514] tracking-tight">系统参数设置</h2>
            <p className="text-xs text-[#8C8A84] mt-0.5">
              支持配置 OpenAI 兼容大模型、机构页眉档案及安全质检阈值
            </p>
          </div>
          <button
            onClick={onClose}
            className="liquid-btn-ghost w-8 h-8 rounded-full flex items-center justify-center text-[#78716C] hover:text-[#151514]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-6 space-y-6 text-sm bg-white">
          {/* 1. 大模型配置 */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 font-bold text-[#151514]">
              <Cpu className="w-4 h-4 text-[#C97A16]" />
              <span>1. 大模型接口配置（OpenAI 兼容：DeepSeek / 通义千问 / Kimi / GPT）</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-[#FAF8F4] p-3.5 rounded-2xl border border-[#E8E6E1]">
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-[#52524E] mb-1">BASE_URL</label>
                <input
                  value={form.baseUrl}
                  onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
                  placeholder="https://zerocode.kaynlab.com/v1"
                  className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#52524E] mb-1">
                  API_KEY（留空自动使用后端已接入的 deepseek-v4.1-flash 接口）
                </label>
                <input
                  type="password"
                  value={form.apiKey}
                  onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                  placeholder="已由后端 .env.local 托管，无需填写（如需覆写可填新 Key）"
                  className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#52524E] mb-1">MODEL 模型名称</label>
                <input
                  value={form.model}
                  onChange={(e) => setForm({ ...form, model: e.target.value })}
                  placeholder="deepseek-v4.1-flash"
                  className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                />
              </div>

              {/* 备用容灾通道（可选） */}
              <div className="md:col-span-2 pt-2 mt-1 border-t border-[#E8E6E1] space-y-2">
                <div className="text-[11px] font-bold text-[#52524E]">
                  备用容灾大模型通道（可选 · 主通道 429 限流 / 5xx / 超时自动无感切换）
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  <input
                    value={form.fallbackBaseUrl ?? ""}
                    onChange={(e) => setForm({ ...form, fallbackBaseUrl: e.target.value })}
                    placeholder="备用 BASE_URL（如 https://api.deepseek.com/v1）"
                    className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                  />
                  <input
                    type="password"
                    value={form.fallbackApiKey ?? ""}
                    onChange={(e) => setForm({ ...form, fallbackApiKey: e.target.value })}
                    placeholder="备用 API_KEY（留空读 LLM_FALLBACK_API_KEY）"
                    className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                  />
                  <input
                    value={form.fallbackModel ?? ""}
                    onChange={(e) => setForm({ ...form, fallbackModel: e.target.value })}
                    placeholder="备用 MODEL（如 deepseek-chat / qwen-plus）"
                    className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* 2. 机构档案信息 */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 font-bold text-[#151514]">
              <Building2 className="w-4 h-4 text-[#10B981]" />
              <span>2. 机构主体信息（服务端统一持久化，全团队共享并自动写入导出封面与长期记忆）</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-[#FAF8F4] p-3.5 rounded-2xl border border-[#E8E6E1]">
              <div>
                <label className="block text-xs font-semibold text-[#52524E] mb-1">机构名称</label>
                <input
                  value={form.orgName}
                  onChange={(e) => setForm({ ...form, orgName: e.target.value })}
                  placeholder="请输入您的真实承办机构全称（留空则导出时省略）"
                  className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#52524E] mb-1">应急热线电话</label>
                <input
                  value={form.contactPhone}
                  onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
                  placeholder="请输入真实应急联系电话（留空则导出时省略）"
                  className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-[#52524E] mb-1">旅行社/研学基地资质编号</label>
                <input
                  value={form.orgQualification}
                  onChange={(e) => setForm({ ...form, orgQualification: e.target.value })}
                  placeholder="请输入真实资质编号（留空则导出时省略）"
                  className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-[#52524E] mb-1">方案文风偏好</label>
                <input
                  value={form.orgStyle}
                  onChange={(e) => setForm({ ...form, orgStyle: e.target.value })}
                  className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                />
              </div>
            </div>
          </section>

          {/* 3. 真实合作供应商库 & 研学智库知识库 */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 font-bold text-[#151514]">
              <Database className="w-4 h-4 text-[#C97A16]" />
              <span>3. 合作供应商库 & 外部研学智库知识库</span>
            </div>
            <div className="bg-[#FFF9EE] p-3.5 rounded-2xl border border-[#F5D7A4] text-xs text-[#52524E] space-y-1">
              <div className="font-bold text-[#92400E]">
                合作供应商库：已接入真实合作单位及收款信息（data/suppliers.json）
              </div>
              <p className="text-[#78716C] leading-relaxed">
                涵盖基地、景区、大学、旅行社、大巴、教官团队、道具、广告、保险及物料；已移除所有模拟商库与虚假单价。
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-[#FAF8F4] p-3.5 rounded-2xl border border-[#E8E6E1]">
              <div>
                <label className="block text-xs font-semibold text-[#52524E] mb-1">
                  研学智库知识库地址（PageIndex + LLM Wiki）
                </label>
                <input
                  value={form.ragBaseUrl ?? "https://rag.dntai.online"}
                  onChange={(e) => setForm({ ...form, ragBaseUrl: e.target.value })}
                  placeholder="https://rag.dntai.online"
                  className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#52524E] mb-1">
                  知识库鉴权 Token（可选，如后续开启后端鉴权）
                </label>
                <input
                  type="password"
                  value={form.ragApiToken ?? ""}
                  onChange={(e) => setForm({ ...form, ragApiToken: e.target.value })}
                  placeholder="留空则直连"
                  className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                />
              </div>
            </div>

            {/* 外部实时环境连接器：和风天气 + 高德地图 + 真实探活 */}
            <div className="bg-[#FAF8F4] p-3.5 rounded-2xl border border-[#E8E6E1] space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <CloudSun className="w-4 h-4 text-[#047857]" />
                  <div>
                    <div className="text-xs font-bold text-[#151514]">
                      外部实时环境连接器（和风天气 QWeather + 高德地图 Web 服务）
                    </div>
                    <div className="text-[11px] text-[#78716C]">
                      留空自动读取 .env.local 环境变量；未配置时不会生成模拟天气或模拟车程
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleTestConnectors}
                  disabled={probing}
                  className="liquid-btn-ghost inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold text-[#151514] disabled:opacity-60"
                >
                  <RefreshCw className={`w-3 h-3 ${probing ? "animate-spin" : ""}`} />
                  {probing ? "正在真实探活..." : "一键测试连接"}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#52524E] mb-1">
                    和风天气 API Host（专属域名）
                  </label>
                  <input
                    value={form.qweatherApiHost ?? ""}
                    onChange={(e) => setForm({ ...form, qweatherApiHost: e.target.value })}
                    placeholder="如 xxx.re.qweatherapi.com（留空默认读 QWEATHER_API_HOST）"
                    className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#52524E] mb-1">
                    和风天气 API Key（QWEATHER_API_KEY）
                  </label>
                  <input
                    type="password"
                    value={form.qweatherApiKey ?? ""}
                    onChange={(e) => setForm({ ...form, qweatherApiKey: e.target.value })}
                    placeholder="留空自动读取 .env.local 的 QWEATHER_API_KEY"
                    className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-[#52524E] mb-1">
                    高德地图 Web 服务 Key（AMAP_WEB_SERVICE_KEY · 请确保勾选「Web服务」类型）
                  </label>
                  <input
                    type="password"
                    value={form.amapApiKey ?? ""}
                    onChange={(e) => setForm({ ...form, amapApiKey: e.target.value })}
                    placeholder="留空自动读取 .env.local 的 AMAP_WEB_SERVICE_KEY"
                    className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                  />
                </div>
              </div>

              {healthItems.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  {healthItems.map((item) => (
                    <div
                      key={item.id}
                      className={`rounded-xl border px-3 py-2 text-[11px] flex items-start gap-2 ${
                        item.status === "connected"
                          ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]"
                          : item.status === "unconfigured"
                          ? "bg-white border-[#E5E3DD] text-[#52524E]"
                          : "bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]"
                      }`}
                    >
                      {item.status === "connected" ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981] shrink-0 mt-0.5" />
                      ) : item.status === "unconfigured" ? (
                        <CircleDashed className="w-3.5 h-3.5 text-[#8C8A84] shrink-0 mt-0.5" />
                      ) : (
                        <AlertCircle className="w-3.5 h-3.5 text-[#EF4444] shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="font-bold flex items-center justify-between gap-1">
                          <span>{item.name}</span>
                          {typeof item.latencyMs === "number" && (
                            <span className="font-mono text-[10px] opacity-80">{item.latencyMs}ms</span>
                          )}
                        </div>
                        <div className="text-[10px] opacity-90 break-words mt-0.5">{item.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* AI 视觉生图与 PPT 重塑引擎配置 */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-[#FFF9EE]/80 p-3.5 rounded-2xl border border-[#F5D7A4]">
              <div className="md:col-span-2 flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-[#151514]">
                    AI 视觉生图与 PPT 重塑引擎（gpt-image-2.6）
                  </div>
                  <div className="text-[11px] text-[#78716C]">
                    开启后，WorkBuddy 生成方案/手册前自动并发生成真实纪实摄影配图并启用多图杂志版式重塑
                  </div>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B45309] cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={form.imageGenEnabled !== false}
                    onChange={(e) => setForm({ ...form, imageGenEnabled: e.target.checked })}
                    className="rounded border-[#E6B873] accent-[#B85A2B]"
                  />
                  启用配图重塑
                </label>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#52524E] mb-1">生图 BASE_URL</label>
                <input
                  value={form.imageGenBaseUrl ?? "https://sapi.nyro.lol"}
                  onChange={(e) => setForm({ ...form, imageGenBaseUrl: e.target.value })}
                  placeholder="https://sapi.nyro.lol"
                  className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#52524E] mb-1">生图模型</label>
                <select
                  value={form.imageGenModel ?? "gpt-image-2.6"}
                  onChange={(e) => setForm({ ...form, imageGenModel: e.target.value })}
                  className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                >
                  <option value="gpt-image-2.6">gpt-image-2.6（推荐 · 最新旗舰）</option>
                  <option value="gpt-image-2.6-flare">gpt-image-2.6-flare</option>
                  <option value="gpt-image-2.6-sunburst">gpt-image-2.6-sunburst</option>
                  <option value="gpt-image-2.5">gpt-image-2.5</option>
                  <option value="gpt-image-2.5-flare">gpt-image-2.5-flare</option>
                  <option value="gpt-image-2.5-sunburst">gpt-image-2.5-sunburst</option>
                  <option value="gpt-image-2">gpt-image-2</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-[#52524E] mb-1">
                  生图 API Key（留空自动读取本机 .env.local 预置密钥）
                </label>
                <input
                  type="password"
                  value={form.imageGenApiKey ?? ""}
                  onChange={(e) => setForm({ ...form, imageGenApiKey: e.target.value })}
                  placeholder="已通过 .env.local 预置，如需覆盖可在此填写 sk-..."
                  className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                />
              </div>
            </div>
          </section>

          {/* 4. 安全质检规则参数 */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 font-bold text-[#151514]">
              <ShieldCheck className="w-4 h-4 text-[#B91C1C]" />
              <span>4. Reflection 硬性安全质检阈值</span>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-[#FAF8F4] p-3.5 rounded-2xl border border-[#E8E6E1]">
              <div>
                <label className="block text-xs font-semibold text-[#52524E] mb-1">小学最低师生比 (1:N)</label>
                <input
                  type="number"
                  min={5}
                  max={30}
                  value={form.primaryRatio || ""}
                  onChange={(e) =>
                    setForm({ ...form, primaryRatio: e.target.value === "" ? 0 : Number(e.target.value) })
                  }
                  className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#52524E] mb-1">中学最低师生比 (1:N)</label>
                <input
                  type="number"
                  min={5}
                  max={35}
                  value={form.middleRatio || ""}
                  onChange={(e) =>
                    setForm({ ...form, middleRatio: e.target.value === "" ? 0 : Number(e.target.value) })
                  }
                  className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#52524E] mb-1">小学日研学时长上限(h)</label>
                <input
                  type="number"
                  min={3}
                  max={9}
                  value={form.maxDailyHoursPrimary || ""}
                  onChange={(e) =>
                    setForm({ ...form, maxDailyHoursPrimary: e.target.value === "" ? 0 : Number(e.target.value) })
                  }
                  className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#52524E] mb-1">中学日研学时长上限(h)</label>
                <input
                  type="number"
                  min={4}
                  max={10}
                  value={form.maxDailyHoursMiddle || ""}
                  onChange={(e) =>
                    setForm({ ...form, maxDailyHoursMiddle: e.target.value === "" ? 0 : Number(e.target.value) })
                  }
                  className="w-full px-3 py-1.5 rounded-xl border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                />
              </div>
            </div>
          </section>

          {/* 5. 服务端可溯源长期记忆库 */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-[#151514]">
                <BookmarkCheck className="w-4 h-4 text-[#C97A16]" />
                <span>5. 服务端可溯源长期记忆（{longTermMemories.length} 条真实业务沉淀）</span>
              </div>
              <span className="text-[10.5px] text-[#8C8A84]">
                仅由真实项目质检通过或归档时自动沉淀，绝无预置假记忆
              </span>
            </div>
            {longTermMemories.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#E5E3DD] bg-[#FAF8F4] px-4 py-3 text-xs text-[#78716C]">
                暂无沉淀记录。完成真实项目质检通过或在 Step 6 点击「归档项目」后，将自动按学校、目的地、预算水位与签约供应商沉淀到服务端。
              </div>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {longTermMemories.map((mem) => (
                  <div
                    key={mem.id}
                    className="rounded-xl border border-[#E8E6E1] bg-[#FAF8F4] px-3 py-2 text-xs flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-[#151514]">{mem.label}</span>
                        {mem.sourceProjectName && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-white border border-[#E5E3DD] text-[#78716C]">
                            来源：{mem.sourceProjectName}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#52524E] break-words">
                        {typeof mem.value === "string"
                          ? mem.value
                          : Array.isArray(mem.value)
                          ? mem.value.join("、")
                          : JSON.stringify(mem.value)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteMemory(mem.id)}
                      className="p-1.5 rounded-lg text-[#8C8A84] hover:text-[#B91C1C] hover:bg-white transition-colors shrink-0"
                      title="删除该条长期记忆"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <div className="pt-3 flex justify-end gap-2 border-t border-[#EFECE6]">
            <button
              type="button"
              onClick={onClose}
              className="liquid-btn-ghost px-4 py-2 rounded-full text-xs font-semibold"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={savingOrg}
              className="liquid-btn-sky inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              {savingOrg ? "保存中..." : "保存设置"}
            </button>
          </div>
        </form>
    </ModalShell>
  );
}
