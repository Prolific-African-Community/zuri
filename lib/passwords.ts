import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import * as crypto from "node:crypto";

type Argon2 = (kind: "argon2id", params: {
  message: string; nonce: Buffer; memory: number; passes: number; parallelism: number; tagLength: number;
}, callback: (error: Error | null, key: Buffer) => void) => void;

const argon2 = (crypto as typeof crypto & { argon2?: Argon2 }).argon2;
const preferred = argon2 ? "argon2id" : "scrypt";
export const validPassword = (value: string) => value.length >= 15 && value.length <= 256;

function derive(kind: string, value: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    const done = (error: Error | null, key: Buffer) => error ? reject(error) : resolve(key);
    if (kind === "argon2id" && argon2) {
      argon2("argon2id", { message: value, nonce: salt, memory: 19456, passes: 2, parallelism: 1, tagLength: 32 }, done);
    } else if (kind === "scrypt") {
      scrypt(value, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, done);
    } else {
      reject(new Error("Unsupported password hash."));
    }
  });
}

export async function hashPassword(value: string) {
  if (!validPassword(value)) throw new Error("Invalid password length.");
  const salt = randomBytes(16);
  const key = await derive(preferred, value, salt);
  return [preferred, salt.toString("hex"), key.toString("hex")].join("$");
}

export async function verifyPassword(value: string, stored: string | null) {
  if (value.length > 256) return false;
  const parsed = /^(argon2id|scrypt)\$([a-f0-9]{32})\$([a-f0-9]{64})$/.exec(stored ?? "");
  const salt = parsed ? Buffer.from(parsed[2], "hex") : Buffer.alloc(16);
  const key = await derive(parsed?.[1] ?? preferred, value, salt);
  return Boolean(parsed && timingSafeEqual(key, Buffer.from(parsed[3], "hex")));
}
