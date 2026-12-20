import { randomBytes, scrypt, timingSafeEqual } from "crypto";

// Parameters follow the OWASP Password Storage Cheat Sheet scrypt table:
// N=2^15 (32768), r=8, p=2 (~32 MiB working memory, safe on 512 MiB containers).
// Stored format: scrypt$<N>$<r>$<p>$<saltBase64url>$<hashBase64url>
const DEFAULT_N = 32_768;
const DEFAULT_R = 8;
const DEFAULT_P = 2;
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
const MAX_MEM = 64 * 1024 * 1024;

function deriveKey(
  password: string,
  salt: Buffer,
  N: number,
  r: number,
  p: number,
  keyLen: number
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      keyLen,
      { N, r, p, maxmem: MAX_MEM },
      (err, derived) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(derived);
      }
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const derived = await deriveKey(
    password,
    salt,
    DEFAULT_N,
    DEFAULT_R,
    DEFAULT_P,
    KEY_LENGTH
  );
  return `scrypt$${DEFAULT_N}$${DEFAULT_R}$${DEFAULT_P}$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string | null | undefined
): Promise<boolean> {
  if (!storedHash) {
    return false;
  }

  const parts = storedHash.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") {
    return false;
  }

  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const saltB64 = parts[4];
  const hashB64 = parts[5];

  if (
    !Number.isInteger(N) ||
    !Number.isInteger(r) ||
    !Number.isInteger(p) ||
    !saltB64 ||
    !hashB64
  ) {
    return false;
  }

  try {
    const salt = Buffer.from(saltB64, "base64url");
    const expected = Buffer.from(hashB64, "base64url");
    const actual = await deriveKey(password, salt, N, r, p, expected.length);

    if (expected.length !== actual.length) {
      return false;
    }
    return timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

let dummyHashPromise: Promise<string> | null = null;

// Runs a real scrypt verification against a dummy hash so unknown usernames take comparable time.
export async function verifyDummyPassword(password: string): Promise<void> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword(randomBytes(32).toString("hex"));
  }
  const dummy = await dummyHashPromise;
  await verifyPassword(password, dummy);
}
