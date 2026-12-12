import { readFile, stat } from "fs/promises";
import path from "path";
import { Supplier } from "@/types/project";
import { normalizeUsername } from "@/lib/auth/users";
import type { PublicAuthUser } from "@/lib/auth/session";

/**
 * 供应商库按用户隔离存储
 *
 * 数据布局：
 *   data/suppliers.json                 —— 机构（admin 角色）合作供应商库，公司私有资产
 *   data/suppliers/users/<username>.json —— 普通注册用户各自的供应商库（无文件=空库）
 *
 * 隔离语义：
 *   - role=admin 的用户共享机构库（公司账号体系）
 *   - role=user 的注册用户只能看到自己用户名下的库；注册新用户初始为空库，
 *     机构库的银行账号/税号等敏感信息对外部用户完全不可见
 *   - 一律服务端运行时读取，不进入前端 bundle
 */

const COMPANY_LIBRARY_FILE = path.join(process.cwd(), "data", "suppliers.json");
const USER_LIBRARY_DIR = path.join(process.cwd(), "data", "suppliers", "users");

/** 用户名转安全文件名（保留中文/字母/数字/_/-，其余转义，防路径穿越） */
export function userLibraryFileName(username: string): string {
  const key = normalizeUsername(username);
  const safe = key.replace(/[^\w\-\u4e00-\u9fa5]/g, (ch) => `_${ch.codePointAt(0)?.toString(16)}_`);
  return `${safe || "anonymous"}.json`;
}

export function userLibraryPath(username: string): string {
  return path.join(USER_LIBRARY_DIR, userLibraryFileName(username));
}

interface CacheEntry {
  mtimeMs: number;
  suppliers: Supplier[];
}

const cache = new Map<string, CacheEntry>();

async function readSupplierFile(file: string): Promise<Supplier[]> {
  try {
    const st = await stat(file);
    const hit = cache.get(file);
    if (hit && hit.mtimeMs === st.mtimeMs) return hit.suppliers;
    const parsed = JSON.parse(await readFile(file, "utf8")) as unknown;
    const suppliers = Array.isArray(parsed) ? (parsed as Supplier[]) : [];
    cache.set(file, { mtimeMs: st.mtimeMs, suppliers });
    return suppliers;
  } catch {
    return [];
  }
}

/** 加载指定用户可见的供应商库；未登录/匿名一律空库 */
export async function loadSuppliersForUser(user: Pick<PublicAuthUser, "username" | "role"> | null | undefined): Promise<Supplier[]> {
  if (!user) return [];
  if (user.role === "admin") {
    return readSupplierFile(COMPANY_LIBRARY_FILE);
  }
  return readSupplierFile(userLibraryPath(user.username));
}
