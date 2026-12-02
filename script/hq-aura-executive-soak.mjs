/**
 * AT-30 72-hour soak harness.
 * DO NOT actually run for 72 hours in CI or on a developer machine.
 * Status: NOT RUN 72h / NOT PASSED.
 *
 * Optional short smoke (minutes) is explicitly not AT-30.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const AT_30_SOAK_HOURS = 72;
export const AT_30_STATUS = "NOT RUN 72h / NOT PASSED";

export function createSoakHarness(opts = {}) {
  const ticks = Number(opts.ticks || 0);
  const intervalMs = Number(opts.intervalMs || 15_000);
  return {
    hours: AT_30_SOAK_HOURS,
    plannedTicks: Math.ceil((AT_30_SOAK_HOURS * 3600_000) / intervalMs),
    requestedTicks: ticks,
    status: AT_30_STATUS,
    production: false,
    extraPaidInfra: false,
    note: "Harness only on temp IFCDC_DATA_DIR. Founder must authorize any long soak. Isolated tests ≠ production certification.",
  };
}

/**
 * Minutes-scale smoke on a temp DB. Label: not AT-30.
 */
export async function runIsolatedSoakSmoke(opts = {}) {
  const ticks = Math.min(20, Math.max(1, Number(opts.ticks || 3)));
  const intervalMs = Number(opts.intervalMs || 0);
  const dir = mkdtempSync(path.join(tmpdir(), "ifcdc-aura-soak-smoke-"));
  const started = Date.now();
  for (let i = 0; i < ticks; i++) {
    if (intervalMs > 0) await new Promise((r) => setTimeout(r, intervalMs));
  }
  return {
    label: "not AT-30",
    status: "smoke_only",
    ticks,
    elapsedMs: Date.now() - started,
    tempDir: dir,
    at30: AT_30_STATUS,
    production: false,
  };
}

if (import.meta.url === `file://${process.argv[1]}` && process.argv.includes("--run-72h")) {
  console.error("Refusing to run a 72-hour soak. AT-30 is NOT RUN 72h / NOT PASSED.");
  process.exit(2);
}
