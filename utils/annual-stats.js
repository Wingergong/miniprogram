const { categoryList, getCategoryMeta } = require('./categories');
const { centsToYuanLabel } = require('./money');

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const categories = new Set(categoryList.map(({ value }) => value));

function recordedCents(row, throughMonth) {
  if (!row || typeof row.month !== 'string' || !MONTH.test(row.month) || row.month > throughMonth) {
    return null;
  }
  const raw = row.amountCents;
  const cents = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
  return Number.isSafeInteger(cents) && cents >= 0 ? cents : null;
}

function getAnnualYears(rows, throughMonth) {
  const years = new Set([throughMonth.slice(0, 4)]);
  rows.forEach((row) => {
    if (recordedCents(row, throughMonth) !== null) years.add(row.month.slice(0, 4));
  });
  return [...years].sort().reverse();
}

function buildAnnualStats(rows, year, throughMonth) {
  const byMonth = new Map();
  const byCategory = new Map();
  let totalCents = 0;
  rows.forEach((row) => {
    const cents = recordedCents(row, throughMonth);
    if (cents === null || row.month.slice(0, 4) !== year) return;
    const category = categories.has(row.category) ? row.category : '其他';
    byMonth.set(row.month, (byMonth.get(row.month) || 0) + cents);
    byCategory.set(category, (byCategory.get(category) || 0) + cents);
    totalCents += cents;
  });

  const maxMonth = Math.max(0, ...byMonth.values());
  const months = Array.from({ length: 12 }, (_, index) => {
    const month = `${year}-${String(index + 1).padStart(2, '0')}`;
    const amountCents = byMonth.has(month) ? byMonth.get(month) : null;
    const status = amountCents !== null ? 'recorded' : month > throughMonth ? 'future' : 'missing';
    return {
      month,
      label: `${index + 1}月`,
      status,
      amountCents,
      amountLabel: status === 'recorded' ? `¥${centsToYuanLabel(amountCents)}`
        : status === 'future' ? '未到' : '未记账',
      width: maxMonth > 0 && amountCents !== null ? (amountCents / maxMonth) * 100 : 0,
    };
  });

  const categoryRows = [...byCategory.entries()]
    .sort(([a, aAmount], [b, bAmount]) => bAmount - aAmount || a.localeCompare(b))
    .map(([category, amountCents]) => {
      const meta = getCategoryMeta(category);
      const share = totalCents > 0 ? (amountCents / totalCents) * 100 : 0;
      return {
        category,
        label: `${meta.emoji} ${meta.name}`,
        color: meta.color,
        amountCents,
        amountLabel: centsToYuanLabel(amountCents),
        share,
        shareLabel: `${share.toFixed(1)}%`,
      };
    });

  return {
    year,
    throughMonth,
    isCurrentYear: year === throughMonth.slice(0, 4),
    totalCents,
    totalLabel: centsToYuanLabel(totalCents),
    recordedMonths: byMonth.size,
    months,
    categories: categoryRows,
  };
}

module.exports = { getAnnualYears, buildAnnualStats };
