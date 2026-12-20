import { createHmac, timingSafeEqual } from "crypto";
import { TOKEN_CONFIG } from "../config/env.js";

export interface AuthUser {
  userId: string;
  username: string;
}

interface JwtPayload extends AuthUser {
  iat: number;
  exp: number;
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function fromBase64Url(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

export function extractBearerToken(
  authorizationHeader: unknown
): string | undefined {
  if (
    typeof authorizationHeader === "string" &&
    authorizationHeader.startsWith("Bearer ")
  ) {
    return authorizationHeader.slice(7).trim() || undefined;
  }
  return undefined;
}

export function signAuthToken(
  user: AuthUser,
  secret: string,
  ttlSeconds = TOKEN_CONFIG.ACCESS_TTL_SECONDS
): string {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const header = toBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = toBase64Url(
    JSON.stringify({
      userId: user.userId,
      username: user.username,
      iat: nowSeconds,
      exp: nowSeconds + ttlSeconds,
    } satisfies JwtPayload)
  );

  const signingInput = `${header}.${payload}`;
  const signature = createHmac("sha256", secret)
    .update(signingInput)
    .digest("base64url");

  return `${signingInput}.${signature}`;
}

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
