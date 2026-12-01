// Node.js-only part of instrumentation (imported from instrumentation.ts on the Node runtime).
// Runs once when the Next.js server starts. Starts a lightweight in-process scheduler that
// publishes due scheduled posts every minute (single-instance deployments).
// For multi-instance/serverless deployments set SCHEDULER_ENABLED=false and call /api/cron/publish instead.
export function startScheduler() {
  if (process.env.SCHEDULER_ENABLED === "false") return;

  const g = globalThis as unknown as { __smshScheduler?: NodeJS.Timeout };
  if (g.__smshScheduler) return;

  const appUrl = (process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, "");
  const target = new URL(`${appUrl}/api/cron/publish`);
  const isLoopback = ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname);
  const headers = { authorization: `Bearer ${process.env.CRON_SECRET ?? ""}` };

  /**
   * Calls the cron endpoint. Locally the dev server uses an mkcert certificate that Node doesn't
   * trust (Node has its own CA list), so for a loopback HTTPS URL — and only then — the certificate
   * check is skipped. Every other URL uses normal, verified fetch.
   */
  async function call(): Promise<{ processed?: number }> {
    if (target.protocol === "https:" && isLoopback) {
      const https = await import("node:https");
      return new Promise((resolve, reject) => {
        const req = https.request(target, { method: "GET", headers, rejectUnauthorized: false, timeout: 55_000 }, (res) => {
          let data = "";
          res.on("data", (c) => (data += c));
          res.on("end", () => {
            try {
              resolve(JSON.parse(data));
            } catch {
              resolve({});
            }
          });
        });
        req.on("timeout", () => req.destroy(new Error("timeout")));
        req.on("error", reject);
        req.end();
      });
    }
    const res = await fetch(target, { headers, cache: "no-store" });
    return (await res.json().catch(() => ({}))) as { processed?: number };
  }

  const tick = async () => {
    try {
      const body = await call();
      if (body.processed) console.log(`[scheduler] published ${body.processed} scheduled post(s)`);
    } catch {
      // Server not ready yet or temporarily unreachable; try again next tick.
    }
  };

  g.__smshScheduler = setInterval(tick, 60_000);
  console.log(`[scheduler] started (every 60s → ${target.href})`);
}
