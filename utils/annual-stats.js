const { categoryList, getCategoryMeta } = require('./categories');
const { centsToYuanLabel } = require('./money');

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const categories = new Set(categoryList.map(({ value }) => value));

function recordedCents(row, currentMonth) {
  if (!row || typeof row.month !== 'string' || !MONTH.test(row.month) || row.month >= currentMonth) {
    return null;
  }
  const raw = row.amountCents;
  const cents = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
  return Number.isSafeInteger(cents) && cents >= 0 ? cents : null;
}

function getAnnualYears(rows, currentMonth) {
  const years = new Set([currentMonth.slice(0, 4)]);
  rows.forEach((row) => {
    if (recordedCents(row, currentMonth) !== null) years.add(row.month.slice(0, 4));
  });
  return [...years].sort().reverse();
}

function buildAnnualStats(rows, year, currentMonth) {
  const [calendarYear, monthNumber] = currentMonth.split('-').map(Number);
  const completedThisYear = monthNumber - 1;
  const isCurrentYear = year === currentMonth.slice(0, 4);
  const completedMonths = isCurrentYear ? completedThisYear : Number(year) < calendarYear ? 12 : 0;
  const throughMonth = completedMonths > 0 ? `${year}-${String(completedMonths).padStart(2, '0')}`
    : isCurrentYear ? `${calendarYear - 1}-12` : '';
  const byMonth = new Map();
  const byCategory = new Map();
  const byCategoryMonth = new Map();
  let totalCents = 0;
  rows.forEach((row) => {
    const cents = recordedCents(row, currentMonth);
    if (cents === null || row.month.slice(0, 4) !== year) return;
    const category = categories.has(row.category) ? row.category : '其他';
    byMonth.set(row.month, (byMonth.get(row.month) || 0) + cents);
    byCategory.set(category, (byCategory.get(category) || 0) + cents);
    if (!byCategoryMonth.has(category)) byCategoryMonth.set(category, new Map());
    const categoryMonths = byCategoryMonth.get(category);
    categoryMonths.set(row.month, (categoryMonths.get(row.month) || 0) + cents);
    totalCents += cents;
  });

  const maxMonth = Math.max(0, ...byMonth.values());
  const months = Array.from({ length: completedMonths }, (_, index) => {
    const month = `${year}-${String(index + 1).padStart(2, '0')}`;
    const amountCents = byMonth.has(month) ? byMonth.get(month) : null;
    const status = amountCents !== null ? 'recorded' : 'missing';
    return {
      month,
      label: `${index + 1}月`,
      status,
      amountCents,
      amountLabel: status === 'recorded' ? `¥${centsToYuanLabel(amountCents)}` : '未记账',
      width: maxMonth > 0 && amountCents !== null ? (amountCents / maxMonth) * 100 : 0,
    };
  });

  const categoryRows = [...byCategory.entries()]
    .sort(([a, aAmount], [b, bAmount]) => bAmount - aAmount || a.localeCompare(b))
    .map(([category, amountCents]) => {
      const meta = getCategoryMeta(category);
      const share = totalCents > 0 ? (amountCents / totalCents) * 100 : 0;
      const categoryMonths = byCategoryMonth.get(category);
      const peak = Math.max(0, ...categoryMonths.values());
      const trend = months.map(({ month, label, status: ledgerStatus }, index) => {
        const status = ledgerStatus !== 'recorded' ? ledgerStatus
          : categoryMonths.has(month) ? 'recorded' : 'none';
        const cents = status === 'recorded' ? categoryMonths.get(month) : status === 'none' ? 0 : null;
        const amountLabel = status === 'missing' ? '账本无记录'
          : status === 'none' ? '本类无记录' : `¥${centsToYuanLabel(cents)}`;
        const detail = `${label} ${amountLabel}`;
        return {
          month, label, tick: String(index + 1), status, amountLabel, amountCents: cents,
          height: peak > 0 && cents !== null ? (cents / peak) * 100 : 0,
          detail,
          accessibilityLabel: `${category}，${detail}`,
        };
      });
      return {
        category,
        label: `${meta.emoji} ${meta.name}`,
        color: meta.color,
        amountCents,
        amountLabel: centsToYuanLabel(amountCents),
        share,
        shareLabel: `${share.toFixed(1)}%`,
        peakLabel: centsToYuanLabel(peak),
        trend,
      };
    });

  return {
    year,
    currentMonth,
    throughMonth,
    isCurrentYear,
    totalCents,
    totalLabel: centsToYuanLabel(totalCents),
    recordedMonths: byMonth.size,
    months,
    categories: categoryRows,
  };
}

module.exports = { getAnnualYears, buildAnnualStats };
