(() => {
  'use strict';

  const YEAR = 2027;
  const MIN_DATE = '2027-01-01';
  const MAX_DATE = '2027-12-31';
  const DB_NAME = 'amr_food_diary_2027';
  const DB_VERSION = 1;
  const STORE_NAME = 'meals';
  const LS_FALLBACK_KEY = 'amr_food_diary_2027_meals_v1';

  const MONTHS_AR = [
    'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
    'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
  ];

  const WEEKDAYS_AR = [
    'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'
  ];

  const MEAL_ORDER = ['breakfast', 'lunch', 'dinner'];

  const MEAL_TYPES = {
    breakfast: { key: 'breakfast', label: 'الفطور', icon: '☀️' },
    lunch: { key: 'lunch', label: 'الغداء', icon: '🍽️' },
    dinner: { key: 'dinner', label: 'العشاء', icon: '🌙' }
  };

  const MEAL_SOURCES = {
    home: { key: 'home', label: 'البيت' },
    restaurant: { key: 'restaurant', label: 'مطعم' },
    invitation: { key: 'invitation', label: 'عزومة' }
  };

  // الحالة العامة للتطبيق
  const state = {
    meals: new Map(), // key = `${date}_${mealType}`
    activeTab: 'today',
    todayDate: getDefault2027Today(),
    calMonth: 0, // 0..11
    selectedCalDate: null,
    historySearch: '',
    historyDateFilter: '',
    historyMealFilter: 'all',
    historySortDesc: true,
    editingId: null,
    formSource: 'home',
    formRating: 0,
    pendingImportMeals: null,
    deferredInstallPrompt: null,
    useLocalStorageOnly: false
  };

  state.calMonth = Number(state.todayDate.slice(5, 7)) - 1;

  // أدوات التاريخ والنصوص
  function getLocalISODate(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function getDefault2027Today() {
    const local = getLocalISODate();
    if (local < MIN_DATE) return MIN_DATE;
    if (local > MAX_DATE) return MAX_DATE;
    return local;
  }

  function isValid2027Date(iso) {
    if (typeof iso !== 'string') return false;
    const match = /^2027-(\d{2})-(\d{2})$/.exec(iso);
    if (!match) return false;
    const month = Number(match[1]);
    const day = Number(match[2]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;
    const d = new Date(YEAR, month - 1, day);
    return d.getFullYear() === YEAR && d.getMonth() === month - 1 && d.getDate() === day;
  }

  function shiftDate(iso, deltaDays) {
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(y, m - 1, d + deltaDays);
    const next = getLocalISODate(dt);
    if (next < MIN_DATE) return MIN_DATE;
    if (next > MAX_DATE) return MAX_DATE;
    return next;
  }

  function formatArabicDate(iso) {
    if (!isValid2027Date(iso)) return iso;
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return `${WEEKDAYS_AR[dt.getDay()]}، ${d} ${MONTHS_AR[m - 1]} ${y}`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeDishKey(name) {
    return String(name ?? '').trim().replace(/\s+/g, ' ');
  }

  function normalizeArabicForSearch(text) {
    return String(text ?? '')
      .trim()
      .toLowerCase()
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ');
  }

  function makeMealId(date, mealType) {
    return `${date}_${mealType}`;
  }

  function renderStarsText(rating) {
    const r = Math.max(0, Math.min(5, Number(rating) || 0));
    return '★'.repeat(r) + '☆'.repeat(5 - r);
  }

  // طبقة التخزين المحلي (IndexedDB + احتياطي localStorage)
  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
    });
  }

  function saveToLocalStorageMirror() {
    try {
      const list = Array.from(state.meals.values());
      localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(list));
    } catch (_) {
      // تجاهل أخطاء الحصة إن وجدت
    }
  }

  async function loadAllMealsFromStorage() {
    try {
      const db = await openDatabase();
      const rows = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
      db.close();
      state.meals.clear();
      rows.forEach((item) => {
        const valid = sanitizeMealRecord(item);
        if (valid) state.meals.set(valid.id, valid);
      });
      saveToLocalStorageMirror();
    } catch (_) {
      state.useLocalStorageOnly = true;
      state.meals.clear();
      try {
        const raw = localStorage.getItem(LS_FALLBACK_KEY);
        if (raw) {
          const arr = JSON.parse(raw);
          if (Array.isArray(arr)) {
            arr.forEach((item) => {
              const valid = sanitizeMealRecord(item);
              if (valid) state.meals.set(valid.id, valid);
            });
          }
        }
      } catch (__) {
        // قائمة فارغة
      }
    }
  }

  async function persistPutMeal(meal) {
    state.meals.set(meal.id, meal);
    saveToLocalStorageMirror();
    if (state.useLocalStorageOnly) return;
    try {
      const db = await openDatabase();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(meal);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch (_) {
      state.useLocalStorageOnly = true;
    }
  }

  async function persistDeleteMeal(id) {
    state.meals.delete(id);
    saveToLocalStorageMirror();
    if (state.useLocalStorageOnly) return;
    try {
      const db = await openDatabase();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch (_) {
      state.useLocalStorageOnly = true;
    }
  }

  async function persistReplaceAllMeals(mealList) {
    state.meals.clear();
    mealList.forEach((m) => state.meals.set(m.id, m));
    saveToLocalStorageMirror();
    if (state.useLocalStorageOnly) return;
    try {
      const db = await openDatabase();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.clear();
        mealList.forEach((m) => store.put(m));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch (_) {
      state.useLocalStorageOnly = true;
    }
  }

  function sanitizeMealRecord(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const foodName = normalizeDishKey(raw.foodName);
    const date = String(raw.date ?? '').trim();
    const mealType = String(raw.mealType ?? '').trim();
    const source = String(raw.source ?? '').trim();
    const rating = Number(raw.rating);
    const notes = typeof raw.notes === 'string' ? raw.notes.trim() : '';

    if (!foodName) return null;
    if (!isValid2027Date(date)) return null;
    if (!MEAL_TYPES[mealType]) return null;
    if (!MEAL_SOURCES[source]) return null;
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return null;

    return {
      id: makeMealId(date, mealType),
      date,
      mealType,
      foodName,
      source,
      rating,
      notes
    };
  }

  // عناصر الواجهة
  const els = {
    networkStatus: document.getElementById('network-status'),
    headerInstallBtn: document.getElementById('header-install-btn'),
    navItems: document.querySelectorAll('.nav-item'),
    views: {
      today: document.getElementById('view-today'),
      history: document.getElementById('view-history'),
      stats: document.getElementById('view-stats'),
      backup: document.getElementById('view-backup')
    },
    todayPrevBtn: document.getElementById('today-prev-btn'),
    todayNextBtn: document.getElementById('today-next-btn'),
    todayDateLabel: document.getElementById('today-date-label'),
    todayDatePicker: document.getElementById('today-date-picker'),
    todayResetBtn: document.getElementById('today-reset-btn'),
    todaySummary: document.getElementById('today-summary'),
    todaySlots: document.getElementById('today-slots'),
    calPrevMonth: document.getElementById('cal-prev-month'),
    calNextMonth: document.getElementById('cal-next-month'),
    calMonthSelect: document.getElementById('cal-month-select'),
    calGrid: document.getElementById('cal-grid'),
    calSelectedBanner: document.getElementById('cal-selected-banner'),
    historySearch: document.getElementById('history-search'),
    historyDateFilter: document.getElementById('history-date-filter'),
    historyClearDate: document.getElementById('history-clear-date'),
    historySortBtn: document.getElementById('history-sort-btn'),
    historyMealFilters: document.getElementById('history-meal-filters'),
    historyCount: document.getElementById('history-count'),
    historyAddBtn: document.getElementById('history-add-btn'),
    historyList: document.getElementById('history-list'),
    statsContent: document.getElementById('stats-content'),
    backupTotalCount: document.getElementById('backup-total-count'),
    btnExportJson: document.getElementById('btn-export-json'),
    btnImportJson: document.getElementById('btn-import-json'),
    importFileInput: document.getElementById('import-file-input'),
    btnExportCsv: document.getElementById('btn-export-csv'),
    btnClearAll: document.getElementById('btn-clear-all'),
    pwaStatusText: document.getElementById('pwa-status-text'),
    btnInstallPwa: document.getElementById('btn-install-pwa'),
    mealModal: document.getElementById('meal-modal'),
    mealModalTitle: document.getElementById('meal-modal-title'),
    mealModalClose: document.getElementById('meal-modal-close'),
    mealModalCancel: document.getElementById('meal-modal-cancel'),
    mealForm: document.getElementById('meal-form'),
    mealFoodName: document.getElementById('meal-food-name'),
    foodSuggestions: document.getElementById('food-suggestions'),
    mealDate: document.getElementById('meal-date'),
    mealType: document.getElementById('meal-type'),
    mealSourceGroup: document.getElementById('meal-source-group'),
    mealRatingGroup: document.getElementById('meal-rating-group'),
    mealRatingLabel: document.getElementById('meal-rating-label'),
    mealNotes: document.getElementById('meal-notes'),
    mealFormError: document.getElementById('meal-form-error'),
    importModal: document.getElementById('import-modal'),
    importModalClose: document.getElementById('import-modal-close'),
    importSummaryText: document.getElementById('import-summary-text'),
    importMergeBtn: document.getElementById('import-merge-btn'),
    importReplaceBtn: document.getElementById('import-replace-btn'),
    importCancelBtn: document.getElementById('import-cancel-btn'),
    confirmModal: document.getElementById('confirm-modal'),
    confirmTitle: document.getElementById('confirm-title'),
    confirmMessage: document.getElementById('confirm-message'),
    confirmYesBtn: document.getElementById('confirm-yes-btn'),
    confirmNoBtn: document.getElementById('confirm-no-btn'),
    toast: document.getElementById('toast')
  };

  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.add('hidden');
    }, 2800);
  }

  function showConfirm({ title = 'تأكيد', message, yesText = 'نعم، متابعة', danger = true }) {
    return new Promise((resolve) => {
      els.confirmTitle.textContent = title;
      els.confirmMessage.textContent = message;
      els.confirmYesBtn.textContent = yesText;
      els.confirmYesBtn.className = danger ? 'btn btn-danger' : 'btn btn-primary';
      els.confirmModal.classList.remove('hidden');

      const cleanup = (result) => {
        els.confirmModal.classList.add('hidden');
        els.confirmYesBtn.removeEventListener('click', onYes);
        els.confirmNoBtn.removeEventListener('click', onNo);
        resolve(result);
      };
      const onYes = () => cleanup(true);
      const onNo = () => cleanup(false);

      els.confirmYesBtn.addEventListener('click', onYes);
      els.confirmNoBtn.addEventListener('click', onNo);
    });
  }

  // التبديل بين الشاشات
  function switchTab(tabName) {
    state.activeTab = tabName;
    els.navItems.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    Object.entries(els.views).forEach(([key, sec]) => {
      sec.classList.toggle('active', key === tabName);
    });
    renderAll();
  }

  function renderAll() {
    updateFoodSuggestions();
    renderTodayView();
    renderHistoryView();
    renderStatsView();
    renderBackupView();
  }

  function updateFoodSuggestions() {
    const freq = new Map();
    for (const meal of state.meals.values()) {
      freq.set(meal.foodName, (freq.get(meal.foodName) || 0) + 1);
    }
    const sorted = Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ar'))
      .slice(0, 60);

    els.foodSuggestions.innerHTML = sorted
      .map(([name]) => `<option value="${escapeHtml(name)}"></option>`)
      .join('');
  }

  // 1. عرض شاشة اليوم
  function renderTodayView() {
    const date = state.todayDate;
    const defaultToday = getDefault2027Today();

    els.todayDateLabel.textContent = formatArabicDate(date);
    els.todayDatePicker.value = date;
    els.todayPrevBtn.disabled = date <= MIN_DATE;
    els.todayNextBtn.disabled = date >= MAX_DATE;
    els.todayResetBtn.classList.toggle('hidden', date === defaultToday);

    let count = 0;
    const html = MEAL_ORDER.map((typeKey) => {
      const typeInfo = MEAL_TYPES[typeKey];
      const id = makeMealId(date, typeKey);
      const meal = state.meals.get(id);

      if (!meal) {
        return `
          <article class="meal-slot-card empty-slot">
            <div class="slot-header">
              <div class="slot-title-wrap">
                <span class="slot-icon" aria-hidden="true">${typeInfo.icon}</span>
                <span class="slot-name">${typeInfo.label}</span>
              </div>
              <button type="button" class="btn btn-sm btn-primary" data-action="add-slot" data-date="${date}" data-meal-type="${typeKey}">
                + تسجيل ${typeInfo.label}
              </button>
            </div>
            <p class="muted-text">لم تُسجل وجبة ${typeInfo.label} بعد (يمكن تركها فارغة).</p>
          </article>
        `;
      }

      count++;
      const sourceLabel = MEAL_SOURCES[meal.source]?.label || meal.source;
      return `
        <article class="meal-slot-card">
          <div class="slot-header">
            <div class="slot-title-wrap">
              <span class="slot-icon" aria-hidden="true">${typeInfo.icon}</span>
              <span class="slot-name">${typeInfo.label}</span>
            </div>
            <div class="slot-actions">
              <button type="button" class="btn btn-sm btn-outline" data-action="edit-meal" data-id="${meal.id}">تعديل</button>
              <button type="button" class="btn btn-sm btn-danger-ghost" data-action="delete-meal" data-id="${meal.id}">حذف</button>
            </div>
          </div>
          <h3 class="meal-food-title">${escapeHtml(meal.foodName)}</h3>
          <div class="meal-badges-row">
            <span class="badge">${escapeHtml(sourceLabel)}</span>
            <span class="stars-inline" aria-label="التقييم ${meal.rating} من 5">${renderStarsText(meal.rating)}</span>
            <span class="muted-text">(${meal.rating}/5)</span>
          </div>
          ${meal.notes ? `<p class="meal-notes-box">${escapeHtml(meal.notes)}</p>` : ''}
        </article>
      `;
    }).join('');

    els.todaySummary.textContent = `${count} / 3 وجبات مسجلة`;
    els.todaySlots.innerHTML = html;
  }

  // 2. عرض شاشة السجل والتقويم
  function renderHistoryView() {
    renderCalendar();
    renderHistoryList();
  }

  function renderCalendar() {
    const monthIdx = state.calMonth;
    els.calMonthSelect.value = String(monthIdx);
    els.calPrevMonth.disabled = monthIdx <= 0;
    els.calNextMonth.disabled = monthIdx >= 11;

    // حساب أيام الشهر (السبت = العمود الأول)
    const firstDay = new Date(YEAR, monthIdx, 1);
    const daysInMonth = new Date(YEAR, monthIdx + 1, 0).getDate();
    // تحويل getDay() [0=الأحد..6=السبت] إلى [0=السبت..6=الجمعة]
    const leadingBlanks = (firstDay.getDay() + 1) % 7;

    // تجميع عدد الوجبات لكل يوم في الشهر
    const dayCounts = new Map();
    const monthPrefix = `${YEAR}-${String(monthIdx + 1).padStart(2, '0')}-`;
    for (const meal of state.meals.values()) {
      if (meal.date.startsWith(monthPrefix)) {
        dayCounts.set(meal.date, (dayCounts.get(meal.date) || 0) + 1);
      }
    }

    const todayIso = getDefault2027Today();
    let cellsHtml = '';
    for (let i = 0; i < leadingBlanks; i++) {
      cellsHtml += `<div class="cal-cell blank" aria-hidden="true"></div>`;
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${monthPrefix}${String(d).padStart(2, '0')}`;
      const count = dayCounts.get(iso) || 0;
      const isSelected = state.selectedCalDate === iso;
      const isToday = iso === todayIso;
      const classes = [
        'cal-cell',
        count > 0 ? 'has-meals' : '',
        isSelected ? 'selected' : '',
        isToday ? 'is-today' : ''
      ].filter(Boolean).join(' ');

      const dots = count > 0
        ? Array.from({ length: Math.min(count, 3) }, () => '<span class="cal-dot"></span>').join('')
        : '';

      cellsHtml += `
        <button type="button" class="${classes}" data-cal-date="${iso}" aria-label="${formatArabicDate(iso)} - ${count} وجبات">
          <span class="cal-day-num">${d}</span>
          <span class="cal-dots" aria-hidden="true">${dots}</span>
        </button>
      `;
    }

    els.calGrid.innerHTML = cellsHtml;

    if (state.selectedCalDate) {
      els.calSelectedBanner.classList.remove('hidden');
      els.calSelectedBanner.innerHTML = `
        <span>عرض وجبات: ${formatArabicDate(state.selectedCalDate)}</span>
        <button type="button" id="cal-clear-selection" class="chip-btn">عرض الكل</button>
      `;
    } else {
      els.calSelectedBanner.classList.add('hidden');
      els.calSelectedBanner.innerHTML = '';
    }
  }

  function renderHistoryList() {
    const queryNorm = normalizeArabicForSearch(state.historySearch);
    const activeDate = state.selectedCalDate || state.historyDateFilter;

    els.historyDateFilter.value = state.historyDateFilter;
    els.historyClearDate.classList.toggle('hidden', !state.historyDateFilter);
    els.historySortBtn.textContent = state.historySortDesc ? 'الأحدث أولاً' : 'الأقدم أولاً';

    let items = Array.from(state.meals.values()).filter((meal) => {
      if (state.historyMealFilter !== 'all' && meal.mealType !== state.historyMealFilter) {
        return false;
      }
            if (activeDate && meal.date !== activeDate) {
        return false;
      }
      if (queryNorm) {
        const hay = normalizeArabicForSearch(`${meal.foodName} ${meal.notes}`);
        if (!hay.includes(queryNorm)) return false;
      }
      return true;
    });

    items.sort((a, b) => {
      const cmpDate = a.date.localeCompare(b.date);
      if (cmpDate !== 0) return state.historySortDesc ? -cmpDate : cmpDate;
      const orderA = MEAL_ORDER.indexOf(a.mealType);
      const orderB = MEAL_ORDER.indexOf(b.mealType);
      return state.historySortDesc ? orderB - orderA : orderA - orderB;
    });

    els.historyCount.textContent = `${items.length} وجبة`;

    if (items.length === 0) {
      els.historyList.innerHTML = `
        <div class="card empty-state-card">
          <p class="muted-text">لا توجد وجبات مطابقة للبحث أو الفلتر الحالي.</p>
        </div>
      `;
      return;
    }

    els.historyList.innerHTML = items.map((meal) => {
      const typeInfo = MEAL_TYPES[meal.mealType];
      const sourceLabel = MEAL_SOURCES[meal.source]?.label || meal.source;
      return `
        <article class="history-item-card">
          <div class="history-item-top">
            <div>
              <span class="badge badge-soft">${typeInfo.icon} ${typeInfo.label}</span>
              <span class="muted-text">${escapeHtml(formatArabicDate(meal.date))}</span>
            </div>
            <div class="slot-actions">
              <button type="button" class="btn btn-sm btn-outline" data-action="edit-meal" data-id="${meal.id}">تعديل</button>
              <button type="button" class="btn btn-sm btn-danger-ghost" data-action="delete-meal" data-id="${meal.id}">حذف</button>
            </div>
          </div>
          <h3 class="meal-food-title">${escapeHtml(meal.foodName)}</h3>
          <div class="meal-badges-row">
            <span class="badge">${escapeHtml(sourceLabel)}</span>
            <span class="stars-inline">${renderStarsText(meal.rating)}</span>
            <span class="muted-text">(${meal.rating}/5)</span>
          </div>
          ${meal.notes ? `<p class="meal-notes-box">${escapeHtml(meal.notes)}</p>` : ''}
        </article>
      `;
    }).join('');
  }

  // 3. عرض شاشة الإحصائيات لعام 2027
  function computeStats() {
    const all = Array.from(state.meals.values()).filter((m) => isValid2027Date(m.date));
    const totalMeals = all.length;

    const dishCounts = new Map(); // normalizedKey -> { name, count, ratingSum, ratingCount }
    const byMealType = {
      breakfast: new Map(),
      lunch: new Map(),
      dinner: new Map()
    };
    const monthlyCounts = Array(12).fill(0);
    const monthlyDishes = Array.from({ length: 12 }, () => new Set());

    for (const meal of all) {
      const key = normalizeArabicForSearch(meal.foodName);
      if (!dishCounts.has(key)) {
        dishCounts.set(key, { name: meal.foodName, count: 0, ratingSum: 0, ratingCount: 0 });
      }
      const dEntry = dishCounts.get(key);
      dEntry.count += 1;
      dEntry.ratingSum += meal.rating;
      dEntry.ratingCount += 1;

      const typeMap = byMealType[meal.mealType];
      typeMap.set(key, {
        name: meal.foodName,
        count: (typeMap.get(key)?.count || 0) + 1
      });

      const mIdx = Number(meal.date.slice(5, 7)) - 1;
      monthlyCounts[mIdx] += 1;
      monthlyDishes[mIdx].add(key);
    }

    const ranking = Array.from(dishCounts.values())
      .sort((a, b) => b.count - a.count || (b.ratingSum / b.ratingCount) - (a.ratingSum / a.ratingCount) || a.name.localeCompare(b.name, 'ar'));

    const maxFreq = ranking.length ? ranking[0].count : 0;
    const foodOfYearTies = maxFreq > 0 ? ranking.filter((d) => d.count === maxFreq) : [];

    const topRated = Array.from(dishCounts.values())
      .map((d) => ({ name: d.name, avg: d.ratingSum / d.ratingCount, count: d.count }))
      .sort((a, b) => b.avg - a.avg || b.count - a.count || a.name.localeCompare(b.name, 'ar'))
      .slice(0, 5);

    let mostVariedMonth = null;
    let maxVariety = 0;
    for (let i = 0; i < 12; i++) {
      const v = monthlyDishes[i].size;
      if (v > maxVariety) {
        maxVariety = v;
        mostVariedMonth = i;
      }
    }

    const topByType = (typeKey) => {
      const arr = Array.from(byMealType[typeKey].values()).sort((a, b) => b.count - a.count);
      return arr[0] || null;
    };

    return {
      totalMeals,
      distinctDishes: dishCounts.size,
      mostFrequent: ranking[0] || null,
      ranking,
      foodOfYearTies,
      maxFreq,
      topRated,
      monthlyCounts,
      monthlyVariety: monthlyDishes.map((s) => s.size),
      mostVariedMonth,
      maxVariety,
      topBreakfast: topByType('breakfast'),
      topLunch: topByType('lunch'),
      topDinner: topByType('dinner')
    };
  }

  function renderStatsView() {
    const s = computeStats();

    if (s.totalMeals === 0) {
      els.statsContent.innerHTML = `
        <div class="card empty-state-card">
          <h3 class="card-title">لا توجد بيانات بعد لعام 2027</h3>
          <p class="muted-text">ابدأ بتسجيل وجباتك من شاشة «اليوم» وستظهر الإحصائيات والترتيب تلقائياً.</p>
        </div>
      `;
      return;
    }

    const maxMonthCount = Math.max(...s.monthlyCounts, 1);
    const monthsBarsHtml = s.monthlyCounts.map((cnt, idx) => {
      const pct = Math.round((cnt / maxMonthCount) * 100);
      return `
        <div class="bar-row">
          <span class="bar-label">${MONTHS_AR[idx]}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
          <span class="bar-val">${cnt}</span>
        </div>
      `;
    }).join('');

    const rankingHtml = s.ranking.slice(0, 15).map((item, i) => {
      const avg = (item.ratingSum / item.ratingCount).toFixed(1);
      return `
        <li class="rank-item">
          <span class="rank-num">#${i + 1}</span>
          <span class="rank-name">${escapeHtml(item.name)}</span>
          <span class="rank-meta">${item.count} مرة · ★ ${avg}</span>
        </li>
      `;
    }).join('');

    const topRatedHtml = s.topRated.map((item) => `
      <li class="rank-item">
        <span class="rank-name">${escapeHtml(item.name)}</span>
        <span class="rank-meta">★ ${item.avg.toFixed(1)} (${item.count})</span>
      </li>
    `).join('');

    const yearFoodText = s.foodOfYearTies.length
      ? `${s.foodOfYearTies.map((d) => escapeHtml(d.name)).join(' ، ')} (${s.maxFreq} مرات${s.foodOfYearTies.length > 1 ? ' - تعادل' : ''})`
      : '—';

    els.statsContent.innerHTML = `
      <div class="stats-kpi-grid">
        <div class="card kpi-card">
          <span class="muted-text">إجمالي الوجبات</span>
          <strong class="kpi-num">${s.totalMeals}</strong>
        </div>
        <div class="card kpi-card">
          <span class="muted-text">عدد الأطباق المختلفة</span>
          <strong class="kpi-num">${s.distinctDishes}</strong>
        </div>
      </div>

      <div class="card">
        <h3 class="card-title">أكلة العام 2027</h3>
        <p class="highlight-stat">${yearFoodText}</p>
        <p class="muted-text">الشهر الأكثر تنوعاً: ${s.mostVariedMonth !== null ? `${MONTHS_AR[s.mostVariedMonth]} (${s.maxVariety} أطباق مختلفة)` : '—'}</p>
      </div>

      <div class="card">
        <h3 class="card-title">الأكثر تكراراً حسب الوجبة</h3>
        <ul class="clean-list">
          <li><strong>☀️ الفطور:</strong> ${s.topBreakfast ? `${escapeHtml(s.topBreakfast.name)} (${s.topBreakfast.count})` : 'لا يوجد'}</li>
          <li><strong>🍽️ الغداء:</strong> ${s.topLunch ? `${escapeHtml(s.topLunch.name)} (${s.topLunch.count})` : 'لا يوجد'}</li>
          <li><strong>🌙 العشاء:</strong> ${s.topDinner ? `${escapeHtml(s.topDinner.name)} (${s.topDinner.count})` : 'لا يوجد'}</li>
        </ul>
      </div>

      <div class="card">
        <h3 class="card-title">الإحصائيات الشهرية (2027)</h3>
        <div class="bars-list">${monthsBarsHtml}</div>
      </div>

      <div class="card">
        <h3 class="card-title">ترتيب الأطباق حسب التكرار</h3>
        <ol class="rank-list">${rankingHtml}</ol>
      </div>

      <div class="card">
        <h3 class="card-title">الأعلى تقييماً</h3>
        <ol class="rank-list">${topRatedHtml}</ol>
      </div>
    `;
  }

  // 4. عرض شاشة النسخ الاحتياطي
  function renderBackupView() {
    els.backupTotalCount.textContent = String(state.meals.size);
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    if (isStandalone) {
      els.pwaStatusText.textContent = 'التطبيق مثبت ويعمل في وضع التطبيق المستقل (Offline Ready).';
    } else if ('serviceWorker' in navigator) {
      els.pwaStatusText.textContent = 'العمل بدون إنترنت مفعّل عبر Service Worker بعد التحميل الأول.';
    } else {
      els.pwaStatusText.textContent = 'البيانات محفوظة محلياً على هذا الجهاز.';
    }

    const canPrompt = Boolean(state.deferredInstallPrompt) && !isStandalone;
    els.btnInstallPwa.classList.toggle('hidden', !canPrompt);
    els.headerInstallBtn.classList.toggle('hidden', !canPrompt);
  }
  // المودالات: إضافة / تعديل / حذف وجبة
  let activeMealContext = { mode: 'create', id: null };

  function setFormSource(sourceKey) {
    state.formSource = MEAL_SOURCES[sourceKey] ? sourceKey : 'home';
    els.mealSourceGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.source === state.formSource);
    });
  }

  function setFormRating(rating) {
    const r = Math.max(0, Math.min(5, Number(rating) || 0));
    state.formRating = r;
    els.mealRatingGroup.querySelectorAll('.star-btn').forEach((btn) => {
      const val = Number(btn.dataset.rating);
      btn.classList.toggle('active', val <= r);
    });
    const labels = {
      0: 'اختر التقييم',
      1: 'سيئة جداً (1/5)',
      2: 'مقبولة (2/5)',
      3: 'جيدة (3/5)',
      4: 'جيدة جداً (4/5)',
      5: 'ممتازة (5/5)'
    };
    els.mealRatingLabel.textContent = labels[r];
  }

  function openMealModal({ mode = 'create', id = null, date = null, mealType = 'breakfast' }) {
    els.mealFormError.classList.add('hidden');
    els.mealFormError.textContent = '';
    activeMealContext = { mode, id };

    if (mode === 'edit' && id && state.meals.has(id)) {
      const meal = state.meals.get(id);
      els.mealModalTitle.textContent = 'تعديل وجبة';
      els.mealFoodName.value = meal.foodName;
      els.mealDate.value = meal.date;
      els.mealDate.disabled = true;
      els.mealType.value = meal.mealType;
      els.mealType.disabled = true;
      setFormSource(meal.source);
      setFormRating(meal.rating);
      els.mealNotes.value = meal.notes || '';
    } else {
      els.mealModalTitle.textContent = 'إضافة وجبة';
      els.mealFoodName.value = '';
      const targetDate = isValid2027Date(date) ? date : state.todayDate;
      els.mealDate.value = targetDate;
      els.mealDate.disabled = false;
      els.mealType.value = MEAL_TYPES[mealType] ? mealType : 'breakfast';
      els.mealType.disabled = false;
      setFormSource('home');
      setFormRating(0);
      els.mealNotes.value = '';
    }

    els.mealModal.classList.remove('hidden');
    setTimeout(() => els.mealFoodName.focus(), 50);
  }

  function closeMealModal() {
    els.mealModal.classList.add('hidden');
    els.mealDate.disabled = false;
    els.mealType.disabled = false;
  }

  async function handleMealFormSubmit(e) {
    e.preventDefault();
    const foodName = normalizeDishKey(els.mealFoodName.value);
    const date = els.mealDate.value;
    const mealType = els.mealType.value;
    const source = state.formSource;
    const rating = state.formRating;
    const notes = els.mealNotes.value.trim();

    if (!foodName) {
      showFormError('اكتب اسم الأكلة أولاً.');
      return;
    }
    if (!isValid2027Date(date)) {
      showFormError('التاريخ يجب أن يكون داخل عام 2027 (من 2027-01-01 إلى 2027-12-31).');
      return;
    }
    if (!MEAL_TYPES[mealType]) {
      showFormError('اختر نوع الوجبة.');
      return;
    }
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      showFormError('اختر التقييم من 1 إلى 5 نجوم.');
      return;
    }

    const id = makeMealId(date, mealType);
    const existing = state.meals.get(id);

    if (activeMealContext.mode === 'create' && existing) {
      const ok = await showConfirm({
        title: 'وجبة مسجلة مسبقاً',
        message: `يوجد بالفعل ${MEAL_TYPES[mealType].label} مسجل بتاريخ ${formatArabicDate(date)} (${existing.foodName}). هل تريد استبداله؟`,
        yesText: 'نعم، استبدال',
        danger: false
      });
      if (!ok) return;
    }

    const record = sanitizeMealRecord({ id, date, mealType, foodName, source, rating, notes });
    if (!record) {
      showFormError('تعذر حفظ البيانات، تحقق من الحقول.');
      return;
    }

    await persistPutMeal(record);
    closeMealModal();
    renderAll();
    showToast(activeMealContext.mode === 'edit' ? 'تم تحديث الوجبة' : 'تم حفظ الوجبة');
  }

  function showFormError(msg) {
    els.mealFormError.textContent = msg;
    els.mealFormError.classList.remove('hidden');
  }

  async function handleDeleteMeal(id) {
    const meal = state.meals.get(id);
    if (!meal) return;
    const ok = await showConfirm({
      title: 'حذف وجبة',
      message: `هل تريد حذف «${meal.foodName}» من ${MEAL_TYPES[meal.mealType].label} بتاريخ ${formatArabicDate(meal.date)}؟`,
      yesText: 'حذف',
      danger: true
    });
    if (!ok) return;
    await persistDeleteMeal(id);
    renderAll();
    showToast('تم حذف الوجبة');
  }

  // التصدير والاستيراد (JSON & CSV)
  function downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportJson() {
    const meals = Array.from(state.meals.values()).sort((a, b) => a.id.localeCompare(b.id));
    const payload = {
      app: 'amr-food-diary-2027',
      year: YEAR,
      exportedAt: new Date().toISOString(),
      meals
    };
    downloadFile(JSON.stringify(payload, null, 2), 'amr-food-diary-2027.json', 'application/json;charset=utf-8');
    showToast('تم تصدير النسخة الاحتياطية (JSON)');
  }

  function escapeCsvCell(val) {
    const s = String(val ?? '');
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
  }

  function exportCsv() {
    const meals = Array.from(state.meals.values()).sort((a, b) => a.id.localeCompare(b.id));
    const header = ['التاريخ', 'الوجبة', 'اسم الأكلة', 'المصدر', 'التقييم', 'ملاحظات'];
    const rows = meals.map((m) => [
      m.date,
      MEAL_TYPES[m.mealType]?.label || m.mealType,
      m.foodName,
      MEAL_SOURCES[m.source]?.label || m.source,
      m.rating,
      m.notes || ''
    ]);
    const csv = '\uFEFF' + [header, ...rows].map((r) => r.map(escapeCsvCell).join(',')).join('\r\n');
    downloadFile(csv, 'amr-food-diary-2027.csv', 'text/csv;charset=utf-8');
    showToast('تم تصدير جدول البيانات (CSV)');
  }

  function handleImportFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        const rawList = Array.isArray(parsed) ? parsed : parsed?.meals;
        if (!Array.isArray(rawList)) {
          showToast('ملف JSON غير صالح');
          return;
        }
        const validMap = new Map();
        for (const item of rawList) {
          const clean = sanitizeMealRecord(item);
          if (clean) validMap.set(clean.id, clean);
        }
        const validMeals = Array.from(validMap.values());
        if (validMeals.length === 0) {
          showToast('لا توجد وجبات صالحة لعام 2027 في الملف');
          return;
        }
        state.pendingImportMeals = validMeals;
        els.importSummaryText.textContent = `تم العثور على ${validMeals.length} وجبة صالحة لعام 2027. اختر طريقة الاستيراد:`;
        els.importModal.classList.remove('hidden');
      } catch (_) {
        showToast('تعذر قراءة ملف JSON');
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  function closeImportModal() {
    els.importModal.classList.add('hidden');
    state.pendingImportMeals = null;
  }

  // حالة الشبكة و PWA
  function updateNetworkStatus() {
    const online = navigator.onLine;
    els.networkStatus.textContent = online
      ? 'متصل — جاهز للعمل بدون إنترنت'
      : 'وضع عدم الاتصال — البيانات محفوظة محلياً';
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      });
    }
  }

  // ربط الأحداث
  function bindEvents() {
    els.navItems.forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // شاشة اليوم
    els.todayPrevBtn.addEventListener('click', () => {
      state.todayDate = shiftDate(state.todayDate, -1);
      renderTodayView();
    });
    els.todayNextBtn.addEventListener('click', () => {
      state.todayDate = shiftDate(state.todayDate, 1);
      renderTodayView();
    });
    els.todayDatePicker.addEventListener('change', (e) => {
      if (isValid2027Date(e.target.value)) {
        state.todayDate = e.target.value;
        renderTodayView();
      }
    });
    els.todayResetBtn.addEventListener('click', () => {
      state.todayDate = getDefault2027Today();
      renderTodayView();
    });

    const onMealActionClick = (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'add-slot') {
        openMealModal({ mode: 'create', date: btn.dataset.date, mealType: btn.dataset.mealType });
      } else if (action === 'edit-meal') {
        openMealModal({ mode: 'edit', id: btn.dataset.id });
      } else if (action === 'delete-meal') {
        handleDeleteMeal(btn.dataset.id);
      }
    };
    els.todaySlots.addEventListener('click', onMealActionClick);
    els.historyList.addEventListener('click', onMealActionClick);

    // التقويم والسجل
    els.calPrevMonth.addEventListener('click', () => {
      if (state.calMonth > 0) {
        state.calMonth -= 1;
        renderCalendar();
      }
    });
    els.calNextMonth.addEventListener('click', () => {
      if (state.calMonth < 11) {
        state.calMonth += 1;
        renderCalendar();
      }
    });
    els.calMonthSelect.addEventListener('change', (e) => {
      state.calMonth = Number(e.target.value) || 0;
      renderCalendar();
    });
    els.calGrid.addEventListener('click', (e) => {
      const cell = e.target.closest('[data-cal-date]');
      if (!cell) return;
      const clicked = cell.dataset.calDate;
      state.selectedCalDate = state.selectedCalDate === clicked ? null : clicked;
      renderHistoryView();
    });
    els.calSelectedBanner.addEventListener('click', (e) => {
      if (e.target.id === 'cal-clear-selection') {
        state.selectedCalDate = null;
        renderHistoryView();
      }
    });

    els.historySearch.addEventListener('input', (e) => {
      state.historySearch = e.target.value;
      renderHistoryList();
    });
    els.historyDateFilter.addEventListener('change', (e) => {
      state.historyDateFilter = isValid2027Date(e.target.value) ? e.target.value : '';
      state.selectedCalDate = null;
      renderHistoryView();
    });
    els.historyClearDate.addEventListener('click', () => {
      state.historyDateFilter = '';
      state.selectedCalDate = null;
      renderHistoryView();
    });
    els.historySortBtn.addEventListener('click', () => {
      state.historySortDesc = !state.historySortDesc;
      renderHistoryList();
    });
    els.historyMealFilters.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-meal-filter]');
      if (!chip) return;
      state.historyMealFilter = chip.dataset.mealFilter;
      els.historyMealFilters.querySelectorAll('.filter-chip').forEach((c) => {
        c.classList.toggle('active', c === chip);
      });
      renderHistoryList();
    });
    els.historyAddBtn.addEventListener('click', () => {
      openMealModal({ mode: 'create', date: state.selectedCalDate || state.todayDate, mealType: 'lunch' });
    });

    // نموذج الوجبة
    els.mealModalClose.addEventListener('click', closeMealModal);
    els.mealModalCancel.addEventListener('click', closeMealModal);
    els.mealModal.addEventListener('click', (e) => {
      if (e.target === els.mealModal) closeMealModal();
    });
    els.mealSourceGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-source]');
      if (btn) setFormSource(btn.dataset.source);
    });
    els.mealRatingGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-rating]');
      if (btn) setFormRating(btn.dataset.rating);
    });
    els.mealForm.addEventListener('submit', handleMealFormSubmit);

    // النسخ الاحتياطي والاستيراد
    els.btnExportJson.addEventListener('click', exportJson);
    els.btnExportCsv.addEventListener('click', exportCsv);
    els.btnImportJson.addEventListener('click', () => els.importFileInput.click());
    els.importFileInput.addEventListener('change', handleImportFile);

    els.importModalClose.addEventListener('click', closeImportModal);
    els.importCancelBtn.addEventListener('click', closeImportModal);
    els.importMergeBtn.addEventListener('click', async () => {
      if (!state.pendingImportMeals) return;
      const merged = new Map(state.meals);
      state.pendingImportMeals.forEach((m) => merged.set(m.id, m));
      await persistReplaceAllMeals(Array.from(merged.values()));
      closeImportModal();
      renderAll();
      showToast('تم دمج النسخة الاحتياطية');
    });
    els.importReplaceBtn.addEventListener('click', async () => {
      if (!state.pendingImportMeals) return;
      await persistReplaceAllMeals(state.pendingImportMeals);
      closeImportModal();
      renderAll();
      showToast('تم استبدال البيانات بالنسخة الاحتياطية');
    });

    els.btnClearAll.addEventListener('click', async () => {
      if (state.meals.size === 0) {
        showToast('لا توجد بيانات لحذفها');
        return;
      }
      const ok = await showConfirm({
        title: 'مسح جميع البيانات',
        message: 'سيتم حذف جميع وجبات عام 2027 نهائياً من هذا الهاتف. هل أنت متأكد؟',
        yesText: 'مسح الكل',
        danger: true
      });
      if (!ok) return;
      await persistReplaceAllMeals([]);
      state.selectedCalDate = null;
      renderAll();
      showToast('تم مسح جميع البيانات');
    });

    // تثبيت PWA والشبكة
    const triggerInstall = async () => {
      if (!state.deferredInstallPrompt) return;
      state.deferredInstallPrompt.prompt();
      await state.deferredInstallPrompt.userChoice.catch(() => {});
      state.deferredInstallPrompt = null;
      renderBackupView();
    };
    els.btnInstallPwa.addEventListener('click', triggerInstall);
    els.headerInstallBtn.addEventListener('click', triggerInstall);

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      renderBackupView();
    });
    window.addEventListener('appinstalled', () => {
      state.deferredInstallPrompt = null;
      renderBackupView();
      showToast('تم تثبيت التطبيق');
    });
    window.addEventListener('online', updateNetworkStatus);
    window.addEventListener('offline', updateNetworkStatus);
  }

  async function init() {
    updateNetworkStatus();
    bindEvents();
    registerServiceWorker();
    await loadAllMealsFromStorage();
    renderAll();
  }

  init();
})();

