import { NextRequest, NextResponse } from "next/server";
import { getAllRealSuppliers } from "@/lib/agent/mcp/connectors/supplierConnector";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") || "").trim().toLowerCase();
  const rawCategory = (req.nextUrl.searchParams.get("rawCategory") || "").trim();

  let list = getAllRealSuppliers();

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
    total: getAllRealSuppliers().length,
    count: list.length,
    suppliers: list,
  });
}
