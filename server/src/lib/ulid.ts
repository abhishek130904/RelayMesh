import { randomBytes } from "crypto";

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

let lastTime = 0;
const lastRandom = new Uint8Array(10);

function encodeTime(now: number): string {
  let remaining = now;
  let out = "";
  for (let i = 0; i < 10; i++) {
    out = CROCKFORD[remaining % 32]! + out;
    remaining = Math.floor(remaining / 32);
  }
  return out;
}

function encodeRandom(bytes: Uint8Array): string {
  // Encode 80 bits (10 bytes) as 16 base32 chars (5 bits each)
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += CROCKFORD[(buffer >>> bits) & 31]!;
    }
  }
  return out;
}

/** Generates a 26-character monotonic Crockford Base32 ULID (lexicographically time-ordered). */
export function generateUlid(now = Date.now()): string {
  if (now <= lastTime) {
    now = lastTime;
    // Increment 80-bit random portion monotonically within the same millisecond
    for (let i = lastRandom.length - 1; i >= 0; i--) {
      if (lastRandom[i]! < 255) {
        lastRandom[i]!++;
        break;
      }
      lastRandom[i] = 0;
    }
  } else {
    lastTime = now;
    const fresh = randomBytes(10);
    lastRandom.set(fresh);
  }

  return encodeTime(now) + encodeRandom(lastRandom);
}
