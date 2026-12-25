export interface ParameterLimit { code: string; mandatory: boolean; minValue?: number | string | null; maxValue?: number | string | null }
export interface Measurement { code: string; value: number }
export const withinLimits = (p: ParameterLimit, value: number): boolean =>
  (p.minValue === null || p.minValue === undefined || value >= Number(p.minValue)) && (p.maxValue === null || p.maxValue === undefined || value <= Number(p.maxValue));

/** A batch passes only when every mandatory parameter was measured and every measurement is inside its limits. */
export function evaluateInspection(parameters: ParameterLimit[], measurements: Measurement[]): { passed: boolean; failures: string[]; missing: string[] } {
  const byCode = new Map(measurements.map((m) => [m.code, m.value]));
  const missing = parameters.filter((p) => p.mandatory && !byCode.has(p.code)).map((p) => p.code);
  const failures = parameters.filter((p) => byCode.has(p.code) && !withinLimits(p, byCode.get(p.code)!)).map((p) => p.code);
  return { passed: missing.length === 0 && failures.length === 0, failures, missing };
}
