// app.js
// Silent startup: init CloudBase, resolve openid via the `login` cloud function,
// and — on EVERY open — call api.login() so family membership comes from the DB,
// not from volatile local storage. Mode is derived from that (has family =>
// family), never persisted: a personal toggle is intentionally session-only.

const api = require('./utils/api');

// CloudBase environment ID (云开发控制台 → 环境ID).
const CLOUD_ENV = 'cloudbase-d3gkc9j4lb17d6a23';

const SESSION_KEY = 'session';

App({
  globalData: {
    openid: '',
    userName: '',
    familyCode: '',
    familyName: '',
    memberRole: '',
    // Personal-mode daily budget: device-local, persisted. Family mode uses
    // familyBudgetCents below instead.
    dailyBudgetCents: 0, // 0 = never set, page falls back to DEFAULT_DAILY_BUDGET_CENTS
    // Shared family daily budget, owned by the server. Session-only (NOT
    // persisted): refreshed from the login family payload on every open so all
    // members stay in sync. 0 = unknown/unset -> page uses the default.
    familyBudgetCents: 0,
    // Whether this launch's api.login() confirmed family membership against the
    // DB. The page NEVER enters family mode unless this is true, so a wiped/stale
    // local cache (or an offline launch) can only ever fall back to personal.
    familyResolved: false,
    cloudReady: false,
    ready: null, // Promise resolved once startup finishes
  },

  onLaunch() {
    this.globalData.ready = this.bootstrap();
  },

  // Second, later chance to flush globalData to storage. wx.setStorageSync in
  // setProfile() is synchronous, but on a real device the OS can suspend/kill
  // the mini-program process shortly after an action before the write is
  // durably flushed. Re-persisting on hide narrows that window.
  onHide() {
    this.persist();
  },

  bootstrap() {
    // Restore cached profile first so the UI can render immediately. This cache
    // is a non-authoritative hint only; family membership is re-confirmed from
    // the DB by api.login() below, and mode is never read from storage.
    const cached = wx.getStorageSync(SESSION_KEY) || {};
    this.globalData.userName = cached.userName || '';
    this.globalData.familyCode = cached.familyCode || '';
    this.globalData.openid = cached.openid || '';
    this.globalData.memberRole = cached.memberRole || '';
    this.globalData.familyName = cached.familyName || '';
    this.globalData.dailyBudgetCents = Number(cached.dailyBudgetCents) || 0;

    if (!wx.cloud) {
      console.error('[app] 基础库过低，无法使用云开发');
      return Promise.resolve(this.globalData);
    }

    try {
      wx.cloud.init({ env: CLOUD_ENV, traceUser: true });
      this.globalData.cloudReady = true;
    } catch (err) {
      console.error('[app] wx.cloud.init failed', err);
      return Promise.resolve(this.globalData);
    }

    // openid comes from the cloud function (no AppSecret needed).
    return wx.cloud.callFunction({ name: 'login' })
      .then((res) => {
        const openid = (res && res.result && res.result.openid) || '';
        if (openid) {
          this.globalData.openid = openid;
          this.persist();
        }
        return this.globalData;
      })
      .catch((err) => {
        console.error('[app] login cloud function failed', err);
        return this.globalData;
      })
      // Family membership is decided by the DB, not local storage, so call
      // api.login() on EVERY open. Only a successful response lets the page
      // enter family mode (familyResolved = true); any failure leaves
      // familyResolved = false and the page falls back to personal (safe).
      .then(() => {
        return api.login()
          .then((res) => {
            const family = res && res.family;
            // The server is authoritative: a stale cached code (e.g. the user
            // left the family on another device) is dropped; family:null clears it.
            this.globalData.familyCode = (family && family.code) || '';
            this.globalData.familyName = (family && family.name) || '';
            this.globalData.memberRole = (res && res.memberRole) || '';
            // Shared family budget is server-owned; refresh it here. Session
            // value only, so it is never allowed to go stale in storage.
            this.globalData.familyBudgetCents = (family && Number(family.dailyBudgetCents)) || 0;
            if (res && res.userName && !this.globalData.userName) {
              this.globalData.userName = res.userName;
            }
            this.globalData.familyResolved = true;
            this.persist();
            return this.globalData;
          })
          .catch((err) => {
            // Offline / backend down: family status is UNKNOWN this session.
            // Do not trust the cache to enter family — the page stays personal
            // until a login succeeds (on relaunch or on a family-toggle retry).
            console.error('[app] login failed', err);
            this.globalData.familyResolved = false;
            return this.globalData;
          });
      });
  },

  persist() {
    const {
      openid, userName, familyCode, familyName, memberRole, dailyBudgetCents,
    } = this.globalData;
    wx.setStorageSync(SESSION_KEY, {
      openid, userName, familyCode, familyName, memberRole, dailyBudgetCents,
    });
  },

  setProfile({
    userName, familyCode, familyName, memberRole, dailyBudgetCents,
  }) {
    if (userName !== undefined) this.globalData.userName = userName;
    if (familyCode !== undefined) this.globalData.familyCode = familyCode;
    if (familyName !== undefined) this.globalData.familyName = familyName || '';
    if (memberRole !== undefined) this.globalData.memberRole = memberRole || '';
    if (dailyBudgetCents !== undefined) {
      this.globalData.dailyBudgetCents = Number(dailyBudgetCents) || 0;
    }
    this.persist();
  },
});
