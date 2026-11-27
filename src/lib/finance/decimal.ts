import DecimalJs from "decimal.js";

/** Isolated Decimal constructor so global configuration never leaks to other code. */
export const D = DecimalJs.clone({ precision: 40, rounding: DecimalJs.ROUND_HALF_EVEN });
export type Dec = InstanceType<typeof D>;

export const ZERO = new D(0);
export const ONE = new D(1);

/** Strict decimal string: optional sign, digits, optional fraction. No exponent, no thousands separators. */
export const DECIMAL_RE = /^-?\d+(\.\d+)?$/;

export function dec(value: string | number | Dec): Dec {
  if (typeof value === "string" && !DECIMAL_RE.test(value.trim())) {
    throw new Error(`Invalid decimal value: ${JSON.stringify(value)}`);
  }
  return new D(typeof value === "string" ? value.trim() : value);
}

/** Canonical storage string (no exponent, trailing zeros removed). */
export function decStr(value: Dec): string {
  return value.toFixed();
}
