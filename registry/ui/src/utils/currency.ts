/**
 * Currencies whose smallest unit is the whole currency unit. ISK and UGX are
 * absent on purpose: Stripe still takes them as two-decimal amounts.
 */
const ZERO_DECIMAL_CURRENCIES = new Set([
  "BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA",
  "PYG", "RWF", "VND", "VUV", "XAF", "XOF", "XPF",
]);

/** Currencies whose smallest unit is one thousandth of the currency unit. */
const THREE_DECIMAL_CURRENCIES = new Set(["BHD", "JOD", "KWD", "OMR", "TND"]);

/**
 * How many decimals separate a currency's smallest unit from its main unit
 * (2 for USD, 0 for JPY, 3 for KWD). Mirrors `@thebookingkit/core`.
 */
export function currencyDecimals(currency: string): number {
  const code = currency.toUpperCase();
  if (ZERO_DECIMAL_CURRENCIES.has(code)) return 0;
  return THREE_DECIMAL_CURRENCIES.has(code) ? 3 : 2;
}

/**
 * Format an amount in the currency's smallest unit (cents for USD, whole yen
 * for JPY) as a display string such as "$25.00".
 */
export function formatAmount(amountCents: number, currency: string): string {
  const code = currency.toUpperCase();
  const decimals = currencyDecimals(code);
  const amount = amountCents / 10 ** decimals;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code,
    }).format(amount);
  } catch {
    return `${code} ${amount.toFixed(decimals)}`;
  }
}
