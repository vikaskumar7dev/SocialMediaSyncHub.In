// Runs once when the Next.js server starts. The scheduler uses Node APIs, so it is loaded only on the
// Node.js runtime (this file is also compiled for the Edge runtime).
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startScheduler, trustSystemCertificatesInDev } = await import("./instrumentation-node");
    trustSystemCertificatesInDev();
    startScheduler();
  }
}
