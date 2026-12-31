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
      if (a
