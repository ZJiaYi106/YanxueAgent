import { mkdir, readFile, rename, writeFile } from "fs/promises";
import path from "path";
import { hashPassword, verifyPassword } from "@/lib/auth/password";

export interface AuthUser {
  username: string;
  displayName: string;
  role: "admin" | "user";
  passwordHash: string;
  createdAt: string;
  source: "env" | "file";
}

interface UsersFile {
  users: Array<Omit<AuthUser, "source">>;
}

const USERS_DIR = path.join(process.cwd(), "data", "auth");
const USERS_FILE = path.join(USERS_DIR, "users.json");
let writeQueue: Promise<void> = Promise.resolve();

export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

export function registrationEnabled(): boolean {
  return process.env.AUTH_REGISTRATION_ENABLED === "true";
}

export function authConfigured(): boolean {
  return Boolean(process.env.AUTH_ADMIN_PASSWORD_HASH && (process.env.AUTH_SECRET || process.env.AUTH_ADMIN_PASSWORD_HASH));
}

function envAdminUser(): AuthUser | null {
  const passwordHash = process.env.AUTH_ADMIN_PASSWORD_HASH;
  if (!passwordHash) return null;
  const username = (process.env.AUTH_ADMIN_USERNAME || "admin").trim() || "admin";
  return {
    username,
    displayName: process.env.AUTH_ADMIN_DISPLAY_NAME || username,
    role: "admin",
    passwordHash,
    createdAt: "env",
    source: "env",
  };
}

async function readUsersFile(): Promise<UsersFile> {
  try {
    const parsed = JSON.parse(await readFile(USERS_FILE, "utf8")) as UsersFile;
    return { users: Array.isArray(parsed.users) ? parsed.users : [] };
  } catch {
    return { users: [] };
  }
}

async function writeUsersFile(data: UsersFile): Promise<void> {
  await mkdir(USERS_DIR, { recursive: true });
  const tmp = `${USERS_FILE}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  await rename(tmp, USERS_FILE);
}

export async function findUserByUsername(username: string): Promise<AuthUser | null> {
  const key = normalizeUsername(username);
  const admin = envAdminUser();
  if (admin && normalizeUsername(admin.username) === key) return admin;
  const file = await readUsersFile();
  const found = file.users.find((u) => normalizeUsername(u.username) === key);
  return found ? { ...found, source: "file" } : null;
}

export async function verifyUserCredentials(username: string, password: string): Promise<AuthUser | null> {
  const user = await findUserByUsername(username);
  if (!user) return null;
  return (await verifyPassword(password, user.passwordHash)) ? user : null;
}

export function validateUsername(username: string): string | null {
  const value = username.trim();
  if (value.length < 2 || value.length > 32) return "用户名长度需为 2-32 个字符";
  if (!/^[\w\-\u4e00-\u9fa5]+$/.test(value)) return "用户名只能包含中文、字母、数字、下划线或短横线";
  return null;
}

export function validatePasswordStrength(password: string): string | null {
  if (password.length < 8 || password.length > 128) return "密码长度需为 8-128 个字符";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "密码需同时包含字母和数字";
  return null;
}

export async function createRegisteredUser(input: {
  username: string;
  password: string;
  displayName?: string;
}): Promise<{ ok: true; user: Omit<AuthUser, "passwordHash"> } | { ok: false; error: string }> {
  const username = input.username.trim();
  const usernameError = validateUsername(username);
  if (usernameError) return { ok: false, error: usernameError };
  const passwordError = validatePasswordStrength(input.password);
  if (passwordError) return { ok: false, error: passwordError };
  if (await findUserByUsername(username)) return { ok: false, error: "该用户名已被使用" };

  const passwordHash = await hashPassword(input.password);
  const user = {
    username,
    displayName: input.displayName?.trim() || username,
    role: "user" as const,
    passwordHash,
    createdAt: new Date().toISOString(),
  };

  let duplicate = false;
  writeQueue = writeQueue.then(async () => {
    const file = await readUsersFile();
    const key = normalizeUsername(username);
    const admin = envAdminUser();
    if ((admin && normalizeUsername(admin.username) === key) || file.users.some((u) => normalizeUsername(u.username) === key)) {
      duplicate = true;
      return;
    }
    file.users.push(user);
    await writeUsersFile(file);
  });
  await writeQueue;
  if (duplicate) return { ok: false, error: "该用户名已被使用" };
  const { passwordHash: _passwordHash, ...publicUser } = { ...user, source: "file" as const };
  return { ok: true, user: publicUser };
}
