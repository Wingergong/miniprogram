// utils/insights.js
// DOM-free port of static/monthly-insights.js. Pure data functions plus a
// decorateComparison() helper that precomputes values WXML can't (Math.max, bar heights).
// All amounts are integer cents; conversion to yuan strings happens only via
// centsToWholeYuanLabel, at the point values are handed to the UI.
const { getCategoryMeta } = require('./categories');
const { centsToWholeYuanLabel } = require('./money');

const ALLOWED_CATEGORIES = ['早餐', '午餐', '晚餐', '咖啡饮料', '旅行', '教育', '超市', '网购', '其他'];
const ALLOWED_CATEGORY_SET = new Set(ALLOWED_CATEGORIES);

function normalizeAmount(value) {
  const amount = Number.parseInt(value, 10);
  return Number.isFinite(amount) ? amount : 0;
}

function filterAllowedMonthData(monthData) {
  return (monthData || []).filter((item) => ALLOWED_CATEGORY_SET.has(item.category));
}

// `excludeMonth` ('YYYY-MM', optional) drops a month from the comparison.
// Callers pass the current month: it is still in progress, so its total is
// structurally smaller than a finished month and would fabricate a downward
// trend early in the month (and an upward one near month end). It also skews
// the Top-3 ranking, which sorts on latestMonthAmount.
//
// Taken as a parameter rather than read from the clock here so this module
// stays pure and testable.
function getLatestThreeMonths(monthData, excludeMonth) {
  const months = [...new Set(filterAllowedMonthData(monthData).map((item) => item.month).filter(Boolean))]
    .filter((month) => month !== excludeMonth)
    .sort();
  return months.slice(-3);
}

function buildRecentThreeMonthComparison(monthData, excludeMonth) {
  const filteredMonthData = filterAllowedMonthData(monthData);
  const months = getLatestThreeMonths(filteredMonthData, excludeMonth);
  const categoryMap = new Map();

  filteredMonthData.forEach((item) => {
    // months already excludes excludeMonth, so this also keeps partial-month
    // amounts out of valuesByMonth.
    if (!months.includes(item.month)) {
      return;
    }
    if (!categoryMap.has(item.category)) {
      categoryMap.set(item.category, {
        category: item.category,
        valuesByMonth: Object.fromEntries(months.map((month) => [month, 0])),
      });
    }
    const entry = categoryMap.get(item.category);
    entry.valuesByMonth[item.month] += normalizeAmount(item.amountCents);
  });

  const latestMonth = months[months.length - 1] || '';
  const categories = [...categoryMap.values()]
    .map((entry) => {
      // Integer cents throughout: no rounding needed, sums are exact.
      const values = months.map((month) => entry.valuesByMonth[month]);
      const total = values.reduce((sum, value) => sum + value, 0);
      const latestMonthAmount = latestMonth ? (entry.valuesByMonth[latestMonth] || 0) : 0;
      return {
        category: entry.category,
        values,
        total,
        average: months.length ? Math.round(total / months.length) : 0,
        change: values.length >= 2 ? values[values.length - 1] - values[0] : 0,
        latestMonthAmount,
      };
    })
    .sort((a, b) => b.latestMonthAmount - a.latestMonthAmount || b.total - a.total || a.category.localeCompare(b.category, 'zh-Hans-CN'))
    .slice(0, 3);

  return {
    months,
    latestMonth,
    latestMonthTopCategories: categories.map((item) => item.category),
    categories,
  };
}

function generateOptimizationSuggestions(comparison) {
  const suggestions = [];
  const months = (comparison && comparison.months) || [];
  const categories = (comparison && comparison.categories) || [];

  if (!months.length || !categories.length) {
    return ['最近3个月的有效分类数据不足，建议先补充规范分类后的月度数据，再生成趋势建议。'];
  }

  const topCategory = categories[0];
  suggestions.push(`从最近${months.length}个月的有效分类看，${topCategory.category} 累计支出最高（¥${centsToWholeYuanLabel(topCategory.total)}），建议优先为该类别单独设定预算上限，并在下月重点跟踪。`);

  const risingCategory = [...categories]
    .filter((item) => item.values.length >= 3 && item.values[item.values.length - 1] > item.values[0])
    .sort((a, b) => b.change - a.change)[0];
  if (risingCategory) {
    suggestions.push(`${risingCategory.category} 呈持续上升趋势（${months[0]} → ${months[months.length - 1]} 增加 ¥${centsToWholeYuanLabel(risingCategory.change)}），建议复盘最近一次大额消费场景，判断哪些支出可以前置规划或压缩。`);
  }

  const steadyCategory = categories
    .filter((item) => item.values.length === months.length && item.values.every((value) => value > 0))
    .sort((a, b) => b.average - a.average)[0];
  if (steadyCategory) {
    suggestions.push(`${steadyCategory.category} 已连续 ${months.length} 个月发生支出，适合拆成固定月预算并按周复盘执行情况，避免月底集中超支。`);
  }

  while (suggestions.length < 3) {
    suggestions.push('建议优先关注近3个月累计最高的前3个类别，先做预算封顶，再观察下月是否出现回落。');
  }

  return suggestions.slice(0, 3);
}

function getTrendLabel(item) {
  if ((item && item.change ? item.change : 0) > 0) {
    return item.latestMonthAmount >= item.total * 0.6 ? '持续上升' : '快速增长';
  }
  if ((item && item.change ? item.change : 0) < 0) {
    return '阶段回落';
  }
  return '本月抬升';
}

// Precompute what WXML cannot: category meta, trend label, and per-bar rpx heights.
// Bar column visual height is 192rpx (was 96px in the web version).
function decorateComparison(comparison) {
  const months = (comparison && comparison.months) || [];
  const cards = ((comparison && comparison.categories) || []).map((item, index) => {
    const meta = getCategoryMeta(item.category);
    const maxValue = Math.max(...item.values, 1);
    const bars = item.values.map((value, monthIndex) => ({
      month: months[monthIndex] || '',
      value,
      valueLabel: centsToWholeYuanLabel(value),
      heightRpx: Math.max((value / maxValue) * 192, 20),
    }));
    return {
      rank: index + 1,
      category: item.category,
      name: meta.name,
      emoji: meta.emoji,
      color: meta.color,
      latestMonthLabel: centsToWholeYuanLabel(item.latestMonthAmount),
      totalLabel: centsToWholeYuanLabel(item.total),
      trendLabel: getTrendLabel(item),
      bars,
    };
  });
  return {
    months,
    latestMonth: (comparison && comparison.latestMonth) || (months.length ? months[months.length - 1] : ''),
    topNames: cards.map((c) => c.name),
    cards,
  };
}

module.exports = {
  ALLOWED_CATEGORIES,
  filterAllowedMonthData,
  getLatestThreeMonths,
  buildRecentThreeMonthComparison,
  generateOptimizationSuggestions,
  getTrendLabel,
  decorateComparison,
};
