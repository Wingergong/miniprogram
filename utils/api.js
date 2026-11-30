// utils/api.js
// Family-mode datastore backed by the FastAPI + MySQL service (/mp/v1).
//
// Auth model: we never tell the server who we are. wx.login() gives a
// short-lived code, the server exchanges it for the real openid and returns a
// JWT. Every request carries that JWT, and the server derives family_code from
// it — so no `family` or `openid` parameter appears anywhere below.
//
// Whitelist this domain under 开发设置 → 服务器域名 (request 合法域名).
const BASE_URL = 'https://www.gongpingting.top';
const PREFIX = '/mp/v1';
const TOKEN_KEY = 'mpToken';

let token = '';
let loginPromise = null; // de-dupes concurrent logins

function loadToken() {
  if (!token) token = wx.getStorageSync(TOKEN_KEY) || '';
  return token;
}

function setToken(value) {
  token = value || '';
  if (token) {
    wx.setStorageSync(TOKEN_KEY, token);
  } else {
    wx.removeStorageSync(TOKEN_KEY);
  }
}

function hasToken() {
  return !!loadToken();
}

// Normalizes the server's {error:{code,message}} envelope into a real Error.
function toError(statusCode, body) {
  const detail = (body && (body.detail || body.error)) || {};
  const code = detail.code || `HTTP_${statusCode}`;
  const message = detail.message || `HTTP ${statusCode}`;
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function rawRequest(method, path, data) {
  return new Promise((resolve, reject) => {
    const header = { 'Content-Type': 'application/json' };
    if (loadToken()) header.Authorization = `Bearer ${token}`;

    wx.request({
      url: BASE_URL + PREFIX + path,
      method,
      data,
      header,
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res.data);
        } else {
          const err = toError(res.statusCode, res.data);
          // Paths may contain family codes or record IDs. Never log URLs,
          // request/response data or error messages from the server.
          const code = typeof err.code === 'string' && /^[A-Z][A-Z0-9_]{0,47}$/.test(err.code)
            ? err.code : `HTTP_${res.statusCode}`;
          console.error('[api]', code, res.statusCode);
          reject(err);
        }
      },
      fail(err) {
        console.error('[api]', 'NETWORK_ERROR');
        reject(err);
      },
    });
  });
}

// ---------- auth ----------

function wxLogin() {
  return new Promise((resolve, reject) => {
    wx.login({
      success: (res) => (res && res.code ? resolve(res.code) : reject(new Error('wx.login returned no code'))),
      fail: reject,
    });
  });
}

// Exchanges a fresh wx.login code for a JWT. Concurrent callers share one flight.
function login() {
  if (loginPromise) return loginPromise;

  loginPromise = wxLogin()
    .then((code) => rawRequest('POST', '/auth/login', { code }))
    .then((res) => {
      setToken(res && res.token);
      return res;
    })
    .finally(() => {
      loginPromise = null;
    });

  return loginPromise;
}

// Authenticated request: logs in when there is no token, and retries once if
// the token turns out to be expired or invalid.
function request(method, path, data) {
  const attempt = () => rawRequest(method, path, data);

  const start = loadToken() ? attempt() : login().then(attempt);

  return start.catch((err) => {
    if (err && err.statusCode === 401) {
      setToken('');
      return login().then(attempt);
    }
    throw err;
  });
}

// ---------- profile ----------

function updateProfile(userName) {
  return request('PATCH', '/profile', { userName });
}

// Sets/changes the caller's family role. The server also back-fills the
// caller's own past expense rows so their icon stops showing as 🤖.
function updateRole(memberRole) {
  return request('PATCH', '/profile/role', { memberRole });
}

// ---------- expenses (family bucket, derived from the token) ----------

function getExpenses(date) {
  return request('GET', `/expenses?date=${date || ''}`);
}

function addExpense(payload) {
  const { date, amountCents, category } = payload;
  return request('POST', '/expenses', { date, amountCents, category });
}

function deleteExpense(id) {
  return request('DELETE', `/expenses/${id}`);
}

function getMonthData(month) {
  return request('GET', `/monthdata?month=${month || ''}`);
}

// ---------- family management ----------

// Returns { familyCode, familyName, role, memberRole }
function familyCreate(familyName, memberRole) {
  return request('POST', '/family', { familyName, memberRole });
}

function familyJoin(familyCode, memberRole) {
  return request('POST', '/family/join', { familyCode, memberRole });
}

// Looks up a family by code before joining, to show which roles are still
// free. Returns { familyName, takenRoles: [...] } — no member identities.
function familyPreview(familyCode) {
  return request('GET', `/family/preview?code=${encodeURIComponent(familyCode)}`);
}

// Returns { familyCode, familyName, dailyBudgetCents, members: [...], takenRoles: [...] }
function familyGet() {
  return request('GET', '/family');
}

// Sets the shared family daily budget (integer cents, whole-yuan). Any member
// may change it; the server is authoritative and other members pick it up on
// their next login.
function familyUpdateBudget(dailyBudgetCents) {
  return request('PATCH', '/family/budget', { dailyBudgetCents });
}

function familyLeave() {
  return request('DELETE', '/family/me');
}

module.exports = {
  BASE_URL,
  login,
  hasToken,
  setToken,
  updateProfile,
  updateRole,
  getExpenses,
  addExpense,
  deleteExpense,
  getMonthData,
  familyCreate,
  familyJoin,
  familyPreview,
  familyGet,
  familyUpdateBudget,
  familyLeave,
};
