/*
 * app.js — 入試問題ライブラリのUI・状態管理・イベント処理
 * 依存: core.js (window.ExamCore), KaTeX + mhchem + auto-render
 */
(function () {
  'use strict';

  var C = window.ExamCore;
  var h = C.h;
  var icon = C.icon;
  var clear = C.clear;
  var setText = C.setText;

  var PAGE_SIZE = 12;

  var WRITE_ERROR_MESSAGE = 'ブラウザの保存領域に書き込めませんでした（容量不足やプライベートモードの可能性があります）。OneDriveへの保存状況は画面上部をご確認ください。大切なデータは「JSONバックアップ」で保存してください。';
  var READ_UNAVAILABLE_MESSAGE = 'ブラウザの保存領域を利用できないため、OneDriveへの保存状況は画面上部をご確認ください。大切なデータは「JSONバックアップ」で保存してください。';
  var CORRUPT_MESSAGE = '保存データを読み込めなかったため、個人データを空の状態で表示しています。このまま問題を登録・編集・削除すると、以前の保存データは上書きされます。';

  var FIELD_ID_MAP = {
    subject: 'qSubject',
    kind: 'qKind',
    title: 'qTitle',
    university: 'qUniversity',
    year: 'qYear',
    faculty: 'qFaculty',
    field: 'qField',
    difficulty: 'qDifficulty',
    source: 'qSource',
    tags: 'qTags',
    question: 'qQuestion',
    answer: 'qAnswer'
  };

  function emptyFilters() {
    return {
      subjects: [], courses: [],
      universities: [],
      yearFrom: '',
      yearTo: '',
      fields: [],
      difficulties: [],
      kinds: [],
      onlyKomon: false,
      keyword: '',
      keywordMode: 'and'
    };
  }

  var state = {
    questions: [],
    catalog: [],
    lists: [],
    filters: emptyFilters(),
    sort: 'year-desc',
    selectedId: null,
    answerOpen: false,
    visibleCount: PAGE_SIZE,
    currentResults: [],
    view: 'list',
    drawerOpen: false,
    loaded: false
  };

  var modal = {
    formOpen: false,
    editingId: null,
    helpOpen: false,
    confirmOpen: false,
    viewerOpen: false,
    listsOpen: false,
    listsLastFocus: null,
    selectedListId: null,
    listSearchTimer: null,
    formDirty: false,
    formLastFocus: null,
    helpLastFocus: null,
    previewTimer: null,
    keywordTimer: null,
    composing: false,
    confirm: { onConfirm: null, returnFocus: null, priorModal: null }
  };

  var CATALOG_ID_PREFIX = 'uee:';
  /* 小問集合（独立小問のみの大問）ID一覧（assets/js/komon.js 生成データ） */
  var KOMON_IDS = (function () {
    var src = window.EXAM_KOMON || {};
    var lookup = { math: Object.create(null), chem: Object.create(null) };
    (Array.isArray(src.math) ? src.math : []).forEach(function (id) { lookup.math[id] = true; });
    (Array.isArray(src.chem) ? src.chem : []).forEach(function (id) { lookup.chem[id] = true; });
    return lookup;
  })();
  var CHEM_SOURCE_CONFIGS = {
    'chem-univ': {
      key: 'chem-univ',
      globalName: 'CHEM_UNIV',
      idPrefix: 'chem-univ:',
      basePath: 'assets/chem-univ/',
      label: '化学過去問（大学）',
      badge: '化学・大学'
    },
    'chem-center': {
      key: 'chem-center',
      globalName: 'CHEM_CENTER',
      idPrefix: 'chem-center:',
      basePath: 'assets/chem-center/',
      label: '化学過去問（センター）',
      badge: '化学・センター'
    }
  };
  var VIEWER_ZOOM_STEPS = [1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
  var viewerState = {
    question: null,
    zoom: 1,
    baseWidth: 0,
    imageLoaded: false,
    lastFocus: null,
    pageUrls: [],
    pageIndex: 0
  };
  var detailPageMemory = Object.create(null);

  var dom = {};

  function cacheDom() {
    [
      'appShell', 'appHeader', 'workspace', 'searchPanel', 'openSearchBtn', 'closeSearchBtn', 'drawerOverlay',
      'drawerApplyBtn', 'drawerApplyCount', 'searchScroll', 'keywordInput', 'keywordClearBtn', 'keywordHelp',
      'subjectFilters', 'courseFilters', 'universityFilters', 'fieldFilters', 'difficultyFilters', 'kindFilters', 'onlyKomonFilter',
      'yearFrom', 'yearTo', 'sortSelect', 'activeCount', 'filterToggleCount', 'resetFiltersBtn',
      'resultsPanel', 'resultsHeading', 'resultsCount', 'resultsScroll', 'resultsList', 'resultsEmpty',
      'resultsAnnouncer', 'emptyTitle', 'emptyText', 'emptyNewBtn', 'emptyNewLabel', 'emptyResetBtn',
      'loadMoreWrap', 'loadMoreBtn', 'resultsFootnote', 'activeFilters',
      'detailPanel', 'detailScroll', 'detailContent', 'detailBackBtn', 'headerCount', 'helpBtn', 'newQuestionBtn',
      'storageNotice', 'storageNoticeText', 'toastRegion',
      'backupBtn', 'restoreBtn', 'restoreFileInput',
      'universityList', 'facultyList', 'fieldList',
      'formModal', 'formModalTitle', 'formModalEyebrow', 'questionForm', 'formBody', 'formErrorSummary',
      'formSubmitBtn', 'formFootNote', 'sourceReq', 'qSubject', 'qKind', 'qTitle', 'qUniversity', 'qYear',
      'qFaculty', 'qField', 'qDifficulty', 'qSource', 'qTags', 'qQuestion', 'qAnswer',
      'previewMeta', 'previewTitle', 'previewQuestion', 'previewAnswer',
      'confirmModal', 'confirmIcon', 'confirmTitle', 'confirmMessage', 'confirmOkBtn', 'confirmCancelBtn',
      'helpModal', 'viewerModal', 'viewerTitle', 'viewerBody', 'viewerStage', 'viewerImage', 'viewerError',
      'viewerLinks', 'viewerZoomInBtn', 'viewerZoomOutBtn', 'viewerZoomResetBtn', 'viewerZoomLabel',
      'viewerPrevBtn', 'viewerNextBtn', 'viewerPageLabel',
      'listBtn', 'listModal', 'listSelect', 'listCreateBtn', 'listRenameBtn', 'listDeleteBtn',
      'listRenameBox', 'listRenameInput', 'listRenameCancelBtn', 'listRenameSaveBtn',
      'listBulkAddBtn', 'listItems', 'listItemsCount', 'listItemsEmpty',
      'listSearchInput', 'listSearchResults', 'listPrintBtn', 'listItemsHeading'
    ].forEach(function (id) {
      dom[id] = document.getElementById(id);
    });
  }

  /* ------------------------------------------------------------------------
     過去問カタログ（U-mathDB数学・化学／読み取り専用・個人データと分離）
     ------------------------------------------------------------------------ */

  function safeExternalUrl(value) {
    var text = C.singleLine(value);
    if (!text) return '';
    try {
      var parsed = new URL(text);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href;
    } catch (error) { /* invalid URL */ }
    return '';
  }

  function safeRelativeSvgUrl(basePath, filename) {
    var text = String(filename === null || filename === undefined ? '' : filename)
      .replace(/[\r\n\t]+/g, '')
      .trim()
      .replace(/\\/g, '/');
    if (!text) return '';
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(text) || text.charAt(0) === '/') return '';
    var parts = [];
    var valid = true;
    text.split('/').forEach(function (part) {
      if (!valid || !part || part === '.') return;
      if (part === '..') {
        valid = false;
        return;
      }
      parts.push(part);
    });
    if (!valid || !parts.length) return '';
    return basePath + parts.map(encodeURIComponent).join('/');
  }

  function normalizeChemPages(rawPages, basePath) {
    var pages = [];
    var urls = [];
    var seen = Object.create(null);
    if (!Array.isArray(rawPages)) return { pages: pages, urls: urls };
    rawPages.forEach(function (raw) {
      if (typeof raw !== 'string' && typeof raw !== 'number') return;
      var name = String(raw).replace(/[\r\n\t]+/g, '').trim().replace(/\\/g, '/');
      if (!name || seen[name]) return;
      var url = safeRelativeSvgUrl(basePath, name);
      if (!url) return;
      seen[name] = true;
      pages.push(name);
      urls.push(url);
    });
    return { pages: pages, urls: urls };
  }

  function isMathCatalog(q) {
    return !!(q && q.catalog && q.catalogType === 'math');
  }

  function isChemCatalog(q) {
    return !!(q && q.catalog && q.catalogType === 'chem');
  }

  function catalogSourceLabel(q) {
    if (!q) return '過去問カタログ';
    if (q.sourceLabel) return q.sourceLabel;
    return isChemCatalog(q) ? '化学過去問カタログ' : 'U-mathDB';
  }

  function catalogSourceBadge(q) {
    if (q && q.sourceBadge) return q.sourceBadge;
    return isChemCatalog(q) ? '化学過去問' : 'U-mathDB';
  }

  function catalogPageUrls(q) {
    if (!q) return [];
    if (Array.isArray(q.pageUrls) && q.pageUrls.length) {
      return q.pageUrls.filter(function (url) { return !!url; });
    }
    if (q.svgUrl) return [q.svgUrl];
    return [];
  }

  function catalogReadOnlyMessage(q, action) {
    return catalogSourceLabel(q) + 'の過去問カタログは読み取り専用のため、' + action + 'できません。';
  }

  function multilineText(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/\r\n?/g, '\n')
      .trim();
  }

  function truncateText(text, maxLength) {
    var source = String(text || '');
    if (source.length <= maxLength) return source;
    return source.slice(0, Math.max(1, maxLength - 1)).replace(/\s+$/, '') + '…';
  }

  function normalizeCatalogTags(value) {
    var list = Array.isArray(value)
      ? value
      : (typeof value === 'string' ? value.split(/[,\n、，]+/) : []);
    var seen = Object.create(null);
    var tags = [];
    list.forEach(function (item) {
      var tag = C.singleLine(item);
      if (!tag) return;
      var key = tag.normalize('NFKC').toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      tags.push(tag);
    });
    return tags;
  }

  function mapCatalogDifficulty(value) {
    var text = C.singleLine(value).normalize('NFKC').toLowerCase();
    if (!text) return 0;
    var direct = text.match(/^(?:lv\.?|level|難易度)?\s*([1-5])$/);
    if (direct) return Number(direct[1]);
    if (/やや易|やややさ|やさしめ/.test(text)) return 2;
    if (/やや難|ややむずか/.test(text)) return 4;
    if (/標準|普通|ふつう|standard|average/.test(text)) return 3;
    if (/基礎|基本|易し|易$|やさし|簡単|easy/.test(text)) return 1;
    if (/難関|発展|難しい|むずか|難$|hard|advanced/.test(text)) return 5;
    if (/難/.test(text)) return 4;
    return 0;
  }

  var DIFFICULTY_SOURCE_LABELS = {
    ev: 'Evolton評価',
    ct: '平均点・講評推定',
    hs: '偏差値・問題推定'
  };

  function resolveCatalogDifficulty(rawId, rawDifficulty) {
    var direct = C.singleLine(rawDifficulty);
    if (direct) return { raw: direct, source: '' };
    var table = window.DIFFICULTY_EXTRA;
    if (table && Object.prototype.hasOwnProperty.call(table, rawId)) {
      var entry = table[rawId];
      if (Array.isArray(entry) && entry[0]) {
        var code = entry[1] || '';
        return { raw: C.singleLine(entry[0]), source: DIFFICULTY_SOURCE_LABELS[code] || '' };
      }
    }
    return { raw: '', source: '' };
  }

  function catalogDifficultyText(q) {
    return q && q.difficultyRaw ? q.difficultyRaw : '未設定';
  }

  function normalizeCatalog(rawList) {
    if (!Array.isArray(rawList)) return [];
    var seen = Object.create(null);
    var items = [];
    rawList.forEach(function (raw) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
      var rawId = C.singleLine(raw.id);
      if (!rawId || seen[rawId]) return;
      seen[rawId] = true;

      var yearValue = Number(raw.year);
      if (!isFinite(yearValue)) yearValue = parseInt(C.singleLine(raw.year), 10);
      var year = isFinite(yearValue) ? yearValue : 0;

      var university = C.singleLine(raw.university);
      var number = C.singleLine(raw.number);
      var faculty = C.singleLine(raw.faculty);
      var schedule = C.singleLine(raw.schedule);
      var format = C.singleLine(raw.format);
      var content = multilineText(raw.content);
      var field = C.singleLine(raw.field);
      var diffInfo = resolveCatalogDifficulty(rawId, raw.difficulty);
      var difficultyRaw = diffInfo.raw;
      var difficultySource = diffInfo.source;
      var difficulty = mapCatalogDifficulty(difficultyRaw);
      var tags = normalizeCatalogTags(raw.tags);
      var url = safeExternalUrl(raw.url);
      var pdf = safeExternalUrl(raw.pdf);
      var facultySchedule = [faculty, schedule].filter(Boolean).join('・') || '未設定';
      var contentLine = C.singleLine(content);
      var fieldTitle = field.replace(/[ \u3000]+/g, '・');
      var titleBase = fieldTitle
        ? (contentLine ? fieldTitle + '（' + contentLine + '）' : fieldTitle)
        : (contentLine || university || '入試問題');
      var title = truncateText(number ? number + '：' + titleBase : titleBase, 120);
      var searchText = [
        university, String(year), number, faculty, schedule, format, content, field,
        difficultyRaw, 'U-mathDB', tags.join(' ')
      ].filter(Boolean).join('\n');

      items.push({
        id: CATALOG_ID_PREFIX + rawId,
        catalog: true,
        catalogId: rawId,
        catalogType: 'math',
        isKomon: !!KOMON_IDS.math[rawId],
        sourceKey: 'math-uee',
        sourceLabel: 'U-mathDB',
        sourceBadge: 'U-mathDB',
        subject: 'math',
        kind: 'past',
        title: title,
        university: university || '未設定',
        year: year,
        faculty: facultySchedule,
        facultyName: faculty,
        schedule: schedule,
        number: number,
        format: format,
        content: content,
        field: field || '未設定',
        difficulty: difficulty,
        difficultyRaw: difficultyRaw,
        difficultySource: difficultySource,
        source: 'U-mathDB',
        tags: tags,
        question: searchText,
        answer: '',
        url: url,
        pdf: pdf,
        svgUrl: 'assets/uee/' + encodeURIComponent(rawId) + '.svg',
        sample: false,
        createdAt: '',
        updatedAt: ''
      });
    });
    return items;
  }

  function normalizeChemCatalog(rawList, sourceKey) {
    if (!Array.isArray(rawList)) return [];
    var config = CHEM_SOURCE_CONFIGS[sourceKey];
    if (!config) return [];
    var seen = Object.create(null);
    var items = [];
    rawList.forEach(function (raw) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
      var rawId = C.singleLine(raw.id);
      if (!rawId || !/^[A-Za-z0-9_-]+$/.test(rawId) || seen[rawId]) return;
      seen[rawId] = true;

      var yearValue = Number(raw.year);
      if (!isFinite(yearValue)) yearValue = parseInt(C.singleLine(raw.year), 10);
      var year = isFinite(yearValue) ? yearValue : 0;

      var university = C.singleLine(raw.university);
      var number = C.singleLine(raw.number);
      var faculty = C.singleLine(raw.faculty);
      var schedule = C.singleLine(raw.schedule);
      var format = C.singleLine(raw.format);
      var content = multilineText(raw.content);
      var field = C.singleLine(raw.field);
      var diffInfo = resolveCatalogDifficulty(rawId, raw.difficulty);
      var difficultyRaw = diffInfo.raw;
      var difficultySource = diffInfo.source;
      var difficulty = mapCatalogDifficulty(difficultyRaw);
      var tags = normalizeCatalogTags(raw.tags);
      var url = safeExternalUrl(raw.url);
      var pdf = safeExternalUrl(raw.pdf);
      var pageData = normalizeChemPages(raw.pages, config.basePath);
      var bookletId = C.singleLine(raw.bookletId);
      var bookletNumber = C.singleLine(raw.bookletNumber);
      var bookletLabel = C.singleLine(raw.bookletLabel);
      var bookletQuestionCount = Number(raw.bookletQuestionCount);
      if (!isFinite(bookletQuestionCount) || bookletQuestionCount < 0) bookletQuestionCount = 0;
      var questionLabel = C.singleLine(raw.questionLabel);
      var questionIndex = Number(raw.questionIndex);
      if (!isFinite(questionIndex) || questionIndex < 0) questionIndex = 0;
      var facultySchedule = [faculty, schedule].filter(Boolean).join('・') || '未設定';
      var contentLine = C.singleLine(content);
      var fieldTitle = field.replace(/[ \u3000]+/g, '・');
      var titleBase = contentLine || fieldTitle || university || '化学過去問';
      var title = truncateText(number ? number + '：' + titleBase : titleBase, 120);
      var searchText = [
        university, String(year), number, bookletNumber, bookletLabel, questionLabel,
        faculty, schedule, format, content, field,
        difficultyRaw, config.label, tags.join(' '), '化学'
      ].filter(Boolean).join('\n');

      items.push({
        id: config.idPrefix + rawId,
        catalog: true,
        catalogId: rawId,
        catalogType: 'chem',
        isKomon: !!KOMON_IDS.chem[rawId],
        sourceKey: config.key,
        sourceLabel: config.label,
        sourceBadge: config.badge,
        subject: 'chemistry',
        kind: 'past',
        title: title,
        university: university || '未設定',
        year: year,
        faculty: facultySchedule,
        facultyName: faculty,
        schedule: schedule,
        number: number,
        bookletId: bookletId,
        bookletNumber: bookletNumber,
        bookletLabel: bookletLabel,
        bookletQuestionCount: bookletQuestionCount,
        questionLabel: questionLabel,
        questionIndex: questionIndex,
        format: format,
        content: content,
        field: field || '未設定',
        difficulty: difficulty,
        difficultyRaw: difficultyRaw,
        difficultySource: difficultySource,
        source: config.label,
        tags: tags,
        question: searchText,
        answer: '',
        url: url,
        pdf: pdf,
        pages: pageData.pages,
        pageUrls: pageData.urls,
        svgUrl: pageData.urls[0] || '',
        hasPagedSvg: true,
        sample: false,
        createdAt: '',
        updatedAt: ''
      });
    });
    return items;
  }

  function normalizeMathExtraCatalog(rawList, bodyMap) {
    if (!Array.isArray(rawList)) return [];
    var bodies = bodyMap && typeof bodyMap === 'object' ? bodyMap : Object.create(null);
    var seen = Object.create(null);
    var items = [];
    rawList.forEach(function (raw) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
      var rawId = C.singleLine(raw.id);
      if (!rawId || !/^[A-Za-z0-9_-]+$/.test(rawId) || seen[rawId]) return;
      seen[rawId] = true;

      var yearValue = Number(raw.year);
      if (!isFinite(yearValue)) yearValue = parseInt(C.singleLine(raw.year), 10);
      var year = isFinite(yearValue) ? yearValue : 0;

      var university = C.singleLine(raw.university);
      var number = C.singleLine(raw.number);
      var faculty = C.singleLine(raw.faculty);
      var schedule = C.singleLine(raw.schedule);
      var format = C.singleLine(raw.format);
      var content = multilineText(raw.content);
      var field = C.singleLine(raw.field);
      var diffInfo = resolveCatalogDifficulty(rawId, raw.difficulty);
      var difficultyRaw = diffInfo.raw;
      var difficultySource = diffInfo.source;
      var difficulty = mapCatalogDifficulty(difficultyRaw);
      var tags = normalizeCatalogTags(raw.tags);
      var url = safeExternalUrl(raw.url);
      var pdf = safeExternalUrl(raw.pdf);
      var sourceKey = C.singleLine(raw.sourceKey) || 'math-extra';
      var sourceLabel = C.singleLine(raw.sourceLabel) || '数学過去問カタログ';
      var sourceBadge = C.singleLine(raw.sourceBadge) || '数学過去問';
      var bodyText = typeof bodies[rawId] === 'string' ? bodies[rawId] : '';
      var figData = normalizeChemPages(raw.figures, 'assets/math-extra/');
      var facultySchedule = [faculty, schedule].filter(Boolean).join('・') || '未設定';
      var contentLine = C.singleLine(content);
      var fieldTitle = field.replace(/[ \u3000]+/g, '・');
      var titleBase = fieldTitle
        ? (contentLine && contentLine !== field ? fieldTitle + '（' + contentLine + '）' : fieldTitle)
        : (contentLine || university || '入試問題');
      var title = truncateText(number ? number + '：' + titleBase : titleBase, 120);

      items.push({
        id: CATALOG_ID_PREFIX + rawId,
        catalog: true,
        catalogId: rawId,
        catalogType: 'math',
        hasTexBody: true,
        isKomon: !!KOMON_IDS.math[rawId],
        sourceKey: sourceKey,
        sourceLabel: sourceLabel,
        sourceBadge: sourceBadge,
        subject: 'math',
        kind: 'past',
        title: title,
        university: university || '未設定',
        year: year,
        faculty: facultySchedule,
        facultyName: faculty,
        schedule: schedule,
        number: number,
        format: format,
        content: content,
        field: field || '未設定',
        difficulty: difficulty,
        difficultyRaw: difficultyRaw,
        difficultySource: difficultySource,
        source: sourceLabel,
        tags: tags,
        bodyText: bodyText,
        question: bodyText,
        answer: '',
        url: url,
        pdf: pdf,
        figures: figData.urls,
        svgUrl: '',
        pageUrls: [],
        sample: false,
        createdAt: '',
        updatedAt: ''
      });
    });
    return items;
  }

  function normalizeAllCatalogs() {
    var items = normalizeCatalog(window.UEE_CATALOG);
    items = items.concat(normalizeMathExtraCatalog(window.MATH_EXTRA_CATALOG, window.MATH_EXTRA_BODY));
    Object.keys(CHEM_SOURCE_CONFIGS).forEach(function (key) {
      var config = CHEM_SOURCE_CONFIGS[key];
      items = items.concat(normalizeChemCatalog(window[config.globalName], key));
    });
    return items;
  }

  function allQuestions() {
    return state.catalog.length ? state.questions.concat(state.catalog) : state.questions;
  }

  /* ------------------------------------------------------------------------
     メディア条件・レイアウト
     ------------------------------------------------------------------------ */

  var mobileQuery = window.matchMedia('(max-width: 899px)');
  var narrowQuery = window.matchMedia('(max-width: 1239px)');

  function isMobile() {
    return mobileQuery.matches;
  }

  function isNarrow() {
    return narrowQuery.matches;
  }

  function updateLayoutFlag() {
    document.documentElement.dataset.layout = isNarrow() ? 'narrow' : 'wide';
  }

  function setView(view) {
    state.view = view === 'detail' ? 'detail' : 'list';
    dom.workspace.dataset.view = state.view;
  }

  function focusDetail() {
    dom.detailPanel.focus({ preventScroll: true });
  }

  function focusResultsHeading() {
    try {
      dom.resultsHeading.focus({ preventScroll: true });
    } catch (error) {
      dom.openSearchBtn.focus({ preventScroll: true });
    }
  }

  /* ------------------------------------------------------------------------
     トースト・保存領域の通知
     ------------------------------------------------------------------------ */

  function showToast(message, tone) {
    var toast = h('div', { class: 'toast' + (tone === 'error' ? ' toast--error' : '') },
      icon(tone === 'error' ? 'alert' : 'check'),
      h('span', { text: message })
    );
    dom.toastRegion.appendChild(toast);
    while (dom.toastRegion.children.length > 3) {
      dom.toastRegion.removeChild(dom.toastRegion.firstElementChild);
    }
    var timeout = tone === 'error' ? 5200 : 3600;
    window.setTimeout(function () {
      toast.classList.add('is-leaving');
      window.setTimeout(function () {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 220);
    }, timeout);
  }

  function showStorageNotice(message) {
    setText(dom.storageNoticeText, message);
    dom.storageNotice.hidden = false;
  }

  function hideStorageNotice() {
    dom.storageNotice.hidden = true;
    setText(dom.storageNoticeText, '');
  }

  function persist() {
    if (drive) drive.changed();
    var result = C.writeStoredState(state.questions);
    if (result.ok) {
      hideStorageNotice();
      return true;
    }
    showStorageNotice(WRITE_ERROR_MESSAGE);
    return false;
  }

  /* ------------------------------------------------------------------------
     リスト（名前付き問題リスト・lists.json と同期）
     ------------------------------------------------------------------------ */

  var LISTS_STORAGE_KEY = 'exam-library.lists.v1';
  var LISTS_LIMITS = { name: 60, count: 500 };

  function normalizeList(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var id = typeof raw.id === 'string' && raw.id ? raw.id : null;
    if (!id) return null;
    var name = typeof raw.name === 'string' ? raw.name.trim().slice(0, LISTS_LIMITS.name) : '';
    if (!name) return null;
    var seen = Object.create(null);
    var items = [];
    if (Array.isArray(raw.items)) {
      raw.items.forEach(function (item) {
        var qid = typeof item === 'string' ? item.trim() : '';
        if (!qid || seen[qid]) return;
        seen[qid] = true;
        items.push(qid);
      });
    }
    var now = new Date().toISOString();
    return {
      id: id,
      name: name,
      items: items,
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : now
    };
  }

  function readLists() {
    var raw;
    try {
      raw = window.localStorage.getItem(LISTS_STORAGE_KEY);
    } catch (error) {
      return [];
    }
    if (!raw) return [];
    var parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return [];
    }
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.lists)) return [];
    var seen = Object.create(null);
    var lists = [];
    parsed.lists.forEach(function (rawList) {
      var list = normalizeList(rawList);
      if (!list || seen[list.id]) return;
      seen[list.id] = true;
      lists.push(list);
    });
    return lists;
  }

  function writeLists(lists) {
    var payload = {
      app: '入試問題ライブラリ',
      kind: 'lists',
      version: 1,
      updatedAt: new Date().toISOString(),
      lists: lists
    };
    try {
      window.localStorage.setItem(LISTS_STORAGE_KEY, JSON.stringify(payload));
      return true;
    } catch (error) {
      showStorageNotice('リストをブラウザ内に保存できませんでした（容量不足の可能性があります）。');
      return false;
    }
  }

  function persistLists() {
    writeLists(state.lists);
    if (drive) {
      if (typeof drive.changedLists === 'function') drive.changedLists();
      else drive.changed();
    }
  }

  function getList(id) {
    return state.lists.filter(function (item) { return item.id === id; })[0] || null;
  }

  function createList(name) {
    var trimmed = String(name || '').trim().slice(0, LISTS_LIMITS.name);
    if (!trimmed) return null;
    var now = new Date().toISOString();
    var list = {
      id: 'list-' + C.generateId().replace(/^q-/, ''),
      name: trimmed,
      items: [],
      createdAt: now,
      updatedAt: now
    };
    state.lists.push(list);
    persistLists();
    return list;
  }

  function touchList(list) {
    list.updatedAt = new Date().toISOString();
    persistLists();
  }

  function addToList(listId, questionId) {
    var list = getList(listId);
    if (!list) return false;
    if (list.items.indexOf(questionId) !== -1) return false;
    if (list.items.length >= LISTS_LIMITS.count) return false;
    list.items.push(questionId);
    touchList(list);
    return true;
  }

  function removeFromList(listId, questionId) {
    var list = getList(listId);
    if (!list) return false;
    var index = list.items.indexOf(questionId);
    if (index === -1) return false;
    list.items.splice(index, 1);
    touchList(list);
    return true;
  }

  function moveInList(listId, questionId, delta) {
    var list = getList(listId);
    if (!list) return false;
    var index = list.items.indexOf(questionId);
    var target = index + delta;
    if (index === -1 || target < 0 || target >= list.items.length) return false;
    list.items.splice(index, 1);
    list.items.splice(target, 0, questionId);
    touchList(list);
    return true;
  }

  function replaceListItems(listId, items) {
    var list = getList(listId);
    if (!list) return false;
    var seen = Object.create(null);
    list.items = items.filter(function (qid) {
      if (typeof qid !== 'string' || !qid || seen[qid]) return false;
      seen[qid] = true;
      return true;
    });
    touchList(list);
    return true;
  }

  // テスト用API（本番でも安全な単純な CRUD ラッパー）
  window.__examLists = {
    all: function () { return state.lists; },
    get: getList,
    allQuestions: function () { return allQuestions(); },
    getQuestion: getQuestionById,
    create: function (name) { return createList(name) ? true : false; },
    createWithId: function (id, name) {
      var trimmed = String(name || '').trim().slice(0, LISTS_LIMITS.name);
      if (!trimmed || getList(id)) return null;
      var now = new Date().toISOString();
      var list = { id: id, name: trimmed, items: [], createdAt: now, updatedAt: now };
      state.lists.push(list);
      persistLists();
      return list;
    },
    rename: function (id, name) {
      var list = getList(id);
      var trimmed = String(name || '').trim().slice(0, LISTS_LIMITS.name);
      if (!list || !trimmed) return false;
      list.name = trimmed;
      touchList(list);
      return true;
    },
    remove: function (id) {
      var index = state.lists.findIndex(function (item) { return item.id === id; });
      if (index === -1) return false;
      state.lists.splice(index, 1);
      if (modal.selectedListId === id) modal.selectedListId = state.lists.length ? state.lists[0].id : null;
      persistLists();
      renderListsModal();
      return true;
    },
    add: function (listId, questionId) { return addToList(listId, questionId); },
    removeItem: function (listId, questionId) { return removeFromList(listId, questionId); },
    move: function (listId, questionId, delta) { return moveInList(listId, questionId, delta); },
    replace: function (listId, items) { return replaceListItems(listId, items); },
    replaceAll: function (lists) {
      var seen = Object.create(null);
      state.lists = (Array.isArray(lists) ? lists : []).map(normalizeList).filter(function (list) {
        if (!list || seen[list.id]) return false;
        seen[list.id] = true;
        return true;
      });
      writeLists(state.lists);
      renderListsModal();
      return true;
    }
  };

  function qListLabel(q) {
    var parts = [q.university, q.year ? q.year + '年度' : '', q.title].filter(Boolean);
    return parts.join('　');
  }

  function ensureSelectedList() {
    if (modal.selectedListId && getList(modal.selectedListId)) return modal.selectedListId;
    modal.selectedListId = state.lists.length ? state.lists[0].id : null;
    return modal.selectedListId;
  }

  function renderListSelect() {
    var container = dom.listSelect;
    clear(container);
    state.lists.forEach(function (list) {
      var isActive = list.id === modal.selectedListId;
      var btn = h('button', {
        type: 'button',
        class: 'lists-select__item' + (isActive ? ' is-active' : ''),
        dataset: { listId: list.id },
        attrs: { 'aria-current': isActive ? 'true' : null }
      },
        h('span', { class: 'lists-select__name', text: list.name }),
        h('span', { class: 'lists-select__count', text: String(list.items.length) })
      );
      btn.addEventListener('click', function () {
        modal.selectedListId = list.id;
        closeListRename();
        renderListsModal();
      });
      container.appendChild(h('li', {}, btn));
    });
  }

  function renderListItems() {
    var list = getList(ensureSelectedList());
    var container = dom.listItems;
    clear(container);
    if (!list) {
      setText(dom.listItemsCount, '');
      dom.listItemsEmpty.hidden = false;
      dom.listPrintBtn.disabled = true;
      dom.listRenameBtn.disabled = true;
      dom.listDeleteBtn.disabled = true;
      dom.listBulkAddBtn.disabled = true;
      return;
    }
    dom.listItemsEmpty.hidden = list.items.length > 0;
    setText(dom.listItemsCount, list.items.length + '問');
    dom.listPrintBtn.disabled = list.items.length === 0;
    dom.listRenameBtn.disabled = false;
    dom.listDeleteBtn.disabled = false;
    dom.listBulkAddBtn.disabled = false;
    setText(dom.listItemsHeading, '「' + list.name + '」の内容');
    list.items.forEach(function (qid, index) {
      var q = getQuestionById(qid);
      var row = h('li', { class: 'lists-item', dataset: { qid: qid } });
      row.appendChild(h('span', { class: 'lists-item__no', text: String(index + 1) }));
      if (q) {
        row.appendChild(h('span', { class: 'lists-item__label' },
          h('span', { class: 'lists-item__title', text: q.title }),
          h('span', { class: 'lists-item__meta', text: [q.university, q.year ? q.year + '年度' : '', C.SUBJECTS[q.subject] ? C.SUBJECTS[q.subject].label : ''].filter(Boolean).join('　') })
        ));
      } else {
        row.appendChild(h('span', { class: 'lists-item__label' },
          h('span', { class: 'lists-item__title lists-item__title--missing', text: '（見つからない問題）' }),
          h('span', { class: 'lists-item__meta', text: qid })
        ));
      }
      var controls = h('span', { class: 'lists-item__controls' });
      var upBtn = h('button', {
        type: 'button', class: 'icon-btn icon-btn--sm',
        attrs: { 'aria-label': '「' + (q ? q.title : qid) + '」を上へ移動' }
      }, icon('chevron-up', 'icon--sm'));
      upBtn.disabled = index === 0;
      upBtn.addEventListener('click', function () {
        moveInList(list.id, qid, -1);
        renderListsModal();
      });
      var downBtn = h('button', {
        type: 'button', class: 'icon-btn icon-btn--sm',
        attrs: { 'aria-label': '「' + (q ? q.title : qid) + '」を下へ移動' }
      }, icon('chevron-down', 'icon--sm'));
      downBtn.disabled = index === list.items.length - 1;
      downBtn.addEventListener('click', function () {
        moveInList(list.id, qid, 1);
        renderListsModal();
      });
      var removeBtn = h('button', {
        type: 'button', class: 'icon-btn icon-btn--sm lists-item__remove',
        attrs: { 'aria-label': '「' + (q ? q.title : qid) + '」をリストから外す' }
      }, icon('close', 'icon--sm'));
      removeBtn.addEventListener('click', function () {
        removeFromList(list.id, qid);
        renderListsModal();
      });
      controls.appendChild(upBtn);
      controls.appendChild(downBtn);
      controls.appendChild(removeBtn);
      row.appendChild(controls);
      container.appendChild(row);
    });
  }

  function searchForList(keyword) {
    var terms = C.getKeywordTerms(keyword);
    var pool = allQuestions();
    if (!terms.length) return pool.slice(0, 20);
    var hits = [];
    for (var i = 0; i < pool.length && hits.length < 20; i += 1) {
      var q = pool[i];
      var haystack = [q.title, q.university, q.faculty, q.field, String(q.year), (q.tags || []).join(' ')]
        .join('\n').normalize('NFKC').toLowerCase();
      if (terms.every(function (term) { return haystack.indexOf(term) !== -1; })) hits.push(q);
    }
    return hits;
  }

  function renderListSearchResults() {
    var container = dom.listSearchResults;
    var list = getList(ensureSelectedList());
    clear(container);
    if (!list) return;
    var hits = searchForList(dom.listSearchInput.value);
    if (!hits.length) {
      container.appendChild(h('li', { class: 'lists-result lists-result--empty', text: dom.listSearchInput.value.trim() ? '一致する問題が見つかりません。' : 'キーワードを入力して問題を検索できます。' }));
      return;
    }
    hits.forEach(function (q) {
      var added = list.items.indexOf(q.id) !== -1;
      var row = h('li', { class: 'lists-result', dataset: { qid: q.id } },
        h('span', { class: 'lists-result__label' },
          h('span', { class: 'lists-result__title', text: q.title }),
          h('span', { class: 'lists-result__meta', text: [q.university, q.year ? q.year + '年度' : '', C.SUBJECTS[q.subject] ? C.SUBJECTS[q.subject].label : ''].filter(Boolean).join('　') })
        )
      );
      var addBtn = h('button', {
        type: 'button',
        class: 'btn btn--soft btn--sm' + (added ? ' is-added' : ''),
        attrs: { 'aria-label': (added ? '追加済み：' : 'リストに追加：') + q.title }
      }, h('span', { text: added ? '追加済み' : '追加' }));
      addBtn.disabled = added;
      addBtn.addEventListener('click', function () {
        if (addToList(list.id, q.id)) {
          renderListsModal();
        }
      });
      row.appendChild(addBtn);
      container.appendChild(row);
    });
  }

  function renderListsModal() {
    renderListSelect();
    renderListItems();
    renderListSearchResults();
  }

  function closeListRename() {
    dom.listRenameBox.hidden = true;
  }

  function openListRename() {
    var list = getList(ensureSelectedList());
    if (!list) return;
    dom.listRenameBox.hidden = false;
    dom.listRenameInput.value = list.name;
    dom.listRenameInput.focus({ preventScroll: true });
    dom.listRenameInput.select();
  }

  function openListsModal() {
    if (modal.listsOpen) return;
    modal.listsOpen = true;
    modal.listsLastFocus = document.activeElement;
    ensureSelectedList();
    dom.listModal.hidden = false;
    dom.listSearchInput.value = '';
    closeListRename();
    renderListsModal();
    syncModalState();
    try { dom.listCreateBtn.focus({ preventScroll: true }); } catch (error) { /* noop */ }
  }

  function closeListsModal() {
    if (!modal.listsOpen) return;
    modal.listsOpen = false;
    dom.listModal.hidden = true;
    closeListRename();
    syncModalState();
    var previous = modal.listsLastFocus;
    modal.listsLastFocus = null;
    restoreFocus(previous, dom.listBtn);
  }

  function openListAddFor(questionId) {
    var q = getQuestionById(questionId);
    if (!q) return;
    var list = getList(ensureSelectedList());
    if (list && state.lists.length === 1) {
      if (addToList(list.id, questionId)) {
        showToast('「' + q.title + '」をリスト「' + list.name + '」に追加しました。');
        if (modal.listsOpen) renderListsModal();
        return;
      }
      if (list.items.indexOf(questionId) !== -1) {
        showToast('この問題はすでにリスト「' + list.name + '」に入っています。');
        if (!modal.listsOpen) openListsModal();
        return;
      }
    }
    openListsModal();
    if (state.lists.length) {
      // 追加したい問題がすぐ見つかるように、タイトルで検索済みの状態で開く
      dom.listSearchInput.value = q.title;
      renderListSearchResults();
      if (state.lists.length > 1 && list) {
        showToast('追加先のリストを選んでください（現在: 「' + list.name + '」）。');
      }
    }
  }


  /* ------------------------------------------------------------------------
     モーダルのフォーカス管理
     ------------------------------------------------------------------------ */

  function testPdfModalOpen() {
    return !!(window.__examTestPdf && window.__examTestPdf.isOptionsOpen());
  }

  function topModalBackdrop() {
    if (modal.confirmOpen) return dom.confirmModal;
    if (modal.formOpen) return dom.formModal;
    if (modal.helpOpen) return dom.helpModal;
    if (modal.viewerOpen) return dom.viewerModal;
    if (modal.listsOpen) return dom.listModal;
    if (testPdfModalOpen()) return document.getElementById('testPdfModal');
    return null;
  }

  function anyModalOpen() {
    return modal.confirmOpen || modal.formOpen || modal.helpOpen || modal.viewerOpen ||
      modal.listsOpen || testPdfModalOpen();
  }

  function syncModalState() {
    var open = anyModalOpen();
    var listsBackdrop = dom.listModal;
    var tpBackdrop = document.getElementById('testPdfModal');
    var backdrops = [dom.formModal, dom.helpModal, dom.confirmModal, dom.viewerModal, listsBackdrop, tpBackdrop];

    if (!open) {
      dom.appShell.inert = false;
      dom.appShell.removeAttribute('aria-hidden');
      backdrops.forEach(function (backdrop) {
        if (!backdrop) return;
        backdrop.inert = false;
        backdrop.removeAttribute('aria-hidden');
      });
      return;
    }

    dom.appShell.inert = true;
    dom.appShell.setAttribute('aria-hidden', 'true');

    var tpOpen = testPdfModalOpen();
    var otherOpen = modal.confirmOpen || modal.formOpen || modal.helpOpen || modal.viewerOpen;

    dom.formModal.inert = modal.confirmOpen || !modal.formOpen;
    dom.helpModal.inert = modal.confirmOpen || !modal.helpOpen;
    dom.viewerModal.inert = modal.confirmOpen || !modal.viewerOpen || modal.formOpen || modal.helpOpen;
    dom.confirmModal.inert = false;
    if (listsBackdrop) listsBackdrop.inert = otherOpen || !modal.listsOpen;
    if (tpBackdrop) tpBackdrop.inert = otherOpen || !tpOpen;

    if (modal.formOpen && modal.confirmOpen) dom.formModal.setAttribute('aria-hidden', 'true');
    else dom.formModal.removeAttribute('aria-hidden');

    if (modal.helpOpen && modal.confirmOpen) dom.helpModal.setAttribute('aria-hidden', 'true');
    else dom.helpModal.removeAttribute('aria-hidden');

    if (modal.viewerOpen && (modal.confirmOpen || modal.formOpen || modal.helpOpen)) dom.viewerModal.setAttribute('aria-hidden', 'true');
    else dom.viewerModal.removeAttribute('aria-hidden');

    if (modal.listsOpen && otherOpen && listsBackdrop) listsBackdrop.setAttribute('aria-hidden', 'true');
    else if (listsBackdrop) listsBackdrop.removeAttribute('aria-hidden');

    if (tpOpen && otherOpen && tpBackdrop) tpBackdrop.setAttribute('aria-hidden', 'true');
    else if (tpBackdrop) tpBackdrop.removeAttribute('aria-hidden');

    dom.confirmModal.removeAttribute('aria-hidden');
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.closest('[hidden]')) return false;
    return el.getClientRects().length > 0;
  }

  function getFocusable(root) {
    if (!root) return [];
    var selector = [
      'a[href]',
      'button:not([disabled])',
      'input:not([disabled]):not([type="hidden"])',
      'select:not([disabled])',
      'textarea:not([disabled])',
      '[tabindex]:not([tabindex="-1"])'
    ].join(',');
    return Array.prototype.slice.call(root.querySelectorAll(selector)).filter(function (el) {
      if (!isElementVisible(el)) return false;
      if (el.closest('[inert]')) return false;
      return window.getComputedStyle(el).visibility !== 'hidden';
    });
  }

  function trapFocus(event) {
    var root = topModalBackdrop();
    if (!root) return;
    var focusable = getFocusable(root);
    if (!focusable.length) {
      event.preventDefault();
      return;
    }
    var first = focusable[0];
    var last = focusable[focusable.length - 1];
    var active = document.activeElement;
    if (!root.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function restoreFocus(target, fallback) {
    var el = target;
    if (!el || !el.isConnected || !isElementVisible(el)) el = fallback;
    if (el && el.isConnected && isElementVisible(el)) {
      try { el.focus({ preventScroll: true }); } catch (error) { el.focus(); }
    }
  }

  /* ------------------------------------------------------------------------
     検索ドロワー（スマートフォン）
     ------------------------------------------------------------------------ */

  function openSearchDrawer() {
    if (!isMobile() || state.drawerOpen) return;
    cancelKeywordTimer();
    if (dom.keywordInput.value !== state.filters.keyword) {
      state.filters.keyword = dom.keywordInput.value;
      commitKeyword();
    }
    state.drawerOpen = true;
    dom.appShell.classList.add('is-drawer-open');
    dom.openSearchBtn.setAttribute('aria-expanded', 'true');
    dom.closeSearchBtn.focus({ preventScroll: true });
  }

  function closeSearchDrawer(returnFocus) {
    if (!state.drawerOpen) return;
    state.drawerOpen = false;
    dom.appShell.classList.remove('is-drawer-open');
    dom.openSearchBtn.setAttribute('aria-expanded', 'false');
    if (returnFocus) dom.openSearchBtn.focus({ preventScroll: true });
  }

  /* ------------------------------------------------------------------------
     ファセット（選択肢）の構築
     ------------------------------------------------------------------------ */

  function fillDatalist(datalist, values) {
    clear(datalist);
    values.forEach(function (value) {
      datalist.appendChild(h('option', { value: value }));
    });
  }

  function fillYearSelect(select, years, selected) {
    clear(select);
    select.appendChild(h('option', { value: '', text: '指定なし' }));
    years.forEach(function (year) {
      select.appendChild(h('option', { value: year, text: year + '年' }));
    });
    select.value = selected !== '' && selected !== null && selected !== undefined && years.indexOf(String(selected)) !== -1
      ? String(selected)
      : '';
  }

  function buildChipGroup(container, filterKey, items) {
    clear(container);
    if (!items.length) {
      container.appendChild(h('span', { class: 'field-empty', text: '選択肢はまだありません。' }));
      return;
    }
    var selected = state.filters[filterKey];
    items.forEach(function (item) {
      var valueText = String(item.value);
      var input = h('input', {
        type: 'checkbox',
        value: valueText,
        dataset: { filterKey: filterKey, value: valueText }
      });
      input.checked = selected.some(function (value) { return String(value) === valueText; });
      var label = h('label', { class: 'chip' + (item.className ? ' ' + item.className : '') },
        input,
        h('span', { class: 'chip__label', text: item.label })
      );
      container.appendChild(label);
    });
  }

  function rebuildFacets() {
    var questions = allQuestions();
    var universities = C.uniqueSorted(questions.map(function (q) { return q.university; }));
    var faculties = C.uniqueSorted(questions.map(function (q) { return q.faculty; }));
    var presentBySubject = { math: Object.create(null), chemistry: Object.create(null) };
    questions.forEach(function (q) {
      if (!presentBySubject[q.subject]) presentBySubject[q.subject] = Object.create(null);
      C.canonicalFields(q).forEach(function (cf) {
        presentBySubject[q.subject][cf] = true;
      });
    });

    var taxonomySet = { math: Object.create(null), chemistry: Object.create(null) };
    var allCanonicalFields = [];
    ['math', 'chemistry'].forEach(function (subjectKey) {
      var cats = (C.FIELD_TAXONOMY && C.FIELD_TAXONOMY[subjectKey]) || [];
      var present = presentBySubject[subjectKey] || Object.create(null);
      cats.forEach(function (cat) {
        cat.fields.forEach(function (f) {
          taxonomySet[subjectKey][f] = true;
          if (present[f] && allCanonicalFields.indexOf(f) === -1) allCanonicalFields.push(f);
        });
      });
      var extras = Object.keys(present).filter(function (f) { return !taxonomySet[subjectKey][f]; });
      C.uniqueSorted(extras).forEach(function (f) {
        if (allCanonicalFields.indexOf(f) === -1) allCanonicalFields.push(f);
      });
    });
    var years = C.uniqueSorted(questions.map(function (q) { return String(q.year); }))
      .sort(function (a, b) { return Number(a) - Number(b); });

    // 存在しなくなった選択肢を選択状態から外す
    var filter = state.filters;
    filter.universities = filter.universities.filter(function (v) { return universities.indexOf(v) !== -1; });
    filter.fields = filter.fields.filter(function (v) { return allCanonicalFields.indexOf(v) !== -1; });
    filter.subjects = filter.subjects.filter(function (v) { return Object.prototype.hasOwnProperty.call(C.SUBJECTS, v); });
    filter.kinds = filter.kinds.filter(function (v) { return Object.prototype.hasOwnProperty.call(C.KINDS, v); });
    filter.difficulties = filter.difficulties.filter(function (v) { return v >= 1 && v <= 5; });
    if (filter.yearFrom !== '' && years.indexOf(String(filter.yearFrom)) === -1) filter.yearFrom = '';
    if (filter.yearTo !== '' && years.indexOf(String(filter.yearTo)) === -1) filter.yearTo = '';
    if (filter.yearFrom !== '' && filter.yearTo !== '' && Number(filter.yearFrom) > Number(filter.yearTo)) {
      var swap = filter.yearFrom;
      filter.yearFrom = filter.yearTo;
      filter.yearTo = swap;
    }

    buildChipGroup(dom.subjectFilters, 'subjects', Object.keys(C.SUBJECTS).map(function (key) {
      return { value: key, label: C.SUBJECTS[key].label, className: 'chip--' + key };
    }));

    buildChipGroup(dom.courseFilters, 'courses', ['ⅠA','ⅡB','ⅢC','Ⅰ','A','Ⅱ','B','Ⅲ','C'].map(function (value) {
      return {value: value, label: value};
    }));
    buildChipGroup(dom.universityFilters, 'universities', universities.map(function (value) {
      return { value: value, label: value };
    }));

    // 分野は教科＞科目・大区分＞単元の階層で体系的に並べる
    clear(dom.fieldFilters);
    if (!allCanonicalFields.length) {
      dom.fieldFilters.appendChild(h('p', { class: 'field-empty', text: '選択肢はまだありません。' }));
    } else {
      ['math', 'chemistry'].forEach(function (subjectKey) {
        var present = presentBySubject[subjectKey] || Object.create(null);
        var presentKeys = Object.keys(present);
        if (!presentKeys.length) return;
        var cats = (C.FIELD_TAXONOMY && C.FIELD_TAXONOMY[subjectKey]) || [];
        var group = h('div', { class: 'field-subgroup' },
          h('p', { class: 'field-subgroup__label' },
            h('span', {
              class: 'field-subgroup__mark field-subgroup__mark--' + subjectKey,
              text: C.SUBJECTS[subjectKey].mark
            }),
            C.SUBJECTS[subjectKey].label
          )
        );
        cats.forEach(function (cat) {
          var activeFields = cat.fields.filter(function (f) { return !!present[f]; });
          if (!activeFields.length) return;
          var chipContainer = h('div', { class: 'chip-group' });
          buildChipGroup(chipContainer, 'fields', activeFields.map(function (value) {
            return { value: value, label: value };
          }));
          group.appendChild(h('div', { class: 'field-category' },
            h('p', { class: 'field-category__label', text: cat.label }),
            chipContainer
          ));
        });
        var customFields = C.uniqueSorted(presentKeys.filter(function (f) { return !taxonomySet[subjectKey][f]; }));
        if (customFields.length) {
          var otherContainer = h('div', { class: 'chip-group' });
          buildChipGroup(otherContainer, 'fields', customFields.map(function (value) {
            return { value: value, label: value };
          }));
          group.appendChild(h('div', { class: 'field-category' },
            h('p', { class: 'field-category__label', text: 'その他' }),
            otherContainer
          ));
        }
        dom.fieldFilters.appendChild(group);
      });
    }

    buildChipGroup(dom.difficultyFilters, 'difficulties', C.DIFFICULTIES.map(function (item) {
      return { value: item.value, label: item.value + ' ' + item.label, className: 'chip--difficulty' };
    }));

    buildChipGroup(dom.kindFilters, 'kinds', Object.keys(C.KINDS).map(function (key) {
      return { value: key, label: C.KINDS[key].label };
    }));

    fillYearSelect(dom.yearFrom, years, filter.yearFrom);
    fillYearSelect(dom.yearTo, years, filter.yearTo);

    fillDatalist(dom.universityList, universities);
    fillDatalist(dom.facultyList, faculties);
    fillDatalist(dom.fieldList, allCanonicalFields);

    dom.sortSelect.value = state.sort;
  }

  function syncFilterControls() {
    var containers = [dom.subjectFilters, dom.courseFilters, dom.universityFilters, dom.fieldFilters, dom.difficultyFilters, dom.kindFilters];
    containers.forEach(function (container) {
      Array.prototype.forEach.call(container.querySelectorAll('input[type="checkbox"]'), function (input) {
        var key = input.dataset.filterKey;
        var list = state.filters[key];
        input.checked = Array.isArray(list) && list.some(function (value) { return String(value) === input.dataset.value; });
      });
    });
    dom.yearFrom.value = state.filters.yearFrom === '' ? '' : String(state.filters.yearFrom);
    dom.yearTo.value = state.filters.yearTo === '' ? '' : String(state.filters.yearTo);
    if (dom.onlyKomonFilter) dom.onlyKomonFilter.checked = !!state.filters.onlyKomon;
    if (dom.keywordInput.value !== state.filters.keyword) dom.keywordInput.value = state.filters.keyword;
    dom.sortSelect.value = state.sort;
    updateFilterIndicators();
  }

  function activeGroupCount() {
    var f = state.filters;
    var count = 0;
    if (C.getKeywordTerms(f.keyword).length) count += 1;
    if (f.courses.length) count += 1;
    if (f.subjects.length) count += 1;
    if (f.universities.length) count += 1;
    if (f.yearFrom !== '' || f.yearTo !== '') count += 1;
    if (f.fields.length) count += 1;
    if (f.difficulties.length) count += 1;
    if (f.kinds.length) count += 1;
    if (f.onlyKomon) count += 1;
    return count;
  }

  function updateFilterIndicators(resultCount) {
    var count = activeGroupCount();
    dom.activeCount.hidden = count === 0;
    setText(dom.activeCount, String(count));
    dom.activeCount.setAttribute('aria-label', '適用中の条件 ' + count + ' グループ');
    dom.activeCount.title = '適用中の条件 ' + count + ' グループ';
    dom.filterToggleCount.hidden = count === 0;
    setText(dom.filterToggleCount, String(count));
    dom.resetFiltersBtn.disabled = count === 0;
    dom.keywordClearBtn.hidden = dom.keywordInput.value === '';
    Array.prototype.forEach.call(dom.searchPanel.querySelectorAll('[data-keyword-mode]'), function (btn) {
      var active = btn.dataset.keywordMode === state.filters.keywordMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (typeof resultCount === 'number') {
      setText(dom.drawerApplyCount, '（' + resultCount + '件）');
    }
  }

  /* ------------------------------------------------------------------------
     絞り込み・並べ替え・適用中条件の表示
     ------------------------------------------------------------------------ */

  function computeResults() {
    var filtered = allQuestions().filter(function (q) {
      return C.matchesFilters(q, state.filters);
    });
    return C.sortQuestions(filtered, state.sort);
  }

  function getQuestionById(id) {
    if (!id) return null;
    var lists = [state.questions, state.catalog];
    for (var l = 0; l < lists.length; l += 1) {
      for (var i = 0; i < lists[l].length; i += 1) {
        if (lists[l][i].id === id) return lists[l][i];
      }
    }
    return null;
  }

  function cancelKeywordTimer() {
    if (modal.keywordTimer !== null) {
      window.clearTimeout(modal.keywordTimer);
      modal.keywordTimer = null;
    }
  }

  function applyFilters(options) {
    var opts = options || {};
    var results = computeResults();
    if (!state.selectedId || !results.some(function (q) { return q.id === state.selectedId; })) {
      state.selectedId = results.length ? results[0].id : null;
      state.answerOpen = false;
    }
    renderResults(results);
    renderDetail();
    if (opts.toListView && isNarrow()) setView('list');
  }

  function commitKeyword() {
    cancelKeywordTimer();
    var value = dom.keywordInput.value.slice(0, C.LIMITS.keyword);
    if (dom.keywordInput.value !== value) dom.keywordInput.value = value;
    state.filters.keyword = value;
    state.visibleCount = PAGE_SIZE;
    applyFilters();
  }

  function scheduleKeywordCommit(delay) {
    cancelKeywordTimer();
    modal.keywordTimer = window.setTimeout(commitKeyword, delay === undefined ? 180 : delay);
  }

  function syncKeywordControlsOnly() {
    dom.keywordClearBtn.hidden = dom.keywordInput.value === '';
  }

  function resetFilters(options) {
    var opts = options || {};
    cancelKeywordTimer();
    state.filters = emptyFilters();
    state.visibleCount = PAGE_SIZE;
    dom.keywordInput.value = '';
    syncFilterControls();
    applyFilters({ toListView: !!opts.toListView });
  }

  function removeFacetValue(key, rawValue) {
    var list = state.filters[key];
    if (!Array.isArray(list)) return;
    state.filters[key] = list.filter(function (value) { return String(value) !== String(rawValue); });
  }

  function removeActiveFilter(kind, value) {
    if (kind === 'keyword') {
      cancelKeywordTimer();
      dom.keywordInput.value = '';
      state.filters.keyword = '';
    } else if (kind === 'year') {
      state.filters.yearFrom = '';
      state.filters.yearTo = '';
    } else if (kind === 'onlyKomon') {
      state.filters.onlyKomon = false;
    } else {
      removeFacetValue(kind, value);
    }
    state.visibleCount = PAGE_SIZE;
    syncFilterControls();
    applyFilters();
  }

  function activeFilterChip(key, text, onRemove) {
    return h('span', { class: 'active-filter' },
      h('span', { class: 'active-filter__key', text: key + '：' }),
      h('span', { class: 'active-filter__text', text: text, title: text }),
      h('button', {
        type: 'button',
        class: 'active-filter__remove',
        'aria-label': key + '「' + text + '」の条件を外す',
        on: { click: onRemove }
      }, icon('close'))
    );
  }

  function renderActiveFilters() {
    clear(dom.activeFilters);
    var f = state.filters;
    var hasAny = false;

    if (C.getKeywordTerms(f.keyword).length) {
      hasAny = true;
      var text = (f.keywordMode === 'or' ? 'いずれか：' : '') + '「' + C.singleLine(f.keyword) + '」';
      dom.activeFilters.appendChild(activeFilterChip('キーワード', text, function () { removeActiveFilter('keyword'); }));
    }
    f.subjects.forEach(function (value) {
      hasAny = true;
      dom.activeFilters.appendChild(activeFilterChip('教科', C.SUBJECTS[value].label, function () { removeActiveFilter('subjects', value); }));
    });
    f.courses.forEach(function (value) {
      hasAny = true;
      dom.activeFilters.appendChild(activeFilterChip('数学', value, function () { removeActiveFilter('courses', value); }));
    });
    f.universities.forEach(function (value) {
      hasAny = true;
      dom.activeFilters.appendChild(activeFilterChip('大学', value, function () { removeActiveFilter('universities', value); }));
    });
    if (f.yearFrom !== '' || f.yearTo !== '') {
      hasAny = true;
      var yearText = f.yearFrom !== '' && f.yearTo !== ''
        ? f.yearFrom + '〜' + f.yearTo + '年'
        : (f.yearFrom !== '' ? f.yearFrom + '年〜' : '〜' + f.yearTo + '年');
      dom.activeFilters.appendChild(activeFilterChip('年度', yearText, function () { removeActiveFilter('year'); }));
    }
    f.fields.forEach(function (value) {
      hasAny = true;
      dom.activeFilters.appendChild(activeFilterChip('分野', value, function () { removeActiveFilter('fields', value); }));
    });
    f.difficulties.forEach(function (value) {
      hasAny = true;
      var label = '難易度 ' + value + ' ' + C.difficultyLabel(value);
      dom.activeFilters.appendChild(activeFilterChip('難易度', label, function () { removeActiveFilter('difficulties', value); }));
    });
    f.kinds.forEach(function (value) {
      hasAny = true;
      dom.activeFilters.appendChild(activeFilterChip('種別', C.KINDS[value].label, function () { removeActiveFilter('kinds', value); }));
    });
    if (f.onlyKomon) {
      hasAny = true;
      dom.activeFilters.appendChild(activeFilterChip('種別', '小問集合のみ', function () { removeActiveFilter('onlyKomon'); }));
    }

    if (hasAny) {
      dom.activeFilters.appendChild(h('button', {
        type: 'button',
        class: 'active-filter__reset',
        text: 'すべて解除',
        on: { click: function () { resetFilters(); } }
      }));
    }
  }

  /* ------------------------------------------------------------------------
     一覧カード
     ------------------------------------------------------------------------ */

  function levelDots(level) {
    var wrap = h('span', { class: 'level-dots', attrs: { 'aria-hidden': 'true' } });
    for (var i = 1; i <= 5; i += 1) {
      wrap.appendChild(h('span', { class: 'level-dot' + (i <= level ? ' is-on' : '') }));
    }
    return wrap;
  }

  function highlightedNodes(text, keyword) {
    return C.splitHighlight(text, keyword).map(function (part) {
      return part.match ? h('mark', null, part.text) : document.createTextNode(part.text);
    });
  }

  function kindTag(q) {
    var kind = C.KINDS[q.kind] || C.KINDS.original;
    return h('span', { class: 'tag ' + kind.tagClass, text: kind.label });
  }

  function subjectTag(q) {
    var subject = C.SUBJECTS[q.subject] || C.SUBJECTS.math;
    return h('span', { class: 'tag tag--' + q.subject, text: subject.label });
  }

  function buildResultCard(q) {
    var keyword = state.filters.keyword;
    var subject = C.SUBJECTS[q.subject];
    var diffLabel = q.catalog
      ? catalogDifficultyText(q)
      : ('難易度' + q.difficulty + ' ' + C.difficultyLabel(q.difficulty));
    var catalogAria = q.catalog
      ? catalogSourceLabel(q) + 'の過去問' + (q.difficultyRaw ? '、難易度 ' + diffLabel : '') + '、解答なし'
      : '難易度' + q.difficulty + ' ' + C.difficultyLabel(q.difficulty);
    var card = h('button', {
      type: 'button',
      class: 'result-card' + (q.catalog ? ' result-card--catalog' : '') + (isChemCatalog(q) ? ' result-card--chem-catalog' : ''),
      dataset: { id: q.id },
      attrs: {
        'aria-label': subject.label + '、' + q.title + '。' + q.university + '、' + q.year + '年度、' + q.faculty + (q.bookletNumber ? '、' + q.bookletNumber : '') + '。' + catalogAria,
        'aria-current': state.selectedId === q.id ? 'true' : null
      }
    },
      h('span', { class: 'card-top' },
        subjectTag(q),
        kindTag(q),
        q.catalog ? h('span', { class: 'tag tag--catalog' + (isChemCatalog(q) ? ' tag--chem-catalog' : ''), text: catalogSourceBadge(q) }) : null,
        q.catalog && isChemCatalog(q) && catalogPageUrls(q).length === 0
          ? h('span', { class: 'tag tag--linkonly', text: 'リンクのみ' })
          : null,
        q.catalog ? h('span', { class: 'tag tag--noanswer', text: '解答なし' }) : null
      ),
      h('span', {
        class: 'card-difficulty' + (q.catalog ? ' card-difficulty--catalog' : ''),
        attrs: {
          'aria-label': q.catalog
            ? (q.difficultyRaw ? catalogSourceLabel(q) + '難易度 ' + diffLabel : '難易度未設定')
            : '難易度 ' + q.difficulty + ' ' + C.difficultyLabel(q.difficulty),
          title: q.catalog ? (q.difficultyRaw ? catalogSourceLabel(q) + '表記：' + diffLabel : '難易度未設定') : null
        }
      },
        levelDots(q.difficulty),
        q.catalog
          ? h('span', { class: 'card-difficulty__text', text: q.difficultyRaw ? diffLabel : '—', attrs: { 'aria-hidden': 'true' } })
          : h('span', { text: 'Lv.' + q.difficulty, attrs: { 'aria-hidden': 'true' } })
      ),
      h('span', { class: 'card-title' }, highlightedNodes(q.title, keyword)),
      h('span', { class: 'card-meta' },
        h('span', { class: 'card-meta__item', text: q.university }),
        h('span', { class: 'card-meta__item', text: q.year + '年度' }),
        h('span', { class: 'card-meta__item', text: q.faculty }),
        q.bookletNumber ? h('span', { class: 'card-meta__item', text: q.bookletNumber }) : null
      ),
      h('span', { class: 'card-foot' },
        h('span', { class: 'card-field', text: C.mathCourses(q).map(function (c) { return '数学' + c; }).concat([C.formatCanonicalFields(q)]).join(' · ') }),
        q.tags.length
          ? h('span', { class: 'card-tags' }, highlightedNodes(q.tags.slice(0, 3).join('・') + (q.tags.length > 3 ? ' …' : ''), keyword))
          : null
      )
    );
    card.addEventListener('click', function () { selectQuestion(q.id); });
    return card;
  }

  function updateGlobalMeta() {
    var ueeCount = 0;
    var mathExtraCount = 0;
    var chemUnivCount = 0;
    var chemCenterCount = 0;
    var chemBookletMap = Object.create(null);
    state.catalog.forEach(function (q) {
      if (!isChemCatalog(q)) {
        if (q.sourceKey === 'math-uee') ueeCount += 1;
        else mathExtraCount += 1;
        return;
      }
      if (q.bookletId) {
        chemUnivCount += 1;
        chemBookletMap['booklet:' + q.sourceKey + ':' + q.bookletId] = true;
      } else {
        chemCenterCount += 1;
      }
    });
    var chemBookletCount = Object.keys(chemBookletMap).length;
    var total = state.questions.length + state.catalog.length;
    setText(dom.headerCount, total);
    var countParts = ['個人 ' + state.questions.length + '件'];
    if (ueeCount) countParts.push('U-mathDB ' + ueeCount + '件');
    if (mathExtraCount) countParts.push('数学・追加 ' + mathExtraCount + '件');
    if (chemUnivCount) countParts.push('化学・大学 ' + chemUnivCount + '問（' + chemBookletCount + '冊子）');
    if (chemCenterCount) countParts.push('化学・センター ' + chemCenterCount + '冊子');
    dom.headerCount.title = countParts.join('／');
    dom.backupBtn.disabled = state.questions.length === 0;
  }

  function renderResults(precomputed) {
    var results = precomputed || computeResults();
    state.currentResults = results;
    setText(dom.resultsCount, results.length);
    setText(dom.resultsAnnouncer, '検索結果は' + results.length + '件です。');
    updateFilterIndicators(results.length);
    renderActiveFilters();

    var list = dom.resultsList;
    clear(list);
    var shown = results.slice(0, state.visibleCount);
    shown.forEach(function (q) { list.appendChild(buildResultCard(q)); });

    var isEmpty = results.length === 0;
    dom.resultsEmpty.hidden = !isEmpty;
    dom.loadMoreWrap.hidden = results.length <= state.visibleCount;
    dom.resultsFootnote.hidden = isEmpty;
    if (isEmpty) {
      if (state.questions.length === 0 && state.catalog.length === 0) {
        setText(dom.emptyTitle, 'まだ問題が登録されていません');
        setText(dom.emptyText, '右上の「問題を登録」から最初の問題を追加できます。');
        setText(dom.emptyNewLabel, '問題を登録');
        dom.emptyResetBtn.hidden = true;
      } else {
        setText(dom.emptyTitle, '該当する問題がありません');
        setText(dom.emptyText, '条件をゆるめるか、検索条件をリセットしてみてください。');
        setText(dom.emptyNewLabel, '問題を登録');
        dom.emptyResetBtn.hidden = false;
      }
    }
    if (results.length > state.visibleCount) {
      setText(dom.loadMoreBtn, 'さらに表示（残り ' + (results.length - state.visibleCount) + '件）');
    } else {
      setText(dom.loadMoreBtn, 'さらに表示');
    }
  }

  /* ------------------------------------------------------------------------
     問題詳細
     ------------------------------------------------------------------------ */

  function formatDate(iso) {
    var date = new Date(iso);
    if (isNaN(date.getTime())) return '—';
    try {
      return date.toLocaleDateString('ja-JP', { year: 'numeric', month: 'long', day: 'numeric' });
    } catch (error) {
      return date.toISOString().slice(0, 10);
    }
  }

  function sectionHeading(jp, en) {
    return h('div', { class: 'section-heading' },
      h('h3', { class: 'section-heading__jp', text: jp }),
      h('span', { class: 'section-heading__en', text: en, attrs: { 'aria-hidden': 'true' } }),
      h('span', { class: 'section-heading__line', attrs: { 'aria-hidden': 'true' } })
    );
  }

  function buildDetailPlaceholder() {
    return h('div', { class: 'detail-placeholder' },
      h('div', { class: 'detail-placeholder__mark', attrs: { 'aria-hidden': 'true' } }, icon('book')),
      h('p', { class: 'detail-placeholder__title', text: '問題を選ぶと、ここに詳細が表示されます' }),
      h('p', { class: 'detail-placeholder__text', text: '左の検索条件で絞り込み、結果一覧から読みたい問題を選んでください。問題文と解答・解説は、ローカルの KaTeX と mhchem でオフライン描画されます。' })
    );
  }

  function catalogExternalLink(url, label, compact) {
    return h('a', {
      class: compact ? 'viewer-link' : 'btn btn--soft btn--sm catalog-source__link',
      href: url,
      target: '_blank',
      rel: 'noopener noreferrer'
    }, icon('external'), h('span', { text: label }));
  }

  function buildCatalogLinks(q, compact) {
    var links = [];
    var urlLabel = q.sourceKey === 'math-uee'
      ? 'U-mathDBの出典ページ'
      : (isMathCatalog(q) ? catalogSourceLabel(q) + 'の出典ページ' : '出典ページを開く');
    if (q.url) links.push(catalogExternalLink(q.url, urlLabel, compact));
    else links.push(h('span', { class: compact ? 'viewer-link viewer-link--missing' : 'catalog-source__missing', text: '出典ページのリンクはありません。' }));
    if (q.pdf) links.push(catalogExternalLink(q.pdf, '問題PDFを開く', compact));
    else links.push(h('span', { class: compact ? 'viewer-link viewer-link--missing' : 'catalog-source__missing', text: '問題PDFのリンクはありません。' }));
    return links;
  }

  function buildCatalogDetail(q) {
    var keyword = state.filters.keyword;
    var inResults = state.currentResults.some(function (item) { return item.id === q.id; });
    var sourceLabel = catalogSourceLabel(q);
    var pageUrls = catalogPageUrls(q);
    var pageCount = pageUrls.length;
    var initialPage = pageCount ? Math.min(Math.max(0, detailPageMemory[q.id] || 0), pageCount - 1) : 0;
    var currentPage = initialPage;
    var card = h('article', { class: 'detail-card detail-card--catalog', dataset: { id: q.id } });

    card.appendChild(h('div', { class: 'print-only print-header' },
      h('span', { class: 'print-header__brand', text: '入試問題ライブラリ' }),
      h('span', { class: 'print-header__meta', text: (C.SUBJECTS[q.subject] ? C.SUBJECTS[q.subject].label : '') + ' ／ ' + q.year + '年度 ／ 実在過去問（' + sourceLabel + '）' })
    ));

    var zoomBtn = h('button', {
      type: 'button',
      class: 'btn btn--ghost btn--sm',
      id: 'detailZoomBtn',
      attrs: { 'aria-label': 'この問題を拡大表示' },
      on: { click: function () { openViewer(q, currentPage); } }
    }, icon('expand'), h('span', { text: '拡大表示' }));
    zoomBtn.disabled = true;

    var printAll = isChemCatalog(q) && pageCount > 1;
    var actions = h('div', { class: 'detail-actions' },
      zoomBtn,
      h('button', {
        type: 'button', class: 'btn btn--ghost btn--sm',
        attrs: { 'aria-label': printAll ? 'この問題の全ページを印刷' : 'この問題を印刷' },
        on: { click: printSelectedQuestion }
      }, icon('printer'), h('span', { text: printAll ? '全ページ印刷' : '印刷' })),
      h('button', {
        type: 'button', class: 'btn btn--ghost btn--sm',
        attrs: { 'aria-label': 'この問題をリストに追加' },
        on: { click: function () { openListAddFor(q.id); } }
      }, icon('plus'), h('span', { text: 'リストに追加' }))
    );

    var badges = h('div', { class: 'detail-badges' },
      subjectTag(q),
      kindTag(q),
      h('span', { class: 'tag tag--catalog' + (isChemCatalog(q) ? ' tag--chem-catalog' : ''), text: catalogSourceBadge(q) }),
      q.catalog && isChemCatalog(q) && pageCount === 0 ? h('span', { class: 'tag tag--linkonly', text: 'リンクのみ' }) : null,
      h('span', { class: 'tag tag--noanswer', text: '解答なし' })
    );

    card.appendChild(h('div', { class: 'detail-top' }, badges, actions));

    card.appendChild(h('h2', {
      class: 'detail-title',
      id: 'detailHeading',
      attrs: { tabindex: '-1' }
    }, highlightedNodes(q.title, keyword)));

    if (!inResults) {
      card.appendChild(h('div', { class: 'detail-outside-note' },
        icon('info'),
        h('p', { text: '現在の検索条件には一致しないため、この問題は結果一覧に表示されていません。条件を変えるか、リセットすると一覧に戻ります。' })
      ));
    }

    var diffText = catalogDifficultyText(q);
    var difficultyDd = q.difficultyRaw
      ? h('span', { class: 'meta-level' }, levelDots(q.difficulty), h('span', { text: diffText + (q.difficultySource ? '（' + q.difficultySource + '）' : '') }))
      : h('span', { class: 'meta-level meta-level--empty', text: '未設定' });
    var meta = h('dl', { class: 'detail-meta' },
      h('div', { class: 'meta-item' }, h('dt', { text: '大学' }), h('dd', { text: q.university })),
      h('div', { class: 'meta-item' }, h('dt', { text: '年度' }), h('dd', { text: q.year + '年度' })),
      h('div', { class: 'meta-item' }, h('dt', { text: '学部' }), h('dd', { text: q.facultyName || '—' })),
      h('div', { class: 'meta-item' }, h('dt', { text: '日程' }), h('dd', { text: q.schedule || '—' })),
      h('div', { class: 'meta-item' }, h('dt', { text: '問題番号' }), h('dd', { text: q.number || '—' })),
      q.bookletNumber ? h('div', { class: 'meta-item' }, h('dt', { text: '冊子・試験区分' }), h('dd', { text: q.bookletNumber + (q.bookletQuestionCount ? '（全' + q.bookletQuestionCount + '問）' : '') })) : null,
      q.questionLabel && q.questionLabel !== q.number ? h('div', { class: 'meta-item' }, h('dt', { text: '冊子内表記' }), h('dd', { text: q.questionLabel })) : null,
      h('div', { class: 'meta-item' }, h('dt', { text: '分野' }), h('dd', { text: C.formatCanonicalFields(q) })),
      h('div', { class: 'meta-item' }, h('dt', { text: '形式' }), h('dd', { text: q.format || '—' })),
      h('div', { class: 'meta-item' },
        h('dt', { text: q.sourceKey === 'math-uee' && !q.difficultySource ? '難易度（U-mathDB表記）' : '難易度' }),
        h('dd', null, difficultyDd)
      ),
      h('div', { class: 'meta-item meta-item--wide' },
        h('dt', { text: '出典' }),
        h('dd', { text: sourceLabel })
      )
    );
    card.appendChild(meta);

    card.appendChild(h('div', { class: 'detail-origin-note detail-origin-note--catalog' },
      icon('info'),
      h('p', {
        text: (q.bookletId && q.bookletLabel ? '冊子「' + q.bookletLabel + '」の' + q.number + '（冊子表記：' + q.questionLabel + '）です。' : '')
          + sourceLabel + 'から読み込んだ実在の過去問です。読み取り専用で、個人データ・バックアップには含まれません。解答・解説は登録されていません。'
          + (isChemCatalog(q) && pageCount > 1 ? ' 印刷時は全' + pageCount + 'ページを出力します。' : '')
      })
    ));

    var sourceNote = '出典ページと問題PDFは外部サイトで開きます。';
    if (isChemCatalog(q) && pageCount === 0) {
      sourceNote += ' ページ画像が未登録のため、表示できるのはこのリンクのみです。';
    }
    card.appendChild(h('div', { class: 'catalog-source' },
      h('div', { class: 'catalog-source__head' },
        h('p', { class: 'catalog-source__title', text: '出典：' + sourceLabel }),
        h('p', { class: 'catalog-source__note', text: sourceNote })
      ),
      h('div', { class: 'catalog-source__links' }, buildCatalogLinks(q, false))
    ));

    var questionSection = h('section', { attrs: { 'aria-label': '問題' } },
      sectionHeading('問題', 'QUESTION')
    );

    if (q.hasTexBody) {
      zoomBtn.hidden = true;
      var texBody = h('div', { class: 'catalog-tex-body' });
      var rawText = q.bodyText || q.question || '';
      var figs = Array.isArray(q.figures) ? q.figures : [];
      var usedFigs = Object.create(null);
      var parts = rawText.split(/\[\[FIG:(\d+)\]\]/);
      for (var pi = 0; pi < parts.length; pi += 1) {
        if (pi % 2 === 0) {
          var seg = parts[pi];
          if (seg && seg.trim()) {
            var partEl = h('div', { class: 'catalog-tex-text' });
            C.renderMath(partEl, seg.trim());
            texBody.appendChild(partEl);
          }
        } else {
          var fIdx = Number(parts[pi]);
          if (fIdx >= 0 && fIdx < figs.length && figs[fIdx]) {
            usedFigs[fIdx] = true;
            texBody.appendChild(h('figure', { class: 'catalog-tex-fig' },
              h('img', { src: figs[fIdx], alt: q.title + ' の問題図', loading: 'lazy' })
            ));
          }
        }
      }
      figs.forEach(function (src, idx) {
        if (!usedFigs[idx] && src) {
          texBody.appendChild(h('figure', { class: 'catalog-tex-fig' },
            h('img', { src: src, alt: q.title + ' の問題図', loading: 'lazy' })
          ));
        }
      });
      questionSection.appendChild(texBody);
    } else if (pageCount === 0) {
      var linkOnlyFigure = h('figure', { class: 'catalog-figure catalog-figure--linkonly' },
        h('div', { class: 'catalog-figure__missing catalog-figure__linkonly' },
          icon('info'),
          h('div', null,
            h('p', null, h('strong', { text: 'この問題は問題画像（SVG）が未登録です。' })),
            h('p', { text: '表示できるページ画像がないため、出典ページと問題PDFのリンクのみ利用できます。上の出典リンクから内容をご確認ください。' })
          )
        )
      );
      questionSection.appendChild(linkOnlyFigure);
    } else {
      var figure = h('figure', { class: 'catalog-figure catalog-figure--paged' });
      var pageNodes = [];
      var pageLoaded = [];
      var pagesWrap = h('div', { class: 'chem-pages' });
      var pagebar = null;
      var pageLabel = null;
      var prevBtn = null;
      var nextBtn = null;
      var updateDetailZoom = function () {
        zoomBtn.disabled = !pageLoaded[currentPage];
      };

      function setDetailPage(next) {
        currentPage = Math.min(pageCount - 1, Math.max(0, next));
        detailPageMemory[q.id] = currentPage;
        pageNodes.forEach(function (node, index) {
          node.classList.toggle('is-active', index === currentPage);
        });
        if (pageLabel) setText(pageLabel, (currentPage + 1) + ' / ' + pageCount + ' ページ');
        if (prevBtn) prevBtn.disabled = currentPage === 0;
        if (nextBtn) nextBtn.disabled = currentPage === pageCount - 1;
        updateDetailZoom();
      }

      if (pageCount > 1) {
        prevBtn = h('button', {
          type: 'button',
          class: 'btn btn--ghost btn--sm chem-pagebar__btn',
          attrs: { 'aria-label': '前のページ' },
          on: { click: function () { setDetailPage(currentPage - 1); } }
        }, icon('chevron-left'), h('span', { text: '前のページ' }));
        nextBtn = h('button', {
          type: 'button',
          class: 'btn btn--ghost btn--sm chem-pagebar__btn',
          attrs: { 'aria-label': '次のページ' },
          on: { click: function () { setDetailPage(currentPage + 1); } }
        }, h('span', { text: '次のページ' }), icon('chevron-right'));
        pageLabel = h('span', { class: 'chem-pagebar__label', attrs: { role: 'status', 'aria-live': 'polite' } });
        pagebar = h('div', { class: 'chem-pagebar' }, prevBtn, pageLabel, nextBtn);
        figure.appendChild(pagebar);
      }

      pageUrls.forEach(function (url, index) {
        var pageNode = h('div', { class: 'chem-page', dataset: { page: String(index + 1) } });
        var pageStatus = h('p', {
          class: 'catalog-figure__status',
          text: pageCount > 1 ? '問題画像（' + (index + 1) + '/' + pageCount + '）を読み込み中…' : '問題画像を読み込み中…'
        });
        var pageImg = h('img', {
          class: 'catalog-svg',
          alt: q.title + (pageCount > 1 ? ' ' + (index + 1) + 'ページ目' : '') + ' の問題本文（SVG）'
        });
        pageImg.hidden = true;
        var pageOpenBtn = h('button', {
          type: 'button',
          class: 'catalog-figure__open',
          attrs: { 'aria-label': q.title + (pageCount > 1 ? ' ' + (index + 1) + 'ページ目' : '') + ' の問題画像を拡大表示' },
          on: { click: (function (pageIndex) {
            return function () { openViewer(q, pageIndex); };
          })(index) }
        }, pageImg);
        pageOpenBtn.hidden = true;
        var pageMissing = h('div', { class: 'catalog-figure__missing' },
          icon('alert'),
          h('div', null,
            h('p', null, h('strong', { text: '問題画像（SVG）を読み込めませんでした。' })),
            h('p', { text: '問題本文の画像がまだ配置されていないか、ファイルが見つかりません。上の出典ページまたは問題PDFのリンクから内容をご確認ください。' })
          )
        );
        pageMissing.hidden = true;

        pageImg.addEventListener('load', function () {
          pageLoaded[index] = true;
          pageStatus.hidden = true;
          pageMissing.hidden = true;
          pageImg.hidden = false;
          pageOpenBtn.hidden = false;
          if (index === currentPage) updateDetailZoom();
        });
        pageImg.addEventListener('error', function () {
          pageLoaded[index] = false;
          pageStatus.hidden = true;
          pageImg.hidden = true;
          pageOpenBtn.hidden = true;
          pageMissing.hidden = false;
          if (index === currentPage) updateDetailZoom();
        });
        pageNode.appendChild(pageStatus);
        pageNode.appendChild(pageOpenBtn);
        pageNode.appendChild(pageMissing);
        if (pageCount > 1) {
          pageNode.appendChild(h('figcaption', { class: 'chem-page__caption', text: 'ページ ' + (index + 1) + ' / ' + pageCount }));
        }
        pageImg.src = url;
        pagesWrap.appendChild(pageNode);
        pageNodes.push(pageNode);
      });
      figure.appendChild(pagesWrap);
      questionSection.appendChild(figure);
      setDetailPage(initialPage);
    }
    card.appendChild(questionSection);

    card.appendChild(h('section', { class: 'answer-section catalog-answer', attrs: { 'aria-label': '解答・解説（なし）' } },
      h('div', { class: 'catalog-noanswer' },
        h('span', { class: 'catalog-noanswer__mark', text: '解', attrs: { 'aria-hidden': 'true' } }),
        h('div', { class: 'catalog-noanswer__body' },
          h('p', { class: 'catalog-noanswer__title', text: '解答・解説なし' }),
          h('p', { class: 'catalog-noanswer__text', text: 'この問題は' + sourceLabel + 'の過去問カタログからの収録で、解答・解説は含まれていません。出典ページまたは問題PDFをご確認ください。' })
        )
      )
    ));

    var footnoteText;
    if (q.hasTexBody) {
      footnoteText = '出典：' + sourceLabel + '　／　問題本文は LaTeX（KaTeX）でオフライン描画しています。';
    } else if (isChemCatalog(q)) {
      footnoteText = '出典：' + sourceLabel + '　／　' + (pageCount === 0
        ? '問題画像（SVG）は未登録のため、出典ページと問題PDFのリンクのみ利用できます。'
        : '問題本文は' + (pageCount > 1 ? '全' + pageCount + 'ページの' : '') + 'SVG画像です。');
    } else {
      footnoteText = '出典：U-mathDB　／　問題本文は出典PDFの組版から文字とベクターのみを抽出したSVG画像です（写真なし）。';
    }
    card.appendChild(h('p', { class: 'detail-footnote', text: footnoteText }));
    return card;
  }

  /* ------------------------------------------------------------------------
     問題画像（SVG）の拡大表示
     ------------------------------------------------------------------------ */

  function updateViewerControls() {
    var loaded = viewerState.imageLoaded;
    var maxZoom = VIEWER_ZOOM_STEPS[VIEWER_ZOOM_STEPS.length - 1];
    setText(dom.viewerZoomLabel, Math.round(viewerState.zoom * 100) + '%');
    dom.viewerZoomInBtn.disabled = !loaded || viewerState.zoom >= maxZoom - 0.001;
    dom.viewerZoomOutBtn.disabled = !loaded || viewerState.zoom <= 1.001;
    dom.viewerZoomResetBtn.disabled = !loaded || viewerState.zoom <= 1.001;

    var total = viewerState.pageUrls.length;
    var multi = total > 1;
    var pager = dom.viewerPrevBtn.parentNode;
    if (pager) pager.hidden = !multi;
    dom.viewerPrevBtn.hidden = !multi;
    dom.viewerNextBtn.hidden = !multi;
    dom.viewerPageLabel.hidden = !multi;
    if (multi) {
      setText(dom.viewerPageLabel, (viewerState.pageIndex + 1) + ' / ' + total);
      dom.viewerPrevBtn.disabled = viewerState.pageIndex <= 0;
      dom.viewerNextBtn.disabled = viewerState.pageIndex >= total - 1;
    } else {
      setText(dom.viewerPageLabel, '');
      dom.viewerPrevBtn.disabled = true;
      dom.viewerNextBtn.disabled = true;
    }
  }

  function computeViewerBaseWidth() {
    var style = window.getComputedStyle(dom.viewerBody);
    var pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    return Math.max(180, dom.viewerBody.clientWidth - pad);
  }

  function updateViewerImageSize(preserveCenter) {
    if (!viewerState.imageLoaded || dom.viewerImage.hidden) return;
    var body = dom.viewerBody;
    var stage = dom.viewerStage;
    var oldW = stage.scrollWidth || 1;
    var oldH = stage.scrollHeight || 1;
    var centerX = oldW ? (body.scrollLeft + body.clientWidth / 2) / oldW : 0;
    var centerY = oldH ? (body.scrollTop + body.clientHeight / 2) / oldH : 0;

    viewerState.baseWidth = computeViewerBaseWidth();
    dom.viewerImage.style.width = Math.round(viewerState.baseWidth * viewerState.zoom) + 'px';

    if (preserveCenter) {
      var newW = stage.scrollWidth || 1;
      var newH = stage.scrollHeight || 1;
      body.scrollLeft = Math.max(0, centerX * newW - body.clientWidth / 2);
      body.scrollTop = Math.max(0, centerY * newH - body.clientHeight / 2);
    }
  }

  function setViewerZoom(next, preserveCenter) {
    var maxZoom = VIEWER_ZOOM_STEPS[VIEWER_ZOOM_STEPS.length - 1];
    viewerState.zoom = Math.min(maxZoom, Math.max(1, next));
    updateViewerControls();
    updateViewerImageSize(preserveCenter === true);
  }

  function stepViewerZoom(direction) {
    var steps = VIEWER_ZOOM_STEPS;
    var target = viewerState.zoom;
    var i;
    if (direction > 0) {
      for (i = 0; i < steps.length; i += 1) {
        if (steps[i] > viewerState.zoom + 0.001) {
          target = steps[i];
          break;
        }
      }
    } else {
      for (i = steps.length - 1; i >= 0; i -= 1) {
        if (steps[i] < viewerState.zoom - 0.001) {
          target = steps[i];
          break;
        }
      }
    }
    setViewerZoom(target, true);
  }

  function resetViewerZoom() {
    if (!viewerState.imageLoaded) return;
    viewerState.zoom = 1;
    updateViewerControls();
    updateViewerImageSize(false);
    dom.viewerBody.scrollTop = 0;
    dom.viewerBody.scrollLeft = 0;
  }

  function loadViewerPage(index) {
    var urls = viewerState.pageUrls;
    if (!urls.length) return;
    var q = viewerState.question;
    var target = Math.min(urls.length - 1, Math.max(0, index));
    var url = urls[target];

    viewerState.pageIndex = target;
    viewerState.zoom = 1;
    viewerState.baseWidth = 0;
    viewerState.imageLoaded = false;

    dom.viewerImage.onload = null;
    dom.viewerImage.onerror = null;
    dom.viewerImage.removeAttribute('src');
    dom.viewerImage.removeAttribute('style');
    dom.viewerImage.hidden = true;
    dom.viewerImage.alt = q.title + (urls.length > 1 ? ' ' + (target + 1) + 'ページ目' : '') + ' の問題本文（拡大表示）';
    dom.viewerError.hidden = true;
    dom.viewerBody.scrollTop = 0;
    dom.viewerBody.scrollLeft = 0;
    updateViewerControls();

    dom.viewerImage.onload = function () {
      if (viewerState.question !== q || viewerState.pageUrls !== urls || viewerState.pageIndex !== target) return;
      viewerState.imageLoaded = true;
      dom.viewerImage.hidden = false;
      dom.viewerError.hidden = true;
      updateViewerImageSize(false);
      updateViewerControls();
    };
    dom.viewerImage.onerror = function () {
      if (viewerState.question !== q || viewerState.pageUrls !== urls || viewerState.pageIndex !== target) return;
      viewerState.imageLoaded = false;
      dom.viewerImage.hidden = true;
      dom.viewerError.hidden = false;
      setText(dom.viewerError, (urls.length > 1 ? (target + 1) + 'ページ目の' : '') + '問題画像を読み込めませんでした。出典ページまたは問題PDFを下のリンクからご確認ください。');
      updateViewerControls();
    };
    dom.viewerImage.src = url;
  }

  function stepViewerPage(delta) {
    if (!modal.viewerOpen) return;
    var next = viewerState.pageIndex + delta;
    if (next < 0 || next >= viewerState.pageUrls.length) return;
    loadViewerPage(next);
  }

  function openViewer(q, pageIndex) {
    if (!q || !q.catalog) return;
    var urls = catalogPageUrls(q).slice();
    if (!urls.length) return;
    if (anyModalOpen()) return;
    if (state.drawerOpen) closeSearchDrawer(false);

    viewerState.question = q;
    viewerState.pageUrls = urls;
    viewerState.pageIndex = Math.min(urls.length - 1, Math.max(0, typeof pageIndex === 'number' && isFinite(pageIndex) ? pageIndex : 0));
    viewerState.zoom = 1;
    viewerState.baseWidth = 0;
    viewerState.imageLoaded = false;
    viewerState.lastFocus = document.activeElement;

    setText(dom.viewerTitle, q.title);
    dom.viewerError.hidden = true;
    clear(dom.viewerLinks);
    buildCatalogLinks(q, true).forEach(function (node) { dom.viewerLinks.appendChild(node); });

    dom.viewerModal.hidden = false;
    modal.viewerOpen = true;
    syncModalState();
    loadViewerPage(viewerState.pageIndex);
    dom.viewerBody.focus({ preventScroll: true });
  }

  function closeViewer() {
    if (!modal.viewerOpen) return;
    dom.viewerImage.onload = null;
    dom.viewerImage.onerror = null;
    dom.viewerImage.removeAttribute('src');
    dom.viewerImage.removeAttribute('style');
    dom.viewerImage.hidden = true;
    dom.viewerError.hidden = true;
    clear(dom.viewerLinks);
    dom.viewerModal.hidden = true;
    modal.viewerOpen = false;
    viewerState.question = null;
    viewerState.pageUrls = [];
    viewerState.pageIndex = 0;
    viewerState.imageLoaded = false;
    viewerState.zoom = 1;
    updateViewerControls();
    var previous = viewerState.lastFocus;
    viewerState.lastFocus = null;
    syncModalState();
    restoreFocus(previous, dom.detailPanel);
  }

  function buildDetail(q) {
    if (q && q.catalog) return buildCatalogDetail(q);
    return buildPersonalDetail(q);
  }

  function buildPersonalDetail(q) {
    var keyword = state.filters.keyword;
    var inResults = state.currentResults.some(function (item) { return item.id === q.id; });

    var card = h('article', { class: 'detail-card', dataset: { id: q.id } });

    // 印刷時だけ表示されるヘッダー
    card.appendChild(h('div', { class: 'print-only print-header' },
      h('span', { class: 'print-header__brand', text: '入試問題ライブラリ' }),
      h('span', { class: 'print-header__meta', text: (C.SUBJECTS[q.subject] ? C.SUBJECTS[q.subject].label : '') + ' ／ ' + q.year + '年度 ／ ' + (C.KINDS[q.kind] ? C.KINDS[q.kind].label : '') })
    ));

    var actions = h('div', { class: 'detail-actions' },
      h('button', {
        type: 'button', class: 'btn btn--ghost btn--sm', attrs: { 'aria-label': 'この問題を印刷' },
        on: { click: printSelectedQuestion }
      }, icon('printer'), h('span', { text: '印刷' })),
      h('button', {
        type: 'button', class: 'btn btn--ghost btn--sm', attrs: { 'aria-label': 'この問題を編集' },
        on: { click: function () { openForm('edit', q.id); } }
      }, icon('edit'), h('span', { text: '編集' })),
      h('button', {
        type: 'button', class: 'btn btn--ghost btn--sm', attrs: { 'aria-label': 'この問題をリストに追加' },
        on: { click: function () { openListAddFor(q.id); } }
      }, icon('plus'), h('span', { text: 'リストに追加' })),
      h('button', {
        type: 'button', class: 'btn btn--danger-ghost btn--sm', attrs: { 'aria-label': 'この問題を削除' },
        on: { click: function () { requestDelete(q.id); } }
      }, icon('trash'), h('span', { text: '削除' }))
    );

    var badges = h('div', { class: 'detail-badges' },
      subjectTag(q),
      kindTag(q)
    );

    card.appendChild(h('div', { class: 'detail-top' }, badges, actions));

    card.appendChild(h('h2', {
      class: 'detail-title',
      id: 'detailHeading',
      tabindex: '-1',
      attrs: { 'tabindex': '-1' }
    }, highlightedNodes(q.title, keyword)));

    if (!inResults) {
      card.appendChild(h('div', { class: 'detail-outside-note' },
        icon('info'),
        h('p', { text: '現在の検索条件には一致しないため、この問題は結果一覧に表示されていません。条件を変えるか、リセットすると一覧に戻ります。' })
      ));
    }

    var meta = h('dl', { class: 'detail-meta' },
      h('div', { class: 'meta-item' }, h('dt', { text: '大学' }), h('dd', { text: q.university })),
      h('div', { class: 'meta-item' }, h('dt', { text: '年度' }), h('dd', { text: q.year + '年度' })),
      h('div', { class: 'meta-item' }, h('dt', { text: '学部・日程' }), h('dd', { text: q.faculty })),
      h('div', { class: 'meta-item' }, h('dt', { text: '分野' }), h('dd', { text: C.formatCanonicalFields(q) })),
      h('div', { class: 'meta-item' },
        h('dt', { text: '難易度' }),
        h('dd', null, h('span', { class: 'meta-level' },
          levelDots(q.difficulty),
          h('span', { text: q.difficulty + ' ' + C.difficultyLabel(q.difficulty) })
        ))
      ),
      h('div', { class: 'meta-item' },
        h('dt', { text: '問題の種別' }),
        h('dd', null, h('span', { class: 'tag ' + (C.KINDS[q.kind] ? C.KINDS[q.kind].tagClass : 'tag--kind'), text: C.KINDS[q.kind] ? C.KINDS[q.kind].label : q.kind }))
      ),
      h('div', { class: 'meta-item meta-item--wide' },
        h('dt', { text: '出典・備考' }),
        h('dd', { text: q.source })
      )
    );
    card.appendChild(meta);

    var questionSection = h('section', { attrs: { 'aria-label': '問題' } },
      sectionHeading('問題', 'QUESTION')
    );
    var questionBody = h('div', { class: 'math-body', id: 'questionBody' });
    questionSection.appendChild(questionBody);
    card.appendChild(questionSection);

    var answerText = q.answer && q.answer.trim() ? q.answer : '';
    var answerInner = h('div', { class: 'math-body', id: 'answerBodyInner' });
    if (answerText) {
      C.renderMath(answerInner, answerText);
    } else {
      answerInner.classList.remove('math-body');
      answerInner.appendChild(h('p', { class: 'answer-empty', text: '解答・解説はまだ登録されていません。' }));
    }

    var answerBody = h('div', {
      class: 'answer-body' + (state.answerOpen ? '' : ' is-closed'),
      id: 'answerBody'
    },
      h('p', { class: 'answer-body__heading', text: 'ANSWER & EXPLANATION', attrs: { 'aria-hidden': 'true' } }),
      answerInner
    );

    var toggleStateText = h('span', { class: 'answer-toggle__state-text', text: state.answerOpen ? '閉じる' : '表示する' });
    var toggle = h('button', {
      type: 'button',
      class: 'answer-toggle' + (state.answerOpen ? ' is-open' : ''),
      id: 'answerToggle',
      attrs: { 'aria-expanded': state.answerOpen ? 'true' : 'false', 'aria-controls': 'answerBody' },
      on: { click: toggleAnswer }
    },
      h('span', { class: 'answer-toggle__mark', text: '解', attrs: { 'aria-hidden': 'true' } }),
      h('span', { class: 'answer-toggle__text', text: '解答・解説' }),
      h('span', { class: 'answer-toggle__state' }, toggleStateText, icon('chevron-down', 'answer-toggle__chevron'))
    );

    card.appendChild(h('section', { class: 'answer-section', attrs: { 'aria-label': '解答・解説' } }, toggle, answerBody));

    card.appendChild(h('p', { class: 'detail-footnote', text: '登録日：' + formatDate(q.createdAt) + '　／　最終更新：' + formatDate(q.updatedAt) }));

    // 本文は textContent で流し込んでから数式のみ描画する
    C.renderMath(questionBody, q.question);

    return card;
  }

  function renderDetail() {
    var q = getQuestionById(state.selectedId);
    clear(dom.detailContent);
    if (!q) {
      dom.detailContent.appendChild(buildDetailPlaceholder());
      return;
    }
    dom.detailContent.appendChild(buildDetail(q));
  }

  function toggleAnswer() {
    var toggle = document.getElementById('answerToggle');
    var body = document.getElementById('answerBody');
    if (!toggle || !body) return;
    state.answerOpen = !state.answerOpen;
    body.classList.toggle('is-closed', !state.answerOpen);
    toggle.classList.toggle('is-open', state.answerOpen);
    toggle.setAttribute('aria-expanded', state.answerOpen ? 'true' : 'false');
    var stateText = toggle.querySelector('.answer-toggle__state-text');
    if (stateText) stateText.textContent = state.answerOpen ? '閉じる' : '表示する';
  }

  function printSelectedQuestion() {
    if (!getQuestionById(state.selectedId)) return;
    if (window.__examTestPdf && typeof window.__examTestPdf.clear === 'function') {
      window.__examTestPdf.clear();
    }
    window.print();
  }

  function updateSelectedCardStyles() {
    Array.prototype.forEach.call(dom.resultsList.querySelectorAll('.result-card'), function (card) {
      if (card.dataset.id === state.selectedId) card.setAttribute('aria-current', 'true');
      else card.removeAttribute('aria-current');
    });
  }

  function selectQuestion(id) {
    if (!getQuestionById(id)) return;
    state.selectedId = id;
    state.answerOpen = false;
    updateSelectedCardStyles();
    renderDetail();
    dom.detailScroll.scrollTop = 0;
    if (isNarrow()) {
      setView('detail');
      focusDetail();
    }
  }

  function goBackToList() {
    setView('list');
    dom.openSearchBtn.focus({ preventScroll: true });
  }

  /* ------------------------------------------------------------------------
     登録・編集フォーム
     ------------------------------------------------------------------------ */

  var initialFormSnapshot = '';

  function readFormDraft() {
    return {
      subject: dom.qSubject.value,
      kind: dom.qKind.value,
      title: dom.qTitle.value,
      university: dom.qUniversity.value,
      year: dom.qYear.value,
      faculty: dom.qFaculty.value,
      field: dom.qField.value,
      difficulty: dom.qDifficulty.value,
      source: dom.qSource.value,
      tags: dom.qTags.value,
      question: dom.qQuestion.value,
      answer: dom.qAnswer.value
    };
  }

  function draftSnapshot() {
    var d = readFormDraft();
    return JSON.stringify([d.subject, d.kind, d.title, d.university, d.year, d.faculty, d.field, d.difficulty, d.source, d.tags, d.question, d.answer]);
  }

  function updateSourceRequirement() {
    var kind = dom.qKind.value;
    var needsSource = kind === 'past' || kind === 'adapted';
    dom.sourceReq.hidden = !needsSource;
    dom.qSource.placeholder = needsSource
      ? '例：2024年度 ○○大学 前期 数学 大問2（出典確認済み）'
      : '例：出典・備考（任意）';
  }

  function previewTag(text, cls) {
    return h('span', { class: 'tag ' + cls, text: text });
  }

  function updatePreview() {
    if (!modal.formOpen) return;
    var d = readFormDraft();

    clear(dom.previewMeta);
    dom.previewMeta.appendChild(previewTag(C.SUBJECTS[d.subject] ? C.SUBJECTS[d.subject].label : '教科未選択', 'tag--' + (d.subject === 'chemistry' ? 'chem' : 'math')));
    var kindInfo = C.KINDS[d.kind] || C.KINDS.original;
    dom.previewMeta.appendChild(previewTag(kindInfo.label, kindInfo.tagClass));
    var university = C.singleLine(d.university);
    if (university) dom.previewMeta.appendChild(previewTag(university, 'tag--kind'));
    var year = String(d.year || '').trim();
    if (/^\d{4}$/.test(year)) dom.previewMeta.appendChild(previewTag(year + '年度', 'tag--kind'));
    var faculty = C.singleLine(d.faculty);
    if (faculty) dom.previewMeta.appendChild(previewTag(faculty, 'tag--kind'));
    var field = C.singleLine(d.field);
    if (field) dom.previewMeta.appendChild(previewTag(field, 'tag--kind'));
    var diffLabel = C.difficultyLabel(d.difficulty);
    if (diffLabel) dom.previewMeta.appendChild(previewTag('難易度 ' + d.difficulty + ' ' + diffLabel, 'tag--kind'));

    var title = C.singleLine(d.title);
    dom.previewTitle.textContent = title || '（問題タイトル未入力）';
    dom.previewTitle.classList.toggle('is-empty', !title);

    if (d.question.trim()) {
      dom.previewQuestion.classList.remove('is-placeholder');
      C.renderMath(dom.previewQuestion, d.question);
    } else {
      dom.previewQuestion.classList.add('is-placeholder');
      C.renderMath(dom.previewQuestion, '問題文がここに表示されます。');
    }

    if (d.answer.trim()) {
      dom.previewAnswer.classList.remove('is-placeholder');
      C.renderMath(dom.previewAnswer, d.answer);
    } else {
      dom.previewAnswer.classList.add('is-placeholder');
      C.renderMath(dom.previewAnswer, '解答・解説がここに表示されます。');
    }
  }

  function schedulePreview() {
    if (modal.previewTimer !== null) window.clearTimeout(modal.previewTimer);
    modal.previewTimer = window.setTimeout(function () {
      modal.previewTimer = null;
      updatePreview();
    }, 100);
  }

  function clearFieldError(fieldName) {
    if (!Object.prototype.hasOwnProperty.call(FIELD_ID_MAP, fieldName)) return;
    var input = document.getElementById(FIELD_ID_MAP[fieldName]);
    var errorEl = dom.questionForm.querySelector('.field-error[data-error-for="' + fieldName + '"]');
    if (errorEl) {
      errorEl.hidden = true;
      errorEl.textContent = '';
    }
    if (input) {
      input.removeAttribute('aria-invalid');
      var wrap = input.closest('.form-field');
      if (wrap) wrap.classList.remove('is-invalid');
    }
  }

  function clearFormErrors() {
    Array.prototype.forEach.call(dom.questionForm.querySelectorAll('.field-error'), function (el) {
      el.hidden = true;
      el.textContent = '';
    });
    Array.prototype.forEach.call(dom.questionForm.querySelectorAll('.form-field'), function (el) {
      el.classList.remove('is-invalid');
    });
    Array.prototype.forEach.call(dom.questionForm.querySelectorAll('[aria-invalid="true"]'), function (el) {
      el.removeAttribute('aria-invalid');
    });
    dom.formErrorSummary.hidden = true;
    clear(dom.formErrorSummary);
  }

  function showFormErrors(errors) {
    clearFormErrors();
    var fields = Object.keys(errors);
    if (!fields.length) return;
    var summaryList = h('ul');
    var firstInput = null;
    fields.forEach(function (field) {
      var message = errors[field];
      var label = C.FIELD_LABELS[field] || '入力内容';
      summaryList.appendChild(h('li', { text: label + '：' + message }));
      if (Object.prototype.hasOwnProperty.call(FIELD_ID_MAP, field)) {
        var input = document.getElementById(FIELD_ID_MAP[field]);
        var errorEl = dom.questionForm.querySelector('.field-error[data-error-for="' + field + '"]');
        if (errorEl) {
          errorEl.textContent = message;
          errorEl.hidden = false;
        }
        if (input) {
          input.setAttribute('aria-invalid', 'true');
          var wrap = input.closest('.form-field');
          if (wrap) wrap.classList.add('is-invalid');
          if (!firstInput) firstInput = input;
        }
      }
    });
    dom.formErrorSummary.appendChild(h('strong', { text: '入力内容を確認してください（' + fields.length + '件）' }));
    dom.formErrorSummary.appendChild(summaryList);
    dom.formErrorSummary.hidden = false;
    if (firstInput) {
      try { firstInput.focus({ preventScroll: false }); } catch (error) { firstInput.focus(); }
    }
  }

  function populateForm(q) {
    dom.questionForm.reset();
    if (q) {
      dom.qSubject.value = q.subject;
      dom.qKind.value = q.kind;
      dom.qTitle.value = q.title;
      dom.qUniversity.value = q.university;
      dom.qYear.value = String(q.year);
      dom.qFaculty.value = q.faculty;
      dom.qField.value = q.field;
      dom.qDifficulty.value = String(q.difficulty);
      dom.qSource.value = q.source;
      dom.qTags.value = (q.tags || []).join(', ');
      dom.qQuestion.value = q.question;
      dom.qAnswer.value = q.answer || '';
    } else {
      dom.qSubject.value = 'math';
      dom.qKind.value = 'past';
      dom.qDifficulty.value = '3';
      dom.qYear.value = '';
    }
    updateSourceRequirement();
  }

  function openForm(mode, id) {
    if (modal.formOpen || modal.helpOpen || modal.confirmOpen) return;
    var editing = mode === 'edit' ? getQuestionById(id) : null;
    if (mode === 'edit' && !editing) {
      showToast('対象の問題が見つかりませんでした。', 'error');
      return;
    }
    if (editing && editing.catalog) {
      showToast(catalogReadOnlyMessage(editing, '編集'), 'error');
      return;
    }
    if (state.drawerOpen) closeSearchDrawer(false);

    modal.editingId = editing ? editing.id : null;
    clearFormErrors();
    populateForm(editing);
    dom.formModalTitle.textContent = editing ? '問題を編集' : '問題を登録';
    dom.formModalEyebrow.textContent = editing ? 'EDIT QUESTION' : 'NEW QUESTION';
    dom.formSubmitBtn.textContent = editing ? '変更を保存' : '登録する';
    dom.formFootNote.textContent = editing
      ? '変更内容は「変更を保存」を押すまで保存されません。'
      : '入力内容は「登録する」を押すまで保存されません。';
    updatePreview();

    initialFormSnapshot = draftSnapshot();
    modal.formDirty = false;
    modal.formLastFocus = document.activeElement;
    dom.formBody.scrollTop = 0;
    dom.formModal.hidden = false;
    modal.formOpen = true;
    syncModalState();
    dom.qTitle.focus({ preventScroll: true });
  }

  function closeFormImmediately(options) {
    var opts = options || {};
    if (modal.previewTimer !== null) {
      window.clearTimeout(modal.previewTimer);
      modal.previewTimer = null;
    }
    dom.formModal.hidden = true;
    modal.formOpen = false;
    modal.editingId = null;
    modal.formDirty = false;
    var previousFocus = modal.formLastFocus;
    modal.formLastFocus = null;
    syncModalState();
    if (opts.restoreFocus !== false) {
      restoreFocus(previousFocus, dom.detailPanel);
    }
  }

  function requestCloseForm() {
    if (!modal.formOpen) return;
    if (isFormDirty()) {
      openConfirm({
        title: '入力内容を破棄しますか？',
        paragraphs: ['保存されていない変更があります。閉じると入力内容は失われます。'],
        target: '',
        okLabel: '破棄して閉じる',
        cancelLabel: '編集を続ける',
        tone: 'danger',
        returnFocus: dom.qTitle,
        onConfirm: function () {
          modal.formDirty = false;
          closeFormImmediately({ restoreFocus: true });
        }
      });
    } else {
      closeFormImmediately({ restoreFocus: true });
    }
  }

  function onFormInput(event) {
    if (!modal.formOpen) return;
    var target = event.target;
    if (target && target.name && Object.prototype.hasOwnProperty.call(FIELD_ID_MAP, target.name)) {
      clearFieldError(target.name);
      if (target.name === 'kind') updateSourceRequirement();
    }
    if (!dom.formErrorSummary.hidden) {
      dom.formErrorSummary.hidden = true;
    }
    modal.formDirty = isFormDirty();
    schedulePreview();
  }

  function handleFormSubmit(event) {
    event.preventDefault();
    if (!modal.formOpen) return;
    var result = C.validateQuestion(readFormDraft());
    if (!result.valid) {
      showFormErrors(result.errors);
      return;
    }

    var editing = modal.editingId ? getQuestionById(modal.editingId) : null;
    if (editing && editing.catalog) {
      showFormErrors({ form: catalogReadOnlyMessage(editing, '保存') });
      return;
    }
    var isNew = !editing;
    var now = C.nowIso();
    var savedQuestion;

    if (editing) {
      savedQuestion = Object.assign({}, editing, result.value, { updatedAt: now, sample: false });
      var index = state.questions.findIndex(function (q) { return q.id === editing.id; });
      state.questions[index] = savedQuestion;
    } else {
      savedQuestion = Object.assign({ id: C.generateId('q') }, result.value, { createdAt: now, updatedAt: now, sample: false });
      state.questions.push(savedQuestion);
    }

    modal.formDirty = false;
    var persisted = persist();
    closeFormImmediately({ restoreFocus: false });

    state.answerOpen = false;
    state.visibleCount = PAGE_SIZE;

    if (isNew) {
      cancelKeywordTimer();
      state.filters = emptyFilters();
      dom.keywordInput.value = '';
      state.selectedId = savedQuestion.id;
      if (isNarrow()) setView('detail');
      rebuildFacets();
      syncFilterControls();
      updateGlobalMeta();
      renderResults();
      renderDetail();
      dom.detailScroll.scrollTop = 0;
      focusDetail();
      showToast(
        persisted ? '問題を登録しました。' : '登録しましたが、ブラウザの保存領域に書き込めませんでした。',
        persisted ? 'success' : 'error'
      );
    } else {
      state.selectedId = savedQuestion.id;
      if (isNarrow()) setView('detail');
      rebuildFacets();
      syncFilterControls();
      updateGlobalMeta();
      renderResults();
      renderDetail();
      dom.detailScroll.scrollTop = 0;
      focusDetail();
      var inResults = state.currentResults.some(function (q) { return q.id === savedQuestion.id; });
      if (persisted) {
        showToast(inResults
          ? '変更を保存しました。'
          : '変更を保存しました。現在の検索条件には一致しないため、一覧には表示されていません。');
      } else {
        showToast('変更しましたが、ブラウザの保存領域に書き込めませんでした。', 'error');
      }
    }
  }

  /* ------------------------------------------------------------------------
     確認モーダル・削除
     ------------------------------------------------------------------------ */

  function openConfirm(config) {
    if (modal.confirmOpen) return;
    modal.confirm.onConfirm = typeof config.onConfirm === 'function' ? config.onConfirm : null;
    modal.confirm.returnFocus = config.returnFocus || document.activeElement;
    modal.confirm.priorModal = modal.formOpen ? dom.formModal : (modal.helpOpen ? dom.helpModal : null);

    var tone = config.tone === 'primary' ? 'primary' : 'danger';
    setText(dom.confirmTitle, config.title || '確認');
    clear(dom.confirmMessage);
    (config.paragraphs || []).forEach(function (paragraph) {
      if (paragraph) dom.confirmMessage.appendChild(h('p', { text: paragraph }));
    });
    if (config.target) {
      dom.confirmMessage.appendChild(h('div', { class: 'confirm-target', text: config.target }));
    }
    setText(dom.confirmOkBtn, config.okLabel || 'OK');
    setText(dom.confirmCancelBtn, config.cancelLabel || 'キャンセル');
    dom.confirmOkBtn.className = 'btn ' + (tone === 'primary' ? 'btn--primary' : 'btn--danger');
    dom.confirmCancelBtn.hidden = config.hideCancel === true;
    dom.confirmIcon.classList.toggle('is-primary', tone === 'primary');
    dom.confirmOkBtn.disabled = false;
    dom.confirmCancelBtn.disabled = false;

    modal.confirmOpen = true;
    dom.confirmModal.hidden = false;
    syncModalState();
    if (dom.confirmCancelBtn.hidden) dom.confirmOkBtn.focus({ preventScroll: true });
    else dom.confirmCancelBtn.focus({ preventScroll: true });
  }

  function dismissConfirm() {
    if (!modal.confirmOpen) return;
    dom.confirmModal.hidden = true;
    modal.confirmOpen = false;
    var target = modal.confirm.returnFocus;
    var fallback = (modal.formOpen && modal.formLastFocus) ? modal.formLastFocus : dom.detailPanel;
    modal.confirm = { onConfirm: null, returnFocus: null, priorModal: null };
    syncModalState();
    restoreFocus(target, fallback);
  }

  function acceptConfirm() {
    if (!modal.confirmOpen) return;
    var callback = modal.confirm.onConfirm;
    var target = modal.confirm.returnFocus;
    dom.confirmModal.hidden = true;
    modal.confirmOpen = false;
    modal.confirm = { onConfirm: null, returnFocus: null, priorModal: null };
    syncModalState();
    if (callback) callback();
    else restoreFocus(target, dom.restoreBtn);
  }

  function requestDelete(id) {
    var q = getQuestionById(id);
    if (!q) return;
    if (q.catalog) {
      showToast(catalogReadOnlyMessage(q, '削除'), 'error');
      return;
    }
    var subject = C.SUBJECTS[q.subject] ? C.SUBJECTS[q.subject].label : '';
    var kind = C.KINDS[q.kind] ? C.KINDS[q.kind].label : '';
    openConfirm({
      title: 'この問題を削除しますか？',
      paragraphs: ['削除すると元に戻せません。必要な場合は、先に「JSONバックアップ」で保存してください。'],
      target: subject + ' ／ ' + kind + '\n' + q.title + '\n' + q.university + ' ' + q.year + '年度 ' + q.faculty,
      okLabel: '削除する',
      cancelLabel: 'キャンセル',
      tone: 'danger',
      returnFocus: document.activeElement,
      onConfirm: function () { deleteQuestion(id); }
    });
  }

  function deleteQuestion(id) {
    var index = state.questions.findIndex(function (q) { return q.id === id; });
    if (index === -1) return;
    var wasSelected = state.selectedId === id;
    state.questions.splice(index, 1);
    var persisted = persist();

    if (wasSelected) {
      state.selectedId = null;
      state.answerOpen = false;
    }
    rebuildFacets();
    syncFilterControls();
    updateGlobalMeta();
    if (wasSelected) {
      var results = computeResults();
      state.selectedId = results.length ? results[0].id : null;
    }
    renderResults();
    renderDetail();
    dom.detailScroll.scrollTop = 0;

    if (state.selectedId) {
      if (isNarrow()) setView('detail');
      focusDetail();
    } else {
      if (isNarrow()) setView('list');
      focusResultsHeading();
    }
    showToast(
      persisted ? '問題を削除しました。' : '削除しましたが、ブラウザの保存領域に書き込めませんでした。',
      persisted ? 'success' : 'error'
    );
  }

  /* ------------------------------------------------------------------------
     使い方モーダル
     ------------------------------------------------------------------------ */

  function openHelp() {
    if (anyModalOpen()) return;
    if (state.drawerOpen) closeSearchDrawer(false);
    modal.helpLastFocus = document.activeElement;
    dom.helpModal.hidden = false;
    modal.helpOpen = true;
    syncModalState();
    var firstClose = dom.helpModal.querySelector('.modal__head [data-close-help]');
    if (firstClose) firstClose.focus({ preventScroll: true });
  }

  function closeHelp() {
    if (!modal.helpOpen) return;
    dom.helpModal.hidden = true;
    modal.helpOpen = false;
    var previous = modal.helpLastFocus;
    modal.helpLastFocus = null;
    syncModalState();
    restoreFocus(previous, dom.helpBtn);
  }

  /* ------------------------------------------------------------------------
     JSON バックアップ・復元
     ------------------------------------------------------------------------ */

  function pad2(value) {
    return value < 10 ? '0' + value : String(value);
  }

  function timestampForFile(date) {
    return date.getFullYear() + pad2(date.getMonth() + 1) + pad2(date.getDate()) + '-' + pad2(date.getHours()) + pad2(date.getMinutes());
  }

  function formatDateTime(iso) {
    var date = new Date(iso);
    if (isNaN(date.getTime())) return '不明';
    return date.getFullYear() + '年' + (date.getMonth() + 1) + '月' + date.getDate() + '日 ' + pad2(date.getHours()) + ':' + pad2(date.getMinutes());
  }

  function downloadBackup() {
    var backup = C.createBackup(state.questions);
    var text = JSON.stringify(backup, null, 2) + '\n';
    var blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = '入試問題ライブラリ-backup-' + timestampForFile(new Date()) + '.json';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    if (anchor.parentNode) anchor.parentNode.removeChild(anchor);
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    showToast('JSONバックアップを書き出しました（' + state.questions.length + '件）。');
  }

  function readFileText(file) {
    if (file && typeof file.text === 'function') return file.text();
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(reader.error || new Error('read error')); };
      reader.readAsText(file);
    });
  }

  function showRestoreErrors(errors) {
    var lines = ['ファイルの内容を確認してください。現在のデータは変更されていません。'];
    errors.slice(0, 6).forEach(function (message) { lines.push('・' + message); });
    if (errors.length > 6) lines.push('ほか ' + (errors.length - 6) + '件のエラーがあります。');
    openConfirm({
      title: 'JSONを復元できませんでした',
      paragraphs: lines,
      okLabel: '閉じる',
      hideCancel: true,
      tone: 'primary',
      returnFocus: dom.restoreBtn
    });
  }

  function restoreQuestions(questions) {
    state.questions = questions.map(function (q) { return Object.assign({}, q); });
    cancelKeywordTimer();
    state.filters = emptyFilters();
    dom.keywordInput.value = '';
    state.sort = 'year-desc';
    state.visibleCount = PAGE_SIZE;
    state.answerOpen = false;
    state.selectedId = null;

    var persisted = persist();
    rebuildFacets();
    syncFilterControls();
    updateGlobalMeta();
    var results = computeResults();
    state.selectedId = results.length ? results[0].id : null;
    if (isNarrow()) setView('list');
    renderResults(results);
    renderDetail();
    focusResultsHeading();
    showToast(
      persisted ? 'バックアップから復元しました（' + state.questions.length + '件）。' : '復元しましたが、ブラウザの保存領域に書き込めませんでした。',
      persisted ? 'success' : 'error'
    );
  }

  function handleRestoreFile(file) {
    if (!file) return;
    if (file.size > C.LIMITS.importBytes) {
      showRestoreErrors(['ファイルサイズが大きすぎます（最大5MBまで）。']);
      return;
    }
    readFileText(file).then(function (text) {
      var raw;
      try {
        raw = JSON.parse(String(text).replace(/^\uFEFF/, ''));
      } catch (error) {
        showRestoreErrors(['JSONとして読み込めませんでした。ファイルが壊れていないか確認してください。']);
        return;
      }
      var result = C.normalizeBackup(raw);
      if (!result.ok) {
        showRestoreErrors(result.errors);
        return;
      }
      var info = result.exportedAt ? 'バックアップ日時：' + formatDateTime(result.exportedAt) : 'バックアップ日時：不明';
      openConfirm({
        title: 'バックアップから復元しますか？',
        paragraphs: [
          '現在の ' + state.questions.length + ' 件のデータを破棄し、バックアップの ' + result.count + ' 件で置き換えます。この操作は元に戻せません。',
          '復元後、検索条件と並び順は初期状態に戻ります。'
        ],
        target: info + ' ／ ' + result.count + ' 件',
        okLabel: '復元する',
        cancelLabel: 'キャンセル',
        tone: 'primary',
        returnFocus: dom.restoreBtn,
        onConfirm: function () { restoreQuestions(result.questions); }
      });
    }).catch(function () {
      showRestoreErrors(['ファイルの読み込みに失敗しました。']);
    });
  }

  function isFormDirty() { return draftSnapshot() !== initialFormSnapshot; }

  cacheDom();
  updateLayoutFlag();
  var stored = C.readStoredState();
  state.questions = stored.state ? stored.state.questions : [];
  state.catalog = normalizeAllCatalogs();
  state.lists = readLists();
  if (!stored.ok) showStorageNotice(stored.reason === 'corrupt' ? CORRUPT_MESSAGE : READ_UNAVAILABLE_MESSAGE);
  else if (stored.migrated && !C.writeStoredState(state.questions).ok) showStorageNotice(WRITE_ERROR_MESSAGE);
  rebuildFacets();
  syncFilterControls();
  updateGlobalMeta();
  applyFilters();
  state.loaded = true;
  var drive = window.setupDrive(C, function(){ return state.questions; }, function(questions){
    state.questions = questions;
    if (!C.writeStoredState(questions).ok) showStorageNotice('ブラウザ内の控えを更新できませんでした。');
    state.selectedId = null;
    rebuildFacets();
    resetFilters();
    updateGlobalMeta();
  }, function(){ return modal.formOpen || modal.confirmOpen; }, {
    getLists: function () { return state.lists; },
    replaceLists: function (lists) {
      window.__examLists.replaceAll(lists);
      if (modal.listsOpen) renderListsModal();
    }
  });

  window.setupTestPdf({
    getLists: function () { return state.lists; },
    getQuestionById: getQuestionById,
    showToast: showToast,
    syncModalState: syncModalState,
    onOptionsOpenChange: function () { syncModalState(); }
  });

  function refreshList() {
    state.visibleCount = PAGE_SIZE;
    dom.resultsScroll.scrollTop = 0;
    applyFilters({toListView:true});
  }
  dom.searchPanel.addEventListener('change', function(e) {
    var el = e.target, key = el.dataset.filterKey;
    if (key === 'onlyKomon') {
      state.filters.onlyKomon = el.checked;
    } else if (key) {
      var value = key === 'difficulties' ? Number(el.value) : el.value;
      if (el.checked) state.filters[key].push(value);
      else removeFacetValue(key, value);
    } else if (el === dom.yearFrom || el === dom.yearTo) {
      state.filters[el.id] = el.value;
    } else return;
    refreshList();
  });
  dom.keywordInput.oninput = function(e) { if (!e.isComposing) scheduleKeywordCommit(); };
  dom.keywordInput.oncompositionend = function(){ scheduleKeywordCommit(); };
  dom.keywordInput.onkeydown = function(e){ if (!e.isComposing && e.key === 'Enter') commitKeyword(); };
  dom.keywordClearBtn.onclick = function(){ dom.keywordInput.value = ''; commitKeyword(); dom.keywordInput.focus(); };
  document.querySelectorAll('[data-keyword-mode]').forEach(function(btn){
    btn.onclick = function(){ state.filters.keywordMode = btn.dataset.keywordMode; commitKeyword(); };
  });
  dom.resetFiltersBtn.onclick = dom.emptyResetBtn.onclick = function(){ resetFilters(); };
  dom.sortSelect.onchange = function(){ state.sort = this.value; refreshList(); };
  dom.loadMoreBtn.onclick = function(){ state.visibleCount += PAGE_SIZE; renderResults(); };
  dom.openSearchBtn.onclick = openSearchDrawer;
  dom.drawerApplyBtn.onclick = dom.drawerOverlay.onclick = dom.closeSearchBtn.onclick = function(){
    commitKeyword(); closeSearchDrawer(true);
  };
  dom.detailBackBtn.onclick = goBackToList;
  dom.newQuestionBtn.onclick = dom.emptyNewBtn.onclick = function(){ openForm('new'); };
  dom.questionForm.oninput = onFormInput;
  dom.questionForm.onsubmit = handleFormSubmit;
  dom.helpBtn.onclick = openHelp;
  dom.listBtn.onclick = openListsModal;
  document.querySelectorAll('[data-close-lists]').forEach(function(b){ b.onclick = closeListsModal; });
  dom.listModal.addEventListener('click', function(e){ if (e.target === dom.listModal) closeListsModal(); });
  dom.listCreateBtn.onclick = function(){
    var created = createList('リスト' + (state.lists.length + 1));
    if (created) {
      modal.selectedListId = created.id;
      renderListsModal();
      showToast('リスト「' + created.name + '」を作成しました。');
      openListRename();
    }
  };
  dom.listRenameBtn.onclick = openListRename;
  dom.listRenameCancelBtn.onclick = function(){
    closeListRename();
    dom.listSelect.focus({ preventScroll: true });
  };
  dom.listRenameSaveBtn.onclick = function(){
    var list = getList(ensureSelectedList());
    var name = dom.listRenameInput.value.trim();
    if (!list || !name) return;
    list.name = name.slice(0, LISTS_LIMITS.name);
    touchList(list);
    closeListRename();
    renderListsModal();
  };
  dom.listRenameInput.onkeydown = function(e){
    if (e.isComposing) return;
    if (e.key === 'Enter') { e.preventDefault(); dom.listRenameSaveBtn.click(); }
    if (e.key === 'Escape') { e.stopPropagation(); closeListRename(); }
  };
  dom.listDeleteBtn.onclick = function(){
    var list = getList(ensureSelectedList());
    if (!list) return;
    openConfirm({
      title: 'リストを削除しますか？',
      paragraphs: ['リスト「' + list.name + '」を削除します。リスト内の問題そのものは削除されません。'],
      target: list.name + '（' + list.items.length + '問）',
      okLabel: '削除する',
      cancelLabel: 'キャンセル',
      tone: 'danger',
      returnFocus: document.activeElement,
      onConfirm: function () {
        window.__examLists.remove(list.id);
      }
    });
  };
  dom.listBulkAddBtn.onclick = function(){
    var list = getList(ensureSelectedList());
    if (!list) return;
    var added = 0;
    state.currentResults.forEach(function(q){
      if (list.items.indexOf(q.id) === -1 && list.items.length < LISTS_LIMITS.count) {
        list.items.push(q.id);
        added += 1;
      }
    });
    if (added) touchList(list);
    renderListsModal();
    showToast(added ? '検索結果から' + added + '問を追加しました。' : '追加できる問題がありませんでした。');
  };
  var listSearchDebounce = null;
  dom.listSearchInput.oninput = function(){
    if (listSearchDebounce) window.clearTimeout(listSearchDebounce);
    listSearchDebounce = window.setTimeout(renderListSearchResults, 180);
  };
  dom.listPrintBtn.onclick = function(){
    var list = getList(ensureSelectedList());
    if (!list || !list.items.length) return;
    if (window.__examTestPdf) window.__examTestPdf.openOptions(list.id);
  };
  document.querySelectorAll('[data-close-form]').forEach(function(b){ b.onclick = requestCloseForm; });
  document.querySelectorAll('[data-close-viewer]').forEach(function(b){ b.onclick = closeViewer; });
  dom.viewerZoomInBtn.onclick = function(){ stepViewerZoom(1); };
  dom.viewerZoomOutBtn.onclick = function(){ stepViewerZoom(-1); };
  dom.viewerZoomResetBtn.onclick = resetViewerZoom;
  dom.viewerPrevBtn.onclick = function(){ stepViewerPage(-1); };
  dom.viewerNextBtn.onclick = function(){ stepViewerPage(1); };
  dom.viewerModal.addEventListener('click', function(e){ if (e.target === dom.viewerModal) closeViewer(); });
  dom.confirmCancelBtn.onclick = dismissConfirm;
  dom.confirmOkBtn.onclick = acceptConfirm;
  dom.backupBtn.onclick = downloadBackup;
  dom.restoreBtn.onclick = function(){ dom.restoreFileInput.click(); };
  dom.restoreFileInput.onchange = function(){ handleRestoreFile(this.files[0]); this.value = ''; };
  document.addEventListener('keydown', function(e){
    if (e.key === 'Tab' && anyModalOpen()) trapFocus(e);
    if (modal.viewerOpen && !modal.confirmOpen && !e.isComposing && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      stepViewerPage(e.key === 'ArrowLeft' ? -1 : 1);
      return;
    }
    if (e.key !== 'Escape' || e.isComposing) return;
    if (modal.confirmOpen) dismissConfirm();
    else if (modal.formOpen) requestCloseForm();
    else if (modal.helpOpen) closeHelp();
    else if (modal.viewerOpen) closeViewer();
    else if (modal.listsOpen) closeListsModal();
    else if (window.__examTestPdf && window.__examTestPdf.isOptionsOpen()) window.__examTestPdf.closeOptions();
    else if (state.drawerOpen) closeSearchDrawer(true);
    else if (isNarrow()) goBackToList();
  });
  window.addEventListener('resize', function(){
    updateLayoutFlag();
    if (!isMobile()) closeSearchDrawer(false);
    if (modal.viewerOpen && viewerState.imageLoaded) updateViewerImageSize(false);
  });
})();
