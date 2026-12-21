// Password hashing (7.1): scrypt from node:crypto, so there's no native module
// to build. The stored string carries its own parameters and salt:
//   scrypt$<N>$<r>$<p>$<salt base64>$<hash base64>
// so the cost can be raised later and old hashes still verify.
import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";

const scrypt = (password: string, salt: Buffer, keylen: number, options: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) =>
    scryptCb(password, salt, keylen, options, (err, key) => (err ? reject(err) : resolve(key))),
  );

// ~50 ms on a laptop: slow for someone guessing, fine for one sign-in.
const N = 2 ** 15;
const R = 8;
const P = 1;
const KEY_LENGTH = 64;
export const MIN_PASSWORD_LENGTH = 10;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password.normalize("NFKC"), salt, KEY_LENGTH, { N, r: R, p: P, maxmem: 128 * N * R * 2 });
  return ["scrypt", N, R, P, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [n, r, p] = parts.slice(1, 4).map(Number);
  const salt = Buffer.from(parts[4]!, "base64");
  const want = Buffer.from(parts[5]!, "base64");
  if (!n || !r || !p || want.length === 0) return false;
  const key = await scrypt(password.normalize("NFKC"), salt, want.length, { N: n, r, p, maxmem: 128 * n * r * 2 });
  return timingSafeEqual(key, want);
}

// The few checks that matter: length, and not an obvious choice.
export function passwordProblem(password: string, email = ""): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters`;
  if (password.length > 200) return "Use at most 200 characters";
  const lower = password.toLowerCase();
  if (email && lower.includes(email.toLowerCase().split("@")[0]!)) return "Don't use your email address in the password";
  if (/^(.)\1+$/.test(password) || ["password12", "1234567890", "qwertyuiop"].some((w) => lower.startsWith(w))) {
    return "That password is too easy to guess";
  }
  return null;
}
