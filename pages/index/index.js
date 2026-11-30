// index.js
const store = require('../../utils/store');
const api = require('../../utils/api');
const { categoryList, getCategoryMeta } = require('../../utils/categories');
const { roleList, getRoleIcon } = require('../../utils/roles');
const insights = require('../../utils/insights');
const { getAnnualYears, buildAnnualStats } = require('../../utils/annual-stats');
const { yuanToCents, centsToYuanLabel, centsToWholeYuanLabel } = require('../../utils/money');

const app = getApp();
const ANNUAL_CACHE_MS = 5 * 60 * 1000;
const DEFAULT_DAILY_BUDGET_CENTS = 50000;
// Above this the app assumes a joke/typo rather than a real budget.
const MAX_DAILY_BUDGET_CENTS = 1000000;

function todayStr() {
  const d = new Date();
  const m = `${d.getMonth() + 1}`.padStart(2, '0');
  const day = `${d.getDate()}`.padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function daysInMonth(month) {
  const [year, mon] = month.split('-').map(Number);
  return new Date(year, mon, 0).getDate();
}

Page({
  data: {
    // identity
    userName: '',
    mode: 'personal', // 'personal' | 'family'
    familyCode: '',
    familyName: '',
    hasFamily: false,
    showFamilySetup: false,
    familyNameInput: '',
    familyCodeInput: '',
    // family roles
    // roleOptions is roleList decorated with `taken`/`selected` booleans.
    // WXML class expressions must stay simple, so these flags are computed in
    // JS instead of calling takenRoles.indexOf(...) inside the template.
    roleOptions: roleList.map((r) => Object.assign({}, r, { taken: false, selected: false })),
    memberRole: '', // this user's role in the family
    roleChoice: '', // role selected inside the setup / picker modal
    takenRoles: [], // roles already claimed, greyed out when joining
    previewFamilyName: '', // resolved from the pasted family code
    showRolePicker: false, // shown when a family member has no role yet
    nameInput: '',
    showNameEdit: false,
    date: '',
    showCalendar: false,
    categoryList,
    selectedCategory: '早餐',
    // Optional free-text detail, only for 其他. Sent as the category itself so
    // no extra column is needed; the aggregate normalizes it back to 其他.
    subCategory: '',
    amount: '',
    // records tab
    todayList: [],
    // totalSpend/dailyBudget/leftBudget hold pre-formatted yuan label strings
    // for display (e.g. "500.90"); all money math is done on the *Cents
    // integer fields below so it stays exact.
    totalSpend: '0.00',
    totalSpendCents: 0,
    dailyBudget: centsToWholeYuanLabel(DEFAULT_DAILY_BUDGET_CENTS),
    dailyBudgetCents: DEFAULT_DAILY_BUDGET_CENTS,
    budgetInput: '',
    showBudgetEdit: false,
    leftBudget: centsToYuanLabel(DEFAULT_DAILY_BUDGET_CENTS),
    leftOver: true, // true => remaining >= 0 (green)
    // tabs
    currentTab: 'records',
    // stats tab
    monthData: [],
    months: [], // picker range, includes 'Total' at index 0
    monthIndex: 0,
    statsTotalLabel: '0',
    statsSurplusLabel: '',
    statsSurplusPositive: true,
    statsBars: [],
    enoughMonths: true, // >= 3 distinct months of data
    insights: null,
    suggestions: [],
    annualYears: [],
    annualYearIndex: 0,
    annualSummary: null,
    annualTrendSelection: null,
    annualStatus: 'loading',
  },

  onLoad() {
    this.setData({ date: todayStr() });
    const ready = (app && app.globalData && app.globalData.ready) || Promise.resolve();
    ready.then(() => {
      const g = app.globalData;
      const familyCode = g.familyCode || '';

      // Mode is decided by the DB, not by any stored preference: a user who
      // has a family (confirmed by this launch's api.login()) starts in family
      // mode. A personal toggle is session-only and never remembered. If login
      // failed this launch (g.familyResolved === false), family membership is
      // unknown, so we fall back to personal — never guess from a stale cache.
      const startMode = (g.familyResolved && familyCode) ? 'family' : 'personal';

      store.setMode(startMode);
      this.applyBudgetForMode(startMode);
      this.setData({
        userName: g.userName || '',
        familyCode,
        familyName: g.familyName || '',
        hasFamily: !!familyCode,
        memberRole: g.memberRole || '',
        mode: startMode,
        annualStatus: 'loading',
      });
      this.reloadAll();

      // A family member with no role shows as 🤖 on every row; prompt once so
      // they can fix it. Covers anyone who joined before roles existed.
      if (startMode === 'family' && familyCode && !g.memberRole) {
        this.openRolePicker();
      }
    });
  },

  onShow() {
    if (this.data.currentTab === 'annual') return this.loadAnnualStats();
  },

  // The active daily budget depends on the mode: personal mode uses the
  // device-local budget; family mode uses the shared, server-owned one. This
  // writes both the cents value (used by 剩余/结余 math) and its display label
  // into page data so every consumer reads a single active `dailyBudgetCents`.
  activeBudgetCents(mode) {
    const g = app.globalData;
    const cents = mode === 'family' ? g.familyBudgetCents : g.dailyBudgetCents;
    return cents || DEFAULT_DAILY_BUDGET_CENTS;
  },

  applyBudgetForMode(mode) {
    const dailyBudgetCents = this.activeBudgetCents(mode);
    this.setData({
      dailyBudgetCents,
      dailyBudget: centsToWholeYuanLabel(dailyBudgetCents),
    });
  },

  reloadAll() {
    this.loadExpenses();
    this.loadMonthData();
  },

  // ---------- identity / mode ----------
  onToggleMode(e) {
    const next = e.currentTarget.dataset.mode;
    if (next === this.data.mode) return;

    if (next === 'family') {
      this.enterFamilyMode();
      return;
    }

    // Leaving family mode changes where new records are written, which is not
    // obvious from the UI alone. Confirm before switching.
    if (next === 'personal' && this.data.mode === 'family') {
      wx.showModal({
        title: '切换到个人模式',
        content: '个人模式下记录的支出只保存在您的个人账本，不会同步到家庭账本。确定要切换吗？',
        confirmText: '继续',
        cancelText: '取消',
        success: (res) => {
          if (res.confirm) this.applyMode('personal');
        },
      });
      return;
    }

    this.applyMode(next);
  },

  // Entering family mode requires DB-confirmed membership. If this launch's
  // login already resolved it, act on that; otherwise retry login now and, on
  // any failure, stay in personal mode (the safe fallback for network/DB issues).
  enterFamilyMode() {
    const g = app.globalData;
    if (g.familyResolved) {
      if (g.familyCode) {
        this.applyMode('family');
      } else {
        // Server confirmed the user has no family — offer create/join.
        this.setData({ showFamilySetup: true });
      }
      return;
    }

    wx.showLoading({ title: '加载中' });
    api.login()
      .then((res) => {
        wx.hideLoading();
        const family = res && res.family;
        g.familyCode = (family && family.code) || '';
        g.familyName = (family && family.name) || '';
        g.memberRole = (res && res.memberRole) || '';
        g.familyResolved = true;
        app.setProfile({
          familyCode: g.familyCode,
          familyName: g.familyName,
          memberRole: g.memberRole,
        });
        this.setData({
          familyCode: g.familyCode,
          familyName: g.familyName,
          hasFamily: !!g.familyCode,
          memberRole: g.memberRole,
        });
        if (g.familyCode) {
          this.applyMode('family');
        } else {
          this.setData({ showFamilySetup: true });
        }
      })
      .catch((err) => {
        wx.hideLoading();
        console.error('[index] family login failed', err);
        wx.showToast({ title: '无法连接，暂时无法进入家庭模式', icon: 'none' });
      });
  },

  // Switches datastore and updates the UI. Mode is NOT persisted: a personal
  // toggle lasts only for this session — the next open is decided by the DB
  // (has family => family) in onLoad.
  applyMode(next) {
    store.setMode(next);
    // Switch to the budget that belongs to this mode (personal-local vs
    // family-shared) so 剩余/结余 reflect the right number immediately.
    this.applyBudgetForMode(next);
    this.setData({ mode: next, annualStatus: 'loading' }, () => this.reloadAll());
  },

  openNameEdit() {
    this.setData({ showNameEdit: true, nameInput: this.data.userName });
  },

  closeNameEdit() {
    this.setData({ showNameEdit: false });
  },

  onNameInput(e) {
    this.setData({ nameInput: e.detail.value });
  },

  saveName() {
    const userName = (this.data.nameInput || '').trim();
    if (!userName) {
      wx.showToast({ title: '请输入名字', icon: 'none' });
      return;
    }
    app.setProfile({ userName });
    this.setData({ userName, showNameEdit: false });
    // Family mode stamps the recorder's name onto each row, so keep the
    // server copy in sync. Personal mode needs no server round-trip.
    if (this.data.hasFamily) {
      api.updateProfile(userName).catch((err) => {
        console.error('[index] updateProfile failed', err);
      });
    }
  },

  // ---------- family setup ----------
  closeFamilySetup() {
    this.setData({ showFamilySetup: false });
  },

  onFamilyNameInput(e) {
    this.setData({ familyNameInput: e.detail.value });
  },

  onFamilyCodeInput(e) {
    const familyCodeInput = e.detail.value;
    this.setData({ familyCodeInput });

    // Look up the family so we can grey out roles that are already claimed.
    // Debounced because this fires on every keystroke, and the endpoint shares
    // the join rate limit.
    if (this.previewTimer) clearTimeout(this.previewTimer);
    const code = (familyCodeInput || '').trim();
    if (!code) {
      this.setData({ previewFamilyName: '' });
      this.setRoleState({ takenRoles: [] });
      return;
    }
    this.previewTimer = setTimeout(() => {
      api.familyPreview(code)
        .then((res) => {
          // Ignore a stale response if the user kept typing.
          if ((this.data.familyCodeInput || '').trim() !== code) return;
          this.setData({ previewFamilyName: (res && res.familyName) || '' });
          // setRoleState also clears a selection that just became unavailable.
          this.setRoleState({ takenRoles: (res && res.takenRoles) || [] });
        })
        .catch(() => {
          // Unknown code or offline: fall back to offering every role and let
          // the join attempt return the authoritative error.
          if ((this.data.familyCodeInput || '').trim() !== code) return;
          this.setData({ previewFamilyName: '' });
          this.setRoleState({ takenRoles: [] });
        });
    }, 500);
  },

  // ---------- roles ----------
  // Single place that writes role UI state. Recomputes the per-chip
  // taken/selected booleans so the template never has to evaluate them.
  setRoleState({ roleChoice, takenRoles }) {
    const taken = takenRoles === undefined ? (this.data.takenRoles || []) : (takenRoles || []);
    let choice = roleChoice === undefined ? this.data.roleChoice : roleChoice;
    // Never leave an unavailable role selected.
    if (choice && taken.indexOf(choice) !== -1) choice = '';

    this.setData({
      takenRoles: taken,
      roleChoice: choice,
      roleOptions: roleList.map((r) => Object.assign({}, r, {
        taken: taken.indexOf(r.value) !== -1,
        selected: r.value === choice,
      })),
    });
  },

  onSelectRole(e) {
    const role = e.currentTarget.dataset.role;
    if ((this.data.takenRoles || []).indexOf(role) !== -1) {
      wx.showToast({ title: '该身份已被占用', icon: 'none' });
      return;
    }
    this.setRoleState({ roleChoice: role });
  },

  openRolePicker() {
    // Offer only what is free, minus this user's own current role.
    api.familyGet()
      .then((res) => {
        // Exclude our own current role from "taken" so it stays selectable.
        const taken = ((res && res.takenRoles) || [])
          .filter((r) => r !== this.data.memberRole);
        this.setData({ showRolePicker: true });
        this.setRoleState({ takenRoles: taken, roleChoice: this.data.memberRole || '' });
      })
      .catch(() => {
        // Offline: offer everything and let the save return the real error.
        this.setData({ showRolePicker: true });
        this.setRoleState({ takenRoles: [], roleChoice: this.data.memberRole || '' });
      });
  },

  closeRolePicker() {
    this.setData({ showRolePicker: false });
  },

  saveRole() {
    const memberRole = this.data.roleChoice;
    if (!memberRole) {
      wx.showToast({ title: '请选择身份', icon: 'none' });
      return;
    }
    wx.showLoading({ title: '保存中' });
    api.updateRole(memberRole)
      .then(() => {
        wx.hideLoading();
        app.setProfile({ memberRole });
        this.setData({ memberRole, showRolePicker: false });
        // Past rows were back-filled server-side; reload to show new icons.
        this.reloadAll();
      })
      .catch((err) => {
        wx.hideLoading();
        const msg = err && err.code === 'ROLE_TAKEN'
          ? '该身份已被占用'
          : (err && err.message) || '保存失败';
        wx.showToast({ title: msg, icon: 'none' });
      });
  },

  onCreateFamily() {
    const name = (this.data.familyNameInput || '').trim();
    if (!name) {
      wx.showToast({ title: '请输入家庭名称', icon: 'none' });
      return;
    }
    const memberRole = this.data.roleChoice;
    if (!memberRole) {
      wx.showToast({ title: '请选择您的身份', icon: 'none' });
      return;
    }
    wx.showLoading({ title: '创建中' });
    api.familyCreate(name, memberRole)
      .then((res) => {
        wx.hideLoading();
        const familyCode = (res && res.familyCode) || '';
        if (!familyCode) {
          wx.showToast({ title: '创建失败', icon: 'none' });
          return;
        }
        // Push the local name up so this member's rows are attributed.
        if (this.data.userName) {
          api.updateProfile(this.data.userName).catch((err) => {
            console.error('[index] updateProfile failed', err);
          });
        }
        this.adoptFamily(familyCode, memberRole, (res && res.familyName) || name);
      })
      .catch((err) => {
        wx.hideLoading();
        wx.showToast({ title: (err && err.message) || '创建失败', icon: 'none' });
      });
  },

  onJoinFamily() {
    const code = (this.data.familyCodeInput || '').trim();
    if (!code) {
      wx.showToast({ title: '请输入家庭码', icon: 'none' });
      return;
    }
    const memberRole = this.data.roleChoice;
    if (!memberRole) {
      wx.showToast({ title: '请选择您的身份', icon: 'none' });
      return;
    }
    wx.showLoading({ title: '加入中' });
    api.familyJoin(code, memberRole)
      .then((res) => {
        wx.hideLoading();
        if (this.data.userName) {
          api.updateProfile(this.data.userName).catch((err) => {
            console.error('[index] updateProfile failed', err);
          });
        }
        this.adoptFamily(
          (res && res.familyCode) || code,
          memberRole,
          (res && res.familyName) || '',
        );
      })
      .catch((err) => {
        wx.hideLoading();
        let msg = (err && err.message) || '加入失败，请检查家庭码';
        if (err && err.code === 'FAMILY_NOT_FOUND') msg = '家庭码不存在';
        if (err && err.code === 'ROLE_TAKEN') msg = '该身份已被占用，请另选';
        wx.showToast({ title: msg, icon: 'none' });
      });
  },

  // Creating or joining a family (a successful server call) switches straight
  // into family mode for this session. Family membership is now DB-confirmed,
  // so mark familyResolved; mode itself is not persisted.
  adoptFamily(familyCode, memberRole, familyName) {
    app.globalData.familyResolved = true;
    // New/just-joined family: seed the shared budget to the default so the card
    // shows a sensible value now; the authoritative value arrives on next login.
    if (!app.globalData.familyBudgetCents) {
      app.globalData.familyBudgetCents = DEFAULT_DAILY_BUDGET_CENTS;
    }
    app.setProfile({ familyCode, familyName, memberRole });
    store.setMode('family');
    this.applyBudgetForMode('family');
    this.setData({
      familyCode,
      familyName: familyName || '',
      hasFamily: true,
      memberRole: memberRole || '',
      mode: 'family',
      showFamilySetup: false,
      annualStatus: 'loading',
      previewFamilyName: '',
    }, () => {
      this.setRoleState({ roleChoice: '', takenRoles: [] });
      this.reloadAll();
    });
  },

  copyFamilyCode() {
    if (!this.data.familyCode) return;
    wx.setClipboardData({ data: this.data.familyCode });
  },

  // ---------- daily budget ----------
  openBudgetEdit() {
    this.setData({
      showBudgetEdit: true,
      budgetInput: centsToWholeYuanLabel(this.data.dailyBudgetCents),
    });
  },

  closeBudgetEdit() {
    this.setData({ showBudgetEdit: false });
  },

  onBudgetInput(e) {
    this.setData({ budgetInput: e.detail.value });
  },

  saveBudget() {
    const valueCents = yuanToCents(this.data.budgetInput);
    if (!Number.isFinite(valueCents) || valueCents <= 0) {
      wx.showToast({ title: '请输入有效金额', icon: 'none' });
      return;
    }
    if (valueCents > MAX_DAILY_BUDGET_CENTS) {
      wx.showModal({
        title: '提示',
        content: '富豪，请不要跟我开玩笑，您不需要记账',
        showCancel: false,
        confirmText: '知道了',
      });
      return;
    }

    // Whole-yuan budgets only (matches prior behaviour: Math.round(value)).
    const dailyBudgetCents = Math.round(valueCents / 100) * 100;

    // Family budget is shared and server-owned: push it, and only apply it
    // locally once the server confirms. Personal budget is device-local.
    if (this.data.mode === 'family') {
      wx.showLoading({ title: '保存中' });
      api.familyUpdateBudget(dailyBudgetCents)
        .then(() => {
          wx.hideLoading();
          app.globalData.familyBudgetCents = dailyBudgetCents;
          this.commitBudget(dailyBudgetCents);
        })
        .catch((err) => {
          wx.hideLoading();
          console.error('[index] familyUpdateBudget failed', err);
          wx.showToast({ title: '保存失败，请检查网络', icon: 'none' });
        });
      return;
    }

    app.setProfile({ dailyBudgetCents }); // personal: device-local
    this.commitBudget(dailyBudgetCents);
  },

  // Applies a saved budget to the on-screen figures (剩余 today + monthly 结余).
  commitBudget(dailyBudgetCents) {
    this.setData({
      dailyBudgetCents,
      dailyBudget: centsToWholeYuanLabel(dailyBudgetCents),
      showBudgetEdit: false,
    }, () => {
      this.loadExpenses();
      this.showStats();
    });
  },

  // Stops taps inside a modal panel from closing it
  noop() {},

  // ---------- input handlers ----------
  openCalendar() {
    this.setData({ showCalendar: true });
  },

  closeCalendar() {
    this.setData({ showCalendar: false });
  },

  onDatePick(e) {
    this.setData({ date: e.detail.value, showCalendar: false }, () => this.loadExpenses());
  },

  onSelectCategory(e) {
    const selectedCategory = e.currentTarget.dataset.cat;
    const patch = { selectedCategory };
    // Drop any detail text when moving away from 其他, so it can't leak into
    // an unrelated category on submit.
    if (selectedCategory !== '其他') patch.subCategory = '';
    this.setData(patch);
  },

  onSubCategoryInput(e) {
    this.setData({ subCategory: e.detail.value });
  },

  onAmountInput(e) {
    this.setData({ amount: e.detail.value });
  },

  onSubmit() {
    const amountCents = yuanToCents(this.data.amount);
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      wx.showToast({ title: '请输入金额', icon: 'none' });
      return;
    }
    // For 其他, a non-empty detail replaces the category label (e.g. 生日礼物).
    // Stats stay unaffected: both datastores normalize back to 其他 before
    // touching the monthly aggregate.
    const selected = this.data.selectedCategory;
    const detail = (this.data.subCategory || '').trim();
    const category = selected === '其他' && detail ? detail : selected;

    const date = this.data.date;
    const ledgerKey = this.annualLedgerKey();
    return store.addExpense({
      date,
      amountCents,
      category,
    }).then(() => {
      this.setData({ amount: '', subCategory: '' });
      this.loadExpenses();
      this.invalidateAnnualStats(date, ledgerKey);
    }).catch(() => {
      wx.showToast({ title: '添加失败', icon: 'none' });
    });
  },

  onDelete(e) {
    const { id, date } = e.currentTarget.dataset;
    const ledgerKey = this.annualLedgerKey();
    wx.showModal({
      title: '提示',
      content: '确定删除这条记录吗？',
      success: (res) => {
        if (!res.confirm) return;
        if (ledgerKey !== this.annualLedgerKey()) return;
        return store.deleteExpense(id).then(() => {
          this.loadExpenses();
          this.invalidateAnnualStats(date, ledgerKey);
        }).catch((err) => {
          const msg = err && err.code === 'NOT_OWNER'
            ? '只能删除自己记录的支出'
            : '删除失败';
          wx.showToast({ title: msg, icon: 'none' });
        });
      },
    });
  },

  // ---------- records ----------
  loadExpenses() {
    const date = this.data.date;
    store.getExpenses(date).then((expenses) => {
      this.renderTable(expenses || [], date);
    }).catch(() => {
      wx.showToast({ title: '加载失败', icon: 'none' });
    });
  },

  renderTable(expenses, filterDate) {
    const dateToShow = filterDate || todayStr();
    let totalSpendCents = 0;
    const todayList = expenses
      .filter((e) => e.date === dateToShow)
      .map((e) => {
        totalSpendCents += Number(e.amountCents) || 0;
        const meta = getCategoryMeta(e.category);
        return {
          id: e.id,
          date: e.date,
          label: `${meta.emoji} ${meta.name}`,
          amount: centsToYuanLabel(e.amountCents),
          // Family mode only: who recorded it, and whether we may delete it.
          // Personal mode has no isMine field, so everything is deletable.
          // roleIcon falls back to 🤖 for members who never picked a role.
          roleIcon: getRoleIcon(e.memberRole),
          canDelete: e.isMine === undefined ? true : !!e.isMine,
        };
      });
    // Integer cents subtraction is exact -- this used to be a float
    // subtraction that could render as "剩余 ¥-0.8999999999999773".
    const leftCents = this.data.dailyBudgetCents - totalSpendCents;
    this.setData({
      todayList,
      totalSpend: centsToYuanLabel(totalSpendCents),
      leftBudget: centsToYuanLabel(leftCents),
      leftOver: leftCents >= 0,
    });
  },

  // ---------- tabs ----------
  switchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    this.setData({ currentTab: tab });
    if (tab === 'annual') return this.loadAnnualStats();
    if (tab === 'stats') return this.loadMonthData();
  },

  // ---------- stats ----------
  annualLedgerKey() {
    const { mode, familyCode } = this.data;
    return JSON.stringify([mode, app.globalData.openid || '', mode === 'family' ? familyCode : '']);
  },

  loadAnnualStats() {
    const cache = this.annualCache;
    const currentMonth = todayStr().slice(0, 7);
    // Page-memory cache only: never persist another household's statistics.
    if (this.data.annualStatus === 'ready' && cache && cache.ledgerKey === this.annualLedgerKey()
      && cache.currentMonth === currentMonth && Date.now() < cache.expiresAt) return;
    return this.loadMonthData();
  },

  invalidateAnnualStats(date, ledgerKey) {
    if (ledgerKey !== this.annualLedgerKey() || (date && date.slice(0, 7) >= todayStr().slice(0, 7))) return;
    this.annualCache = null;
    // An in-flight fetch may predate the write and must not repopulate the cache.
    this.monthStatsRequestId = (this.monthStatsRequestId || 0) + 1;
    if (this.data.currentTab !== 'records') this.loadMonthData();
  },

  loadMonthData() {
    const ledgerKey = this.annualLedgerKey();
    const requestId = (this.monthStatsRequestId || 0) + 1;
    this.monthStatsRequestId = requestId;
    const isCurrentRequest = () => this.monthStatsRequestId === requestId && this.annualLedgerKey() === ledgerKey;
    this.annualCache = null;
    this.setData({ annualStatus: 'loading', annualTrendSelection: null });
    return store.getMonthData('').then((monthData) => {
      if (!isCurrentRequest()) return;
      const data = monthData || [];
      const allowed = insights.filterAllowedMonthData(data);
      const availableMonths = [...new Set(allowed.map((e) => e.month.substring(0, 7)))].sort();
      const months = ['Total', ...availableMonths];

      // default to current month if present, else latest, else Total
      const currentMonth = todayStr().substring(0, 7);
      let monthIndex = 0;
      if (availableMonths.includes(currentMonth)) {
        monthIndex = months.indexOf(currentMonth);
      } else if (availableMonths.length) {
        monthIndex = months.length - 1;
      }

      const annualYears = getAnnualYears(data, currentMonth);
      const previousYear = this.data.annualYears[this.data.annualYearIndex];
      const annualYearIndex = Math.max(annualYears.indexOf(previousYear), 0);
      const annualSummary = buildAnnualStats(data, annualYears[annualYearIndex], currentMonth);
      this.annualCache = { ledgerKey, currentMonth, expiresAt: Date.now() + ANNUAL_CACHE_MS };
      this.setData({
        monthData: data, months, monthIndex,
        annualYears, annualYearIndex, annualSummary, annualStatus: 'ready',
      }, () => {
        if (!isCurrentRequest()) return;
        this.showStats();
        this.showInsights();
      });
    }).catch(() => {
      if (!isCurrentRequest()) return;
      this.setData({ annualStatus: 'error' });
      if (this.data.currentTab !== 'annual') wx.showToast({ title: '统计加载失败', icon: 'none' });
    });
  },

  onAnnualYearChange(e) {
    if (this.data.annualStatus !== 'ready') return;
    const annualYearIndex = Number(e.detail.value);
    const year = this.data.annualYears[annualYearIndex];
    if (!year) return;
    const currentMonth = this.data.annualSummary.currentMonth;
    const annualSummary = buildAnnualStats(this.data.monthData, year, currentMonth);
    this.setData({ annualYearIndex, annualSummary, annualTrendSelection: null });
  },

  onAnnualTrendMonthTap(e) {
    if (this.data.currentTab !== 'annual' || this.data.annualStatus !== 'ready') return;
    const { category, month } = e.currentTarget.dataset;
    const series = this.data.annualSummary.categories.find((item) => item.category === category);
    const point = series && series.trend.find((item) => item.month === month);
    if (point) this.setData({ annualTrendSelection: { category, month, detail: point.detail } });
  },

  onMonthChange(e) {
    this.setData({ monthIndex: Number(e.detail.value) }, () => this.showStats());
  },

  showStats() {
    const { monthData, months, monthIndex } = this.data;
    const selected = months[monthIndex] || 'Total';
    const month = selected === 'Total' ? '' : selected;

    const filtered = insights.filterAllowedMonthData(monthData)
      .filter((e) => e.month.startsWith(month));
    const totalCents = filtered.reduce((sum, e) => sum + (Number(e.amountCents) || 0), 0);

    const byCategoryCents = {};
    filtered.forEach((e) => {
      byCategoryCents[e.category] = (byCategoryCents[e.category] || 0) + (Number(e.amountCents) || 0);
    });

    let statsSurplusLabel = '';
    let statsSurplusPositive = true;
    if (month !== '') {
      const monthBudgetCents = daysInMonth(month) * this.data.dailyBudgetCents;
      const surplusCents = monthBudgetCents - totalCents;
      statsSurplusLabel = centsToWholeYuanLabel(surplusCents);
      statsSurplusPositive = surplusCents >= 0;
    }

    // Bars are scaled against the largest category rather than the total, so
    // the top item fills TOP_BAR_WIDTH and the rest keep their relative
    // proportions. Sharing the total made every bar short and hard to compare.
    // Same convention as the comparison cards in utils/insights.js.
    const amounts = Object.values(byCategoryCents);
    const maxAmountCents = amounts.length ? Math.max.apply(null, amounts) : 0;
    const TOP_BAR_WIDTH = 85;
    const MIN_BAR_WIDTH = 5; // keep tiny categories visible

    const statsBars = Object.entries(byCategoryCents)
      .sort((a, b) => b[1] - a[1])
      .map(([category, amountCents]) => {
        const meta = getCategoryMeta(category);
        return {
          label: `${meta.emoji} ${meta.name}`,
          color: meta.color,
          width: maxAmountCents > 0
            ? Math.max((amountCents / maxAmountCents) * TOP_BAR_WIDTH, MIN_BAR_WIDTH)
            : 0,
          amount: centsToWholeYuanLabel(amountCents),
        };
      });

    this.setData({
      statsTotalLabel: centsToWholeYuanLabel(totalCents),
      statsSurplusLabel,
      statsSurplusPositive,
      statsBars,
    });
  },

  showInsights() {
    // The current month is still accumulating, so comparing it against finished
    // months invents a trend. Exclude it; the gate below therefore means three
    // *complete* months.
    const currentMonth = todayStr().substring(0, 7);
    const comparison = insights.buildRecentThreeMonthComparison(
      this.data.monthData, currentMonth,
    );
    const enoughMonths = ((comparison && comparison.months) || []).length >= 3;

    if (!enoughMonths) {
      this.setData({ enoughMonths: false, insights: null, suggestions: [] });
      return;
    }

    const decorated = insights.decorateComparison(comparison);
    const suggestions = insights.generateOptimizationSuggestions(comparison);
    this.setData({
      enoughMonths: true,
      insights: decorated.cards.length ? decorated : null,
      suggestions,
    });
  },
});
