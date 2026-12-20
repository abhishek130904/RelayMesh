import { performance } from "perf_hooks";

const BASE_URL = process.env.LOADTEST_URL || "http://127.0.0.1";

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.ceil((p / 100) * sorted.length) - 1
  );
  return sorted[idx];
}

async function runPool(totalRequests, concurrency, fn) {
  const latencies = [];
  let ok = 0;
  let failed = 0;
  let nextIdx = 0;
  const startAll = performance.now();

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= totalRequests) break;
      const t0 = performance.now();
      try {
        const success = await fn(idx);
        latencies.push(performance.now() - t0);
        if (success) ok++;
        else failed++;
      } catch {
        latencies.push(performance.now() - t0);
        failed++;
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const totalMs = performance.now() - startAll;
  const sorted = [...latencies].sort((a, b) => a - b);

  return {
    totalRequests,
    concurrency,
    ok,
    failed,
    totalMs: Number(totalMs.toFixed(1)),
    qps: Number(((totalRequests / totalMs) * 1000).toFixed(1)),
    p50Ms: Number(percentile(sorted, 50).toFixed(2)),
    p95Ms: Number(percentile(sorted, 95).toFixed(2)),
    p99Ms: Number(percentile(sorted, 99).toFixed(2)),
  };
}

async function main() {
  console.log(`Target: ${BASE_URL}`);

  const healthStats = await runPool(200, 25, async () => {
    const res = await fetch(`${BASE_URL}/healthcheck`);
    await res.arrayBuffer();
    return res.status === 200;
  });
  console.log("Healthcheck Benchmark:", JSON.stringify(healthStats));

  const authRes = await fetch(`${BASE_URL}/auth/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "LoadTester" }),
  });

  if (!authRes.ok) {
    console.log("Auth skipped (status " + authRes.status + ")");
    return;
  }

  const { token } = await authRes.json();

  // Warm cache once before benchmarking reads
  await fetch(`${BASE_URL}/conversations/room/general/messages?limit=30`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  let cacheHits = 0;
  const historyStats = await runPool(150, 20, async () => {
    const res = await fetch(
      `${BASE_URL}/conversations/room/general/messages?limit=30`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) return false;
    const data = await res.json();
    if (data.source === "redis-cache") cacheHits++;
    return true;
  });

  console.log(
    "History Read Benchmark:",
    JSON.stringify({ ...historyStats, redisCacheHits: cacheHits })
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
