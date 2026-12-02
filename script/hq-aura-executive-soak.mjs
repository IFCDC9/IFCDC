/**
 * Compatibility wrapper. Prefer `tsx script/hq-aura-executive-soak.ts`.
 * AT-30 must not be simulated. Short smoke is not AT-30.
 */
export { AT_30_SOAK_HOURS, AT_30_STATUS, createSoakHarness, runIsolatedSoakSmoke } from "./hq-aura-executive-soak.ts";
