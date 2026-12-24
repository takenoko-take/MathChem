/*
 * core.js — DOM の安全な生成、TeX 描画、データ検証、検索・並べ替え
 * すべてのユーザー入力は textContent もしくは DOM 属性として扱い、HTML として解釈しない。
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'exam-library.v1';
  var SCHEMA_VERSION = 2;

  var SUBJECTS = {
    math: { label: '数学', mark: '数' },
    chemistry: { label: '化学', mark: '化' }
  };

  var KINDS = {
    original: { label: '自作例題', tagClass: 'tag--kind' },
    past: { label: '実在過去問', tagClass: 'tag--past' },
    adapted: { label: '改題・類題', tagClass: 'tag--adapted' }
  };

  var DIFFICULTIES = [
    { value: 1, label: '基礎' },
    { value: 2, label: '標準' },
    { value: 3, label: '応用' },
    { value: 4, label: '発展' },
    { value: 5, label: '難関' }
  ];

  var LIMITS = {
    title: 120,
    university: 60,
    faculty: 60,
    field: 40,
    source: 200,
    tagCount: 12,
    tagLength: 24,
    tagsRaw: 240,
    question: 20000,
    answer: 30000,
    keyword: 100,
    importCount: 5000,
    importBytes: 5 * 1024 * 1024
  };

  var FIELD_LABELS = {
    subject: '教科',
    title: '問題タイトル',
    university: '大学',
    year: '年度',
    faculty: '学部・日程',
    field: '分野',
    difficulty: '難易度',
    kind: '問題の種別',
    source: '出典・備考',
    tags: 'タグ',
    question: '問題文',
    answer: '解答・解説'
  };

  var SVG_NS = 'http://www.w3.org/2000/svg';

  /* ------------------------------------------------------------------------
     DOM ヘルパー（innerHTML を一切使わない）
     ------------------------------------------------------------------------ */

  function appendChildren(parent, children) {
    for (var i = 0; i < children.length; i += 1) {
      var child = children[i];
      if (child === null || child === undefined || child === false) continue;
      if (Array.isArray(child)) {
        appendChildren(parent, child);
      } else if (child instanceof Node) {
        parent.appendChild(child);
      } else {
        parent.appendChild(document.createTextNode(String(child)));
      }
    }
  }

  function h(tag, props) {
    var el = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (key) {
        var value = props[key];
        if (value === null || value === undefined || value === false) return;
        if (key === 'class') {
          el.className = value;
        } else if (key === 'text') {
          el.textContent = String(value);
        } else if (key === 'dataset') {
          Object.keys(value).forEach(function (dataKey) {
            el.dataset[dataKey] = String(value[dataKey]);
          });
        } else if (key === 'on') {
          Object.keys(value).forEach(function (eventName) {
            el.addEventListener(eventName, value[eventName]);
          });
        } else if (key === 'attrs') {
          Object.keys(value).forEach(function (attr) {
            var attrValue = value[attr];
            if (attrValue === null || attrValue === undefined || attrValue === false) return;
            if (attrValue === true) el.setAttribute(attr, '');
            else el.setAttribute(attr, String(attrValue));
          });
        } else if (value === true) {
          el.setAttribute(key, '');
        } else {
          el.setAttribute(key, String(value));
        }
      });
    }
    for (var i = 2; i < arguments.length; i += 1) appendChildren(el, [arguments[i]]);
    return el;
  }

  function icon(name, extraClass) {
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'icon' + (extraClass ? ' ' + extraClass : ''));
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    var use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', '#i-' + name);
    svg.appendChild(use);
    return svg;
  }

  function clear(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function setText(el, text) {
    el.textContent = text === null || text === undefined ? '' : String(text);
  }

  /* ------------------------------------------------------------------------
     安全な数式描画
     本文は必ず textContent で流し込み、KaTeX の auto-render に数式部分だけを
     変換させる。trust:false により \href 等の危険なコマンドは無効。
     ------------------------------------------------------------------------ */

  var MATH_DELIMITERS = [
    { left: '$$', right: '$$', display: true },
    { left: '\\[', right: '\\]', display: true },
    { left: '\\(', right: '\\)', display: false },
    { left: '$', right: '$', display: false }
  ];

  function hasMathRenderer() {
    return typeof window.renderMathInElement === 'function' && typeof window.katex !== 'undefined';
  }

  function renderMath(container, text) {
    container.textContent = text === null || text === undefined ? '' : String(text);
    if (!hasMathRenderer()) return;
    try {
      window.renderMathInElement(container, {
        delimiters: MATH_DELIMITERS,
        throwOnError: false,
        errorColor: '#a0352d',
        strict: 'ignore',
        trust: false,
        ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code', 'option'],
        ignoredClasses: ['no-math']
      });
    } catch (error) {
      // 万一 auto-render 自体が失敗しても、プレーンテキストへ戻して画面を守る。
      container.textContent = text === null || text === undefined ? '' : String(text);
    }
  }

  /* ------------------------------------------------------------------------
     文字列・ID・日付
     ------------------------------------------------------------------------ */

  function singleLine(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/[ \u3000]+/g, ' ')
      .trim();
  }

  function multiline(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/\r\n?/g, '\n')
      .trim();
  }

  function validIsoDate(value) {
    if (typeof value !== 'string' || !value) return null;
    var time = Date.parse(value);
    if (!Number.isFinite(time)) return null;
    return new Date(time).toISOString();
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function generateId(prefix) {
    var head = prefix || 'q';
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        return head + '-' + window.crypto.randomUUID();
      }
    } catch (error) { /* fall through */ }
    var rand = Math.random().toString(36).slice(2, 10);
    return head + '-' + Date.now().toString(36) + '-' + rand;
  }

  function uniqueSorted(values) {
    var seen = Object.create(null);
    var result = [];
    values.forEach(function (value) {
      if (value === null || value === undefined || value === '') return;
      var key = String(value);
      if (seen[key]) return;
      seen[key] = true;
      result.push(key);
    });
    return result.sort(function (a, b) {
      return a.localeCompare(b, 'ja', { numeric: true });
    });
  }

  function difficultyLabel(value) {
    var found = DIFFICULTIES.filter(function (d) { return d.value === Number(value); })[0];
    return found ? found.label : '';
  }

  /* ------------------------------------------------------------------------
     問題データの検証・正規化
     ------------------------------------------------------------------------ */

  function parseTags(raw) {
    var list = [];
    if (raw === null || raw === undefined) return { tags: [], error: null };
    if (Array.isArray(raw)) {
      list = raw.map(function (item) { return singleLine(item); });
    } else if (typeof raw === 'string') {
      if (raw.length > LIMITS.tagsRaw) return { tags: [], error: 'タグの入力が長すぎます。' };
      list = raw.split(/[,\n、，]+/).map(function (item) { return singleLine(item); });
    } else {
      return { tags: [], error: 'タグは文字列で入力してください。' };
    }
    var seen = Object.create(null);
    var tags = [];
    for (var i = 0; i < list.length; i += 1) {
      var tag = list[i];
      if (!tag) continue;
      if (tag.length > LIMITS.tagLength) return { tags: [], error: 'タグは1つ' + LIMITS.tagLength + '文字以内にしてください。' };
      var key = tag.normalize('NFKC').toLowerCase();
      if (seen[key]) continue;
      seen[key] = true;
      tags.push(tag);
    }
    if (tags.length > LIMITS.tagCount) return { tags: [], error: 'タグは' + LIMITS.tagCount + '個以内にしてください。' };
    return { tags: tags, error: null };
  }

  function validateQuestion(raw) {
    var errors = {};
    function add(field, message) {
      if (!errors[field]) errors[field] = message;
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { valid: false, errors: { form: '問題データの形式が正しくありません。' }, value: null };
    }

    var subject = raw.subject;
    if (!Object.prototype.hasOwnProperty.call(SUBJECTS, subject)) add('subject', '教科は「数学」または「化学」を選択してください。');

    var kind = raw.kind;
    if (!Object.prototype.hasOwnProperty.call(KINDS, kind)) add('kind', '問題の種別を選択してください。');

    var title = singleLine(raw.title);
    if (!title) add('title', '問題タイトルを入力してください。');
    else if (title.length > LIMITS.title) add('title', '問題タイトルは' + LIMITS.title + '文字以内で入力してください。');

    var university = singleLine(raw.university);
    if (!university) add('university', '大学名を入力してください（自作例題では架空の大学名でも構いません）。');
    else if (university.length > LIMITS.university) add('university', '大学名は' + LIMITS.university + '文字以内で入力してください。');

    var yearText = raw.year === null || raw.year === undefined ? '' : String(raw.year).trim();
    var year = null;
    if (!/^\d{4}$/.test(yearText)) {
      add('year', '年度は4桁の西暦（例：2026）で入力してください。');
    } else {
      year = Number(yearText);
      if (year < 1900 || year > 2100) add('year', '年度は1900〜2100の範囲で入力してください。');
    }

    var faculty = singleLine(raw.faculty);
    if (!faculty) add('faculty', '学部・日程を入力してください（例：工学部・前期）。');
    else if (faculty.length > LIMITS.faculty) add('faculty', '学部・日程は' + LIMITS.faculty + '文字以内で入力してください。');

    var field = singleLine(raw.field);
    if (!field) add('field', '分野を入力してください（例：微分積分）。');
    else if (field.length > LIMITS.field) add('field', '分野は' + LIMITS.field + '文字以内で入力してください。');

    var difficultyText = raw.difficulty === null || raw.difficulty === undefined ? '' : String(raw.difficulty).trim();
    var difficulty = /^[1-5]$/.test(difficultyText) ? Number(difficultyText) : null;
    if (difficulty === null) add('difficulty', '難易度は1〜5から選択してください。');

    var source = singleLine(raw.source);
    if (source.length > LIMITS.source) add('source', '出典・備考は' + LIMITS.source + '文字以内で入力してください。');
    else if ((kind === 'past' || kind === 'adapted') && !source) add('source', '「実在過去問」「改題・類題」では出典を入力してください。');
    else if (kind === 'original' && !source) source = '自作例題';

    var parsedTags = parseTags(raw.tags);
    if (parsedTags.error) add('tags', parsedTags.error);

    var question = multiline(raw.question);
    if (!question) add('question', '問題文を入力してください。');
    else if (question.length > LIMITS.question) add('question', '問題文は' + LIMITS.question.toLocaleString('ja-JP') + '文字以内で入力してください。');

    var answer = multiline(raw.answer);
    if (answer.length > LIMITS.answer) add('answer', '解答・解説は' + LIMITS.answer.toLocaleString('ja-JP') + '文字以内で入力してください。');

    var valid = Object.keys(errors).length === 0;
    return {
      valid: valid,
      errors: errors,
      value: valid ? {
        subject: subject,
        title: title,
        university: university,
        year: year,
        faculty: faculty,
        field: field,
        difficulty: difficulty,
        kind: kind,
        source: source,
        tags: parsedTags.tags,
        question: question,
        answer: answer
      } : null
    };
  }

  function formatErrors(errors, withLabels) {
    return Object.keys(errors).map(function (field) {
      var prefix = withLabels !== false && FIELD_LABELS[field] ? FIELD_LABELS[field] + '：' : '';
      return prefix + errors[field];
    });
  }

  /* ------------------------------------------------------------------------
     バックアップの書き出し・読み込み
     ------------------------------------------------------------------------ */

  function createBackup(questions) {
    return {
      app: '入試問題ライブラリ',
      schemaVersion: SCHEMA_VERSION,
      exportedAt: nowIso(),
      questionCount: questions.length,
      note: 'このバックアップには問題文・解答・メタデータのみが含まれ、画像・写真データは含まれません。',
      questions: questions.map(function (q) { return Object.assign({}, q); })
    };
  }

  function isLegacySelfMade(item, legacy, preserveSamples) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    if (!preserveSamples && item.sample === true) return true;
    if (legacy) {
      var id = typeof item.id === 'string' ? item.id : '';
      if (item.kind === 'original') return true;
      if (/^sample-(?:math|chem)-\d+$/.test(id)) return true;
    }
    return false;
  }

  function normalizeBackup(raw, options) {
    var opts = options || {};
    var errors = [];
    var list = null;
    var exportedAt = null;
    var legacy = true;

    if (Array.isArray(raw)) {
      list = raw;
    } else if (raw && typeof raw === 'object') {
      if (raw.questions === undefined) {
        errors.push('バックアップファイルに questions 配列が見つかりません。');
      } else if (!Array.isArray(raw.questions)) {
        errors.push('questions は配列である必要があります。');
      } else {
        list = raw.questions;
      }
      var version = raw.schemaVersion !== undefined ? raw.schemaVersion : raw.version;
      if (version !== undefined && version !== null) {
        var versionNum = Number(version);
        if (!Number.isFinite(versionNum) || versionNum < 1) errors.push('スキーマバージョンが不正です。');
        else if (versionNum > SCHEMA_VERSION) errors.push('このアプリより新しい形式のバックアップです（version: ' + version + '）。');
        else legacy = versionNum < SCHEMA_VERSION;
      }
      exportedAt = validIsoDate(raw.exportedAt);
    } else {
      errors.push('ファイルの内容がバックアップ形式ではありません。');
    }

    if (list && list.length > LIMITS.importCount) {
      errors.push('問題数が多すぎます（最大 ' + LIMITS.importCount.toLocaleString('ja-JP') + ' 件）。');
    }

    var questions = [];
    var seenIds = Object.create(null);
    var stamp = nowIso();
    var removedCount = 0;

    if (list) {
      for (var i = 0; i < list.length; i += 1) {
        var item = list[i];
        var label = '';

        if (isLegacySelfMade(item, legacy, opts.preserveSamples === true)) {
          removedCount += 1;
          continue;
        }

        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          errors.push((i + 1) + '件目：問題データがオブジェクトではありません。');
          continue;
        } else {
          var rawTitle = singleLine(item.title);
          label = rawTitle ? '「' + rawTitle.slice(0, 24) + (rawTitle.length > 24 ? '…' : '') + '」' : '';
          var result = validateQuestion(item);
          if (!result.valid) {
            Object.keys(result.errors).forEach(function (field) {
              errors.push((i + 1) + '件目' + label + '：' + (FIELD_LABELS[field] ? FIELD_LABELS[field] + '：' : '') + result.errors[field]);
            });
            continue;
          }
          var id = typeof item.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(item.id) && !seenIds[item.id]
            ? item.id
            : generateId('q');
          seenIds[id] = true;
          var createdAt = validIsoDate(item.createdAt) || stamp;
          var updatedAt = validIsoDate(item.updatedAt) || createdAt;
          var record = Object.assign({ id: id }, result.value, {
            createdAt: createdAt,
            updatedAt: updatedAt,
            sample: item.sample === true
          });
          questions.push(record);
        }
      }
    }

    if (errors.length) return { ok: false, errors: errors };
    return {
      ok: true,
      questions: questions,
      exportedAt: exportedAt,
      count: questions.length,
      migrated: legacy || removedCount > 0,
      removedCount: removedCount
    };
  }

  /* ------------------------------------------------------------------------
     検索・並べ替え
     ------------------------------------------------------------------------ */

  function getKeywordTerms(keyword) {
    return String(keyword || '')
      .normalize('NFKC')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 12);
  }

  function searchHaystack(q) {
    return [
      q.title,
      q.university,
      q.faculty,
      q.field,
      q.source,
      SUBJECTS[q.subject] ? SUBJECTS[q.subject].label : '',
      KINDS[q.kind] ? KINDS[q.kind].label : '',
      difficultyLabel(q.difficulty),
      String(q.year),
      (q.tags || []).join(' '),
      q.question,
      q.answer
    ].filter(Boolean).join('\n').normalize('NFKC').toLowerCase();
  }

  // 現行課程の分野に対応。旧課程の整数は数学Aの数学と人間の活動として扱う。
  var courseRules = {
    'Ⅰ': /数と式|集合|命題|論証|[12一二]次関数|図形と計量|データの分析|三角比/,
    'A': /確率(?!と統計的推)|場合の数|整数|平面図形|空間図形|平面幾何|組合せ|図形の性質|数学と人間/,
    'Ⅱ': /式と証明|複素数と方程式|図形と方程式|指数|対数|三角関数|^微分積分$|整式|高次方程式/,
    'B': /数列(?!の極限)|統計的推|数学と社会/,
    'Ⅲ': /極限|微分法|積分法|微分積分法|^関数$/,
    'C': /ベクトル|複素数平面|[2二]次曲線|式と曲線|空間座標|座標空間|数学的な表現/
  };
  var courseExceptions = {
    N_kyusyu2021A_05:['A'], N_kagawa2024A_01:['Ⅱ'], N_kagawa2024A_02:['Ⅱ'],
    N_kagawa2024A_03:['B'], N_kagawa2024A_04:['Ⅲ']
  };
  function mathCourses(q) {
    if (q.subject !== 'math') return [];
    if (q.catalog && courseExceptions[q.catalogId]) return courseExceptions[q.catalogId];
    var fields = String(q.field || '').normalize('NFKC').split(/[\s・、,／/]+/);
    if (!q.catalog) fields = fields.concat(q.tags || []);
    return Object.keys(courseRules).filter(function (k) {
      return fields.some(function (v) {
        var label = String(v).normalize('NFKC').replace(/^数学/, '').toUpperCase();
        return courseRules[k].test(v) || [k,'ⅠA','ⅡB','ⅢC'].some(function (code) {
          return code.indexOf(k) >= 0 && label === code.normalize('NFKC');
        });
      });
    });
  }
  function matchesFilters(q, filters) {
    if (filters.courses && filters.courses.length) {
      var subjects = mathCourses(q);
      if (!filters.courses.some(function (group) {
        return subjects.some(function (subject) { return group.indexOf(subject) >= 0; });
      })) return false;
    }
    if (filters.subjects.length && filters.subjects.indexOf(q.subject) === -1) return false;
    if (filters.universities.length && filters.universities.indexOf(q.university) === -1) return false;
    if (filters.faculties.length && filters.faculties.indexOf(q.faculty) === -1) return false;
    if (filters.fields.length && filters.fields.indexOf(q.field) === -1) return false;
    if (filters.difficulties.length && filters.difficulties.indexOf(q.difficulty) === -1) return false;
    if (filters.kinds.length && filters.kinds.indexOf(q.kind) === -1) return false;
    if (filters.onlyKomon && !q.isKomon && (q.tags || []).indexOf('小問集合') === -1) return false;

    if (filters.yearFrom !== '' && filters.yearFrom !== null && filters.yearFrom !== undefined) {
      if (q.year < Number(filters.yearFrom)) return false;
    }
    if (filters.yearTo !== '' && filters.yearTo !== null && filters.yearTo !== undefined) {
      if (q.year > Number(filters.yearTo)) return false;
    }

    var terms = getKeywordTerms(filters.keyword);
    if (terms.length) {
      var haystack = searchHaystack(q);
      if (filters.keywordMode === 'or') {
        if (!terms.some(function (term) { return haystack.indexOf(term) !== -1; })) return false;
      } else if (!terms.every(function (term) { return haystack.indexOf(term) !== -1; })) {
        return false;
      }
    }
    return true;
  }

  function sortQuestions(list, sortKey) {
    var sorted = list.slice();
    function updated(q) { return q.updatedAt || ''; }
    function tie(a, b) { return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0); }

    sorted.sort(function (a, b) {
      var diff = 0;
      if (sortKey === 'year-asc') {
        diff = a.year - b.year || updated(b).localeCompare(updated(a)) || tie(a, b);
      } else if (sortKey === 'difficulty-asc') {
        diff = a.difficulty - b.difficulty || b.year - a.year || tie(a, b);
      } else if (sortKey === 'difficulty-desc') {
        diff = b.difficulty - a.difficulty || b.year - a.year || tie(a, b);
      } else if (sortKey === 'updated-desc') {
        diff = updated(b).localeCompare(updated(a)) || b.year - a.year || tie(a, b);
      } else if (sortKey === 'title-asc') {
        diff = a.title.localeCompare(b.title, 'ja', { numeric: true }) || tie(a, b);
      } else {
        diff = b.year - a.year || updated(b).localeCompare(updated(a)) || tie(a, b);
      }
      return diff;
    });
    return sorted;
  }

  function splitHighlight(text, rawKeyword) {
    var source = String(text === null || text === undefined ? '' : text);
    var terms = String(rawKeyword || '')
      .split(/\s+/)
      .map(function (term) { return term.trim(); })
      .filter(Boolean)
      .slice(0, 12)
      .sort(function (a, b) { return b.length - a.length; });
    if (!terms.length) return [{ text: source, match: false }];

    var pattern;
    try {
      pattern = new RegExp(terms.map(function (term) {
        return term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      }).join('|'), 'gi');
    } catch (error) {
      return [{ text: source, match: false }];
    }

    var parts = [];
    var lastIndex = 0;
    var match;
    while ((match = pattern.exec(source)) !== null) {
      if (match[0] === '') {
        pattern.lastIndex += 1;
        continue;
      }
      if (match.index > lastIndex) parts.push({ text: source.slice(lastIndex, match.index), match: false });
      parts.push({ text: match[0], match: true });
      lastIndex = match.index + match[0].length;
    }
    if (lastIndex < source.length) parts.push({ text: source.slice(lastIndex), match: false });
    return parts.length ? parts : [{ text: source, match: false }];
  }

  /* ------------------------------------------------------------------------
     localStorage（file:// でも動くが、失敗時は呼び出し側で通知）
     ------------------------------------------------------------------------ */

  function readStoredState() {
    var raw;
    try {
      raw = window.localStorage.getItem(STORAGE_KEY);
    } catch (error) {
      return { ok: false, reason: 'unavailable', error: error };
    }
    if (raw === null) return { ok: true, state: null };
    var parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return { ok: false, reason: 'corrupt', error: error };
    }
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.questions)) {
      return { ok: false, reason: 'corrupt' };
    }
    var version = parsed.schemaVersion !== undefined ? parsed.schemaVersion : parsed.version;
    var versionNum = version === undefined || version === null ? 1 : Number(version);
    var legacy = !Number.isFinite(versionNum) || versionNum < SCHEMA_VERSION;
    var normalized = normalizeBackup(parsed, { preserveSamples: !legacy });
    if (!normalized.ok) {
      return { ok: false, reason: 'corrupt', errors: normalized.errors };
    }
    return {
      ok: true,
      state: { questions: normalized.questions, exportedAt: normalized.exportedAt },
      migrated: normalized.migrated === true
    };
  }

  function writeStoredState(questions) {
    var payload = {
      version: SCHEMA_VERSION,
      updatedAt: nowIso(),
      questions: questions
    };
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error };
    }
  }

  window.ExamCore = {
    STORAGE_KEY: STORAGE_KEY,
    SCHEMA_VERSION: SCHEMA_VERSION,
    SUBJECTS: SUBJECTS,
    KINDS: KINDS,
    DIFFICULTIES: DIFFICULTIES,
    LIMITS: LIMITS,
    FIELD_LABELS: FIELD_LABELS,
    h: h,
    icon: icon,
    clear: clear,
    setText: setText,
    renderMath: renderMath,
    hasMathRenderer: hasMathRenderer,
    singleLine: singleLine,
    nowIso: nowIso,
    generateId: generateId,
    uniqueSorted: uniqueSorted,
    difficultyLabel: difficultyLabel,
    parseTags: parseTags,
    validateQuestion: validateQuestion,
    formatErrors: formatErrors,
    createBackup: createBackup,
    normalizeBackup: normalizeBackup,
    getKeywordTerms: getKeywordTerms,
    mathCourses: mathCourses,
    matchesFilters: matchesFilters,
    sortQuestions: sortQuestions,
    splitHighlight: splitHighlight,
    readStoredState: readStoredState,
    writeStoredState: writeStoredState
  };
})();
