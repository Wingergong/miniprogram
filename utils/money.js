// utils/money.js
// All money is stored/computed as an integer number of cents. JS floats
// cannot represent yuan decimals exactly (0.1 + 0.2 !== 0.3), which used to
// surface as budgets like "剩余 ¥-0.8999999999999773". Converting to/from
// cents only happens at the two edges: parsing user keyboard input, and
// formatting a value for display.

// Parses a yuan string (e.g. "500.9", "500", "") into integer cents.
// String-based (not `Math.round(parseFloat(v) * 100)`) so this never routes
// through float multiplication. Returns NaN for invalid/empty input, mirroring
// what parseFloat('') / parseFloat('abc') would have signaled before.
function yuanToCents(value) {
  const str = `${value === undefined || value === null ? '' : value}`.trim();
  if (!str) return NaN;
  if (!/^-?\d+(\.\d{1,2})?$/.test(str)) return NaN;

  const negative = str[0] === '-';
  const unsigned = negative ? str.slice(1) : str;
  const [wholePart, fractionPart = ''] = unsigned.split('.');
  const cents = Number(wholePart) * 100 + Number(fractionPart.padEnd(2, '0'));
  return negative ? -cents : cents;
}

// Formats integer cents as a yuan string with exactly 2 decimals, e.g.
// 50090 -> "500.90", -90 -> "-0.90". Integer division/modulo only: exact.
function centsToYuanLabel(cents) {
  const value = Number.isFinite(cents) ? Math.round(cents) : 0;
  const negative = value < 0;
  const abs = Math.abs(value);
  const whole = Math.floor(abs / 100);
  const frac = `${abs % 100}`.padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

// Formats integer cents as a whole-yuan string, rounded to the nearest yuan
// (used where the UI intentionally drops decimals, e.g. stats totals/bars).
function centsToWholeYuanLabel(cents) {
  const value = Number.isFinite(cents) ? cents : 0;
  return `${Math.round(value / 100)}`;
}

module.exports = {
  yuanToCents,
  centsToYuanLabel,
  centsToWholeYuanLabel,
};
