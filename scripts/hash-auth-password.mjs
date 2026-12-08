#!/usr/bin/env node
import { randomBytes, scrypt } from "node:crypto";

const password = process.argv[2];
if (!password || password.length < 8) {
  console.error("用法: node scripts/hash-auth-password.mjs '<至少8位密码>'");
  process.exit(1);
}

const salt = randomBytes(16);
scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (error, derivedKey) => {
  if (error) {
    console.error(`生成密码散列失败: ${error.message}`);
    process.exit(1);
  }
  console.log(
    [
      "scrypt",
      "16384",
      "8",
      "1",
      salt.toString("base64url"),
      derivedKey.toString("base64url"),
    ].join(":")
  );
});
