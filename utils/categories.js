// utils/categories.js
const categories = {
  '早餐': { name: '早餐', emoji: '🥪', color: '#60a5fa' },
  '午餐': { name: '午餐', emoji: '🍱', color: '#f59e42' },
  '晚餐': { name: '晚餐', emoji: '🍽️', color: '#f87171' },
  '咖啡饮料': { name: '饮料', emoji: '🥤', color: '#34d399' },
  '旅行': { name: '旅行', emoji: '✈️', color: '#818cf8' },
  '教育': { name: '教育', emoji: '👧', color: '#fbbf24' },
  '超市': { name: '超市', emoji: '🛒', color: '#a3e635' },
  '网购': { name: '网购', emoji: '🛍️', color: '#f472b6' },
  '其他': { name: '其他', emoji: '📝', color: '#9ca3af' },
};

// Ordered list for the 3x3 selection grid. `value` is the stored category key.
const categoryList = Object.keys(categories).map((value) => ({
  value,
  name: categories[value].name,
  emoji: categories[value].emoji,
  color: categories[value].color,
}));

// An 其他 expense may carry a free-text detail in `category` (e.g. '生日礼物')
// instead of the literal '其他', so unknown values are shown with 其他's own
// emoji/colour — they belong to that category, they just have a custom label.
function getCategoryMeta(category) {
  return categories[category] || {
    name: category || '未分类',
    emoji: categories['其他'].emoji,
    color: categories['其他'].color,
  };
}

// Collapses a custom 其他 label back to '其他'.
//
// Must be applied before touching the monthly aggregate: monthdata is keyed by
// (month, category) and utils/insights.js filters on the 9 canonical values, so
// an un-normalized custom label would create its own bucket and its own stats
// row instead of merging into 其他.
function normalizeCategory(category) {
  return categories[category] ? category : '其他';
}

module.exports = {
  categories,
  categoryList,
  getCategoryMeta,
  normalizeCategory,
};
