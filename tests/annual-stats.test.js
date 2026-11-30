const assert = require('node:assert/strict');
const test = require('node:test');
const { getAnnualYears, buildAnnualStats } = require('../utils/annual-stats');

const asOf = '2026-03';
const row = (month, category, amountCents) => ({ month, category, amountCents });

test('category trends end at last month and scale to the highest completed month', () => {
  const summary = buildAnnualStats([
    row('2026-01', '午餐', 1000), row('2026-01', '午餐', 500), row('2026-02', '午餐', 3000),
    row('2026-03', '旅行', 15000), row('2026-04', '午餐', 90000), row('2025-12', '午餐', 90000),
  ], '2026', asOf);
  const lunch = summary.categories.find((x) => x.category === '午餐');
  assert.equal(summary.throughMonth, '2026-02');
  assert.equal(summary.totalCents, 4500);
  assert.equal(summary.categories.length, 1);
  assert.equal(lunch.peakLabel, '30.00');
  assert.deepEqual(lunch.trend.slice(0, 4).map(({ status, amountCents, height }) => [status, amountCents, height]), [
    ['recorded', 1500, 50], ['recorded', 3000, 100],
  ]);
  assert.equal(lunch.trend[0].accessibilityLabel, '午餐，1月 ¥15.00');
  assert.equal(lunch.trend.reduce((sum, item) => sum + (item.amountCents ?? 0), 0), lunch.amountCents);
});

test('trend keeps missing ledger months distinct from explicit zero and groups legacy labels', () => {
  const summary = buildAnnualStats([
    row('2026-01', '午餐', 0), row('2026-01', '生日礼物', 123), row('2026-01', '其他', 200),
  ], '2026', asOf);
  const other = summary.categories.find((x) => x.category === '其他');
  const lunch = summary.categories.find((x) => x.category === '午餐');
  assert.equal(other.trend[0].amountLabel, '¥3.23');
  assert.deepEqual(lunch.trend.slice(0, 2).map((x) => [x.status, x.amountLabel]), [
    ['recorded', '¥0.00'], ['missing', '账本无记录'],
  ]);
  assert.equal(lunch.trend[0].height, 0);
  assert.equal(lunch.peakLabel, '0.00');
});

test('year picker includes the current year and recorded years, newest first', () => {
  const rows = [row('2024-12', '旅行', 10), row('2025-01', '午餐', 20),
    row('2025-08', '早餐', 30), row('2025-13', '午餐', 50), row('2023-02', '早餐', null),
    row('2027-01', '旅行', 100)];
  assert.deepEqual(getAnnualYears(rows, asOf), ['2026', '2025', '2024']);
});

test('annual totals equal both the monthly and category sums in exact cents', () => {
  const summary = buildAnnualStats([
    row('2026-02', '旅行', 10005), row('2026-01', '午餐', 1000),
    row('2026-01', '午餐', 2000), row('2026-02', '生日礼物', 89),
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

test('closed months still distinguish missing records and explicit zero', () => {
  const summary = buildAnnualStats([row('2026-01', '午餐', 0)], '2026', asOf);
  assert.equal(summary.months.length, 2);
  assert.deepEqual(summary.months.map((x) => [x.status, x.amountLabel]), [
    ['recorded', '¥0.00'], ['missing', '未记账'],
  ]);
  assert.equal(summary.recordedMonths, 1);
  assert.equal(summary.categories[0].shareLabel, '0.0%');
  assert.equal(buildAnnualStats([], '2025', asOf).months[11].status, 'missing');
});

test('January excludes the current year from totals and still includes last December', () => {
  const rows = [row('2026-01', '午餐', 2000), row('2025-12', '旅行', 5000)];
  assert.deepEqual(getAnnualYears(rows, '2026-01'), ['2026', '2025']);
  const current = buildAnnualStats(rows, '2026', '2026-01');
  assert.equal(current.throughMonth, '2025-12');
  assert.deepEqual(current.months, []);
  assert.deepEqual(current.categories, []);
  const previous = buildAnnualStats(rows, '2025', '2026-01');
  assert.equal(previous.throughMonth, '2025-12');
  assert.equal(previous.months.length, 12);
  assert.equal(previous.categories[0].trend[11].amountCents, 5000);
});

test('integer-string cents aggregate exactly without accepting invalid values', () => {
  const rows = [row('2025-03', '午餐', '1099'), row('2025-03', '超市', '19.9'),
    row('2025-04', '旅行', ''), row('2024-01', '早餐', -1), null];
  assert.deepEqual(getAnnualYears(rows, asOf), ['2026', '2025']);
  const summary = buildAnnualStats(rows, '2025', asOf);
  assert.equal(summary.recordedMonths, 1);
  assert.equal(summary.totalLabel, '10.99');
});
