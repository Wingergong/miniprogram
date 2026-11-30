const assert = require('node:assert/strict');
const test = require('node:test');
const { getAnnualYears, buildAnnualStats } = require('../utils/annual-stats');

const asOf = '2026-03';
const row = (month, category, amountCents) => ({ month, category, amountCents });

test('year picker includes the current year and recorded years, newest first', () => {
  const rows = [row('2024-12', '旅行', 10), row('2025-01', '午餐', 20),
    row('2025-08', '早餐', 30), row('2025-13', '午餐', 50), row('2023-02', '早餐', null),
    row('2027-01', '旅行', 100)];
  assert.deepEqual(getAnnualYears(rows, asOf), ['2026', '2025', '2024']);
});

test('annual totals equal both the monthly and category sums in exact cents', () => {
  const summary = buildAnnualStats([
    row('2026-03', '旅行', 10005), row('2026-01', '午餐', 1000),
    row('2026-01', '午餐', 2000), row('2026-03', '生日礼物', 89),
    row('2026-04', '旅行', 99999), row('2025-12', '旅行', 399),
  ], '2026', asOf);
  assert.equal(summary.year, '2026');
  assert.equal(summary.totalCents, 13094);
  assert.equal(summary.totalLabel, '130.94');
  assert.equal(summary.recordedMonths, 2);
  assert.deepEqual(summary.categories.map((x) => [x.category, x.amountCents, x.shareLabel]), [
    ['旅行', 10005, '76.4%'], ['午餐', 3000, '22.9%'], ['其他', 89, '0.7%'],
  ]);
  assert.equal(summary.months.reduce((sum, x) => sum + (x.amountCents || 0), 0), summary.totalCents);
  assert.equal(summary.categories.reduce((sum, x) => sum + x.amountCents, 0), summary.totalCents);
});

test('future months, missing months and explicitly recorded zero are distinct', () => {
  const summary = buildAnnualStats([row('2026-01', '午餐', 0)], '2026', asOf);
  assert.equal(summary.months.length, 12);
  assert.deepEqual(summary.months.slice(0, 4).map((x) => [x.status, x.amountLabel]), [
    ['recorded', '¥0.00'], ['missing', '未记账'], ['missing', '未记账'], ['future', '未到'],
  ]);
  assert.equal(summary.recordedMonths, 1);
  assert.equal(summary.categories[0].shareLabel, '0.0%');
  assert.equal(buildAnnualStats([], '2025', asOf).months[11].status, 'missing');
});

test('integer-string cents aggregate exactly without accepting invalid values', () => {
  const rows = [row('2025-03', '午餐', '1099'), row('2025-03', '超市', '19.9'),
    row('2025-04', '旅行', ''), row('2024-01', '早餐', -1), null];
  assert.deepEqual(getAnnualYears(rows, asOf), ['2026', '2025']);
  const summary = buildAnnualStats(rows, '2025', asOf);
  assert.equal(summary.recordedMonths, 1);
  assert.equal(summary.totalLabel, '10.99');
});
