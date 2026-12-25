/**
 * Money is handled as integer minor units (paise). Amounts cross the wire and reach the database as
 * fixed two-decimal strings. Floating point is never used for arithmetic.
 */
export type Minor = number;

export function toMinor(amount: string | number | { toString(): string }): Minor {
  const text = typeof amount === 'number' ? amount.toFixed(2) : amount.toString();
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!match) throw new Error(`Invalid money amount: ${text}`);
  const [, sign, whole, fraction = ''] = match;
  const digits = (fraction + '000').slice(0, 3);
  let minor = Number(whole) * 100 + Number(digits.slice(0, 2));
  if (Number(digits[2]) >= 5) minor += 1;
  if (!Number.isSafeInteger(minor)) throw new Error(`Money amount out of range: ${text}`);
  return sign ? -minor || 0 : minor;
}

export function fromMinor(minor: Minor): string {
  if (!Number.isSafeInteger(minor)) throw new Error(`Invalid minor amount: ${minor}`);
  const abs = Math.abs(minor);
  return `${minor < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** Percentage as basis points: "18.00" -> 1800. */
export const toBasisPoints = (rate: string | number | { toString(): string }): number => toMinor(rate);

const divRound = (numerator: bigint, denominator: bigint): number => {
  const negative = numerator < 0n;
  const abs = negative ? -numerator : numerator;
  const rounded = (abs * 2n + denominator) / (denominator * 2n);
  return Number(negative ? -rounded : rounded);
};

/** amount x rate%, rounded half up. */
export const percentOf = (minor: Minor, rate: string | number | { toString(): string }): Minor =>
  divRound(BigInt(minor) * BigInt(toBasisPoints(rate)), 10_000n);

/** Tax contained in a tax-inclusive amount. */
export function taxIncluded(minor: Minor, rate: string | number | { toString(): string }): Minor {
  const bps = BigInt(toBasisPoints(rate));
  return divRound(BigInt(minor) * bps, 10_000n + bps);
}

/** Split a total across weights without losing or creating a paisa (largest remainder). */
export function allocate(total: Minor, weights: number[]): Minor[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (BigInt(total) * BigInt(w)) / BigInt(sum));
  const result = raw.map(Number);
  let remainder = total - result.reduce((a, b) => a + b, 0);
  const order = weights
    .map((w, i) => ({ i, rem: (BigInt(total) * BigInt(w)) % BigInt(sum) }))
    .sort((a, b) => (a.rem === b.rem ? a.i - b.i : a.rem > b.rem ? -1 : 1));
  for (let k = 0; remainder > 0; k = (k + 1) % order.length, remainder--) result[order[k].i] += 1;
  return result;
}

export const formatInr = (amount: string | number | null | undefined): string =>
  amount === null || amount === undefined || amount === ''
    ? '-'
    : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(amount));
