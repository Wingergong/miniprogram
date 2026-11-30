// utils/store.js
// Mode router. Pages talk ONLY to this facade; it delegates to the correct
// datastore based on the active mode:
//
//   'personal' -> utils/cloud.js  (Tencent CloudBase, bucket = openid)
//   'family'   -> utils/api.js    (FastAPI + MySQL, bucket = familyCode)
//
// Both backends return identical shapes, so callers need no branching.

const cloud = require('./cloud');
const api = require('./api');

const PERSONAL = 'personal';
const FAMILY = 'family';

let mode = PERSONAL;

// mode: 'personal' | 'family'
// No familyCode argument: in family mode the server derives the family from the
// caller's JWT, so the client cannot address another family's bucket.
function setMode(nextMode) {
  mode = nextMode === FAMILY ? FAMILY : PERSONAL;
  return mode;
}

function getMode() {
  return mode;
}

function backend() {
  return mode === FAMILY ? api : cloud;
}

function getExpenses(date) {
  return backend().getExpenses(date);
}

function addExpense(payload) {
  return backend().addExpense(payload);
}

function deleteExpense(id) {
  return backend().deleteExpense(id);
}

function getMonthData(month) {
  return backend().getMonthData(month);
}

module.exports = {
  PERSONAL,
  FAMILY,
  setMode,
  getMode,
  getExpenses,
  addExpense,
  deleteExpense,
  getMonthData,
};
