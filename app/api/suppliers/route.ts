import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/currentUser";
import { loadSuppliersForUser } from "@/lib/suppliers/store";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { user, unauthorized } = await requireUser(req);
  if (unauthorized) return unauthorized;

  const q = (req.nextUrl.searchParams.get("q") || "").trim().toLowerCase();
  const rawCategory = (req.nextUrl.searchParams.get("rawCategory") || "").trim();

  // 供应商库按用户隔离：admin 见机构库，注册用户只见自己的库
  const all = await loadSuppliersForUser(user);
  let list = all;

  if (rawCategory && rawCategory !== "全部") {
    list = list.filter((s) => s.rawCategory === rawCategory || s.category === rawCategory);
  }

  if (q) {
    list = list.filter((s) =>
      [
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
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }

  return NextResponse.json({
    total: all.length,
    count: list.length,
    suppliers: list,
  });
}
