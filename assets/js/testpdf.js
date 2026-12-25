/*
 * testpdf.js — リストから「テストPDF」を生成する印刷ビュー
 *
 * 画面には一切表示されず、window.print() 時だけ .testpdf-root の内容が
 * A4 にフィットして出力される（@page testpdf / named pages を使用）。
 *
 * 版面はサンプル冊子（入試数学演習 第28回）の実測値に合わせている:
 *   - 本文左右マージン 72.6pt（25.6mm）
 *   - 表紙タイトル 上端 146.5pt（51.7mm）／21pt・太字ゴシック・中央
 *   - 第N問ヘッダ 上端 86.5pt（30.5mm）／12.5pt・中央
 *   - 本文（画像）上端 約39.5mm、行間 16.6pt 相当
 *   - 計算用紙タイトル 上端 100pt（35.3mm）／字間 0.65em
 *   - 末尾に白紙ページ（裏表紙）
 *
 * 依存: core.js (window.ExamCore)。app.js から setupTestPdf(deps) で初期化される。
 */
(function () {
  'use strict';

  var C = window.ExamCore;
  var h = C.h;

  /* 版面定数（単位: pt。1pt = 0.352778mm） */
  var PAGE_W = 595.0;
  var PAGE_H = 842.0;
  var MARGIN_X = 72.6;            // 左右マージン
  var TEXT_W = PAGE_W - MARGIN_X * 2; // 449.8pt
  var COVER_TITLE_TOP = 146.2;    // em-box 上端（サンプル ink 145.5pt に合わせキャリブレーション）
  var COVER_SUB_TOP = 184.2;
  var COVER_SOUGO_TOP = 221.2;
  var COVER_HAITEN_TOP = 261.8;
  var COVER_JIKAN_TOP = 302.4;
  var COVER_CHUI_TOP = 353.1;
  var COVER_NOTES_TOP = 384.4;    // 先頭行 em-box 上端（サンプル ink 388.0pt）
  var COVER_MEI_TOP = 699.4;      // 氏名欄ボックス外枠上端
  var HDR_TOP = 85.6;             // 第N問 em-box 上端（ink 86.5pt）
  var BODY_TOP = 108.0;           // 本文ブロック上端（ink 111.9pt から逆算）
  var CALC_TOP = 99.2;            // 計算用紙 em-box 上端（ink 100pt）
  var CALC_SUB_TOP = 133.8;
  var BODY_FONT = 12;             // 本文フォント（pt）
  var NOTE_FONT = 9.6;            // 表紙 注意事項本文（サンプル実測 約9.6pt・W3）
  var HDR_FONT = 12.5;
  var LINE_PITCH = 16.6;          // 行間（pt）
  var NOTE_PITCH = 16.7;          // 表紙 注意事項の行間（pt。サンプル実測 388.0→582.4÷11行）

  /* 表紙の組版指定（サンプル冊子のインク実測にキャリブレーション）。
     size: pt / ls: letter-spacing(em) / palt: 句読点詰め。フォントは明朝（style.css）。 */
  var COVER_STYLE = {
    title:    { size: 19.0, ls: 0.20,  palt: false },
    round:    { size: 19.4, ls: 0.105, palt: false },
    examName: { size: 18.9, ls: 0.007, palt: false },
    points:   { size: 11.5, ls: 0.064, palt: true },
    time:     { size: 12.0, ls: 0.109, palt: true },
    chuui:    { size: 11.5, ls: 0.978, palt: false }
  };

  /* 数学SVGトリミング表示（印刷時のみ。元データは無変更） */
  var SVG_PT = 0.75;              // 1 SVG単位 = 1CSS px = 0.75pt
  var CROP_MAX_SCALE = 1.6;       // 幅合わせ拡大の上限（超える場合は縮小して全体を表示）
  var BODY_MAX_H = 671.8;         // 本文領域の高さ上限 pt（=237mm）。切り取り禁止のための上限

  /* 長文テキストの段組改ページ */
  var FLOW_COL_H = 660.7;         // 各ページの本文縦幅 pt（先頭 108pt／継続 119.05pt 開始で下端 779.8pt 共通）
  var FLOW_GAP = 40;              // 段組のカラム間隔 pt（クリップされる）
  var CONT_TOP = 119.05;          // 継続ページの本文上端 pt（=42mm、ヘッダなし）

  var state = {
    deps: null,
    optionsOpen: false,
    targetListId: null,
    lastFocus: null,
    lastOptions: null,
    luaUiReady: false
  };

  var flows = [];                 // 現在の build で改ページ測定対象となる .tp-flow のリスト

  var dom = {};

  function mm(value) {
    // pt → mm
    return (value * 25.4 / 72).toFixed(3) + 'mm';
  }

  function cacheDom() {
    dom.root = document.getElementById('testPdfRoot');
    dom.optionsModal = document.getElementById('testPdfModal');
    dom.optionsForm = document.getElementById('testPdfForm');
    dom.optTitle = document.getElementById('tpTitle');
    dom.optRound = document.getElementById('tpRound');
    dom.optPoints = document.getElementById('tpPoints');
    dom.optTime = document.getElementById('tpTime');
    dom.optCalc = document.getElementById('tpCalc');
    dom.optAnswers = document.getElementById('tpAnswers');
    dom.optMei = document.getElementById('tpMei');
    dom.optionsTitle = document.getElementById('testPdfModalTitle');
    dom.optionsClose = document.querySelectorAll('[data-close-testpdf]');
    dom.optionsCancel = document.getElementById('testPdfCancelBtn');
    dom.optExamName = document.getElementById('tpExamName');
    dom.luaUseReview = document.getElementById('tpLuaUseReview');
    dom.luaExportBtn = document.getElementById('tpLuaExportBtn');
    dom.luaStatus = document.getElementById('tpLuaStatus');
  }

  /* ------------------------------------------------------------------------
     テストPDF設定UIのJS調整（index.htmlは編集しない）
     - 表紙の「演習名」入力欄を追加
     - LuaLaTeX用JSON書き出しUIを追加
     ------------------------------------------------------------------------ */

  function installOptionsUi() {
    if (state.luaUiReady || !dom.optionsModal || !dom.optionsForm) return;
    var body = dom.optionsForm.querySelector('.modal__body');
    if (!body) return;
    state.luaUiReady = true;

    if (!document.getElementById('testPdfLuaStyle')) {
      var style = document.createElement('style');
      style.id = 'testPdfLuaStyle';
      style.textContent =
        '.tp-lua-export{margin:14px 0 2px;padding:12px 14px;border:1px solid #d8d2c7;border-radius:10px;background:#faf8f4;}' +
        '.tp-lua-export__title{margin:0 0 5px;font-size:13px;font-weight:700;color:#1b2c3f;}' +
        '.tp-lua-export__text{margin:0 0 9px;font-size:12px;line-height:1.65;color:#4b5a66;}' +
        '.tp-lua-export__check{display:flex;align-items:flex-start;gap:7px;margin:0 0 9px;font-size:12px;line-height:1.55;color:#1b2c3f;}' +
        '.tp-lua-export__check input{margin-top:2px;}' +
        '.tp-lua-export__row{display:flex;flex-wrap:wrap;align-items:center;gap:10px;}' +
        '.tp-lua-export__status{margin:8px 0 0;font-size:11.5px;line-height:1.55;color:#4b5a66;word-break:break-word;}' +
        '.tp-lua-export__status[data-tone="error"]{color:#a0352d;}';
      document.head.appendChild(style);
    }

    var grid = body.querySelector('.form-grid');
    if (grid && !document.getElementById('tpExamName')) {
      var examField = document.createElement('div');
      examField.className = 'form-field form-field--full';
      var examLabel = document.createElement('label');
      examLabel.className = 'form-label';
      examLabel.htmlFor = 'tpExamName';
      examLabel.textContent = '演習名（表紙の副題）';
      var examInput = document.createElement('input');
      examInput.id = 'tpExamName';
      examInput.className = 'text-input';
      examInput.type = 'text';
      examInput.maxLength = 40;
      examInput.autocomplete = 'off';
      examInput.placeholder = '例：総合演習（空欄なら表紙に載せません）';
      examField.appendChild(examLabel);
      examField.appendChild(examInput);
      var titleInput = document.getElementById('tpTitle');
      var titleField = titleInput && titleInput.closest ? titleInput.closest('.form-field') : null;
      if (titleField && titleField.parentNode === grid) grid.insertBefore(examField, titleField.nextSibling);
      else grid.appendChild(examField);
    }

    if (!document.getElementById('tpLuaExport')) {
      var box = document.createElement('div');
      box.id = 'tpLuaExport';
      box.className = 'tp-lua-export';
      var title = document.createElement('p');
      title.className = 'tp-lua-export__title';
      title.textContent = 'LuaLaTeXでテストを作成';
      var desc = document.createElement('p');
      desc.className = 'tp-lua-export__text';
      desc.textContent = '設定をJSONに保存し、このフォルダの「テストPDFを作成.command」をダブルクリックしてJSONを選ぶと、LuaLaTeXで組版してPDFを開きます。サーバやネット接続は不要です。出典欄は印刷されません。配布前に原問と照合してください。';
      var checkLabel = document.createElement('label');
      checkLabel.className = 'tp-lua-export__check';
      var check = document.createElement('input');
      check.type = 'checkbox';
      check.id = 'tpLuaUseReview';
      check.checked = true;
      checkLabel.appendChild(check);
      checkLabel.appendChild(document.createTextNode('未校正のTeXも使用する（数式・図表は印刷前に確認してください）'));
      var row = document.createElement('div');
      row.className = 'tp-lua-export__row';
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'tpLuaExportBtn';
      btn.className = 'btn btn--primary';
      btn.textContent = 'LuaLaTeX用JSONを保存';
      row.appendChild(btn);
      var status = document.createElement('p');
      status.id = 'tpLuaStatus';
      status.className = 'tp-lua-export__status';
      status.setAttribute('role', 'status');
      box.appendChild(title);
      box.appendChild(desc);
      box.appendChild(checkLabel);
      var scanLabel = document.createElement('label');
      scanLabel.className = 'tp-lua-export__check';
      var scan = document.createElement('input');
      scan.type = 'checkbox';
      scan.id = 'tpUseScanDraft';
      scanLabel.appendChild(scan);
      scanLabel.appendChild(document.createTextNode('スキャン由来の化学もOCR下書きで出力する（誤読・図の欠落あり。通常は原版を使用）'));
      box.appendChild(scanLabel);
      check.addEventListener('change', function () {
        scan.disabled = !check.checked;
        if (scan.disabled) scan.checked = false;
      });
      box.appendChild(row);
      box.appendChild(status);
      var hint = body.querySelector('.hint--block');
      if (hint && hint.parentNode === body) body.insertBefore(box, hint);
      else body.appendChild(box);
    }

    dom.optExamName = document.getElementById('tpExamName');
    dom.luaUseReview = document.getElementById('tpLuaUseReview');
    dom.luaExportBtn = document.getElementById('tpLuaExportBtn');
    dom.luaStatus = document.getElementById('tpLuaStatus');
    if (dom.luaExportBtn) dom.luaExportBtn.addEventListener('click', exportLuaJob);
  }

  /* ------------------------------------------------------------------------
     シート生成
     ------------------------------------------------------------------------ */

  function sheet(className) {
    return h('div', { class: 'tp-sheet' + (className ? ' ' + className : '') });
  }

  function centeredLine(text, topPt, st) {
    return h('p', {
      class: 'tp-center',
      style: 'top:' + mm(topPt) + ';font-size:' + st.size + 'pt;line-height:1;' +
        'letter-spacing:' + (st.ls || 0) + 'em;' +
        (st.palt ? "font-feature-settings:'palt';" : '') +
        'font-weight:' + (st.weight || 600) + ';'
    }, document.createTextNode(text));
  }

  function buildCover(options, contentPages) {
    var sheetEl = sheet('tp-sheet--cover');
    sheetEl.appendChild(centeredLine(options.title, COVER_TITLE_TOP, COVER_STYLE.title));
    if (options.round) sheetEl.appendChild(centeredLine(options.round, COVER_SUB_TOP, COVER_STYLE.round));
    if (options.examName) sheetEl.appendChild(centeredLine(options.examName, COVER_SOUGO_TOP, COVER_STYLE.examName));
    if (options.points) sheetEl.appendChild(centeredLine(options.points, COVER_HAITEN_TOP, COVER_STYLE.points));
    if (options.time) sheetEl.appendChild(centeredLine(options.time, COVER_JIKAN_TOP, COVER_STYLE.time));
    sheetEl.appendChild(centeredLine('注意事項', COVER_CHUI_TOP, COVER_STYLE.chuui));

    /* 改行位置（\n）はサンプル冊子の折り返しに合わせて固定。
       n2「…手を|挙げて」、n4「…いけませ|ん。」、n6「…また、解答用|紙」（OCRで確認） */
    var notes = [
      '試験の合図があるまで、この問題冊子を開いてはいけません。',
      'この問題冊子は全部で' + contentPages + 'ページあります。落丁、乱丁または印刷不鮮明の箇所があったら、手を\n挙げて監督者に知らせなさい。',
      '解答には、必ず黒色鉛筆（または黒色シャープペンシル）を使用しなさい。',
      '解答用紙の指定欄に、クラス、氏名を記入しなさい。指定欄以外にこれらを記入してはいけませ\nん。',
      '解答は、必ず解答用紙の指定された箇所に記入しなさい。',
      '解答用紙の解答欄に、関係のない文字、記号、符号などを記入してはいけません。また、解答用\n紙の欄外の余白には，何も書いてはいけません。',
      'この問題冊子の余白は，計算用に使用してもよいが、どのページも切り離してはいけません。',
      '解答用紙は、持ち帰ってはいけません。',
      '試験終了後、問題冊子は持ち帰りなさい。'
    ];
    var list = h('ol', {
      class: 'tp-notes',
      style: 'top:' + mm(COVER_NOTES_TOP) + ';'
    });
    notes.forEach(function (text) {
      var li = h('li', { style: 'font-size:' + NOTE_FONT + 'pt;line-height:' + mm(NOTE_PITCH) + ';' });
      var lines = text.split('\n');
      lines.forEach(function (line, i) {
        if (i > 0) li.appendChild(document.createElement('br'));
        li.appendChild(document.createTextNode(line));
      });
      list.appendChild(li);
    });
    sheetEl.appendChild(list);

    if (options.meiFields) {
      // サンプル実測: 4セルの枠線ボックス（クラス欄/記入欄/氏名欄/記入欄）、ラベルはセル中央
      var mei = h('div', { class: 'tp-meibox', style: 'top:' + mm(COVER_MEI_TOP) + ';' },
        // mm() は pt を受け取る。オフセットはボックスの padding box（外枠+0.3mm）基準。
        // 罫線中心: 184.95 / 245.85 / 278.05pt、ラベル中心: 164.1 / 261.8pt（サンプル実測）
        h('span', { class: 'tp-meibox__label', style: 'left:' + mm(20.85) + ';' }, document.createTextNode('クラス')),
        h('span', { class: 'tp-meibox__bar', style: 'left:' + mm(41.275) + ';', attrs: { 'aria-hidden': 'true' } }),
        h('span', { class: 'tp-meibox__bar', style: 'left:' + mm(102.175) + ';', attrs: { 'aria-hidden': 'true' } }),
        h('span', { class: 'tp-meibox__bar', style: 'left:' + mm(134.375) + ';', attrs: { 'aria-hidden': 'true' } }),
        h('span', { class: 'tp-meibox__label', style: 'left:' + mm(118.55) + ';' }, document.createTextNode('氏名'))
      );
      sheetEl.appendChild(mei);
    }
    return sheetEl;
  }

  function buildProblemHeader(index, label) {
    return h('p', {
      class: 'tp-center tp-hdr',
      style: 'top:' + mm(HDR_TOP) + ';font-size:' + HDR_FONT + 'pt;'
    }, document.createTextNode((label || '第' + index + '問')));
  }

  /* ------------------------------------------------------------------------
     数学SVGのトリミング表示（印刷時のみ）
     window.EXAM_PRINT_CROPS（生成ファイル assets/js/print-crops.js）に
     [x0,y0,x1,y1,W,H] がある問題だけ帯・元番号・枠・ファイル名を除いて表示する。
     情報がない場合は従来どおり SVG 全体を表示する（フェールセーフ）。
     ------------------------------------------------------------------------ */

  function mathCropFor(q) {
    if (!q || !q.catalog || q.catalogType !== 'math' || !q.svgUrl) return null;
    var table = window.EXAM_PRINT_CROPS;
    if (!table || typeof table !== 'object') return null;
    var file = String(q.svgUrl).split('/').pop() || '';
    var id = file;
    try { id = decodeURIComponent(file); } catch (error) { /* encode 外の ID */ }
    id = id.replace(/\.svg$/i, '');
    var entry = Object.prototype.hasOwnProperty.call(table, id) ? table[id] : null;
    if (!Array.isArray(entry) || (entry.length !== 6 && entry.length !== 8)) return null;
    return { x0: entry[0], y0: entry[1], x1: entry[2], y1: entry[3], W: entry[4], H: entry[5], cutX: entry[6], cutY: entry[7] };
  }

  function buildMathBody(q, s) {
    var crop = mathCropFor(q);
    if (!crop) {
      // トリミング領域が定義されていない → 全体表示（切り取りは絶対にしない）
      s.appendChild(h('div', { class: 'tp-body', style: 'top:' + mm(BODY_TOP) + ';' },
        h('img', { class: 'tp-svg', alt: '', src: q.svgUrl })
      ));
      return;
    }
    var cw = crop.x1 - crop.x0;
    var ch = crop.y1 - crop.y0;
    // 末行とファイル名が横に並ぶ場合、本文のない右下のみを除く。
    var clip = '';
    if (crop.cutX != null && crop.cutY != null) {
      var cx = (crop.cutX - crop.x0) * 100 / cw + '%';
      var cy = (crop.cutY - crop.y0) * 100 / ch + '%';
      clip = 'clip-path:polygon(0 0,100% 0,100% ' + cy + ',' + cx + ' ' + cy + ',' + cx + ' 100%,0 100%);';
    }
    var scale = TEXT_W / (cw * SVG_PT);
    if (scale > CROP_MAX_SCALE) scale = CROP_MAX_SCALE;
    if (ch * SVG_PT * scale > BODY_MAX_H) scale = BODY_MAX_H / (ch * SVG_PT);
    var outW = cw * SVG_PT * scale;
    var outH = ch * SVG_PT * scale;
    var padL = Math.max(0, (TEXT_W - outW) / 2);
    s.appendChild(h('div', {
      class: 'tp-crop',
      style: 'top:' + mm(BODY_TOP) + ';width:' + mm(outW) + ';height:' + mm(outH) + ';margin-left:' + mm(padL) + ';' + clip
    }, h('img', {
      class: 'tp-crop__img',
      alt: '',
      src: q.svgUrl,
      style: 'width:' + mm(crop.W * SVG_PT * scale) + ';height:' + mm(crop.H * SVG_PT * scale) +
        ';left:' + mm(-crop.x0 * SVG_PT * scale) + ';top:' + mm(-crop.y0 * SVG_PT * scale) + ';'
    })));
  }

  /* ------------------------------------------------------------------------
     長文テキストの段組（改ページ）
     1ページに収まらないテキストは、横方向にカラムを並べた .tp-flow を
     ページごとの .tp-flowclip で切り出して継続シートへ表示する。
     KaTeX のインラインブロック内では改行が入らないため、数式が分断されない。
     ------------------------------------------------------------------------ */

  function renderTextWithFigures(el, text, figures) {
    var figs = Array.isArray(figures) ? figures : [];
    if (!figs.length) {
      C.renderMath(el, text || '');
      return;
    }
    var used = Object.create(null);
    var parts = String(text || '').split(/\[\[FIG:(\d+)\]\]/);
    for (var i = 0; i < parts.length; i += 1) {
      if (i % 2 === 0) {
        var seg = parts[i];
        if (seg && seg.trim()) {
          var partEl = h('div', { class: 'tp-text-part' });
          C.renderMath(partEl, seg.trim());
          el.appendChild(partEl);
        }
      } else {
        var fIdx = Number(parts[i]);
        if (fIdx >= 0 && fIdx < figs.length && figs[fIdx]) {
          used[fIdx] = true;
          el.appendChild(h('figure', { class: 'tp-fig' },
            h('img', { class: 'tp-fig__img', alt: '', src: figs[fIdx] })
          ));
        }
      }
    }
    figs.forEach(function (src, idx) {
      if (!used[idx] && src) {
        el.appendChild(h('figure', { class: 'tp-fig' },
          h('img', { class: 'tp-fig__img', alt: '', src: src })
        ));
      }
    });
  }

  function textFlowEl(text, figures) {
    var el = h('div', {
      class: 'tp-body--text tp-flow',
      style: 'font-size:' + BODY_FONT + 'pt;line-height:' + mm(LINE_PITCH) + ';'
    });
    renderTextWithFigures(el, text || '', figures);
    return el;
  }

  function flowClip(el, topPt) {
    return h('div', {
      class: 'tp-flowclip',
      style: 'top:' + mm(topPt) + ';width:' + mm(TEXT_W) + ';height:' + mm(FLOW_COL_H) + ';'
    }, el);
  }

  function registerFlow(el, sheetEl, contTop, target) {
    flows.push({ el: el, sheet: sheetEl, contTop: contTop, target: target });
  }

  /* 1ブロック（/display数学など）が段の高さを超える場合は本文フォントを縮小する。
     どこにも切れ目が無いようにするためのフォールバック（最小 8pt）。 */
  function fitFlow(el, colHPx) {
    var size = BODY_FONT;
    for (var guard = 0; guard < 12; guard++) {
      el.style.fontSize = size + 'pt';
      var over = false;
      var kids = el.children;
      for (var i = 0; i < kids.length; i++) {
        if (kids[i].offsetHeight > colHPx) { over = true; break; }
      }
      if (!over || size <= 8) return size;
      size = Math.max(8, size * 0.85);
    }
    return size;
  }

  function paginateFlows(contentSheets, answerSheets) {
    var inserted = [];
    var px = 4 / 3; // 1pt = 4/3 CSS px
    flows.forEach(function (f) {
      var el = f.el;
      el.style.width = mm(TEXT_W);
      el.style.height = 'auto';
      el.style.columnCount = '1';
      var colHPx = FLOW_COL_H * px;
      fitFlow(el, colHPx);
      var totalH = el.scrollHeight;   // CSS px
      var n = Math.max(1, Math.ceil((totalH - 0.5) / colHPx));
      /* 段組を実際に敷いてあふれを確認する。break-inside:avoid の段ずらしで
         必要段数が増えることがある。scrollWidth が増えている間は段を増やす。
         box 幅 = n*TEXT_W + (n-1)*GAP で各段の幅がちょうど TEXT_W になる。 */
      for (var guard = 0; guard < 30; guard++) {
        el.style.columnCount = String(n);
        el.style.width = mm(n * TEXT_W + (n - 1) * FLOW_GAP);
        el.style.height = mm(FLOW_COL_H);
        if (el.scrollWidth <= el.clientWidth + 1) break;
        n++;
      }
      if (n <= 1) return;
      for (var i = 1; i < n; i++) {
        var clone = el.cloneNode(true);
        clone.setAttribute('style', el.getAttribute('style') + 'margin-left:' + mm(-i * (TEXT_W + FLOW_GAP)) + ';');
        var clip = flowClip(clone, f.contTop);
        var contSheet = sheet();
        contSheet.appendChild(clip);
        inserted.push({ after: f.sheet, cont: contSheet, target: f.target });
      }
    });
    inserted.forEach(function (ins) {
      var arr = ins.target === 'answer' ? answerSheets : contentSheets;
      var at = arr.indexOf(ins.after);
      arr.splice(at + 1, 0, ins.cont);
    });
    return inserted.length;
  }

  function buildProblemSheets(q, index, options, warnings) {
    var sheets = [];
    var label = '第' + index + '問';
    if (q.catalog && q.catalogType === 'chem') {
      var urls = Array.isArray(q.pageUrls) && q.pageUrls.length ? q.pageUrls : (q.svgUrl ? [q.svgUrl] : []);
      if (!urls.length) {
        warnings.push(q.title + '：問題画像（SVG）が未登録のため、表紙の注意事項のみページ構成から除外されます。');
        return sheets;
      }
      urls.forEach(function (url, pageIdx) {
        var s = sheet();
        if (pageIdx === 0) s.appendChild(buildProblemHeader(index, label));
        s.appendChild(h('div', { class: 'tp-body tp-body--page', style: 'top:' + mm(pageIdx === 0 ? BODY_TOP : CONT_TOP) + ';' },
          h('img', { class: 'tp-svg', alt: '', src: url })
        ));
        sheets.push(s);
      });
      return sheets;
    }

    var s = sheet();
    s.appendChild(buildProblemHeader(index, label));
    if (q.catalog && q.svgUrl) {
      buildMathBody(q, s);
    } else {
      var flow = textFlowEl(q.question || '', q.figures);
      s.appendChild(flowClip(flow, BODY_TOP));
      registerFlow(flow, s, CONT_TOP, 'content');
    }
    sheets.push(s);
    return sheets;
  }

  function buildAnswerSheet(q, index) {
    var s = sheet();
    s.appendChild(buildProblemHeader(index, '解答'));
    var flow = textFlowEl(q.answer && q.answer.trim() ? q.answer : '（解答・解説は登録されていません）');
    s.appendChild(flowClip(flow, BODY_TOP));
    registerFlow(flow, s, CONT_TOP, 'answer');
    return s;
  }

  function buildCalcSheet() {
    var s = sheet('tp-sheet--calc');
    s.appendChild(centeredLine('計算用紙', CALC_TOP, { size: 12, ls: 0.65, weight: 600 }));
    s.appendChild(centeredLine('（切り離さないで用いよ。）', CALC_SUB_TOP, { size: 10.5, ls: 0, weight: 400 }));
    return s;
  }

  /* ------------------------------------------------------------------------
     画像の読み込み待ち
     ------------------------------------------------------------------------ */

  function waitForImages(root, timeoutMs) {
    var images = Array.prototype.slice.call(root.querySelectorAll('img'));
    if (!images.length) return Promise.resolve();
    return new Promise(function (resolve) {
      var pending = images.filter(function (img) { return !img.complete; }).length;
      var done = false;
      var timer = window.setTimeout(finish, timeoutMs || 12000);
      function finish() {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        resolve();
      }
      if (!pending) {
        finish();
        return;
      }
      images.forEach(function (img) {
        if (img.complete) return;
        img.addEventListener('load', function () {
          pending -= 1;
          if (pending <= 0) finish();
        }, { once: true });
        img.addEventListener('error', function () {
          pending -= 1;
          if (pending <= 0) finish();
        }, { once: true });
      });
    });
  }

  /* ------------------------------------------------------------------------
     生成
     ------------------------------------------------------------------------ */

  function normalizeOptions(raw) {
    var options = raw || {};
    return {
      title: (options.title === undefined || options.title === null || options.title === '') ? '入試数学演習' : String(options.title),
      round: options.round ? String(options.round) : '',
      examName: options.examName === undefined ? '' : (options.examName ? String(options.examName) : ''),
      points: options.points ? String(options.points) : '',
      time: options.time ? String(options.time) : '',
      calcSheet: options.calcSheet !== false,
      answers: options.answers === true,
      meiFields: options.meiFields !== false,
      useScanDraft: options.useScanDraft === true,
      useReviewTex: options.useReviewTex === true
    };
  }

  function collectOptions() {
    return normalizeOptions({
      title: dom.optTitle ? dom.optTitle.value.trim() : '',
      round: dom.optRound ? dom.optRound.value.trim() : '',
      examName: dom.optExamName ? dom.optExamName.value.trim() : '',
      points: dom.optPoints && dom.optPoints.value.trim() ? '（配点' + dom.optPoints.value.trim() + '点）' : '',
      time: dom.optTime ? dom.optTime.value.trim() : '',
      calcSheet: dom.optCalc ? dom.optCalc.checked : true,
      answers: !!(dom.optAnswers && dom.optAnswers.checked),
      meiFields: dom.optMei ? dom.optMei.checked : true,
      useScanDraft: !!document.querySelector("#tpUseScanDraft:checked"),
      useReviewTex: !!(dom.luaUseReview && dom.luaUseReview.checked)
    });
  }

  /* ---- LuaLaTeX用JSON（ブラウザ→ローカル組版スクリプト） ----------------- */

  function pad2(value) { return (value < 10 ? '0' : '') + value; }

  function jobTimestamp(date) {
    return date.getFullYear() + pad2(date.getMonth() + 1) + pad2(date.getDate()) +
      '-' + pad2(date.getHours()) + pad2(date.getMinutes()) + pad2(date.getSeconds());
  }

  function buildLuaJob(list, options) {
    var items = [];
    var missing = [];
    list.items.forEach(function (qid) {
      var q = state.deps.getQuestionById(qid);
      if (!q) {
        missing.push(String(qid));
        return;
      }
      var item = { id: String(q.id || '') };
      if (q.catalog) {
        item.catalog = true;
        item.catalogType = q.catalogType === 'chem' ? 'chem' : 'math';
        item.rawId = String(q.catalogId || '');
        item.sourceKey = q.sourceKey ? String(q.sourceKey) : '';
        if (item.catalogType === 'chem') {
          var pages = [];
          if (Array.isArray(q.pages)) {
            q.pages.forEach(function (name) { if (name !== null && name !== undefined) pages.push(String(name)); });
          }
          if (!pages.length && Array.isArray(q.pageUrls)) {
            q.pageUrls.forEach(function (url) {
              var text = String(url || '');
              pages.push(text.split('/').pop() || '');
            });
          }
          item.pages = pages;
        }
      } else {
        item.catalog = false;
        item.subject = q.subject ? String(q.subject) : '';
        item.question = String(q.question || '');
        item.answer = String(q.answer || '');
      }
      item.title = q.title ? String(q.title) : '';
      items.push(item);
    });
    var now = new Date();
    return {
      payload: {
        app: '入試問題ライブラリ',
        kind: 'testpdf-job',
        version: 1,
        createdAt: now.toISOString(),
        options: options,
        list: { id: String(list.id || ''), name: String(list.name || '') },
        items: items
      },
      missing: missing
    };
  }

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    window.setTimeout(function () {
      try { URL.revokeObjectURL(url); } catch (error) { /* noop */ }
      if (anchor.parentNode) anchor.parentNode.removeChild(anchor);
    }, 2500);
  }

  function setLuaStatus(message, isError) {
    if (!dom.luaStatus) return;
    dom.luaStatus.textContent = message;
    if (isError) dom.luaStatus.setAttribute('data-tone', 'error');
    else dom.luaStatus.removeAttribute('data-tone');
  }

  function exportLuaJob() {
    if (!state.deps || !state.targetListId) return;
    var list = state.deps.getLists().filter(function (item) { return item.id === state.targetListId; })[0];
    if (!list || !list.items.length) {
      setLuaStatus('このリストには出力できる問題がありません。', true);
      return;
    }
    var options = collectOptions();
    state.lastOptions = options;
    var built = buildLuaJob(list, options);
    if (!built.payload.items.length) {
      setLuaStatus('問題データを取得できませんでした。', true);
      return;
    }
    var date = new Date();
    var filename = 'testpdf-job-' + jobTimestamp(date) + '.json';
    var blob = new Blob([JSON.stringify(built.payload, null, 2) + '\n'], { type: 'application/json;charset=utf-8' });
    downloadBlob(blob, filename);
    var note = '設定JSONを保存しました: ' + filename + '（通常はダウンロードフォルダ）。' +
      '「テストPDFを作成.command」をダブルクリックし、このJSONを選んでください。';
    if (built.missing.length) {
      note += ' 見つからない問題 ' + built.missing.length + ' 件は除外しました。';
    }
    if (options.useReviewTex) {
      note += ' 未校正原稿を使用します。スキャン問題は選択した設定に従います。';
    } else {
      note += ' review は既存SVGで組版します（TeX下書きを使う場合はチェックを入れて再保存）。';
    }
    setLuaStatus(note, false);
    if (state.deps.showToast) {
      state.deps.showToast('LuaLaTeX用JSONを保存しました（' + filename + '）。');
    }
  }

  function build(listId, rawOptions) {
    var deps = state.deps;
    if (!deps || !dom.root) return Promise.reject(new Error('not-ready'));
    var list = deps.getLists().filter(function (item) { return item.id === listId; })[0];
    if (!list) return Promise.reject(new Error('list-not-found'));
    var options = normalizeOptions(rawOptions || state.lastOptions || {});
    state.lastOptions = options;

    var warnings = [];
    flows = [];
    var contentSheets = [];
    var number = 0;
    var answerSheets = [];
    list.items.forEach(function (qid) {
      var q = deps.getQuestionById(qid);
      number += 1;
      if (!q) {
        warnings.push('問題が見つからないためスキップしました（' + qid + '）');
        return;
      }
      var sheets = buildProblemSheets(q, number, options, warnings);
      contentSheets = contentSheets.concat(sheets);
      if (options.answers && !q.catalog) {
        answerSheets.push(buildAnswerSheet(q, number));
      }
      if (options.calcSheet && sheets.length) {
        contentSheets.push(buildCalcSheet());
      }
    });

    if (!contentSheets.length) {
      return Promise.reject(new Error('no-content'));
    }

    var root = dom.root;
    detachPrintCleanup();
    C.clear(root);
    // 改ページ判定のため、画面上でも一時的に（画面外・不可視で）レイアウトする。
    // 印刷時は print media で改めて描画されるため表示には影響しない。
    var prevStyle = root.getAttribute('style') || '';
    root.setAttribute('style', 'display:block;position:fixed;left:-10000px;top:0;width:210mm;visibility:hidden;-webkit-text-size-adjust:100%;text-size-adjust:100%;');
    contentSheets.forEach(function (s) { root.appendChild(s); });
    answerSheets.forEach(function (s) { root.appendChild(s); });
    setPageRule(true);

    return waitForImages(root, 12000).then(function () {
      var broken = Array.prototype.filter.call(root.querySelectorAll('img'), function (img) {
        return img.complete && img.naturalWidth === 0;
      });
      broken.forEach(function (img) {
        if (warnings.indexOf('画像を読み込めませんでした: ' + img.getAttribute('src')) === -1) {
          warnings.push('画像を読み込めませんでした: ' + img.getAttribute('src'));
        }
      });
      // 数式フォント（KaTeX）の読み込みがレイアウトに効くので待つ
      var fontsReady = (document.fonts && document.fonts.ready) ? document.fonts.ready : null;
      return fontsReady ? fontsReady.catch(function () { /* noop */ }) : null;
    }).then(function () {
      var added = paginateFlows(contentSheets, answerSheets);
      var contentPages = contentSheets.length + answerSheets.length;

      // 表紙は確定したページ数で作り直す（「全部でNページ」表記のため）
      C.clear(root);
      if (prevStyle) {
        root.setAttribute('style', prevStyle);
      } else {
        root.removeAttribute('style');
      }
      root.appendChild(buildCover(options, contentPages));
      contentSheets.forEach(function (s) { root.appendChild(s); });
      answerSheets.forEach(function (s) { root.appendChild(s); });
      root.appendChild(sheet('tp-sheet--blank'));

      return { contentPages: contentPages, totalPages: root.children.length, warnings: warnings, flowPages: added };
    });
  }

  var cleanupPrintListeners = null;

  function setPageRule(active) {
    var styleId = 'testPdfPageStyle';
    var existing = document.getElementById(styleId);
    if (active) {
      if (!existing) {
        var styleEl = document.createElement('style');
        styleEl.id = styleId;
        styleEl.textContent = '@media print { @page { size: A4 portrait; margin: 0 !important; } }';
        document.head.appendChild(styleEl);
      }
      if (document.documentElement) document.documentElement.classList.add('has-test-pdf');
      if (document.body) document.body.classList.add('has-test-pdf');
    } else {
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      if (document.documentElement) document.documentElement.classList.remove('has-test-pdf');
      if (document.body) document.body.classList.remove('has-test-pdf');
    }
  }

  function detachPrintCleanup() {
    if (typeof cleanupPrintListeners === 'function') {
      var fn = cleanupPrintListeners;
      cleanupPrintListeners = null;
      fn();
    }
  }

  function clearPrintRoot() {
    detachPrintCleanup();
    if (dom.root) C.clear(dom.root);
    setPageRule(false);
  }

  function attachPrintCleanup() {
    detachPrintCleanup();
    var done = false;
    var mql = null;
    var sawPrintMedia = false;

    function finish() {
      if (done) return;
      done = true;
      clearPrintRoot();
    }

    function onAfterPrint() {
      finish();
    }

    function onMediaChange(event) {
      if (event && event.matches) {
        sawPrintMedia = true;
      } else if (sawPrintMedia) {
        finish();
      }
    }

    window.addEventListener('afterprint', onAfterPrint);
    if (typeof window.matchMedia === 'function') {
      mql = window.matchMedia('print');
      if (mql) {
        if (mql.matches) sawPrintMedia = true;
        if (typeof mql.addEventListener === 'function') mql.addEventListener('change', onMediaChange);
        else if (typeof mql.addListener === 'function') mql.addListener(onMediaChange);
      }
    }

    cleanupPrintListeners = function () {
      window.removeEventListener('afterprint', onAfterPrint);
      if (mql) {
        if (typeof mql.removeEventListener === 'function') mql.removeEventListener('change', onMediaChange);
        else if (typeof mql.removeListener === 'function') mql.removeListener(onMediaChange);
      }
    };
  }

  function triggerPrintAfterSettle(callback) {
    var schedule = function () { window.setTimeout(callback, 120); };
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(schedule);
    } else {
      schedule();
    }
  }

  function printList(listId, options) {
    return build(listId, options).then(function (result) {
      // モバイルブラウザ（iOS Safari / Android Chrome）では window.print() が非同期のため、
      // finally で即座に clearPrintRoot() すると印刷スナップショット前に冊子DOMが消えてしまう。
      // afterprint / matchMedia('print') の終了通知で片付ける。
      attachPrintCleanup();
      triggerPrintAfterSettle(function () {
        try {
          window.print();
        } catch (error) {
          clearPrintRoot();
        }
      });
      return result;
    });
  }

  /* ------------------------------------------------------------------------
     PDF 出力オプションモーダル
     ------------------------------------------------------------------------ */

  function openOptions(listId) {
    if (!dom.optionsModal) return;
    var list = state.deps.getLists().filter(function (item) { return item.id === listId; })[0];
    if (!list) return;
    clearPrintRoot();
    state.targetListId = listId;
    state.optionsOpen = true;
    dom.optionsModal.hidden = false;
    if (!dom.optTitle.value) dom.optTitle.value = '入試数学演習';
    state.lastFocus = document.activeElement;
    if (state.deps.onOptionsOpenChange) state.deps.onOptionsOpenChange(true);
    try {
      dom.optTitle.focus({ preventScroll: true });
    } catch (error) { /* noop */ }
  }

  function closeOptions() {
    if (!state.optionsOpen) return;
    state.optionsOpen = false;
    dom.optionsModal.hidden = true;
    var previous = state.lastFocus;
    state.lastFocus = null;
    if (state.deps.onOptionsOpenChange) state.deps.onOptionsOpenChange(false);
    if (previous && previous.focus) previous.focus({ preventScroll: true });
  }

  function submitOptions(event) {
    event.preventDefault();
    if (!state.targetListId) return;
    var options = collectOptions();
    var listId = state.targetListId;
    closeOptions();
    printList(listId, options).catch(function (error) {
      if (state.deps.showToast) {
        state.deps.showToast(error && error.message === 'no-content'
          ? '印刷できる問題がリスト内にありません。'
          : 'テストPDFの準備に失敗しました。');
      }
    });
  }

  window.setupTestPdf = function (deps) {
    state.deps = deps;
    cacheDom();
    installOptionsUi();
    cacheDom();
    if (dom.optionsForm) dom.optionsForm.addEventListener('submit', submitOptions);
    dom.optionsClose.forEach(function (btn) { btn.addEventListener('click', closeOptions); });
    if (dom.optionsCancel) dom.optionsCancel.addEventListener('click', closeOptions);
    if (dom.optionsModal) {
      dom.optionsModal.addEventListener('click', function (event) {
        if (event.target === dom.optionsModal) closeOptions();
      });
    }
    var api = {
      build: build,
      printList: printList,
      openOptions: openOptions,
      closeOptions: closeOptions,
      clear: clearPrintRoot,
      isOptionsOpen: function () { return state.optionsOpen; }
    };
    window.__examTestPdf = api;
    return api;
  };
})();
