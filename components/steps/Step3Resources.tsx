"use client";

import React, { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  Database,
  MapPin,
  Calculator,
  AlertTriangle,
  CheckCircle2,
  ArrowRight,
  Check,
  Copy,
  Building2,
  CreditCard,
  Phone,
  Search,
  UserCheck,
  FileText,
  X,
  Trash2,
  ListChecks,
  ChevronDown,
} from "lucide-react";
import { useProjectStore } from "@/lib/store/projectStore";
import { formatCurrency } from "@/lib/utils";
import { Supplier } from "@/types/project";
import { SmoothCollapse } from "@/components/ui/SmoothCollapse";
import { SlidingNumber } from "@/components/ui/sliding-number";

function NumericCellInput({
  value,
  onChangeValue,
  className,
  placeholder = "0",
}: {
  value: number;
  min?: number;
  onChangeValue: (val: number) => void;
  className?: string;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState<string>(value ? String(value) : "");
  const [focused, setFocused] = useState(false);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingValRef = React.useRef<number | null>(null);
  const onChangeRef = React.useRef(onChangeValue);
  onChangeRef.current = onChangeValue;

  const flush = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (pendingValRef.current !== null) {
      const next = pendingValRef.current;
      pendingValRef.current = null;
      onChangeRef.current(next);
    }
  }, []);

  useEffect(() => {
    if (!focused) {
      setDraft(value ? String(value) : "");
    }
  }, [value, focused]);

  useEffect(() => flush, [flush]);

  return (
    <input
      type="text"
      inputMode="decimal"
      value={draft}
      placeholder={placeholder}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        if (draft === ".") {
          setDraft("");
          pendingValRef.current = 0;
        }
        flush();
      }}
      onChange={(e) => {
        const raw = e.target.value;
        if (!/^\d*\.?\d*$/.test(raw)) return;
        setDraft(raw);
        const parsed = raw === "" || raw === "." ? 0 : Number(raw);
        if (!Number.isNaN(parsed)) {
          pendingValRef.current = parsed;
          if (timerRef.current) clearTimeout(timerRef.current);
          timerRef.current = setTimeout(flush, 180);
        }
      }}
      className={className}
    />
  );
}

const RAW_CATEGORY_ORDER = [
  "基地",
  "景区",
  "大学",
  "旅行社",
  "大巴",
  "人力",
  "保险",
  "道具",
  "广告",
  "物料",
];

// 模块级缓存供应商库：切换回 Step 3 时 0ms 瞬开，不再重复请求 /api/suppliers 引发二次重排
let cachedAllSuppliers: Supplier[] | null = null;

function CopyInlineButton({ text, label = "复制" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // fallback silently
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium border transition-colors shrink-0 ${
        copied
          ? "bg-emerald-50 border-emerald-200 text-emerald-700"
          : "bg-white border-neutral-200 text-neutral-600 hover:border-neutral-900 hover:text-neutral-900"
      }`}
      title={`复制 ${text}`}
    >
      {copied ? <Check className="w-2.5 h-2.5" /> : <Copy className="w-2.5 h-2.5" />}
      {copied ? "已复制" : label}
    </button>
  );
}

function SupplierRealDetails({ sup }: { sup: Supplier }) {
  const contactText = [sup.contact?.name, sup.contact?.phone].filter(Boolean).join(" ");

  return (
    <div className="space-y-2 pt-2.5 mt-2.5 border-t border-[#F5D7A4]/60" onClick={(e) => e.stopPropagation()}>
      <div className="rounded-xl bg-white border border-neutral-200/80 px-3.5 py-2.5 space-y-1.5 text-[11px]">
        {sup.bankName && (
          <div className="flex items-start gap-1.5 text-neutral-700">
            <Building2 className="w-3.5 h-3.5 text-neutral-400 shrink-0 mt-0.5" />
            <span className="text-neutral-500 shrink-0">开户行：</span>
            <span className="font-medium text-neutral-900 break-all">{sup.bankName}</span>
          </div>
        )}

        {sup.bankAccount && (
          <div className="flex items-center justify-between gap-2 text-neutral-700">
            <div className="flex items-center gap-1.5 min-w-0">
              <CreditCard className="w-3.5 h-3.5 text-[#C97A16] shrink-0" />
              <span className="text-neutral-500 shrink-0">银行账号：</span>
              <span className="font-mono font-semibold text-neutral-900 select-all truncate">
                {sup.bankAccount}
              </span>
            </div>
            <CopyInlineButton text={sup.bankAccount} label="复制账号" />
          </div>
        )}

        {sup.creditCode && (
          <div className="flex items-center justify-between gap-2 text-neutral-700">
            <div className="flex items-center gap-1.5 min-w-0">
              <FileText className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
              <span className="text-neutral-500 shrink-0">税号：</span>
              <span className="font-mono text-neutral-800 select-all truncate">{sup.creditCode}</span>
            </div>
            <CopyInlineButton text={sup.creditCode} label="复制税号" />
          </div>
        )}

        {sup.otherCode && (
          <div className="flex items-start gap-1.5 text-neutral-600">
            <FileText className="w-3.5 h-3.5 text-neutral-400 shrink-0 mt-0.5" />
            <span className="text-neutral-500 shrink-0">其他编号：</span>
            <span className="font-mono text-neutral-800 break-all">{sup.otherCode}</span>
          </div>
        )}

        {sup.address && (
          <div className="flex items-start gap-1.5 text-neutral-600">
            <MapPin className="w-3.5 h-3.5 text-neutral-400 shrink-0 mt-0.5" />
            <span className="text-neutral-500 shrink-0">地址：</span>
            <span className="text-neutral-800">{sup.address}</span>
          </div>
        )}

        {contactText && (
          <div className="flex items-center gap-1.5 text-neutral-600">
            <Phone className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
            <span className="text-neutral-500 shrink-0">联系人：</span>
            <span className="font-medium text-neutral-900">{contactText}</span>
          </div>
        )}

        {sup.legalRep && (
          <div className="flex items-center gap-1.5 text-neutral-600">
            <UserCheck className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
            <span className="text-neutral-500 shrink-0">法定代表人：</span>
            <span className="text-neutral-800">{sup.legalRep}</span>
          </div>
        )}

        {sup.source && (
          <div className="flex items-center gap-1.5 text-neutral-500 text-[10px] pt-0.5">
            <span>档案来源：{sup.source}</span>
          </div>
        )}
      </div>

      {sup.remark && (
        <div className="flex items-start gap-1.5 px-3 py-1.5 rounded-lg bg-[#FFF9EE] border border-[#F5D7A4] text-[11px] text-[#9A5B10]">
          <AlertTriangle className="w-3.5 h-3.5 text-[#C97A16] shrink-0 mt-0.5" />
          <span>{sup.remark}</span>
        </div>
      )}
    </div>
  );
}

const SupplierCheckCard = memo(function SupplierCheckCard({
  sup,
  isChecked,
  onToggle,
}: {
  sup: Supplier;
  isChecked: boolean;
  onToggle: (sup: Supplier) => void;
}) {
  return (
    <div
      onClick={() => onToggle(sup)}
      role="checkbox"
      aria-checked={isChecked}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          onToggle(sup);
        }
      }}
      className={`rounded-xl border px-3.5 py-2.5 cursor-pointer select-none transition-[background-color,border-color,box-shadow] duration-200 ease-out [contain:layout_style] ${
        isChecked
          ? "bg-[#FFF9EE]/75 border-[#F5D7A4] shadow-sm"
          : "bg-white border-neutral-200/90 hover:border-neutral-300 hover:bg-[#F7F7F5]/60"
      }`}
    >
      <div className="flex items-start gap-2.5">
        <span
          className={`mt-0.5 w-4 h-4 rounded-[4px] border flex items-center justify-center shrink-0 transition-colors duration-200 ${
            isChecked
              ? "bg-[#B85A2B] border-[#B85A2B] text-white"
              : "bg-white border-neutral-300"
          }`}
        >
          <Check
            className={`w-3 h-3 stroke-[3] transition-transform duration-200 ease-out ${
              isChecked ? "scale-100 opacity-100" : "scale-50 opacity-0"
            }`}
          />
        </span>

        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-neutral-900 leading-snug">{sup.name}</h4>
            <span
              className={`text-[10px] font-medium shrink-0 px-1.5 py-0.5 rounded transition-colors duration-200 ${
                isChecked ? "bg-[#B85A2B] text-white" : "text-neutral-400"
              }`}
            >
              {isChecked ? "已勾选" : "点击勾选"}
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {sup.alias && (
              <span className="px-1.5 py-0.5 rounded bg-[#FFF9EE] border border-[#F5D7A4] text-[#9A5B10] text-[10px] font-medium">
                {sup.alias}
              </span>
            )}
            {sup.city && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#F7F7F5] text-neutral-500 text-[10px]">
                <MapPin className="w-2.5 h-2.5" />
                {sup.city}
              </span>
            )}
            {!isChecked && sup.remark && (
              <span className="text-[10px] text-[#C97A16] truncate max-w-[220px]">
                备注：{sup.remark}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* 按需挂载 + 平滑高度展开：未勾选时不挂载详情子树，彻底消除 24 张卡片同时重排卡顿 */}
      <SmoothCollapse open={isChecked} durationMs={200} unmountWhenClosed>
        <div className="pb-1">
          <SupplierRealDetails sup={sup} />
        </div>
      </SmoothCollapse>
    </div>
  );
});

interface Step3ResourcesProps {
  loading: boolean;
  onRematchResources: () => void;
  onCompressBudget?: () => void;
  onConfirmToStep4: () => void;
}

export function Step3Resources({
  loading,
  onConfirmToStep4,
}: Step3ResourcesProps) {
  // 细粒度订阅：仅关注资源、预算与人数政策，对话流式输出绝不触发本步重绘
  const resources = useProjectStore((s) => s.getCurrentProject().resources);
  const budget = useProjectStore((s) => s.getCurrentProject().budget);
  const studentCount = useProjectStore((s) => s.getCurrentProject().form.studentCount);
  const teacherCount = useProjectStore((s) => s.getCurrentProject().form.teacherCount);
  const teacherFreeMeal = useProjectStore((s) => s.getCurrentProject().form.teacherFreeMeal);
  const teacherFreeTicket = useProjectStore((s) => s.getCurrentProject().form.teacherFreeTicket);
  const teacherFreeTransport = useProjectStore((s) => s.getCurrentProject().form.teacherFreeTransport);
  const ensureStep3BudgetReady = useProjectStore((s) => s.ensureStep3BudgetReady);
  const toggleSupplierSelection = useProjectStore((s) => s.toggleSupplierSelection);
  const clearSelectedSuppliers = useProjectStore((s) => s.clearSelectedSuppliers);
  const updateBudgetItem = useProjectStore((s) => s.updateBudgetItem);
  const updateForm = useProjectStore((s) => s.updateForm);

  const [allSuppliers, setAllSuppliers] = useState<Supplier[]>(() => cachedAllSuppliers || []);
  const [loadingDirectory, setLoadingDirectory] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<string>("全部");
  const [showOnlySelected, setShowOnlySelected] = useState(false);
  const [supplierPanelOpen, setSupplierPanelOpen] = useState(false);

  const handleToggleSupplier = useCallback(
    (sup: Supplier) => {
      toggleSupplierSelection(sup);
    },
    [toggleSupplierSelection]
  );

  // 自动初始化空供应商容器与中性预算表（不预选任何供应商）
  useEffect(() => {
    if (!resources || !budget) {
      ensureStep3BudgetReady();
    }
  }, [resources, budget, ensureStep3BudgetReady]);

  // 加载全部真实合作供应商（命中模块缓存则直接跳过请求）
  useEffect(() => {
    if (cachedAllSuppliers && cachedAllSuppliers.length > 0) return;
    let cancelled = false;
    setLoadingDirectory(true);
    fetch("/api/suppliers")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.suppliers) {
          cachedAllSuppliers = data.suppliers;
          setAllSuppliers(data.suppliers);
        }
      })
      .catch(() => {
        // ignore
      })
      .finally(() => {
        if (!cancelled) setLoadingDirectory(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedSuppliers = useMemo(() => {
    return (resources?.selections || []).map((s) => s.primary);
  }, [resources]);

  const selectedIds = useMemo(() => {
    return new Set(selectedSuppliers.map((s) => s.id));
  }, [selectedSuppliers]);

  // 动态提取实际存在的分类（按预设专业顺序排列）
  const availableCategories = useMemo(() => {
    const present = new Set<string>();
    allSuppliers.forEach((s) => present.add(s.rawCategory || s.category));
    const ordered = RAW_CATEGORY_ORDER.filter((c) => present.has(c));
    present.forEach((c) => {
      if (!ordered.includes(c)) ordered.push(c);
    });
    return ordered;
  }, [allSuppliers]);

  const categoryStats = useMemo(() => {
    const stats: Record<string, { total: number; selected: number }> = {
      全部: { total: allSuppliers.length, selected: selectedSuppliers.length },
    };
    allSuppliers.forEach((s) => {
      const cat = s.rawCategory || s.category;
      if (!stats[cat]) stats[cat] = { total: 0, selected: 0 };
      stats[cat].total += 1;
      if (selectedIds.has(s.id)) stats[cat].selected += 1;
    });
    return stats;
  }, [allSuppliers, selectedIds, selectedSuppliers.length]);

  const filteredSuppliers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allSuppliers.filter((s) => {
      if (showOnlySelected && !selectedIds.has(s.id)) return false;
      const cat = s.rawCategory || s.category;
      if (activeCategory !== "全部" && cat !== activeCategory) return false;
      if (!q) return true;
      const haystack = [
        s.name,
        s.alias,
        s.rawCategory,
        s.category,
        s.city,
        s.creditCode,
        s.address,
        s.bankName,
        s.bankAccount,
        s.contact?.name,
        s.contact?.phone,
        s.legalRep,
        s.remark,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [allSuppliers, activeCategory, searchQuery, showOnlySelected, selectedIds]);

  const groupedSuppliers = useMemo(() => {
    const map = new Map<string, Supplier[]>();
    filteredSuppliers.forEach((s) => {
      const cat = s.rawCategory || s.category;
      const arr = map.get(cat) || [];
      arr.push(s);
      map.set(cat, arr);
    });
    const result: Array<{ category: string; items: Supplier[] }> = [];
    availableCategories.forEach((cat) => {
      const items = map.get(cat);
      if (items && items.length > 0) {
        result.push({ category: cat, items });
      }
    });
    return result;
  }, [filteredSuppliers, availableCategories]);

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#FFF9EE] border border-[#F5D7A4] text-[#C97A16] flex items-center justify-center animate-pulse">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-neutral-900">
              正在按类别加载合作供应商库并初始化预算表...
            </h3>
            <p className="text-xs text-neutral-500 mt-0.5">
              默认不替您提前勾选供应商，加载完成后可在对应类别中自由勾选并查看完整信息
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-14 rounded-xl bg-[#F7F7F5] animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  const isOverBudget = budget ? budget.diff > 0 : false;

  return (
    <div className="space-y-5">
      {/* 1. 按分类自主勾选合作供应商（支持一键收起/展开，默认收起让位给主要预算表） */}
      <div className="bg-white rounded-2xl border border-neutral-200/90 shadow-sm p-5 space-y-4">
        {/* 头部标题与收起/展开按钮 */}
        <div
          className={`flex flex-wrap items-center justify-between gap-3 ${
            supplierPanelOpen ? "border-b border-neutral-100 pb-3.5" : ""
          }`}
        >
          <div
            onClick={() => setSupplierPanelOpen((o) => !o)}
            className="cursor-pointer select-none min-w-0 flex-1"
          >
            <h2 className="text-sm font-bold text-neutral-900 flex items-center gap-2 flex-wrap">
              <ListChecks className="w-4 h-4 text-[#C97A16] shrink-0" />
              <span>合作供应商分类勾选</span>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#F7F7F5] text-neutral-600 border border-neutral-200/80">
                已勾选 {selectedSuppliers.length} / {allSuppliers.length || 24} 家
              </span>
              {!supplierPanelOpen && (
                <span className="text-[11px] font-normal text-neutral-400">
                  （已收起，点击右侧展开按类勾选）
                </span>
              )}
            </h2>
            {supplierPanelOpen && (
              <p className="text-xs text-neutral-500 mt-1">
                系统不替您提前预选供应商；请在下方对应分类中按需勾选，勾选后将立即列出该供应商的开户行、账号、税号、联系人等详细信息
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {supplierPanelOpen && (
              <>
                <div className="inline-flex rounded-xl border border-neutral-200 bg-[#F7F7F5] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setShowOnlySelected(false)}
                    className={`px-3 py-1 rounded-lg font-medium transition-colors ${
                      !showOnlySelected
                        ? "bg-white text-neutral-900 shadow-sm"
                        : "text-neutral-500 hover:text-neutral-900"
                    }`}
                  >
                    全部分类勾选
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowOnlySelected(true)}
                    className={`px-3 py-1 rounded-lg font-medium transition-colors ${
                      showOnlySelected
                        ? "bg-white text-neutral-900 shadow-sm"
                        : "text-neutral-500 hover:text-neutral-900"
                    }`}
                  >
                    已勾选详情（{selectedSuppliers.length}）
                  </button>
                </div>

                {selectedSuppliers.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      clearSelectedSuppliers();
                      setShowOnlySelected(false);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium border border-neutral-200 text-neutral-600 hover:text-red-600 hover:border-red-200 hover:bg-red-50/40 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    清空已选
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              onClick={() => setSupplierPanelOpen((o) => !o)}
              aria-expanded={supplierPanelOpen}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-neutral-200 bg-[#F7F7F5] text-neutral-800 hover:bg-neutral-200/70 transition-colors shrink-0"
            >
              <span className="inline-grid">
                <span
                  aria-hidden={supplierPanelOpen}
                  className={`col-start-1 row-start-1 whitespace-nowrap transition-opacity duration-200 ${
                    supplierPanelOpen ? "opacity-0 pointer-events-none" : "opacity-100"
                  }`}
                >
                  展开供应商列表
                </span>
                <span
                  aria-hidden={!supplierPanelOpen}
                  className={`col-start-1 row-start-1 whitespace-nowrap transition-opacity duration-200 ${
                    supplierPanelOpen ? "opacity-100" : "opacity-0 pointer-events-none"
                  }`}
                >
                  收起供应商列表
                </span>
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  supplierPanelOpen ? "rotate-180" : "rotate-0"
                }`}
              />
            </button>
          </div>
        </div>

        {/* 已勾选供应商快捷概览条（收起态和展开态均可见，便于核对已选单位） */}
        {selectedSuppliers.length > 0 && (
          <div className="rounded-xl bg-[#FFF9EE]/70 border border-[#F5D7A4] px-3.5 py-2.5 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[#9A5B10]">
                当前项目已勾选 {selectedSuppliers.length} 家合作供应商
                {supplierPanelOpen ? "（详情已在对应项下方展开）" : "（点击右侧可展开查看详情）"}
              </span>
              {(!supplierPanelOpen || !showOnlySelected) && (
                <button
                  type="button"
                  onClick={() => {
                    setSupplierPanelOpen(true);
                    setShowOnlySelected(true);
                  }}
                  className="text-[#C97A16] hover:underline font-medium"
                >
                  集中查看全部已选详情 →
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {selectedSuppliers.map((sup) => (
                <span
                  key={sup.id}
                  className="inline-flex items-center gap-1.5 pl-2 pr-1.5 py-1 rounded-lg bg-white border border-[#F5D7A4] text-[11px] text-neutral-800 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
                >
                  <span className="px-1.5 py-0.5 rounded bg-[#F7F7F5] text-neutral-600 text-[10px] font-semibold">
                    {sup.rawCategory || sup.category}
                  </span>
                  <span className="font-medium max-w-[200px] truncate">{sup.name}</span>
                  <button
                    type="button"
                    onClick={() => handleToggleSupplier(sup)}
                    className="p-0.5 rounded hover:bg-neutral-100 text-neutral-400 hover:text-neutral-800 transition-colors"
                    title="取消勾选"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}

        {/* 平滑高度展开/收起供应商列表面板（收起时卸载 24 张卡片子树，杜绝后台重排卡顿） */}
        <SmoothCollapse
          open={supplierPanelOpen}
          durationMs={240}
          unmountWhenClosed
          className={supplierPanelOpen ? "" : "!mt-0"}
        >
          <div className="space-y-4 pt-0.5">
              {/* 搜索框 + 分类筛选胶囊 */}
              <div className="space-y-2.5">
                <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="搜索单位名称、别称（如 北京地接 / 瑞恩大巴 / 海博馆）、城市或账号..."
                      className="w-full pl-8 pr-3 py-2 rounded-xl border border-neutral-200 text-xs bg-[#F7F7F5]/60 focus:bg-white focus:border-neutral-900 focus:outline-none transition-colors"
                    />
                  </div>
                  <div className="text-[11px] text-neutral-500 shrink-0 px-1">
                    当前显示 <strong className="text-neutral-900">{filteredSuppliers.length}</strong> 家
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {["全部", ...availableCategories].map((cat) => {
                    const stat = categoryStats[cat] || { total: 0, selected: 0 };
                    const active = activeCategory === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setActiveCategory(cat)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-medium border transition-colors ${
                          active
                            ? "bg-[#B85A2B] border-[#B85A2B] text-white"
                            : "bg-white border-neutral-200 text-neutral-600 hover:border-neutral-300 hover:bg-[#F7F7F5]"
                        }`}
                      >
                        <span>{cat}</span>
                        <span className={active ? "text-neutral-300" : "text-neutral-400"}>
                          {stat.total}
                        </span>
                        {cat !== "全部" && stat.selected > 0 && (
                          <span
                            className={`px-1.5 py-0.2 rounded-full text-[10px] font-semibold ${
                              active
                                ? "bg-[#C97A16] text-white"
                                : "bg-[#FFF9EE] text-[#C97A16] border border-[#F5D7A4]"
                            }`}
                          >
                            已选{stat.selected}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 分类勾选列表 */}
              {loadingDirectory && allSuppliers.length === 0 ? (
                <div className="py-10 text-center text-xs text-neutral-400">正在加载合作供应商库...</div>
              ) : showOnlySelected && selectedSuppliers.length === 0 ? (
                <div className="py-10 text-center space-y-2 bg-[#F7F7F5]/70 rounded-xl border border-dashed border-neutral-200">
                  <p className="text-xs font-medium text-neutral-600">暂未勾选任何供应商</p>
                  <p className="text-[11px] text-neutral-400">
                    切换到「全部分类勾选」并在对应类别中打勾，勾选后会立即列出该供应商的详细信息
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowOnlySelected(false)}
                    className="mt-1 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#B85A2B] text-white hover:bg-[#9E481F]"
                  >
                    去分类列表勾选
                  </button>
                </div>
              ) : groupedSuppliers.length === 0 ? (
                <div className="py-10 text-center text-xs text-neutral-400 bg-[#F7F7F5]/70 rounded-xl border border-dashed border-neutral-200">
                  当前筛选条件下暂无匹配单位，可清空搜索词或切换分类。
                </div>
              ) : (
                <div className="space-y-4">
                  {groupedSuppliers.map(({ category, items }) => {
                    const catSelectedCount = items.filter((i) => selectedIds.has(i.id)).length;
                    return (
                      <div key={category} className="space-y-2">
                        <div className="flex items-center justify-between px-1">
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded-md bg-[#F7F7F5] border border-neutral-200 text-xs font-bold text-neutral-800">
                              {category}
                            </span>
                            <span className="text-[11px] text-neutral-400">共 {items.length} 家</span>
                          </div>
                          {catSelectedCount > 0 && (
                            <span className="text-[11px] font-medium text-[#C97A16]">
                              本类已勾选 {catSelectedCount} 家
                            </span>
                          )}
                        </div>

                        {/* items-start 确保展开左侧卡片时不会把右侧相邻卡片拉高重排 */}
                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5 items-start">
                          {items.map((sup) => (
                            <SupplierCheckCard
                              key={sup.id}
                              sup={sup}
                              isChecked={selectedIds.has(sup.id)}
                              onToggle={handleToggleSupplier}
                            />
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
          </div>
        </SmoothCollapse>
      </div>

      {/* 2. 分项经费预算录入表 */}
      {budget && (
        <div className="bg-white rounded-2xl border border-neutral-200/90 shadow-sm p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1.5">
              <h2 className="text-sm font-bold text-neutral-900 flex items-center gap-2">
                <Calculator className="w-4 h-4 text-[#10B981]" />
                项目经费预算表（按实际询价填写单价，自动实时汇总）
              </h2>
              <p className="text-[11px] text-neutral-500">
                勾选上方供应商后会自动同步对应项目名称，系统不虚构任何报价单价；数量已与第一步师生人数联动
              </p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-neutral-500">
                <span>
                  总人数：{studentCount + teacherCount} 人（学生{" "}
                  {studentCount} + 教师 {teacherCount}）
                </span>

                <button
                  type="button"
                  onClick={() =>
                    updateForm({ teacherFreeMeal: !teacherFreeMeal })
                  }
                  className="inline-flex items-center gap-1.5 text-neutral-700 hover:text-neutral-900 select-none"
                >
                  <span
                    className={`w-3.5 h-3.5 rounded-[3px] border flex items-center justify-center transition-colors ${
                      teacherFreeMeal
                        ? "bg-[#B85A2B] border-[#B85A2B] text-white"
                        : "bg-white border-neutral-300"
                    }`}
                  >
                    {teacherFreeMeal && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                  </span>
                  <span>老师餐饮免费</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    updateForm({ teacherFreeTicket: !teacherFreeTicket })
                  }
                  className="inline-flex items-center gap-1.5 text-neutral-700 hover:text-neutral-900 select-none"
                >
                  <span
                    className={`w-3.5 h-3.5 rounded-[3px] border flex items-center justify-center transition-colors ${
                      teacherFreeTicket
                        ? "bg-[#B85A2B] border-[#B85A2B] text-white"
                        : "bg-white border-neutral-300"
                    }`}
                  >
                    {teacherFreeTicket && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                  </span>
                  <span>老师门票免费</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    updateForm({ teacherFreeTransport: !teacherFreeTransport })
                  }
                  className="inline-flex items-center gap-1.5 text-neutral-700 hover:text-neutral-900 select-none"
                >
                  <span
                    className={`w-3.5 h-3.5 rounded-[3px] border flex items-center justify-center transition-colors ${
                      teacherFreeTransport
                        ? "bg-[#B85A2B] border-[#B85A2B] text-white"
                        : "bg-white border-neutral-300"
                    }`}
                  >
                    {teacherFreeTransport && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                  </span>
                  <span>老师交通大巴免费</span>
                </button>
              </div>
            </div>

            {budget.total === 0 ? (
              <div className="px-3.5 py-2 rounded-xl border bg-[#F7F7F5] border-neutral-200 text-neutral-600 flex items-center gap-2 text-xs font-medium">
                <Calculator className="w-4 h-4 shrink-0 text-neutral-400" />
                <span>
                  待填实际报价
                  {budget.userBudgetTotal > 0
                    ? `（目标上限 ${formatCurrency(budget.userBudgetTotal)} / 人均 ${formatCurrency(
                        budget.userBudgetPerPerson
                      )}）`
                    : ""}
                </span>
              </div>
            ) : (
              <div
                className={`px-3.5 py-2 rounded-xl border flex items-center gap-2 text-xs font-semibold ${
                  isOverBudget
                    ? "bg-red-50 border-red-200 text-red-600"
                    : "bg-emerald-50 border-emerald-200 text-emerald-700"
                }`}
              >
                {isOverBudget ? (
                  <>
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      较目标预算超支 {formatCurrency(budget.diff)}（目标{" "}
                      {formatCurrency(budget.userBudgetTotal)}）
                    </span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>预算可控，较上限结余 {formatCurrency(Math.abs(budget.diff))}</span>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="overflow-x-auto rounded-xl border border-neutral-200">
            <table className="w-full min-w-[640px] text-xs text-left border-collapse">
              <thead>
                <tr className="bg-[#F7F7F5] border-b border-neutral-200 text-neutral-600 font-semibold">
                  <th className="py-2.5 px-2.5 whitespace-nowrap">类别</th>
                  <th className="py-2.5 px-2.5 whitespace-nowrap min-w-[132px]">费用项目明细</th>
                  <th className="py-2.5 px-2 whitespace-nowrap w-[84px]">单价(元)</th>
                  <th className="py-2.5 px-2 whitespace-nowrap w-[68px]">数量</th>
                  <th className="py-2.5 px-2 whitespace-nowrap">单位</th>
                  <th className="py-2.5 px-2.5 whitespace-nowrap text-right">小计(元)</th>
                  <th className="py-2.5 px-2.5 whitespace-nowrap min-w-[130px]">状态与说明</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {budget.items.map((item) => (
                  <tr key={item.id} className="hover:bg-[#F7F7F5]/60">
                    <td className="py-2.5 px-2.5 font-medium text-neutral-700 whitespace-nowrap">{item.category}</td>
                    <td className="py-2.5 px-2.5 text-neutral-800 leading-snug">{item.name}</td>
                    <td className="py-2 px-2">
                      <NumericCellInput
                        min={0}
                        value={item.unitPrice}
                        placeholder="待填"
                        onChangeValue={(val) => updateBudgetItem(item.id, { unitPrice: val })}
                        className="w-[74px] px-2 py-1 rounded-lg border border-neutral-200 bg-white text-xs font-mono focus:border-neutral-900 focus:outline-none"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <NumericCellInput
                        min={0}
                        value={item.quantity}
                        onChangeValue={(val) => updateBudgetItem(item.id, { quantity: val })}
                        className="w-[58px] px-2 py-1 rounded-lg border border-neutral-200 bg-white text-xs font-mono focus:border-neutral-900 focus:outline-none"
                      />
                    </td>
                    <td className="py-2.5 px-2 text-neutral-500 whitespace-nowrap">{item.unit}</td>
                    <td className="py-2.5 px-2.5 text-right font-mono font-bold text-neutral-900 whitespace-nowrap">
                      {item.subtotal > 0 ? formatCurrency(item.subtotal) : "—"}
                    </td>
                    <td className="py-2.5 px-2.5 text-[11px] text-neutral-500 leading-snug">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded text-[10px] mr-1.5 font-medium whitespace-nowrap ${
                          item.unitPrice > 0
                            ? "bg-[#FFF9EE] text-[#C97A16] border border-[#F5D7A4]"
                            : "bg-[#F7F7F5] text-neutral-500"
                        }`}
                      >
                        {item.unitPrice > 0 ? "已填报价" : "待填报价"}
                      </span>
                      {item.note}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 固定可视预算总计汇总条（不随表格横向滚动隐藏，展开侧栏时总计与人均始终一目了然） */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 rounded-xl bg-[#F7F7F5] border border-neutral-200 text-xs">
            <span className="font-bold text-neutral-700">项目总计报价 / 折合人均</span>
            <div className="flex flex-wrap items-center gap-3">
              <span
                className={`font-mono font-extrabold text-base ${
                  budget.total === 0
                    ? "text-neutral-400"
                    : isOverBudget
                    ? "text-red-600"
                    : "text-foreground"
                }`}
              >
                {budget.total > 0 ? (
                  <SlidingNumber value={budget.total} prefix="¥" useGrouping />
                ) : (
                  "待填报价"
                )}
              </span>
              {budget.total > 0 ? (
                <span className="text-xs text-neutral-700">
                  人均{" "}
                  <strong className="text-foreground">
                    <SlidingNumber value={budget.perPerson} prefix="¥" suffix="/人" useGrouping />
                  </strong>
                  {budget.userBudgetPerPerson > 0 && (
                    <span className="text-neutral-500 ml-1">
                      （目标人均 {formatCurrency(budget.userBudgetPerPerson)}）
                    </span>
                  )}
                </span>
              ) : (
                <span className="text-neutral-500">
                  {budget.userBudgetPerPerson > 0
                    ? `目标人均 ${formatCurrency(budget.userBudgetPerPerson)}（填入单价后自动核算）`
                    : "填入单价后自动核算合计与人均"}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 底部进入 Step4 */}
      <div className="flex justify-end pt-1">
        <button
          onClick={onConfirmToStep4}
          className="liquid-btn-sky inline-flex items-center gap-2 px-6 py-2.5 rounded-full text-sm font-semibold"
        >
          资源与预算已确认，生成《研学方案》
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
