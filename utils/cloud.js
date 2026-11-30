// utils/cloud.js
// Personal-mode datastore backed by Tencent CloudBase (WeChat 云开发).
// CloudBase auto-injects `_openid` on every record and (under default security
// rules) scopes reads/writes to the current user — so the "personal bucket"
// is the openid, with no explicit filtering needed here.
//
// Mirrors the shapes returned by utils/api.js so downstream code is identical:
//   expense   -> { id, date:'YYYY-MM-DD', amountCents, category }
//   monthdata -> { month:'YYYY-MM', category, amountCents }
// amountCents is an integer number of cents (500.90 yuan = 50090). Storing
// yuan as a float here previously caused the classic 0.1 + 0.2 drift once
// values were added/subtracted repeatedly across expenses and aggregates.

const { normalizeCategory } = require('./categories');

const EXPENSES = 'expenses';
const MONTHDATA = 'monthdata';

// WeChat CloudBase caps a client-side .get() at 20 docs per call, so any query
// that can exceed that (e.g. all-months stats) must be paged or it silently
// truncates. PAGE_SIZE must stay <= 20.
const PAGE_SIZE = 20;

function db() {
  return wx.cloud.database();
}

// Reads every matching doc by walking pages until a short page comes back.
function fetchAll(collectionName, where) {
  const col = db().collection(collectionName);
  const out = [];

  function page(skip) {
    return col.where(where || {}).skip(skip).limit(PAGE_SIZE).get()
      .then((res) => {
        const batch = res.data || [];
        out.push.apply(out, batch);
        if (batch.length < PAGE_SIZE) return out;
        return page(skip + PAGE_SIZE);
      });
  }

  return page(0);
}

function monthOf(dateStr) {
  return (dateStr || '').substring(0, 7);
}

// ---------- expenses ----------

function getExpenses(date) {
  const where = {};
  if (date) where.date = date;
  return fetchAll(EXPENSES, where)
    .then((rows) => rows.map((d) => ({
      id: d._id,
      date: d.date,
      amountCents: d.amountCents,
      category: d.category,
    })));
}

function addExpense(payload) {
  const { date, amountCents, category } = payload;
  // The row keeps the raw label (may be a custom 其他 detail); the aggregate
  // only ever sees one of the 9 canonical categories.
  return db().collection(EXPENSES).add({
    data: { date, amountCents, category, createdAt: Date.now() },
  }).then((res) => bumpMonth(monthOf(date), normalizeCategory(category), amountCents)
    .then(() => ({ id: res._id, date, amountCents, category })));
}

function deleteExpense(id) {
  const col = db().collection(EXPENSES);
  // Need the row first so we can decrement the month aggregate.
  return col.doc(id).get()
    .then((res) => {
      const d = res.data;
      // Normalize here too: incrementing under 其他 but decrementing under the
      // raw label would permanently corrupt the aggregate.
      return col.doc(id).remove()
        .then(() => bumpMonth(
          monthOf(d.date), normalizeCategory(d.category), -Math.abs(d.amountCents),
        ));
    })
    .then(() => ({ message: 'deleted' }));
}

// ---------- monthdata aggregate ----------
// Mirrors FastAPI's update_monthstatic / del_monthstatic behaviour.

function bumpMonth(month, category, deltaCents) {
  if (!month || !category) return Promise.resolve();
  const col = db().collection(MONTHDATA);
  return col.where({ month, category }).get().then((res) => {
    const row = (res.data || [])[0];
    if (!row) {
      if (deltaCents <= 0) return Promise.resolve();
      return col.add({ data: { month, category, amountCents: deltaCents } });
    }
    // Integer cents: exact, no float-drift epsilon needed.
    const next = (Number(row.amountCents) || 0) + deltaCents;
    if (next <= 0) {
      return col.doc(row._id).remove();
    }
    return col.doc(row._id).update({ data: { amountCents: next } });
  });
}

function getMonthData(month) {
  const where = {};
  if (month) where.month = month;
  // Paged: an all-months query easily exceeds the 20-doc client cap
  // (~9 category rows per month).
  return fetchAll(MONTHDATA, where)
    .then((rows) => rows.map((d) => ({
      month: d.month,
      category: d.category,
      amountCents: d.amountCents,
    })));
}

module.exports = {
  getExpenses,
  addExpense,
  deleteExpense,
  getMonthData,
};
