// UPI helpers. Self-contained so they can be unit tested directly.

/** A UPI ID (VPA) looks like name@bank. Conservative check; the bank handle is letters only. */
export const UPI_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,48}@[a-zA-Z][a-zA-Z0-9]{1,30}$/;

export const validUpiId = (s: string): boolean => UPI_ID_RE.test(s);

/** Standard UPI deep link. Opens a UPI app on a phone; payments go straight to the artisan, not through this platform. */
export function upiLink(input: { upiId: string; name: string; amount: number; note: string }): string {
  const e = encodeURIComponent;
  return `upi://pay?pa=${e(input.upiId)}&pn=${e(input.name.slice(0, 60))}&am=${e(String(Math.round(input.amount)))}&cu=INR&tn=${e(input.note.slice(0, 50))}`;
}
