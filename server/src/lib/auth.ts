import { createHmac, randomUUID, timingSafeEqual } from "crypto";

export interface AuthUser {
  userId: string;
  username: string;
}

interface JwtPayload extends AuthUser {
  iat: number;
  exp: number;
}

const TOKEN_TTL_SECONDS = 60 * 60 * 24; // 24 hours

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function fromBase64Url(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

/** Normalizes and validates display names (2–24 characters). */
export function sanitizeUsername(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const normalized = raw.trim().replace(/\s+/g, " ");
  if (normalized.length < 2 || normalized.length > 24) {
    return null;
  }
  return normalized;
}

/** Signs an HS256 JWT containing userId and username. */
export function signAuthToken(user: AuthUser, secret: string): string {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const header = toBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = toBase64Url(
    JSON.stringify({
      userId: user.userId,
      username: user.username,
      iat: nowSeconds,
      exp: nowSeconds + TOKEN_TTL_SECONDS,
    } satisfies JwtPayload)
  );

  const signingInput = `${header}.${payload}`;
  const signature = createHmac("sha256", secret)
    .update(signingInput)
    .digest("base64url");

  return `${signingInput}.${signature}`;
}

/** Verifies an HS256 JWT signature and expiration, returning the user or null. */
export function verifyAuthToken(
  token: unknown,
  secret: string
): AuthUser | null {
  if (typeof token !== "string") {
    return null;
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    return null;
  }

  const [headerPart, payloadPart, signaturePart] = parts;
  if (!headerPart || !payloadPart || !signaturePart) {
    return null;
  }

  const signingInput = `${headerPart}.${payloadPart}`;
  const expectedSig = createHmac("sha256", secret)
    .update(signingInput)
    .digest();

  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(signaturePart, "base64url");
  } catch {
    return null;
  }

  if (
    expectedSig.length !== actualSig.length ||
    !timingSafeEqual(expectedSig, actualSig)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(fromBase64Url(payloadPart)) as Partial<JwtPayload>;
    const nowSeconds = Math.floor(Date.now() / 1000);

    if (
      typeof parsed.userId !== "string" ||
      !parsed.userId ||
      typeof parsed.username !== "string" ||
      !parsed.username ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= nowSeconds
    ) {
      return null;
    }

    return {
      userId: parsed.userId,
      username: parsed.username,
    };
  } catch {
    return null;
  }
}

/** Creates a new user identity and signed session JWT. */
export function createSession(
  rawUsername: unknown,
  secret: string
): { token: string; user: AuthUser } | null {
  const username = sanitizeUsername(rawUsername);
  if (!username) {
    return null;
  }

  const user: AuthUser = {
    userId: randomUUID(),
    username,
  };

  return {
    token: signAuthToken(user, secret),
    user,
  };
}
