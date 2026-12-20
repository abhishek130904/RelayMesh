import { createHash, createHmac } from "crypto";

function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
}

function encodeRfc3986Path(path: string): string {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function getSigningKey(
  secretKey: string,
  dateStamp: string,
  region: string,
  service: string
): Buffer {
  const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  return hmacSha256(kService, "aws4_request");
}

export interface S3Config {
  endpoint: string;
  internalEndpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl: string;
  autoCreateBucket: boolean;
}

/** Generates an AWS Signature V4 presigned PUT URL compatible with S3, Cloudflare R2, and MinIO. */
export function createPresignedPutUrl(
  s3: S3Config,
  key: string,
  expiresSeconds = 300
): string {
  const url = new URL(s3.endpoint);
  const basePath = url.pathname.replace(/\/+$/, "");
  const canonicalUri = encodeRfc3986Path(`${basePath}/${s3.bucket}/${key}`);

  const now = new Date();
  const { amzDate, dateStamp } = formatAmzDate(now);
  const credentialScope = `${dateStamp}/${s3.region}/s3/aws4_request`;

  const queryParams: [string, string][] = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${s3.accessKeyId}/${credentialScope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(expiresSeconds)],
    ["X-Amz-SignedHeaders", "host"],
  ];
  queryParams.sort(([a], [b]) => a.localeCompare(b));

  const canonicalQuery = queryParams
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");

  const canonicalHeaders = `host:${url.host}\n`;
  const canonicalRequest = [
    "PUT",
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const signingKey = getSigningKey(
    s3.secretAccessKey,
    dateStamp,
    s3.region,
    "s3"
  );
  const signature = hmacSha256(signingKey, stringToSign).toString("hex");

  return `${url.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

async function signedS3Request(
  s3: S3Config,
  method: "HEAD" | "PUT",
  path: string,
  query = "",
  body?: string
): Promise<Response> {
  const url = new URL(s3.internalEndpoint);
  const canonicalUri = encodeRfc3986Path(path);
  const payloadHash = sha256Hex(body ?? "");
  const { amzDate, dateStamp } = formatAmzDate(new Date());
  const credentialScope = `${dateStamp}/${s3.region}/s3/aws4_request`;

  const canonicalHeaders =
    `host:${url.host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";

  const canonicalRequest = [
    method,
    canonicalUri,
    query,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const signingKey = getSigningKey(
    s3.secretAccessKey,
    dateStamp,
    s3.region,
    "s3"
  );
  const signature = hmacSha256(signingKey, stringToSign).toString("hex");

  const authorization = `AWS4-HMAC-SHA256 Credential=${s3.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const targetUrl = `${url.origin}${canonicalUri}${query ? `?${query}` : ""}`;
  return fetch(targetUrl, {
    method,
    headers: {
      "x-amz-date": amzDate,
      "x-amz-content-sha256": payloadHash,
      Authorization: authorization,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body } : {}),
  });
}

/** Ensures the local MinIO/S3 bucket exists with public-read access for chat media. */
export async function ensureS3Bucket(s3: S3Config): Promise<void> {
  if (!s3.autoCreateBucket) {
    return;
  }

  let lastError: unknown;
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const headRes = await signedS3Request(s3, "HEAD", `/${s3.bucket}`);
      if (headRes.status === 404) {
        const createRes = await signedS3Request(s3, "PUT", `/${s3.bucket}`);
        if (!createRes.ok && createRes.status !== 409) {
          throw new Error(
            `Failed to create bucket ${s3.bucket}: ${createRes.status}`
          );
        }
      }

      const publicReadPolicy = JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Principal: { AWS: ["*"] },
            Action: ["s3:GetObject"],
            Resource: [`arn:aws:s3:::${s3.bucket}/*`],
          },
        ],
      });

      const policyRes = await signedS3Request(
        s3,
        "PUT",
        `/${s3.bucket}`,
        "policy=",
        publicReadPolicy
      );
      if (!policyRes.ok) {
        console.warn(`Unable to set bucket policy (${policyRes.status})`);
      }
      return;
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  console.warn("Bucket init skipped after retries:", lastError);
}
