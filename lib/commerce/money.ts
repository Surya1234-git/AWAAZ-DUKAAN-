// All money is an integer number of paise. Never a float.
export type Paise = number;

export const rupeesToPaise = (rupees: number): Paise => Math.round(rupees * 100);

export function assertPaise(n: unknown, what = "amount"): asserts n is Paise {
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) throw new Error(`${what} must be a non-negative integer number of paise`);
}

/** Basis points: 100 bps = 1%. Rounds to the nearest paisa. */
export const bpsOf = (amount: Paise, bps: number): Paise => Math.round((amount * bps) / 10_000);

export function formatInr(paise: Paise): string {
  const rupees = paise / 100;
  return "₹" + rupees.toLocaleString("en-IN", { minimumFractionDigits: paise % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 });
}
