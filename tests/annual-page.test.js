const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const store = require('../utils/store');

let definition;
globalThis.getApp = () => ({ globalData: {} });
globalThis.Page = (page) => { definition = page; };
require('../pages/index/index');
delete globalThis.getApp;
delete globalThis.Page;

function makePage() {
  return {
    ...definition,
    data: structuredClone(definition.data),
    setData(patch, callback) {
      Object.assign(this.data, patch);
      if (callback) callback();
    },
  };
}

const entry = (month, amountCents) => ({ month, category: '午餐', amountCents });
const tab = (name) => ({ currentTarget: { dataset: { tab: name } } });
const year = '2026';
const oldYear = '2025';
let now;
test.beforeEach((t) => {
  const RealDate = globalThis.Date;
  now = new RealDate(2026, 2, 18, 12).getTime();
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  t.after(() => { globalThis.Date = RealDate; });
});
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};

test('annual tab uses monthly data, and changing year does not fetch again', async (t) => {
  const getMonthData = t.mock.method(store, 'getMonthData', async () => [entry(`${year}-01`, 1099), entry(`${oldYear}-12`, 2045)]);
  const page = makePage();
  await page.switchTab(tab('annual'));
  assert.equal(page.data.currentTab, 'annual');
  assert.equal(page.data.annualStatus, 'ready');
  assert.deepEqual(page.data.annualYears, [year, oldYear]);
  assert.equal(page.data.annualSummary.totalLabel, '10.99');
  assert.deepEqual(getMonthData.mock.calls.map((call) => call.arguments), [['']]);
  page.onAnnualYearChange({ detail: { value: '1' } });
  assert.equal(page.data.annualSummary.year, oldYear);
  assert.equal(page.data.annualSummary.totalLabel, '20.45');
  assert.equal(getMonthData.mock.callCount(), 1);
  await page.loadMonthData();
  assert.equal(page.data.annualSummary.year, oldYear);
});

test('a stale response cannot replace the newly selected ledger’s figures', async (t) => {
  const personal = deferred();
  const family = deferred();
  let activeRequest = personal;
  t.mock.method(store, 'getMonthData', () => activeRequest.promise);
  const page = makePage();
  const first = page.switchTab(tab('annual'));
  assert.equal(page.data.annualStatus, 'loading');
  page.data.mode = 'family';
  activeRequest = family;
  const second = page.loadMonthData();
  family.resolve([entry(`${year}-01`, 500)]);
  await second;
  personal.resolve([entry(`${year}-01`, 900)]);
  await first;
  assert.equal(page.data.annualStatus, 'ready');
  assert.equal(page.data.annualSummary.totalLabel, '5.00');
});

test('annual load failure is recoverable and is not shown as an empty successful result', async (t) => {
  let fail = true;
  t.mock.method(store, 'getMonthData', async () => {
    if (fail) throw new Error('test network failure');
    return [];
  });
  const page = makePage();
  await page.switchTab(tab('annual'));
  assert.equal(page.data.annualStatus, 'error');
  fail = false;
  await page.loadMonthData();
  assert.equal(page.data.annualStatus, 'ready');
  assert.equal(page.data.annualSummary.recordedMonths, 0);
});

test('annual cache hit avoids refetch and monthly statistics still includes this month', async (t) => {
  const getMonthData = t.mock.method(store, 'getMonthData', async () => [entry('2026-02', 600), entry('2026-03', 800)]);
  const page = makePage();
  await page.switchTab(tab('annual'));
  assert.equal(page.data.annualSummary.totalCents, 600);
  await page.switchTab(tab('records'));
  await page.switchTab(tab('annual'));
  assert.equal(getMonthData.mock.callCount(), 1);
  await page.switchTab(tab('stats'));
  assert.equal(getMonthData.mock.callCount(), 2);
  assert.equal(page.data.months[page.data.monthIndex], '2026-03');
  assert.equal(page.data.statsTotalLabel, '8');
});

test('reentering annual refreshes an expired cache and rolls the cutoff forward in a new month', async (t) => {
  const getMonthData = t.mock.method(store, 'getMonthData', async () => [entry('2026-02', 600), entry('2026-03', 800)]);
  const page = makePage();
  await page.switchTab(tab('annual'));
  now += 5 * 60 * 1000;
  await page.onShow();
  assert.equal(getMonthData.mock.callCount(), 2);
  now = new Date(2026, 2, 31, 23, 59).getTime();
  await page.onShow();
  now += 60 * 1000;
  await page.onShow();
  assert.equal(getMonthData.mock.callCount(), 4);
  assert.equal(page.data.annualSummary.throughMonth, '2026-03');
  assert.equal(page.data.annualSummary.totalCents, 1400);
});

test('annual cache cannot be used for a different family even if the mode stays the same', async (t) => {
  let total = 0;
  const getMonthData = t.mock.method(store, 'getMonthData', async () => [entry('2026-02', total += 100)]);
  const page = makePage();
  page.setData({ mode: 'family', familyCode: 'family-a' });
  await page.switchTab(tab('annual'));
  page.setData({ familyCode: 'family-b' });
  await page.switchTab(tab('annual'));
  assert.equal(getMonthData.mock.callCount(), 2);
  assert.equal(page.data.annualSummary.totalCents, 200);
});

test('saving or deleting a closed-month expense invalidates the annual cache, but a current-month save does not', async (t) => {
  const getMonthData = t.mock.method(store, 'getMonthData', async () => [entry('2026-02', 600)]);
  t.mock.method(store, 'addExpense', async () => {});
  t.mock.method(store, 'deleteExpense', async () => {});
  const page = makePage();
  t.mock.method(page, 'loadExpenses', () => {});
  await page.switchTab(tab('annual'));
  await page.switchTab(tab('records'));
  page.setData({ date: '2026-03-08', amount: '10' });
  await page.onSubmit();
  await page.switchTab(tab('annual'));
  assert.equal(getMonthData.mock.callCount(), 1);
  await page.switchTab(tab('records'));
  page.setData({ date: '2026-02-08', amount: '10' });
  await page.onSubmit();
  await page.switchTab(tab('annual'));
  assert.equal(getMonthData.mock.callCount(), 2);
  await page.switchTab(tab('records'));
  let deletion;
  globalThis.wx = { showModal: (opts) => { deletion = opts.success({ confirm: true }); } };
  t.after(() => { delete globalThis.wx; });
  page.onDelete({ currentTarget: { dataset: { id: 'item-1', date: '2026-02-08' } } });
  await deletion;
  await page.switchTab(tab('annual'));
  assert.equal(getMonthData.mock.callCount(), 3);
});

test('native template wires the annual tab, year picker and breakdown to the page', () => {
  const template = fs.readFileSync(path.join(__dirname, '../pages/index/index.wxml'), 'utf8');
  assert.match(template, /data-tab="annual"\s+bindtap="switchTab"/);
  assert.match(template, /range="\{\{annualYears\}\}"[^>]+bindchange="onAnnualYearChange"/);
  assert.match(template, /wx:for="\{\{annualSummary\.months\}\}"/);
  assert.match(template, /wx:for="\{\{annualSummary\.categories\}\}"/);
  assert.match(template, /截至 \{\{annualSummary\.throughMonth\}\} 月底/);
  assert.match(template, /本年还没有完整月份/);
  assert.doesNotMatch(template, /point\.isPartial|月份未到/);
});

test('tapping a chart month reveals its amount and changing year clears the selection', async (t) => {
  t.mock.method(store, 'getMonthData', async () => [entry(`${year}-01`, 1099), entry(`${oldYear}-12`, 2045)]);
  const page = makePage();
  await page.switchTab(tab('annual'));
  const clickMonth = (month) => page.onAnnualTrendMonthTap({ currentTarget: { dataset: { category: '午餐', month } } });
  clickMonth(`${year}-01`);
  assert.equal(page.data.annualTrendSelection.category, '午餐');
  assert.equal(page.data.annualTrendSelection.detail, page.data.annualSummary.categories[0].trend[0].detail);
  page.onAnnualYearChange({ detail: { value: '1' } });
  assert.equal(page.data.annualTrendSelection, null);
  clickMonth(`${year}-01`);
  assert.equal(page.data.annualTrendSelection, null);
  clickMonth(`${oldYear}-12`);
  assert.equal(page.data.annualTrendSelection.detail, '12月 ¥20.45');
  await page.loadMonthData();
  assert.equal(page.data.annualTrendSelection, null);
});

test('category chart renders monthly bars with tap and accessibility labels', () => {
  const template = fs.readFileSync(path.join(__dirname, '../pages/index/index.wxml'), 'utf8');
  assert.match(template, /wx:for="\{\{item\.trend\}\}"/);
  assert.match(template, /bindtap="onAnnualTrendMonthTap"/);
  assert.match(template, /aria-role="button" aria-label="\{\{point\.accessibilityLabel\}\}"/);

  assert.match(template, /annualTrendSelection\.detail/);
});
