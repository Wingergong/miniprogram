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
const year = String(new Date().getFullYear());
const oldYear = String(Number(year) - 1);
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

test('native template wires the annual tab, year picker and breakdown to the page', () => {
  const template = fs.readFileSync(path.join(__dirname, '../pages/index/index.wxml'), 'utf8');
  assert.match(template, /data-tab="annual"\s+bindtap="switchTab"/);
  assert.match(template, /range="\{\{annualYears\}\}"[^>]+bindchange="onAnnualYearChange"/);
  assert.match(template, /wx:for="\{\{annualSummary\.months\}\}"/);
  assert.match(template, /wx:for="\{\{annualSummary\.categories\}\}"/);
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
