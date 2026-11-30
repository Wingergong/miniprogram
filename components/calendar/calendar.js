// components/calendar/calendar.js
// Popup calendar date selector. Monday-first grid, future dates disabled.
// Emits: select ({ value: 'YYYY-MM-DD' }), close

function pad2(n) {
  return `${n}`.padStart(2, '0');
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

Component({
  properties: {
    // Currently selected date, 'YYYY-MM-DD'
    value: {
      type: String,
      value: '',
    },
    // Popup visibility
    show: {
      type: Boolean,
      value: false,
    },
  },

  data: {
    viewYear: 0,
    viewMonth: 0, // 1-12
    title: '',
    weekdays: ['一', '二', '三', '四', '五', '六', '日'],
    weeks: [],
  },

  observers: {
    'value, show': function (value, show) {
      if (!show) return;
      const base = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : todayStr();
      const [y, m] = base.split('-').map(Number);
      this.buildGrid(y, m);
    },
  },

  methods: {
    buildGrid(year, month) {
      const today = todayStr();
      const selected = this.data.value;
      const firstDay = new Date(year, month - 1, 1).getDay(); // 0=Sun
      const leading = (firstDay + 6) % 7; // Monday-first offset
      const total = new Date(year, month, 0).getDate();

      const cells = [];
      for (let i = 0; i < leading; i += 1) {
        cells.push(null);
      }
      for (let d = 1; d <= total; d += 1) {
        const dateStr = `${year}-${pad2(month)}-${pad2(d)}`;
        cells.push({
          day: d,
          dateStr,
          isToday: dateStr === today,
          isSelected: dateStr === selected,
          disabled: dateStr > today, // lexicographic works for YYYY-MM-DD
        });
      }
      while (cells.length % 7 !== 0) {
        cells.push(null);
      }

      const weeks = [];
      for (let i = 0; i < cells.length; i += 7) {
        weeks.push(cells.slice(i, i + 7));
      }

      this.setData({
        viewYear: year,
        viewMonth: month,
        title: `${year}年${month}月`,
        weeks,
      });
    },

    prevMonth() {
      let { viewYear: y, viewMonth: m } = this.data;
      m -= 1;
      if (m < 1) {
        m = 12;
        y -= 1;
      }
      this.buildGrid(y, m);
    },

    nextMonth() {
      let { viewYear: y, viewMonth: m } = this.data;
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
      this.buildGrid(y, m);
    },

    onSelectDay(e) {
      const { date, disabled } = e.currentTarget.dataset;
      if (!date || disabled) return;
      this.triggerEvent('select', { value: date });
    },

    onClose() {
      this.triggerEvent('close');
    },

    // Stops taps inside the panel from closing the popup
    noop() {},
  },
});
