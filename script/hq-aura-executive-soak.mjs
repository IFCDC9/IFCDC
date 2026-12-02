/**
 * AT-30 72-hour soak harness.
 * DO NOT actually run for 72 hours in CI or on a developer machine.
 * Status: NOT PASSED / not run.
 */
export const AT_30_SOAK_HOURS = 72;
export const AT_30_STATUS = "NOT PASSED / not run";

export function createSoakHarness(opts = {}) {
  const ticks = Number(opts.ticks || 0);
  const intervalMs = Number(opts.intervalMs || 15_000);
  return {
    hours: AT_30_SOAK_HOURS,
    plannedTicks: Math.ceil((AT_30_SOAK_HOURS * 3600_000) / intervalMs),
    requestedTicks: ticks,
    status: AT_30_STATUS,
    note: "Harness only. Founder must authorize any long soak on an isolated database.",
  };
}

if (import.meta.url === `file://${process.argv[1]}` && process.argv.includes("--run-72h")) {
  console.error("Refusing to run a 72-hour soak. AT-30 is NOT PASSED / not run.");
  process.exit(2);
}
