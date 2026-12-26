/* 画面ロジック */
(function () {
  'use strict';
  const G = window.LG, E = window.LE;
  const I = window.LI18N;
  const t = (k, v) => I.t(k, v);
  const isEn = () => I.lang === 'en';
  const $ = (id) => document.getElementById(id);
  const STORE_KEY = 'uls-estimator-v1';
  // バージョン情報（更新したらここを書き換える）
  const APP_INFO = { version: '2026.12.26', developer: 'Toshiki Hirano' };  // バージョンは更新日（年.月.日）
  const RPI = 100; // ラスターのサンプリング解像度 [行/inch]

  const MODES = [['auto', 'Rast/Vect'], ['rast', 'Rast'], ['vect', 'Vect'], ['skip', 'Skip']];
  // プレビュー表示用の色（黄・シアンは白背景で見づらいので少し濃く）
  const DISPLAY_LIGHT = ['#111111', '#e00000', '#00a000', '#c9a400', '#0050ff', '#d000d0', '#00a8b8', '#ff6600'];
  const DISPLAY_DARK = ['#e8e8e8', '#ff5a5a', '#45d465', '#f2d64b', '#6f9bff', '#ff6bff', '#45e3f0', '#ff9142'];
  const DISPLAY = DISPLAY_LIGHT.slice();
  const RULER = 22; // プレビューの定規の幅 [px]（CNC アプリと同じ）

  // 既定のカラーテーブル（この PC の UCP に残っていた直近の設定を参考）
  const DEFAULT_PENS = {
    'VLS6.60': [
      { mode: 'auto', power: 100, speed: 100, ppi: 500 },
      { mode: 'auto', power: 60, speed: 5, ppi: 1000 },
      { mode: 'auto', power: 3, speed: 10, ppi: 500 },
      { mode: 'auto', power: 60, speed: 30, ppi: 500 },
      { mode: 'auto', power: 10, speed: 30, ppi: 500 },
      { mode: 'auto', power: 50, speed: 100, ppi: 500 },
      { mode: 'auto', power: 50, speed: 100, ppi: 500 },
      { mode: 'auto', power: 50, speed: 100, ppi: 500 },
    ],
    'VLS2.30': [
      { mode: 'auto', power: 100, speed: 17.6, ppi: 500 },
      { mode: 'auto', power: 100, speed: 6, ppi: 500 },
      { mode: 'auto', power: 50, speed: 100, ppi: 500 },
      { mode: 'auto', power: 50, speed: 100, ppi: 500 },
      { mode: 'auto', power: 73, speed: 30, ppi: 500 },
      { mode: 'auto', power: 50, speed: 100, ppi: 500 },
      { mode: 'auto', power: 50, speed: 100, ppi: 500 },
      { mode: 'auto', power: 50, speed: 100, ppi: 500 },
    ],
  };

  // ペン名・材料名の表示（英語表示では日本語を省く）
  const penJa = (pen) => isEn() ? '' : pen.ja;
  const penLabel = (pen) => isEn() ? pen.name : `${pen.name}（${pen.ja}）`;
  const matName = (m) => { if (!isEn()) return m.name; const parts = m.name.split('/'); return (parts[1] || parts[0]).trim(); };
  const layerLabel = (n) => n === NOLAYER ? t('layer.none') : n;

  // ---------------- 状態 ----------------
  const state = {
    machine: 'VLS6.60',
    pens: {},      // machine -> [8]
    job: { imageDensity: 5, vperf: 'standard', vopt: true, showMoves: false },
    file: null,    // {name, kind, buffer, text}
    doc: null,     // parse result
    colorMap: {},  // hex -> pen id
    rasterCache: null,
    lastResult: null,
    mat: null,     // {db, source, fetched, error}
    layerOn: {},   // レイヤー名 -> ON/OFF（ファイルごと）
    order: {},     // machine -> 加工順（色番号の並び。UCP のカラーテーブルの順）
    view: null,    // プレビューの表示 {s: px/inch, ox, oy}（null = 次の描画で全体表示）
    viewBack: [], viewFwd: [], // 表示の履歴（Home / End）
    zoomWin: false, // ウィンドウズーム待ち
    prev: null,    // 直近のプレビュー描画の材料（パン・ズーム時の再描画用）
    // シェイプの編集（CNC 加工データ作成アプリと同じ）: id = doc.items の番号
    edit: { xf: {}, del: {} }, // xf: id -> 変換 [a,b,c,d,e,f]（inch）、del: id -> 削除
    editVer: 0,    // 編集の版（ラスターのキャッシュ用）
    sel: new Set(), undo: [], hover: null, gbHot: null, box: null, gbRot: null,
    stock: { w: 0, h: 0 }, // 素材の大きさ (mm)。0 = 未設定
    nest: { rot: true, gap: 2 }, // ネスティング: 回転を許可、間隔 (mm)
    mainDoc: null, // 開いたファイルの読み込み結果
    imports: [],   // インポートしたファイル [{name, items, layers, warnings}]（位置は読み込み時に確定）
    importSeq: 0,
  };
  const NOLAYER = '(レイヤーなし)';
  /** レイヤーが ON で削除していない図形（移動・回転を反映した形） */
  function visItems() {
    if (!state.doc) return [];
    const out = [];
    for (const it of state.doc.items) if (state.layerOn[it.layer] !== false && !state.edit.del[it.id]) out.push(xfItem(it));
    return out;
  }
  const IDENT = [1, 0, 0, 1, 0, 0];
  const isIdent = (m) => !m || (m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && Math.abs(m[4]) < 1e-12 && Math.abs(m[5]) < 1e-12);
  const xfCache = new Map();
  /** 図形に変換をかけた複製（キャッシュ）。変換がなければ元のまま */
  function xfItem(it) {
    const m = state.edit.xf[it.id];
    if (isIdent(m)) return it;
    const key = m.join(',');
    const c = xfCache.get(it.id);
    if (c && c.key === key && c.src === it) return c.item;
    const P = (p) => G.apply(m, p[0], p[1]);
    const o = Object.assign({}, it);
    if (it.pts) o.pts = it.pts.map(P);
    if (it.subpaths) o.subpaths = it.subpaths.map(sp => { const q = sp.map(P); if (sp.closed) q.closed = true; return q; });
    xfCache.set(it.id, { key, src: it, item: o });
    return o;
  }

  function loadStore() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      if (s.machine && E.MACHINES[s.machine]) state.machine = s.machine;
      if (s.pens) state.pens = s.pens;
      if (s.order) state.order = s.order;
      if (s.job) Object.assign(state.job, s.job);
      if (s.stock) Object.assign(state.stock, s.stock);
      if (s.nest) Object.assign(state.nest, s.nest);
    } catch (e) { /* 使えない環境 */ }
  }
  function saveStore() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ machine: state.machine, pens: state.pens, order: state.order, job: state.job, stock: state.stock, nest: state.nest }));
    } catch (e) { /* 無視 */ }
  }
  function pens() {
    if (!state.pens[state.machine]) state.pens[state.machine] = JSON.parse(JSON.stringify(DEFAULT_PENS[state.machine]));
    const p = state.pens[state.machine];
    p.forEach(x => {
      if (!x.passes) x.passes = 1;
      if (x.src && !x.mat) delete x.src; // 旧形式（材料名だけの表示）は破棄
    });
    return p;
  }
  /** 加工順（UCP のカラーテーブルの上からの順。既定はこの PC のドライバと同じ） */
  function penOrder() {
    const o = window.LEMF.validOrder(state.order[state.machine], state.machine);
    state.order[state.machine] = o;
    return o;
  }
  const mlabel = () => t('machine.' + state.machine);
  const mshort = () => E.MACHINES[state.machine].short || state.machine;
  // 機械パラメータは UCP に合わせた既定値で固定（estimator.js）
  function machineParams() {
    return Object.assign({ factor: 1 }, E.MACHINES[state.machine]);
  }

  // ---------------- 表示ユーティリティ ----------------
  function fmtTime(s) {
    if (!isFinite(s)) return '--:--';
    s = Math.round(s);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
  }
  function fmtTimeLong(s) {
    s = Math.round(s);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return ((h ? h + t('time.h') : '') + (h || m ? m + t('time.m') : '') + sec + t('time.s')).trim();
  }
  const mm = (inch) => inch * 25.4;
  const fmtLen = (inch) => { const v = mm(inch); return v >= 1000 ? (v / 1000).toFixed(2) + ' m' : v.toFixed(0) + ' mm'; };
  const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------------- 機種切り替え ----------------
  function renderMachine() {
    document.querySelectorAll('.seg').forEach(b => {
      const on = b.dataset.machine === state.machine;
      b.classList.toggle('on', on); b.setAttribute('aria-checked', on);
    });
    $('machineLabel').textContent = '· ' + mshort();
    renderStock();
    state.view = null; state.viewBack = []; state.viewFwd = [];
    renderPens(); recompute();
    showMatStatus();
  }

  // ---------------- カラーテーブル ----------------
  // 1 色 = 2 段: 上段 材料設定、下段 モード・Power・Speed・PPI・回数（右パネルの幅に収める）
  function speedTip(s) {
    const mp = machineParams();
    const mmps = (v) => (v * 25.4).toFixed(v * 25.4 < 10 ? 1 : 0);
    return `${t('pens.speedTip')}: V ${mmps(mp.vecVmax * s.speed / 100)} / R ${mmps(mp.rasterVmax * s.speed / 100)} mm/s`;
  }
  function renderPens() {
    const p = pens();
    const used = usedPens();
    const tb = $('penRows');
    tb.innerHTML = '';
    penOrder().forEach((i, pos) => {
      const pen = G.PENS[i];
      const s = p[i];
      const tr = document.createElement('div');
      tr.className = 'pen-row' + (used.has(i) ? ' used' : '');
      tr.dataset.pen = i;
      tr.innerHTML = `
        <button type="button" class="grip" title="${esc(t('pens.dragTip'))}" aria-label="${esc(t('pens.orderAria', { n: pos + 1, name: pen.name }))}"><span>${pos + 1}</span>⋮⋮</button>
        <div class="pname"><span class="sw" style="background:${G.rgbHex(pen.rgb)}"></span><div>${pen.name}<small>${penJa(pen)}</small></div></div>
        <div class="matcell">${matCellHtml(s, pen)}</div>
        <div class="pen-vals">
          <select data-k="mode" aria-label="${pen.name} ${t('pens.mode')}">${MODES.map(([v, l]) => `<option value="${v}" ${s.mode === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <input type="number" data-k="power" min="0" max="100" step="0.1" value="${s.power}" aria-label="${pen.name} Power %" title="Power %">
          <input type="number" data-k="speed" min="0.1" max="100" step="0.1" value="${s.speed}" aria-label="${pen.name} Speed %" title="${esc(speedTip(s))}">
          <input type="number" data-k="ppi" min="1" max="1000" step="1" value="${s.ppi}" aria-label="${pen.name} PPI" title="PPI">
          <input type="number" data-k="passes" min="1" max="20" step="1" value="${s.passes || 1}" aria-label="${pen.name} ${t('pens.passes')}" title="${esc(t('pens.passesTip'))}">
        </div>`;
      tr.querySelectorAll('[data-k]').forEach(el => {
        el.addEventListener('change', () => {
          const k = el.dataset.k;
          let v = el.value;
          if (k !== 'mode') {
            v = parseFloat(v);
            if (!isFinite(v)) v = s[k];
            if (k === 'speed') v = Math.min(100, Math.max(0.1, v));
            if (k === 'power') v = Math.min(100, Math.max(0, v));
            if (k === 'ppi') v = Math.min(1000, Math.max(1, Math.round(v)));
            if (k === 'passes') v = Math.min(20, Math.max(1, Math.round(v)));
            el.value = v;
          }
          s[k] = v;
          saveStore();
          if (k === 'mode') state.rasterCache = null;
          if (k === 'speed') el.title = speedTip(s); // 速度 (mm/s) の表示を更新
          updateEdited(tr, s);                      // 手動で変えたら「変更あり」を表示（材料設定は残す）
          recompute();
        });
      });
      bindMatCell(tr, s);
      bindGrip(tr);
      tb.appendChild(tr);
    });
  }

  /** 色の行をドラッグ（または ↑↓ キー）で並べ替え = 加工順の変更 */
  function setOrderFromDom() {
    const o = [...$('penRows').querySelectorAll('.pen-row')].map(r => +r.dataset.pen);
    state.order[state.machine] = o;
    saveStore(); renderPens(); recompute();
  }
  function bindGrip(tr) {
    const g = tr.querySelector('.grip');
    const list = $('penRows');
    let drag = null;
    g.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      drag = { id: e.pointerId, start: [...list.children].indexOf(tr) };
      tr.classList.add('dragging'); list.classList.add('sorting');
      try { g.setPointerCapture(e.pointerId); } catch (err) { /* 無視 */ }
    });
    g.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const rows = [...list.children].filter(r => r !== tr);
      let before = null;
      for (const r of rows) { const b = r.getBoundingClientRect(); if (e.clientY < b.top + b.height / 2) { before = r; break; } }
      if (before !== tr.nextSibling) list.insertBefore(tr, before);
    });
    const end = () => {
      if (!drag) return;
      const moved = [...list.children].indexOf(tr) !== drag.start;
      drag = null; tr.classList.remove('dragging'); list.classList.remove('sorting');
      if (moved) setOrderFromDom();
    };
    g.addEventListener('pointerup', end);
    g.addEventListener('pointercancel', end);
    g.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const sib = e.key === 'ArrowUp' ? tr.previousElementSibling : tr.nextElementSibling;
      if (!sib) return;
      if (e.key === 'ArrowUp') list.insertBefore(tr, sib); else list.insertBefore(sib, tr);
      const id = tr.dataset.pen;
      setOrderFromDom();
      const ng = list.querySelector(`.pen-row[data-pen="${id}"] .grip`); if (ng) ng.focus();
    });
  }

  // ---------------- ファイル読み込み ----------------
  async function loadFile(f) {
    const name = f.name;
    const ext = name.split('.').pop().toLowerCase();
    if (ext === PROJECT_EXT) { await openProject(f); return; }
    const buffer = await f.arrayBuffer();
    state.file = { name, ext, size: f.size, buffer };
    state.imports = [];
    state.colorMap = {};
    state.view = null; state.viewBack = []; state.viewFwd = [];
    $('aiPage').innerHTML = '';
    await parseCurrent();
  }

  /** 白い塗り・太線は彫刻しないので外す（近い色の黄色に割り当てられて彫刻されるのを防ぐ） */
  function dropWhite(doc) {
    const isWhite = (it) => it.type === 'raster' && !it.image && !it.img && it.rgb.every(v => v >= 250);
    const n = doc.items.filter(isWhite).length;
    if (!n) return;
    doc.items = doc.items.filter(it => !isWhite(it));
    doc.warnings.push(t('warn.white', { n }));
  }

  /** ファイル（{name, ext, buffer}）を読み込んで doc を返す。opts.page = AI のアートボード */
  async function readDoc(f, opts) {
      let doc;
      if (f.ext === 'dxf') {
        let text = new TextDecoder('utf-8').decode(f.buffer);
        if (text.indexOf('�') >= 0) text = new TextDecoder('shift_jis').decode(f.buffer);
        if (text.indexOf('AutoCAD Binary DXF') === 0) throw new Error(t('err.binaryDxf'));
        doc = window.LDXF.parse(text, { units: $('dxfUnits').value });
        // DXF は図形の左上を加工エリア左上に合わせる（ファイル上で表示されているレイヤー基準）
        alignTopLeft(doc);
        doc.kind = 'dxf';
      } else if (f.ext === 'dwg') {
        $('totalNote').textContent = t('file.loadingDwg');
        doc = await window.LDWG.parse(f.buffer.slice(0), { units: $('dxfUnits').value });
        // DXF と同じく図形の左上を加工エリア左上に合わせる
        alignTopLeft(doc);
        doc.kind = 'dwg';
      } else if (f.ext === '3dm') {
        $('totalNote').textContent = t('file.loading3dm');
        doc = await window.LR3.parse(f.buffer.slice(0));
        // DXF と同じく図形の左上を加工エリア左上に合わせる
        alignTopLeft(doc);
        doc.kind = '3dm';
      } else if (f.ext === 'ai' || f.ext === 'pdf') {
        doc = await window.LAI.parse(f.buffer.slice(0), { page: (opts && opts.page) || 1 });
        doc.kind = 'ai';
      } else if (window.LIMG.EXTS.includes(f.ext)) {
        // 画像（JPG / PNG）: ラスター彫刻用。加工エリアの左上に置く（入らなければ縮める）
        const mp = machineParams();
        doc = await window.LIMG.parse(f.buffer.slice(0), { ext: f.ext, name: f.name, maxW: mp.fieldW, maxH: mp.fieldH });
        doc.kind = 'img';
      } else {
        throw new Error(t('err.ext'));
      }
      doc.warnings = doc.warnings || [];
      dropWhite(doc);
      normalizeLayers(doc);
      return doc;
  }

  async function parseCurrent() {
    const f = state.file;
    if (!f) return;
    if (f.project) { composeDoc(); pruneSel(); renderFileInfo(); renderLayers(); renderPens(); renderShapeInfo(); recompute(); restoreStatus(); return; }
    $('totalNote').textContent = t('file.loading');
    setStatus(t('status.loading', { name: f.name }));
    try {
      const doc = await readDoc(f, { page: parseInt($('aiPage').value || '1', 10) });
      if (doc.kind === 'ai' && doc.numPages > 1 && $('aiPage').options.length !== doc.numPages) {
        $('aiPage').innerHTML = Array.from({ length: doc.numPages }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
        $('aiPage').value = String(doc.page);
      }
      doc.items.forEach((it, i) => { it.id = 'm' + i; if (it.grp) it.grp = 'm:' + it.grp; });
      // シェイプの編集（同じファイル・同じ読み込み条件の読み直しでは引き継ぐ）
      const ekey = [f.name, doc.items.length, $('dxfUnits').value, doc.page || ''].join('|');
      if (state.editKey !== ekey) { resetEdit(); state.editKey = ekey; }
      // レイヤーの ON/OFF（同じファイルの再読込では前回の選択を引き継ぐ）
      if (state.layerFile !== f.name) state.layerOn = {};
      state.layerFile = f.name;
      state.mainDoc = doc;
      composeDoc();
      pruneSel();
      renderFileInfo();
      renderLayers();
      renderPens();
      renderShapeInfo();
      recompute();
      setStatus(t('status.loaded', { name: f.name }));
    } catch (err) {
      console.error(err);
      state.doc = null; state.mainDoc = null; state.imports = [];
      resetEdit(); state.editKey = null; renderShapeInfo();
      renderFileInfo(err.message || String(err));
      renderLayers();
      recompute();
      setStatus(t('status.failed', { name: f.name }));
    }
  }

  /** 開いたファイルとインポートしたファイルの図形を 1 つにまとめる（同じ名前のレイヤーはまとめる） */
  function composeDoc() {
    const main = state.mainDoc;
    if (!main) { state.doc = null; return; }
    const doc = Object.assign({}, main);
    doc.items = main.items.slice();
    doc.layers = main.layers.map(l => Object.assign({}, l));
    doc.warnings = main.warnings.slice();
    const known = new Set(doc.layers.map(l => l.name));
    for (const im of state.imports) {
      doc.items.push(...im.items);
      for (const l of im.layers) if (!known.has(l.name)) { known.add(l.name); doc.layers.push(Object.assign({}, l)); }
      doc.warnings.push(...im.warnings.map(w => `[${im.name}] ${w}`));
    }
    doc.byId = new Map(doc.items.map(it => [it.id, it]));
    // グループ（AI・3DM のグループ、3DM のブロック）: キー → 図形の id
    doc.groups = new Map();
    for (const it of doc.items) if (it.grp) { if (!doc.groups.has(it.grp)) doc.groups.set(it.grp, []); doc.groups.get(it.grp).push(it.id); }
    for (const l of doc.layers) if (state.layerOn[l.name] === undefined) state.layerOn[l.name] = l.visible;
    // 色の対応付け
    const colors = {};
    for (const it of doc.items) {
      const hex = G.rgbHex(it.rgb);
      if (!colors[hex]) colors[hex] = { rgb: it.rgb, vec: 0, ras: 0 };
      if (it.type === 'vector') colors[hex].vec++; else colors[hex].ras++;
    }
    doc.colors = colors;
    for (const hex in colors) if (state.colorMap[hex] === undefined) state.colorMap[hex] = G.nearestPen(colors[hex].rgb).pen;
    state.doc = doc;
    state.rasterCache = null; state.editVer++;
  }

  /** インポート: いまのシェイプはそのままで、別のファイルのシェイプを追加する。
   *  追加したシェイプは今あるシェイプの右に 20 mm あけて上端をそろえて置き、選択した状態にする（ガムボールで動かせる） */
  async function importFile(f) {
    const name = f.name;
    const ext = name.split('.').pop().toLowerCase();
    if (ext === PROJECT_EXT) { alert(t('imp.noProject')); return; }
    if (!state.doc) { await loadFile(f); return; } // まだ何も開いていなければ「開く」と同じ
    setStatus(t('imp.loading', { name }));
    let doc;
    try { doc = await readDoc({ name, ext, buffer: await f.arrayBuffer() }, { page: 1 }); }
    catch (err) {
      console.error(err);
      setStatus(t('status.failed', { name }));
      alert(t('file.failed', { msg: err.message || String(err) }));
      return;
    }
    if (!doc.items.length) { setStatus(t('imp.empty', { name })); return; }
    pushUndo();
    const no = ++state.importSeq;
    doc.items.forEach((it, i) => { it.id = `i${no}_${i}`; if (it.grp) it.grp = `i${no}:${it.grp}`; });
    const cur = G.docBBox(visItems());
    const vis = new Set(doc.layers.filter(l => l.visible).map(l => l.name));
    const base = doc.items.filter(it => vis.has(it.layer));
    const ib = G.docBBox(base.length ? base : doc.items);
    if (ib) G.translateItems(doc.items, (cur ? cur.x1 + 20 / 25.4 : 0) - ib.x0, (cur ? cur.y0 : 0) - ib.y0);
    state.imports.push({ name, items: doc.items, layers: doc.layers, warnings: doc.warnings || [] });
    composeDoc();
    state.sel = new Set(doc.items.map(it => it.id).filter(isVisibleId));
    renderFileInfo(); renderLayers(); renderPens(); renderShapeInfo();
    pushView(); fitView('parts');
    computeNow();
    setStatus(t('imp.done', { name, n: doc.items.length }));
  }

  /** レイヤー名のない図形に既定名を付け、レイヤー一覧を用意する */
  function normalizeLayers(doc) {
    for (const it of doc.items) if (!it.layer) it.layer = NOLAYER;
    const list = (doc.layers || []).slice();
    const known = new Set(list.map(l => l.name));
    for (const it of doc.items) if (!known.has(it.layer)) { known.add(it.layer); list.push({ name: it.layer, visible: true }); }
    const used = new Set(doc.items.map(it => it.layer));
    doc.layers = list.filter(l => used.has(l.name));
  }

  /** ファイル上で表示されているレイヤーの図形の左上を (0,0) に合わせる */
  function alignTopLeft(doc) {
    const vis = new Set((doc.layers || []).filter(l => l.visible).map(l => l.name));
    const base = doc.items.filter(it => !doc.layers || !doc.layers.length || vis.has(it.layer || NOLAYER));
    const bb = G.docBBox(base.length ? base : doc.items);
    if (bb) G.translateItems(doc.items, -bb.x0, -bb.y0);
  }

  // ---------------- レイヤー（電球で ON/OFF。CNC アプリと同じ） ----------------
  const icon = (id) => `<svg><use href="#i-${id}"/></svg>`;
  function renderLayers() {
    const doc = state.doc;
    const list = $('layerList');
    if (!doc || !doc.layers || !doc.layers.length) {
      list.innerHTML = `<p class="muted small-note">${esc(t('layer.empty'))}</p>`;
      $('layerSummary').textContent = '';
      return;
    }
    const stats = {};
    for (const it of doc.items) {
      const s = stats[it.layer] || (stats[it.layer] = { n: 0, colors: new Set() });
      s.n++; s.colors.add(G.rgbHex(it.rgb));
    }
    list.innerHTML = doc.layers.map((l, idx) => {
      const st = stats[l.name] || { n: 0, colors: new Set() };
      const on = state.layerOn[l.name] !== false;
      const sw = [...st.colors].slice(0, 6).map(c => `<span class="sw" style="background:${c}"></span>`).join('');
      const lab = layerLabel(l.name);
      return `<div class="layer-item${on ? '' : ' off'}" title="${esc(lab)}">
        <button type="button" class="bulb${on ? ' on' : ''}" data-bulb="${idx}" aria-pressed="${on}" title="${esc(t(on ? 'layer.hide' : 'layer.show'))}" aria-label="${esc(t(on ? 'layer.hide' : 'layer.show') + ': ' + lab)}">${icon(on ? 'bulb-on' : 'bulb-off')}</button>
        <span class="layer-sw">${sw}</span><span class="layer-name">${esc(lab)}</span>
        ${l.visible ? '' : `<span class="tag" title="${esc(t('layer.hiddenTip'))}">${esc(t('layer.hidden'))}</span>`}
        <span class="layer-cnt">${st.n}</span></div>`;
    }).join('');
    updateLayerSummary();
  }
  function updateLayerSummary() {
    const doc = state.doc;
    if (!doc || !doc.layers) return;
    const on = doc.layers.filter(l => state.layerOn[l.name] !== false).length;
    $('layerSummary').textContent = t('layer.summary', { on, n: doc.layers.length });
  }
  function layersChanged() {
    state.rasterCache = null;
    pruneSel(); renderShapeInfo();
    updateLayerSummary();
    renderPens();
    recompute();
  }

  function renderFileInfo(error) {
    const f = state.file;
    const info = $('fileInfo');
    info.hidden = !f;
    $('unitWrap').hidden = !(f && (f.ext === 'dxf' || f.ext === 'dwg'));
    $('pageWrap').hidden = !(f && (f.ext === 'ai' || f.ext === 'pdf') && $('aiPage').options.length > 1);
    if (!f) { $('colorSec').hidden = true; return; }
    const d = state.doc;
    if (error || !d) {
      info.innerHTML = `<b>${esc(f.name)}</b><br><span class="err" style="color:var(--err)">${esc(t('file.failed', { msg: error || '' }))}</span>`;
      $('colorSec').hidden = true;
      return;
    }
    const bb = G.docBBox(d.items);
    const nv = d.items.filter(i => i.type === 'vector').length, nr = d.items.length - nv;
    info.innerHTML = `<b>${esc(f.name)}</b> <span class="muted">(${(f.size / 1024).toFixed(0)} KB)</span>` +
      (f.project ? ` <span class="tag">${esc(t(f.unsaved ? 'auto.tag' : 'proj.tag'))}</span>${f.source ? `<br><span class="muted">${esc(t('proj.source', { name: f.source }))}</span>` : ''}` : '') + '<br>' +
      esc(t('file.info', { units: d.unitsName, nv, nr })) +
      (bb ? esc(t('file.range', { w: mm(bb.w).toFixed(1), h: mm(bb.h).toFixed(1) })) : '') +
      [...(f.importNames || []), ...state.imports.map(im => im.name)].map(n => `<br><span class="muted">＋ ${esc(t('imp.item', { name: n }))}</span>`).join('');
    // 色の対応
    const fc = $('fileColors');
    const entries = Object.entries(d.colors || {});
    $('colorSec').hidden = !entries.length;
    fc.innerHTML = '';
    for (const [hex, c] of entries) {
      const np = G.nearestPen(c.rgb);
      const row = document.createElement('div');
      row.className = 'fc-row';
      row.innerHTML = `<span class="sw" style="background:${hex}"></span><code>${hex}</code>
        <span class="fc-n">${[c.vec ? t('file.vec', { n: c.vec }) : '', c.ras ? t('file.ras', { n: c.ras }) : ''].filter(Boolean).join(' · ')}</span>
        <span class="fc-to"><span class="arrow">→</span>
        <select aria-label="${t('file.assignAria', { hex })}">${G.PENS.map(p => `<option value="${p.id}" ${state.colorMap[hex] === p.id ? 'selected' : ''}>${penLabel(p)}</option>`).join('')}</select>
        ${np.exact ? '' : `<span class="tag" title="${t('file.nonstdTip')}">${t('file.nonstd')}</span>`}</span>`;
      row.querySelector('select').addEventListener('change', (ev) => {
        state.colorMap[hex] = parseInt(ev.target.value, 10);
        state.rasterCache = null;
        renderPens(); recompute();
      });
      fc.appendChild(row);
    }
  }

  function usedPens() {
    const s = new Set();
    if (state.doc) for (const it of visItems()) s.add(state.colorMap[G.rgbHex(it.rgb)] ?? 0);
    return s;
  }

  // ---------------- ラスター走査幅の計算 ----------------
  let rasterCanvas = null;
  function rasterRows(items, field) {
    // 対象範囲（加工エリアと図形範囲の和）
    const bb = G.docBBox(items);
    if (!bb) return null;
    const x0 = Math.min(0, bb.x0), y0 = Math.min(0, bb.y0);
    const W = Math.max(field.w, bb.x1) - x0, H = Math.max(field.h, bb.y1) - y0;
    let ppi = RPI;
    while (W * ppi * H * ppi > 12e6 && ppi > 20) ppi /= 1.25; // 大きすぎる場合は粗く
    const cw = Math.max(1, Math.ceil(W * ppi)), ch = Math.max(1, Math.ceil(H * ppi));
    if (!rasterCanvas) rasterCanvas = document.createElement('canvas');
    rasterCanvas.width = cw; rasterCanvas.height = ch;
    const ctx = rasterCanvas.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, cw, ch);
    ctx.setTransform(ppi, 0, 0, ppi, -x0 * ppi, -y0 * ppi);
    ctx.fillStyle = '#000'; ctx.strokeStyle = '#000'; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (const it of items) {
      if (it.img) { window.LIMG.draw(ctx, it, 'solid'); continue; } // 画像は白でない所
      const p = new Path2D();
      const subs = it.subpaths || [it.pts];
      for (const sp of subs) {
        if (!sp || !sp.length) continue;
        p.moveTo(sp[0][0], sp[0][1]);
        for (let k = 1; k < sp.length; k++) p.lineTo(sp[k][0], sp[k][1]);
        if (it.paint === 'fill') p.closePath();
      }
      if (it.paint === 'fill') ctx.fill(p, it.evenOdd ? 'evenodd' : 'nonzero');
      else { ctx.lineWidth = Math.max(it.width || 0, 1.2 / ppi); ctx.stroke(p); }
    }
    const data = new Uint32Array(ctx.getImageData(0, 0, cw, ch).data.buffer);
    const rows = new Float32Array(ch);
    for (let y = 0; y < ch; y++) {
      const off = y * cw;
      let a = -1, b = -1;
      for (let x = 0; x < cw; x++) if (data[off + x] >>> 24 > 127) { a = x; break; }
      if (a < 0) continue;
      for (let x = cw - 1; x >= a; x--) if (data[off + x] >>> 24 > 127) { b = x; break; }
      rows[y] = (b - a + 1) / ppi;
    }
    return { rows, rowsPerInch: ppi };
  }

  // ---------------- 見積もり ----------------
  let timer = null;
  function recompute() { clearTimeout(timer); timer = setTimeout(computeNow, 60); scheduleAutosave(); }

  /** 表示中の図形を色ごと・処理ごとに振り分け */
  /** 素材を設定している時、図形が素材の外か: 'out'（完全に外）| 'part'（はみ出し）| null（中 / 素材なし） */
  function stockSide(it) {
    const stk = stockIn();
    if (!stk) return null;
    const b = bboxOf(it);
    if (!b) return null;
    const e = 1e-4;
    if (b.x1 < -e || b.y1 < -e || b.x0 > stk.w + e || b.y0 > stk.h + e) return 'out';
    if (b.x0 < -e || b.y0 < -e || b.x1 > stk.w + e || b.y1 > stk.h + e) return 'part';
    return null;
  }
  function splitVisible() {
    const p = pens();
    const vec = Array.from({ length: 8 }, () => []);
    const ras = Array.from({ length: 8 }, () => []);
    let thickLines = 0, outside = 0, partial = 0;
    // 素材の外にある図形は見積もり・書き出しに含めない（はみ出しているものは含めて注意を出す）
    const items = visItems().filter(it => { const sd = stockSide(it); if (sd === 'out') { outside++; return false; } if (sd === 'part') partial++; return true; });
    for (const it of items) {
      const pen = state.colorMap[G.rgbHex(it.rgb)] ?? 0;
      const mode = p[pen].mode;
      if (mode === 'skip') continue;
      if (it.type === 'vector') {
        if (mode === 'rast') ras[pen].push({ subpaths: [it.pts], paint: 'stroke', width: 0 });
        else vec[pen].push(it);
      } else {
        if (mode === 'vect') continue;
        ras[pen].push(it);
        if (it.paint === 'stroke') thickLines++;
      }
    }
    return { vec, ras, thickLines, items, outside, partial };
  }

  function computeNow() {
    clearTimeout(timer); timer = null;
    const mp = machineParams();
    const p = pens();
    const doc = state.doc;
    const warnings = doc ? doc.warnings.slice() : [];
    if (!doc) { renderResult(null, warnings); drawPreview(null); return; }

    const { vec, ras, thickLines, items, outside, partial } = splitVisible();
    state.split = { vec, ras, items };
    if (outside) warnings.push(t('stock.outside', { n: outside }));
    if (partial) warnings.push(t('stock.partial', { n: partial }));
    if (thickLines && doc.kind === 'ai') warnings.push(t('warn.thick', { n: thickLines }));

    // 範囲外チェック
    const bb = G.docBBox(items);
    if (doc.items.length && !items.length && !outside) warnings.push(t('warn.noVisible'));
    if (bb && (bb.x1 > mp.fieldW + 1e-3 || bb.y1 > mp.fieldH + 1e-3 || bb.x0 < -1e-3 || bb.y0 < -1e-3)) {
      warnings.push(t('warn.outside', { m: mlabel(), w: mm(mp.fieldW).toFixed(0), h: mm(mp.fieldH).toFixed(0) }));
    }

    // ラスター: 同じ速度の色はまとめて 1 パス
    const lpi = E.IMAGE_DENSITY_LPI[state.job.imageDensity] || 500;
    const rasterByPen = Array(8).fill(null);
    const groups = new Map();
    for (let i = 0; i < 8; i++) if (ras[i].length) {
      const key = String(p[i].speed);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(i);
    }
    const cacheKey = JSON.stringify([...groups.values()]) + '|' + state.machine + '|' + JSON.stringify(state.layerOn) + '|' + state.editVer + '|' + state.stock.w + 'x' + state.stock.h;
    if (!state.rasterCache || state.rasterCache.key !== cacheKey) {
      const res = {};
      for (const [k, list] of groups) {
        const items = list.flatMap(i => ras[i]);
        res[k] = rasterRows(items, { w: mp.fieldW, h: mp.fieldH });
      }
      state.rasterCache = { key: cacheKey, res };
    }
    let rasterTotal = 0;
    for (const [k, list] of groups) {
      const rr = state.rasterCache.res[k];
      if (!rr) continue;
      const passes = Math.max(...list.map(i => p[i].passes || 1));
      const r = E.estimateRaster(rr.rows, rr.rowsPerInch, lpi, p[list[0]].speed, mp);
      // 時間は走査幅の比で各色に按分（同一パスで処理）
      const share = 1 / list.length;
      list.forEach(i => { rasterByPen[i] = { time: r.time * passes * share, lines: r.lines * passes, scanLen: r.scanLen * passes, shared: list.length > 1 }; });
      rasterTotal += r.time * passes;
    }

    // ベクター: 色順に処理
    const vgroups = [];
    const ord = penOrder();
    for (const i of ord) if (vec[i].length) vgroups.push({ pen: i, speedPct: p[i].speed, passes: p[i].passes || 1, paths: vec[i] });
    const vr = E.estimateVectors(vgroups, mp, { optimize: state.job.vopt, vperf: state.job.vperf });

    let cut = 0, move = vr.homeTime, over = 0;
    const rows = [];
    for (const i of ord) {
      const g = vr.groups.find(x => x.pen === i);
      const r = rasterByPen[i];
      if (!g && !r) continue;
      if (r) rows.push({ pen: i, kind: t('res.raster'), speed: mp.rasterVmax * p[i].speed / 100, amount: t('res.lines', { n: Math.round(r.lines).toLocaleString() }) + (r.shared ? t('res.shared') : ''), time: r.time });
      if (g) {
        rows.push({ pen: i, kind: t('res.vector'), speed: mp.vecVmax * p[i].speed / 100, amount: t('res.paths', { len: fmtLen(g.cutLen), n: g.paths.toLocaleString() }), time: g.cutTime + g.overhead, travel: g.travelTime });
        cut += g.cutTime + g.overhead; move += g.travelTime;
      }
    }
    over = mp.jobOverhead;
    const f = mp.factor || 1;
    const total = (rasterTotal + cut + move + over) * f;
    state.lastResult = { total, raster: rasterTotal * f, cut: cut * f, move: move * f, over: over * f, rows, factor: f, moves: vr.moves, raw: (rasterTotal + cut + move + over) };
    renderResult(state.lastResult, warnings);
    drawPreview(doc, vec, ras, vr.moves);
  }

  function renderResult(r, warnings) {
    const wl = $('warnings');
    wl.innerHTML = (warnings || []).map(w => `<li>${esc(w)}</li>`).join('');
    if (!r) {
      $('totalTime').textContent = '--:--'; $('miniTime').textContent = '';
      $('totalNote').textContent = state.file ? t('res.cannot') : t('res.needFile');
      $('summaryRows').innerHTML = ''; $('breakBar').innerHTML = ''; $('breakLegend').innerHTML = '';
      return;
    }
    $('totalTime').textContent = fmtTime(r.total); $('miniTime').textContent = fmtTime(r.total);
    $('totalNote').textContent = fmtTimeLong(r.total) + (r.factor !== 1 ? t('res.factorApplied', { f: r.factor.toFixed(3) }) : '');
    const parts = [[t('res.raster'), r.raster, 'var(--bar-raster)'], [t('res.cut'), r.cut, 'var(--bar-cut)'], [t('res.moveOther'), r.move + r.over, 'var(--bar-move)']];
    const tot = Math.max(1e-9, r.total);
    $('breakBar').innerHTML = parts.map(([, v, c]) => v > 0 ? `<div style="width:${(v / tot * 100).toFixed(2)}%;background:${c}"></div>` : '').join('');
    $('breakLegend').innerHTML = parts.map(([l, v, c]) => `<span><i style="background:${c}"></i>${l} ${fmtTime(v)}</span>`).join('');
    const f = r.factor;
    $('summaryRows').innerHTML = r.rows.map(x => {
      const pen = G.PENS[x.pen];
      return `<tr><td><span class="pname"><span class="sw" style="background:${G.rgbHex(pen.rgb)}"></span>${pen.name}</span></td>
        <td>${x.kind}</td><td>${(x.speed * 25.4).toFixed(1)} mm/s</td><td>${x.amount}</td><td>${fmtTime(x.time * f)}</td></tr>`;
    }).join('') +
      `<tr><td></td><td>${t('res.move')}</td><td></td><td>${t('res.moveDesc')}</td><td>${fmtTime(r.move)}</td></tr>` +
      (r.over ? `<tr><td></td><td>${t('res.other')}</td><td></td><td>${t('res.otherDesc')}</td><td>${fmtTime(r.over)}</td></tr>` : '') +
      `<tr class="sum"><td></td><td>${t('res.total')}</td><td></td><td></td><td>${fmtTime(r.total)}</td></tr>`;
  }

  // ---------------- プレビュー ----------------
  // 中央のキャンバスいっぱいに表示。定規（mm）・ホイールでズーム・ドラッグで移動・ダブルクリックで全体表示（CNC アプリと同じ操作）。
  // 座標は inch、原点は加工エリアの左上（UCP と同じく Y は下向き）。
  function canvasSize() {
    const a = $('canvasArea');
    return { w: Math.max(200, a.clientWidth), h: Math.max(160, a.clientHeight) };
  }
  function fitView(mode) {
    const { w, h } = canvasSize();
    const mp = machineParams();
    const sw = stockIn();
    let r = { x0: 0, y0: 0, x1: Math.max(mp.fieldW, sw ? sw.w : 0), y1: Math.max(mp.fieldH, sw ? sw.h : 0) };
    const bb = state.doc ? G.docBBox(visItems()) : null;
    if (mode === 'parts' && bb) r = { x0: bb.x0, y0: bb.y0, x1: bb.x1, y1: bb.y1 };
    else if (bb) r = { x0: Math.min(0, bb.x0), y0: Math.min(0, bb.y0), x1: Math.max(r.x1, bb.x1), y1: Math.max(r.y1, bb.y1) };
    const rw = Math.max(0.05, r.x1 - r.x0), rh = Math.max(0.05, r.y1 - r.y0);
    const pad = 24, aw = w - RULER, ah = h - RULER;
    const s = Math.max(1e-3, Math.min((aw - pad * 2) / rw, (ah - pad * 2) / rh));
    state.view = { s, ox: RULER + (aw - rw * s) / 2 - r.x0 * s, oy: RULER + (ah - rh * s) / 2 - r.y0 * s };
  }
  function niceStep(sPerMm) {
    const target = 70 / sPerMm;
    const p = Math.pow(10, Math.floor(Math.log10(target)));
    for (const m of [1, 2, 5, 10]) if (p * m >= target) return p * m;
    return p * 10;
  }
  const fmtRuler = (v) => { const r = Math.round(v * 1000) / 1000; return String(Math.abs(r) < 1e-9 ? 0 : r); };
  function drawRulers(ctx, W, H, col) {
    const { s, ox, oy } = state.view;
    const sm = s / 25.4; // px / mm
    ctx.fillStyle = col('--ruler');
    ctx.fillRect(0, 0, W, RULER); ctx.fillRect(0, 0, RULER, H);
    ctx.strokeStyle = col('--panel-line'); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, RULER + 0.5); ctx.lineTo(W, RULER + 0.5); ctx.moveTo(RULER + 0.5, 0); ctx.lineTo(RULER + 0.5, H); ctx.stroke();
    const step = niceStep(sm), minor = step / 5;
    ctx.fillStyle = col('--muted'); ctx.strokeStyle = col('--muted');
    ctx.font = '10px sans-serif'; ctx.textBaseline = 'top';
    ctx.beginPath();
    const x0 = (RULER - ox) / sm, x1 = (W - ox) / sm;
    for (let v = Math.floor(x0 / minor) * minor; v <= x1; v += minor) {
      const px = Math.round(ox + v * sm) + 0.5;
      if (px < RULER) continue;
      const major = Math.abs(v / step - Math.round(v / step)) < 1e-6;
      ctx.moveTo(px, RULER); ctx.lineTo(px, RULER - (major ? 9 : 4));
      if (major) ctx.fillText(fmtRuler(v), px + 2, 2);
    }
    const y0 = (RULER - oy) / sm, y1 = (H - oy) / sm;
    for (let v = Math.floor(y0 / minor) * minor; v <= y1; v += minor) {
      const py = Math.round(oy + v * sm) + 0.5;
      if (py < RULER) continue;
      const major = Math.abs(v / step - Math.round(v / step)) < 1e-6;
      ctx.moveTo(RULER, py); ctx.lineTo(RULER - (major ? 9 : 4), py);
      if (major) { ctx.save(); ctx.translate(2, py - 2); ctx.rotate(-Math.PI / 2); ctx.fillText(fmtRuler(v), 0, 0); ctx.restore(); }
    }
    ctx.globalAlpha = 0.7; ctx.stroke(); ctx.globalAlpha = 1;
    ctx.fillStyle = col('--panel'); ctx.fillRect(0, 0, RULER, RULER);
    ctx.fillStyle = col('--muted'); ctx.fillText('mm', 2, 6);
  }

  /** 見積もり結果からプレビューを描く（材料を覚えておき、パン・ズームでは redraw() だけ） */
  function drawPreview(doc, vec, ras, moves) {
    state.prev = { doc, vec, ras, moves };
    redraw();
  }
  function redraw() {
    const { doc, vec, ras, moves } = state.prev || {};
    const cv = $('preview');
    const mp = machineParams();
    const { w: cssW, h: cssH } = canvasSize();
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(cssW * dpr); cv.height = Math.round(cssH * dpr);
    if (!state.view) fitView('bed');
    const { s, ox, oy } = state.view;
    const fieldW = mp.fieldW, fieldH = mp.fieldH;
    const ctx = cv.getContext('2d');
    const cs = getComputedStyle(document.documentElement);
    const col = (n) => cs.getPropertyValue(n).trim();
    const darkScheme = /dark/.test(cs.colorScheme || cs.getPropertyValue('color-scheme') || '');
    (darkScheme ? DISPLAY_DARK : DISPLAY_LIGHT).forEach((c, i) => { DISPLAY[i] = c; });
    DISPLAY[0] = col('--pen-black') || DISPLAY[0];
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = col('--canvas-bg'); ctx.fillRect(0, 0, cssW, cssH);
    const T = (x, y) => [ox + x * s, oy + y * s];
    ctx.save();
    ctx.beginPath(); ctx.rect(RULER, RULER, cssW - RULER, cssH - RULER); ctx.clip();
    // 素材を設定している時（CNC アプリと同じ）: 機械の加工エリアは点線の枠、素材は色付きのシート＋50 mm グリッド
    // 設定していない時: 加工エリアを色付きのシート＋グリッドで表示
    const [bx, by] = T(0, 0);
    const stk = stockIn();
    const sheetW = stk ? stk.w : fieldW, sheetH = stk ? stk.h : fieldH;
    ctx.fillStyle = col('--sheet');
    ctx.fillRect(bx, by, sheetW * s, sheetH * s);
    ctx.strokeStyle = col('--sheet-line');
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 50 / 25.4; x < sheetW; x += 50 / 25.4) { const a = T(x, 0), b = T(x, sheetH); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
    for (let y = 50 / 25.4; y < sheetH; y += 50 / 25.4) { const a = T(0, y), b = T(sheetW, y); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
    ctx.stroke();
    if (stk) {
      ctx.strokeStyle = col('--muted'); ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(bx) + 0.5, Math.round(by) + 0.5, sheetW * s, sheetH * s);
      ctx.save();
      ctx.setLineDash([5, 4]); ctx.globalAlpha = 0.7;
      ctx.strokeRect(Math.round(bx) + 0.5, Math.round(by) + 0.5, fieldW * s, fieldH * s);
      ctx.restore();
    } else {
      ctx.strokeStyle = col('--bed-line'); ctx.strokeRect(bx, by, fieldW * s, fieldH * s);
    }
    // 原点（左上）
    ctx.fillStyle = '#e03030'; ctx.beginPath(); ctx.arc(bx, by, 3, 0, Math.PI * 2); ctx.fill();
    const bb = doc ? G.docBBox(visItems()) : null;
    $('bboxInfo').textContent = bb ? t('prev.bbox', { w: mm(bb.w).toFixed(1), h: mm(bb.h).toFixed(1), fw: mm(fieldW).toFixed(0), fh: mm(fieldH).toFixed(0) }) : t('prev.field', { fw: mm(fieldW).toFixed(0), fh: mm(fieldH).toFixed(0) });
    const legend = [];
    if (doc && vec) {
      const pathOf = (subs, close) => {
        const p = new Path2D();
        for (const sp of subs) {
          if (!sp || sp.length < 2) continue;
          let q = T(sp[0][0], sp[0][1]); p.moveTo(q[0], q[1]);
          for (let k = 1; k < sp.length; k++) { q = T(sp[k][0], sp[k][1]); p.lineTo(q[0], q[1]); }
          if (close) p.closePath();
        }
        return p;
      };
      // スキップされた要素（薄く）
      const p = pens();
      ctx.setLineDash([3, 3]); ctx.strokeStyle = '#999'; ctx.lineWidth = 0.6;
      for (const it of visItems()) {
        const pen = state.colorMap[G.rgbHex(it.rgb)] ?? 0;
        const md = p[pen].mode;
        if (md === 'skip' || (md === 'vect' && it.type === 'raster') || stockSide(it) === 'out') ctx.stroke(pathOf(it.subpaths || [it.pts], false));
      }
      ctx.setLineDash([]);
      // ラスター
      for (let i = 0; i < 8; i++) {
        if (!ras[i].length) continue;
        ctx.fillStyle = DISPLAY[i]; ctx.strokeStyle = DISPLAY[i];
        ctx.globalAlpha = 0.35;
        for (const it of ras[i]) {
          if (it.img) {
            // 画像はグレースケールで（彫る濃さの目安）、枠は色で
            ctx.save(); ctx.globalAlpha = 1;
            ctx.transform(s, 0, 0, s, ox, oy);
            window.LIMG.draw(ctx, it, 'gray');
            ctx.restore();
            ctx.save(); ctx.globalAlpha = 0.8; ctx.lineWidth = 1; ctx.stroke(pathOf(it.subpaths, true)); ctx.restore();
            continue;
          }
          const path = pathOf(it.subpaths, it.paint === 'fill');
          if (it.paint === 'fill') ctx.fill(path, it.evenOdd ? 'evenodd' : 'nonzero');
          else { ctx.lineWidth = Math.max(1, (it.width || 0) * s); ctx.stroke(path); }
        }
        ctx.globalAlpha = 1;
      }
      // 移動
      if (state.job.showMoves && moves) {
        ctx.strokeStyle = col('--muted'); ctx.lineWidth = 0.7; ctx.setLineDash([2, 3]);
        ctx.beginPath();
        for (const m of moves) { const a = T(m[0], m[1]), b = T(m[2], m[3]); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
        ctx.stroke(); ctx.setLineDash([]);
      }
      // ベクター
      for (let i = 0; i < 8; i++) {
        if (!vec[i].length) continue;
        ctx.strokeStyle = DISPLAY[i]; ctx.lineWidth = 1.1;
        ctx.stroke(pathOf(vec[i].map(v => v.pts), false));
      }
      for (const i of penOrder()) {
        const kinds = [ras[i].length ? t('res.raster') : '', vec[i].length ? t('res.vector') : ''].filter(Boolean);
        if (kinds.length) legend.push(`<span><i style="background:${DISPLAY[i]}"></i>${G.PENS[i].name} ${kinds.join('+')}</span>`);
      }
      drawSelection(ctx, pathOf);
      if (state.sel.size) legend.push(`<span><i style="background:${PINK}"></i>${esc(t('prev.lgSel'))}</span>`);
    }
    drawGumball(ctx, T);
    if (state.box) {
      const b = state.box, crossing = b.x1 < b.x0;
      const x = Math.min(b.x0, b.x1), y = Math.min(b.y0, b.y1), w = Math.abs(b.x1 - b.x0), h = Math.abs(b.y1 - b.y0);
      const c2 = crossing ? '#1f9d55' : '#2563eb';
      ctx.fillStyle = c2; ctx.globalAlpha = 0.08; ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1;
      ctx.strokeStyle = c2; ctx.lineWidth = 1; ctx.setLineDash(crossing ? [5, 3] : []); ctx.strokeRect(x + 0.5, y + 0.5, w, h); ctx.setLineDash([]);
    }
    ctx.restore();
    drawRulers(ctx, cssW, cssH, col);
    $('prevLegend').innerHTML = legend.join('');
  }


  // ================= シェイプの選択・移動・回転（CNC 加工データ作成アプリと同じ操作） =================
  const PINK = '#ff2d95';  // 選択したシェイプ
  const GB = { len: 70, head: 10, box: 7, rot: 46 };
  const ROT_COLOR = '#2563eb';
  const itemById = (id) => (state.doc && state.doc.byId && state.doc.byId.get(id)) || null;
  const isVisibleId = (id) => { const it = itemById(id); return !!it && state.layerOn[it.layer] !== false && !state.edit.del[id]; };
  /** 図形の輪郭（折れ線の配列）と閉じているか */
  function outlines(it) {
    if (it.type === 'vector') return [{ pts: it.pts, closed: !!it.closed }];
    return (it.subpaths || []).map(sp => ({ pts: sp, closed: it.paint === 'fill' || !!sp.closed }));
  }
  const isClosedShape = (it) => (it.type === 'vector' ? !!it.closed : it.paint === 'fill');
  function bboxOf(it) {
    if (it._bb && it._bbSrc === (it.pts || it.subpaths)) return it._bb;
    const b = G.docBBox([it]);
    it._bb = b; it._bbSrc = it.pts || it.subpaths;
    return b;
  }
  /** 点が閉じた形の中か（偶奇規則、穴も考慮） */
  function insideShape(it, X, Y) {
    let inside = false;
    for (const o of outlines(it)) {
      const l = o.pts, n = l.length;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const a = l[i], b = l[j];
        if ((a[1] > Y) !== (b[1] > Y) && X < (b[0] - a[0]) * (Y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
      }
    }
    return inside;
  }

  function resetEdit() {
    state.edit = { xf: {}, del: {} }; state.sel = new Set(); state.undo = [];
    state.hover = null; state.gbHot = null; state.editVer++; xfCache.clear();
    hideGumInput();
  }
  /** グループの図形は、グループ全体（表示中のもの）に広げる */
  function withGroups(ids) {
    const out = new Set();
    for (const id of ids) {
      const it = itemById(id);
      const g = it && it.grp && state.doc.groups && state.doc.groups.get(it.grp);
      if (g) g.forEach(x => { if (isVisibleId(x)) out.add(x); }); else out.add(id);
    }
    return [...out];
  }
  function pruneSel() { for (const id of [...state.sel]) if (!isVisibleId(id)) state.sel.delete(id); }

  // ---- 元に戻す ----
  function pushUndo() { state.undo.push(JSON.stringify({ e: state.edit, n: state.imports.length })); if (state.undo.length > 100) state.undo.shift(); }
  function undo() {
    const s = state.undo.pop();
    if (!s) return;
    const d = JSON.parse(s);
    state.edit = d.e;
    if (state.imports.length > d.n) { state.imports.length = d.n; composeDoc(); renderFileInfo(); renderLayers(); }
    pruneSel(); editChanged();
  }
  /** 編集後: 見積もり・表示を更新 */
  function editChanged() {
    state.editVer++; state.rasterCache = null;
    hideGumInput(); renderShapeInfo(); renderPens(); recompute(); redraw();
  }
  function renderShapeInfo() {
    const E = state.edit;
    const moved = Object.values(E.xf).filter(m => !isIdent(m)).length;
    const deleted = Object.keys(E.del).length;
    const parts = [];
    if (state.sel.size) {
      const gs = new Set([...state.sel].map(id => { const it = itemById(id); return it && it.grp; }).filter(Boolean));
      parts.push(gs.size ? t('shape.selectedG', { n: state.sel.size, g: gs.size }) : t('shape.selected', { n: state.sel.size }));
    }
    if (moved) parts.push(t('place.moved', { n: moved }));
    if (deleted) parts.push(t('shape.deleted', { n: deleted }));
    $('shapeInfo').textContent = parts.join(' ・ ');
    renderImages();
  }

  // ---------------- 画像（JPG / PNG）の大きさ ----------------
  // 幅か高さ（mm）を入れると、縦横比を保って左上を基準に拡大・縮小する（移動・回転と同じく Ctrl+Z で戻せる）
  function renderImages() {
    const sec = $('imgSec');
    if (!sec) return;
    const list = state.doc ? state.doc.items.filter(it => it.img && isVisibleId(it.id)) : [];
    sec.hidden = !list.length;
    if (!list.length) { $('imgList').innerHTML = ''; return; }
    const act = document.activeElement;
    if (act && act.closest && act.closest('#imgList')) return; // 入力中は描き直さない
    $('imgList').innerHTML = list.map(it => {
      const sz = window.LIMG.size(xfItem(it));
      const dpi = sz.w > 0 ? Math.round(it.img.pw / sz.w) : 0;
      const sel = state.sel.has(it.id) ? ' sel' : '';
      return `<div class="img-row${sel}" data-img="${esc(it.id)}">
        <div class="img-name" title="${esc(it.img.name)}">${esc(it.img.name || t('img.unnamed'))}</div>
        <div class="img-size">
          <label class="mini"><span>W</span><input type="number" min="1" step="0.1" data-k="w" value="${mm(sz.w).toFixed(1)}" aria-label="${esc(t('img.w'))}"></label>
          <span class="muted">×</span>
          <label class="mini"><span>H</span><input type="number" min="1" step="0.1" data-k="h" value="${mm(sz.h).toFixed(1)}" aria-label="${esc(t('img.h'))}"></label>
          <span class="muted">mm</span>
        </div>
        <div class="muted small-note">${esc(t('img.px', { w: it.img.pw, h: it.img.ph, dpi }))}</div>
      </div>`;
    }).join('');
  }
  function resizeImage(id, key, valMm) {
    const it = itemById(id);
    if (!it || !it.img || !(valMm > 0)) { renderImages(); return; }
    const cur = xfItem(it);
    const sz = window.LIMG.size(cur);
    const now = key === 'h' ? sz.h : sz.w;
    const k = mmToIn(valMm) / now;
    if (!isFinite(k) || k <= 0 || Math.abs(k - 1) < 1e-9) { renderImages(); return; }
    const c0 = cur.subpaths[0][0];
    const S = [k, 0, 0, k, c0[0] - k * c0[0], c0[1] - k * c0[1]];
    pushUndo();
    state.edit.xf[id] = G.matMul(state.edit.xf[id] || IDENT, S);
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    editChanged();
  }
  function selectionChanged() { hideGumInput(); renderShapeInfo(); redraw(); }

  /** 移動・回転するもの: 選択したシェイプだけ（重なっている・交差している・中にあるシェイプは動かさない） */
  function moveSet() {
    const ids = [...state.sel].filter(isVisibleId);
    return { ids, startXf: ids.map(id => (state.edit.xf[id] || IDENT).slice()) };
  }
  function applyMove(ms, dx, dy) {
    ms.ids.forEach((id, i) => { const m = ms.startXf[i].slice(); m[4] += dx; m[5] += dy; state.edit.xf[id] = m; });
  }
  /** 点 (px, py) を中心に deg 度回す（画面で反時計回りが正。座標は Y 下向き） */
  function applyRotate(ms, deg, px, py) {
    const r = deg * Math.PI / 180;
    let c = Math.cos(r), s = Math.sin(r);
    if (Math.abs(deg % 90) < 1e-9) { c = Math.round(c); s = Math.round(s); }
    const R = [c, -s, s, c, px - c * px - s * py, py + s * px - c * py];
    ms.ids.forEach((id, i) => { state.edit.xf[id] = G.matMul(ms.startXf[i], R); });
  }
  /** 回転角のスナップ: 90° の倍数の近く（±8°）は吸い付く。Shift で 90° ごと。それ以外は 1° 単位 */
  function snapAngle(deg, strict) {
    const n = Math.round(deg / 90) * 90;
    if (strict || Math.abs(deg - n) <= 8) return n;
    return Math.round(deg);
  }
  const roundTo = (v, st) => Math.round(v / st) * st;
  const mmToIn = (v) => v / 25.4;
  function moveSelection(dxIn, dyIn) {
    if (!state.sel.size || (!dxIn && !dyIn)) return;
    pushUndo(); applyMove(moveSet(), dxIn, dyIn); editChanged();
  }
  function rotateSelection(deg) {
    const g = gumballGeom();
    if (!state.sel.size || !deg || !g) return;
    pushUndo(); applyRotate(moveSet(), deg, g.cx, g.cy); editChanged();
  }
  function deleteSelection() {
    if (!state.sel.size) return;
    pushUndo();
    for (const id of state.sel) state.edit.del[id] = true;
    state.sel.clear();
    editChanged();
  }
  function selectAll() {
    if (!state.doc) return;
    state.sel = new Set(state.doc.items.filter(it => isVisibleId(it.id)).map(it => it.id));
    selectionChanged();
  }

  // ---- 表示 ----
  function drawSelection(ctx, pathOf) {
    const selP = new Path2D(), hovP = new Path2D();
    const add = (path, id) => { const it = itemById(id); if (!it) return; for (const o of outlines(xfItem(it))) path.addPath(pathOf([o.pts], o.closed)); };
    for (const id of state.sel) add(selP, id);
    if (state.hover != null && !state.sel.has(state.hover)) withGroups([state.hover]).forEach(id => add(hovP, id));
    ctx.lineJoin = 'round';
    ctx.strokeStyle = PINK; ctx.globalAlpha = 0.25; ctx.lineWidth = 7; ctx.stroke(selP);
    ctx.globalAlpha = 1; ctx.lineWidth = 2.2; ctx.stroke(selP);
    ctx.globalAlpha = 0.85; ctx.lineWidth = 1.6; ctx.setLineDash([5, 4]); ctx.stroke(hovP); ctx.setLineDash([]); ctx.globalAlpha = 1;
    ctx.lineJoin = 'miter';
  }
  /** 選択したものの範囲の中心（inch）と画面座標 */
  function gumballGeom() {
    if (!state.sel.size || !state.view || !state.doc) return null;
    const bb = G.docBBox([...state.sel].map(id => itemById(id)).filter(Boolean).map(xfItem));
    if (!bb) return null;
    const cx = (bb.x0 + bb.x1) / 2, cy = (bb.y0 + bb.y1) / 2;
    const { s, ox, oy } = state.view;
    return { cx, cy, sx: ox + cx * s, sy: oy + cy * s, bb };
  }
  function drawGumball(ctx, T) {
    const g = gumballGeom();
    state.gumball = g;
    if (!g) return;
    const { sx, sy } = g;
    const arrow = (dx, dy, color, hot) => {
      ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = hot ? 3.5 : 2.2;
      ctx.beginPath(); ctx.moveTo(sx + dx * 10, sy + dy * 10); ctx.lineTo(sx + dx * (GB.len - GB.head), sy + dy * (GB.len - GB.head)); ctx.stroke();
      const tx = sx + dx * GB.len, ty = sy + dy * GB.len, bx = sx + dx * (GB.len - GB.head - 2), by = sy + dy * (GB.len - GB.head - 2);
      const w = hot ? 7 : 5.5;
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(bx - dy * w, by + dx * w); ctx.lineTo(bx + dy * w, by - dx * w); ctx.closePath(); ctx.fill();
    };
    const hot = state.gbHot;
    arrow(1, 0, '#e02424', hot === 'x');
    arrow(0, 1, '#14a03c', hot === 'y'); // Y は下向き（UCP と同じく原点が左上）
    {
      const R = GB.rot, k = Math.SQRT1_2;
      ctx.strokeStyle = ROT_COLOR; ctx.fillStyle = ROT_COLOR; ctx.lineWidth = hot === 'r' ? 3.5 : 2;
      ctx.beginPath(); ctx.arc(sx, sy, R, 0.12, Math.PI / 2 - 0.12); ctx.stroke();
      ctx.beginPath(); ctx.arc(sx + R * k, sy + R * k, hot === 'r' ? 6.5 : 5, 0, Math.PI * 2); ctx.fill();
      const rs = state.gbRot;
      if (rs) {
        const p = T(rs.px, rs.py), a0 = -rs.a0, a1 = -(rs.a0 + rs.deg * Math.PI / 180);
        ctx.globalAlpha = 0.18; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.arc(p[0], p[1], R + 14, a0, a1, rs.deg > 0); ctx.closePath(); ctx.fill(); ctx.globalAlpha = 1;
        ctx.lineWidth = 1.2; ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0] + Math.cos(a0) * (R + 22), p[1] + Math.sin(a0) * (R + 22));
        ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0] + Math.cos(a1) * (R + 22), p[1] + Math.sin(a1) * (R + 22)); ctx.stroke(); ctx.setLineDash([]);
        ctx.font = 'bold 13px sans-serif'; ctx.textBaseline = 'bottom';
        const label = `${rs.deg > 0 ? '+' : ''}${rs.deg}°`;
        const lw = ctx.measureText(label).width;
        ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fillRect(p[0] + R + 10, p[1] - R - 26, lw + 8, 18);
        ctx.fillStyle = ROT_COLOR; ctx.fillText(label, p[0] + R + 14, p[1] - R - 9);
      }
    }
    ctx.fillStyle = hot === 'c' ? PINK : '#ffffff'; ctx.strokeStyle = PINK; ctx.lineWidth = 2;
    ctx.fillRect(sx - GB.box, sy - GB.box, GB.box * 2, GB.box * 2); ctx.strokeRect(sx - GB.box, sy - GB.box, GB.box * 2, GB.box * 2);
    ctx.font = 'bold 11px sans-serif'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#e02424'; ctx.fillText('X', sx + GB.len + 4, sy);
    ctx.fillStyle = '#14a03c'; ctx.fillText('Y', sx - 4, sy + GB.len + 9);
  }
  /** ガムボールのどこを指しているか: 'x' | 'y' | 'c'（中央）| 'r'（回転）| null */
  function gumballHit(mx, my) {
    const g = state.gumball;
    if (!g) return null;
    const { sx, sy } = g;
    if (Math.abs(mx - sx) <= GB.box + 3 && Math.abs(my - sy) <= GB.box + 3) return 'c';
    if (mx >= sx + 8 && mx <= sx + GB.len + 12 && Math.abs(my - sy) <= 8) return 'x';
    if (my >= sy + 8 && my <= sy + GB.len + 18 && Math.abs(mx - sx) <= 8) return 'y';
    const d = Math.hypot(mx - sx, my - sy), ang = Math.atan2(my - sy, mx - sx) * 180 / Math.PI;
    if (Math.abs(d - GB.rot) <= 8 && ang >= 4 && ang <= 86) return 'r';
    return null;
  }
  function showGumInput(axis) {
    const g = state.gumball;
    if (!g) return;
    const f = $('gbInput');
    f.dataset.axis = axis;
    const rot = axis === 'r';
    $('gbAxis').textContent = rot ? '⟲' : axis.toUpperCase();
    $('gbAxis').style.color = rot ? ROT_COLOR : axis === 'x' ? '#e02424' : '#14a03c';
    $('gbVerb').textContent = t(rot ? 'gb.rotate' : 'gb.move');
    $('gbUnit').textContent = rot ? '°' : 'mm';
    $('gbValue').title = rot ? t('gb.rotTip') : axis === 'y' ? t('gb.yTip') : '';
    $('gbValue').value = '';
    $('gbValue').placeholder = '0';
    f.hidden = false;
    const area = $('canvasArea').getBoundingClientRect();
    const w = f.offsetWidth, h = f.offsetHeight;
    let left = axis === 'x' ? g.sx + GB.len + 20 : rot ? g.sx + GB.rot + 12 : g.sx + 14;
    let top = axis === 'x' ? g.sy - h / 2 : rot ? g.sy + GB.rot - h / 2 : g.sy + GB.len + 6;
    left = Math.max(RULER + 4, Math.min(area.width - w - 4, left));
    top = Math.max(RULER + 4, Math.min(area.height - h - 4, top));
    f.style.left = left + 'px'; f.style.top = top + 'px';
    $('gbValue').focus();
  }
  function hideGumInput() { const f = $('gbInput'); if (f) f.hidden = true; }

  /** 領域選択: 左→右にドラッグ = 枠に全部入るもの（窓選択）、右→左 = 枠にかかるもの（交差選択） */
  function boxSelect(sx0, sy0, sx1, sy1, add, remove) {
    const v = state.view;
    const ax = (sx0 - v.ox) / v.s, ay = (sy0 - v.oy) / v.s, bx = (sx1 - v.ox) / v.s, by = (sy1 - v.oy) / v.s;
    const r = { x0: Math.min(ax, bx), x1: Math.max(ax, bx), y0: Math.min(ay, by), y1: Math.max(ay, by) };
    const crossing = sx1 < sx0;
    const inR = (p) => p[0] >= r.x0 && p[0] <= r.x1 && p[1] >= r.y0 && p[1] <= r.y1;
    const segHit = (a, b) => {
      let t0 = 0, t1 = 1;
      const dx = b[0] - a[0], dy = b[1] - a[1];
      for (const [p, q] of [[-dx, a[0] - r.x0], [dx, r.x1 - a[0]], [-dy, a[1] - r.y0], [dy, r.y1 - a[1]]]) {
        if (p === 0) { if (q < 0) return false; continue; }
        const u = q / p;
        if (p < 0) { if (u > t1) return false; if (u > t0) t0 = u; } else { if (u < t0) return false; if (u < t1) t1 = u; }
      }
      return true;
    };
    const hits = [];
    for (const it0 of state.doc.items) {
      if (!isVisibleId(it0.id)) continue;
      const it = xfItem(it0), ols = outlines(it);
      let ok;
      if (!crossing) ok = ols.every(o => o.pts.every(inR));
      else {
        ok = ols.some(o => o.pts.some(inR));
        for (const o of ols) {
          const n = o.pts.length;
          for (let i = 0; !ok && i < (o.closed ? n : n - 1); i++) ok = segHit(o.pts[i], o.pts[(i + 1) % n]);
          if (ok) break;
        }
      }
      if (ok) hits.push(it0.id);
    }
    const ids = withGroups(hits);
    if (remove) ids.forEach(id => state.sel.delete(id));
    else { if (!add) state.sel.clear(); ids.forEach(id => state.sel.add(id)); }
    selectionChanged();
  }

  /** 画面座標の位置にあるシェイプの id（線の近く → いちばん内側の閉じた形の中） */
  function shapeAt(mx, my) {
    const v = state.view;
    if (!v || !state.doc) return null;
    const X = (mx - v.ox) / v.s, Y = (my - v.oy) / v.s, tol = 6 / v.s;
    const vis = state.doc.items.filter(it => isVisibleId(it.id)).map(xfItem);
    let best = null, bd = tol;
    for (const it of vis) {
      const b = bboxOf(it);
      if (!b || X < b.x0 - tol || X > b.x1 + tol || Y < b.y0 - tol || Y > b.y1 + tol) continue;
      for (const o of outlines(it)) {
        const l = o.pts, n = l.length;
        for (let i = 0; i < (o.closed ? n : n - 1); i++) {
          const a = l[i], c = l[(i + 1) % n];
          const dx = c[0] - a[0], dy = c[1] - a[1], l2 = dx * dx + dy * dy;
          let u = l2 ? ((X - a[0]) * dx + (Y - a[1]) * dy) / l2 : 0; u = Math.max(0, Math.min(1, u));
          const d = Math.hypot(X - a[0] - u * dx, Y - a[1] - u * dy);
          if (d < bd) { bd = d; best = it.id; }
        }
      }
    }
    if (best != null) return best;
    let ba = Infinity;
    for (const it of vis) {
      if (!isClosedShape(it)) continue;
      const b = bboxOf(it);
      if (!b || X < b.x0 || X > b.x1 || Y < b.y0 || Y > b.y1) continue;
      if (insideShape(it, X, Y)) { const a = b.w * b.h; if (a < ba) { ba = a; best = it.id; } }
    }
    return best;
  }
  /** ドラッグ中の軽い描き直し（見積もりは離した時に） */
  let liveRaf = 0;
  function liveDraw() {
    if (liveRaf) return;
    liveRaf = requestAnimationFrame(() => { liveRaf = 0; const sp = splitVisible(); drawPreview(state.doc, sp.vec, sp.ras, null); });
  }
  function restoreStatus() { setStatus(state.file ? t('status.loaded', { name: state.file.name }) : t('status.ready')); }

  // ---- 表示の履歴（Home: 前の表示 / End: 次の表示） ----
  const copyView = (v) => v && { s: v.s, ox: v.ox, oy: v.oy };
  function pushView() {
    hideGumInput();
    if (!state.view) return;
    state.viewBack.push(copyView(state.view));
    if (state.viewBack.length > 60) state.viewBack.shift();
    state.viewFwd = [];
  }
  function stepView(back) {
    const from = back ? state.viewBack : state.viewFwd, to = back ? state.viewFwd : state.viewBack;
    if (!from.length || !state.view) return;
    to.push(copyView(state.view));
    state.view = from.pop();
    redraw();
  }
  /** 点 (mx, my)[px] を中心に f 倍 */
  function zoomAt(mx, my, f) {
    const v = state.view;
    const X = (mx - v.ox) / v.s, Y = (my - v.oy) / v.s;
    v.s = Math.max(0.5, Math.min(40000, v.s * f));
    v.ox = mx - X * v.s; v.oy = my - Y * v.s;
  }
  function viewCenter() { const { w, h } = canvasSize(); return [RULER + (w - RULER) / 2, RULER + (h - RULER) / 2]; }
  function zoomExtents() { pushView(); fitView(state.doc && G.docBBox(visItems()) ? 'parts' : 'bed'); redraw(); }
  function setZoomWin(on) {
    state.zoomWin = on;
    $('zoomWinBtn').classList.toggle('on', on);
    $('preview').classList.toggle('zoomwin', on);
    if (on) setStatus(t('nav.zoomWinGo'));
  }

  function bindPreview() {
    const cv = $('preview');
    const area = $('canvasArea');
    const local = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    let lastWheel = 0;
    // ホイール: カーソル位置を中心にズーム（Ctrl + ホイールはビューの中心）
    cv.addEventListener('wheel', (e) => {
      if (!state.view) return;
      e.preventDefault();
      const now = Date.now();
      if (now - lastWheel > 400) pushView();
      lastWheel = now;
      const [mx, my] = e.ctrlKey ? viewCenter() : local(e);
      zoomAt(mx, my, Math.exp(-e.deltaY * 0.0015));
      redraw();
    }, { passive: false });
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    let drag = null;
    const gumCursor = (h) => h === 'x' ? 'ew-resize' : h === 'y' ? 'ns-resize' : h === 'r' ? 'grab' : 'move';
    // 右ドラッグ: 移動 ／ Ctrl + 右ドラッグ: ズーム（上でズームイン）／ ウィンドウズーム中の左ドラッグ: 範囲にズーム
    // 左クリック: シェイプを選択（Shift で追加、Ctrl で外す）／ 左ドラッグ: 範囲選択 ／ ガムボール: 移動・回転
    cv.addEventListener('pointerdown', (e) => {
      // プレビューをクリックしたら入力欄からフォーカスを外す（Delete・矢印キーなどがシェイプに効くように）
      if (document.activeElement !== cv) cv.focus({ preventScroll: true });
      if (!state.view) return;
      state.navActive = true;
      const [mx, my] = local(e);
      hideGumInput();
      if (e.button === 2) {
        drag = { mode: e.ctrlKey ? 'zoom' : 'pan', x: e.clientX, y: e.clientY, mx, my, ox: state.view.ox, oy: state.view.oy, s: state.view.s, pushed: false };
      } else if (e.button === 0 && state.zoomWin) {
        drag = { mode: 'win', mx, my, cx: mx, cy: my };
      } else if (e.button === 0 && state.doc) {
        const gh = gumballHit(mx, my);
        drag = { mode: gh ? 'gum' : 'box', axis: gh, x: e.clientX, y: e.clientY, mx, my, moved: false, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey };
        if (gh) cv.style.cursor = gumCursor(gh);
      } else return;
      e.preventDefault();
      try { cv.setPointerCapture(e.pointerId); } catch (err) { /* 無視 */ }
    });
    cv.addEventListener('pointermove', (e) => {
      const [mx, my] = local(e);
      if (state.view) {
        const X = mm((mx - state.view.ox) / state.view.s), Y = mm((my - state.view.oy) / state.view.s);
        $('cursorPos').textContent = `X: ${X.toFixed(1)}  Y: ${Y.toFixed(1)} mm`;
      }
      if (!drag) {
        // マウスの下のシェイプとガムボールを強調
        if (!state.doc || state.zoomWin) return;
        const hot = gumballHit(mx, my);
        const hv = hot ? null : shapeAt(mx, my);
        cv.style.cursor = hot ? gumCursor(hot) : '';
        if (hv !== state.hover || hot !== state.gbHot) { state.hover = hv; state.gbHot = hot; redraw(); }
        return;
      }
      if (drag.mode === 'box' || drag.mode === 'gum') {
        if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 3) {
          drag.moved = true;
          if (drag.mode === 'gum') {
            pushUndo(); drag.ms = moveSet();
            if (drag.axis === 'r') {
              const g = state.gumball;
              drag.px = g.cx; drag.py = g.cy;
              drag.a0 = Math.atan2(g.sy - drag.my, drag.mx - g.sx);
              cv.style.cursor = 'grabbing';
            }
          }
        }
        if (!drag.moved) return;
        if (drag.mode === 'box') { state.box = { x0: drag.mx, y0: drag.my, x1: mx, y1: my }; redraw(); return; }
        if (drag.axis === 'r') {
          // 回転: 中心から見たマウスの向きの変化（画面で反時計回りが正）
          const v = state.view, cx = v.ox + drag.px * v.s, cy = v.oy + drag.py * v.s;
          let a = (Math.atan2(cy - my, mx - cx) - drag.a0) * 180 / Math.PI;
          while (a > 180) a -= 360;
          while (a <= -180) a += 360;
          const deg = snapAngle(a, e.shiftKey);
          applyRotate(drag.ms, deg, drag.px, drag.py);
          state.gbRot = { deg, a0: drag.a0, px: drag.px, py: drag.py };
          setStatus(t('gb.rotStatus', { deg }));
        } else {
          // 移動: 0.1 mm 単位。矢印をつかんだ時はその方向だけ
          const ddx = (e.clientX - drag.x) / state.view.s, ddy = (e.clientY - drag.y) / state.view.s;
          const dx = drag.axis === 'y' ? 0 : mmToIn(roundTo(mm(ddx), 0.1)), dy = drag.axis === 'x' ? 0 : mmToIn(roundTo(mm(ddy), 0.1));
          applyMove(drag.ms, dx, dy);
          setStatus(t('gb.status', { dx: mm(dx).toFixed(1), dy: mm(dy).toFixed(1) }));
        }
        state.editVer++;
        liveDraw();
        return;
      }
      if (drag.mode === 'win') {
        drag.cx = mx; drag.cy = my;
        redraw();
        const ctx = cv.getContext('2d'); const dpr = window.devicePixelRatio || 1;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(); ctx.setLineDash([5, 4]); ctx.lineWidth = 1;
        ctx.strokeRect(Math.min(drag.mx, mx) + 0.5, Math.min(drag.my, my) + 0.5, Math.abs(mx - drag.mx), Math.abs(my - drag.my));
        ctx.setLineDash([]);
        return;
      }
      if (!drag.pushed && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 2) {
        drag.pushed = true; pushView();
        cv.classList.add(drag.mode === 'zoom' ? 'zooming' : 'panning');
      }
      if (!drag.pushed) return;
      if (drag.mode === 'pan') {
        state.view.ox = drag.ox + (e.clientX - drag.x);
        state.view.oy = drag.oy + (e.clientY - drag.y);
      } else {
        // 起点を中心に、上へドラッグでズームイン
        const f = Math.exp(-(e.clientY - drag.y) * 0.01);
        const X = (drag.mx - drag.ox) / drag.s, Y = (drag.my - drag.oy) / drag.s;
        const s = Math.max(0.5, Math.min(40000, drag.s * f));
        state.view = { s, ox: drag.mx - X * s, oy: drag.my - Y * s };
      }
      redraw();
    });
    const end = (e) => {
      if (drag && (drag.mode === 'box' || drag.mode === 'gum')) {
        const d = drag; drag = null;
        cv.style.cursor = ''; state.box = null; state.gbRot = null;
        const [mx, my] = e && e.clientX != null ? local(e) : [d.mx, d.my];
        if (d.moved) {
          if (d.mode === 'gum') { restoreStatus(); editChanged(); }
          else boxSelect(d.mx, d.my, mx, my, d.shift, d.ctrl);
          return;
        }
        if (!e || e.type === 'pointercancel') { redraw(); return; }
        if (d.mode === 'gum') { if (d.axis !== 'c') showGumInput(d.axis); return; }
        // クリックで選択（Shift で追加、Ctrl で外す）
        const id = shapeAt(mx, my);
        if (id != null) {
          const ids = withGroups([id]); // グループはまとめて選ぶ
          if (d.ctrl) ids.forEach(x => state.sel.delete(x));
          else if (d.shift) ids.forEach(x => state.sel.add(x));
          else { state.sel.clear(); ids.forEach(x => state.sel.add(x)); }
        } else if (!d.shift && !d.ctrl) state.sel.clear();
        selectionChanged();
        return;
      }
      if (drag && drag.mode === 'win') {
        const w = Math.abs(drag.cx - drag.mx), h = Math.abs(drag.cy - drag.my);
        pushView();
        if (w > 4 && h > 4) {
          const v = state.view;
          const x0 = (Math.min(drag.mx, drag.cx) - v.ox) / v.s, y0 = (Math.min(drag.my, drag.cy) - v.oy) / v.s;
          const { w: cw, h: ch } = canvasSize();
          const aw = cw - RULER, ah = ch - RULER;
          const s = Math.max(0.5, Math.min(40000, Math.min(aw / (w / v.s), ah / (h / v.s))));
          state.view = { s, ox: RULER + (aw - (w / v.s) * s) / 2 - x0 * s, oy: RULER + (ah - (h / v.s) * s) / 2 - y0 * s };
        } else zoomAt(drag.mx, drag.my, 2); // クリックだけなら 2 倍
        setZoomWin(false);
        setStatus(state.file ? t('status.loaded', { name: state.file.name }) : t('status.ready'));
        redraw();
      }
      drag = null; cv.classList.remove('panning', 'zooming');
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    cv.addEventListener('pointerenter', () => { state.navHover = true; $('navHint').hidden = false; });
    cv.addEventListener('pointerleave', () => { state.navHover = false; $('cursorPos').textContent = ''; $('navHint').hidden = true; if (!drag && (state.hover != null || state.gbHot)) { state.hover = null; state.gbHot = null; redraw(); } });
    document.addEventListener('pointerdown', (e) => { if (!cv.contains(e.target) && !e.target.closest('.viewbar')) state.navActive = false; }, true);
    // キーボード（Rhino と同じ）: Ctrl+Shift+E / Ctrl+Alt+E 全体表示、Home / End 表示の戻る・進む、
    // Page Up / Down ズーム、Shift + 矢印 移動、Esc ウィンドウズームの取り消し
    window.addEventListener('keydown', (e) => {
      // 文字・数値を入力中（テキスト・数値の欄、プルダウン）はシェイプ・画面のキー操作をしない
      const ae = document.activeElement;
      const typing = ae && (ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable ||
        (ae.tagName === 'INPUT' && !/^(file|checkbox|radio|button|submit|range|color)$/i.test(ae.type)));
      if (typing) return;
      if (!state.view) return;
      const k = e.key;
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && (e.shiftKey || e.altKey) && (k === 'e' || k === 'E')) { e.preventDefault(); zoomExtents(); return; }
      if (k === 'Escape' && state.zoomWin) { setZoomWin(false); restoreStatus(); redraw(); return; }
      // シェイプ: Delete 削除、Ctrl+Z 元に戻す、Ctrl+A すべて選択、Esc 選択解除、矢印キー 1 mm（Ctrl で 10 mm）移動
      if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (state.doc) {
        if ((k === 'Delete' || k === 'Backspace') && state.sel.size) { e.preventDefault(); deleteSelection(); return; }
        if (ctrl && !e.shiftKey && (k === 'z' || k === 'Z')) { e.preventDefault(); undo(); return; }
        if (ctrl && (k === 'a' || k === 'A')) { e.preventDefault(); selectAll(); return; }
        if (k === 'Escape' && state.sel.size) { state.sel.clear(); selectionChanged(); return; }
        if (state.sel.size && !e.shiftKey && !e.altKey && /^Arrow/.test(k)) {
          e.preventDefault();
          const st = mmToIn(ctrl ? 10 : 1);
          moveSelection(k === 'ArrowLeft' ? -st : k === 'ArrowRight' ? st : 0, k === 'ArrowUp' ? -st : k === 'ArrowDown' ? st : 0);
          return;
        }
      }
      if (!(state.navActive || state.navHover)) return;
      if (k === 'Home' && !ctrl) { e.preventDefault(); stepView(true); return; }
      if (k === 'End' && !ctrl) { e.preventDefault(); stepView(false); return; }
      if ((k === 'PageUp' || k === 'PageDown') && !ctrl && !e.shiftKey) {
        e.preventDefault(); pushView();
        const [cx, cy] = viewCenter(); zoomAt(cx, cy, k === 'PageUp' ? 1.25 : 1 / 1.25); redraw(); return;
      }
      if (e.shiftKey && /^Arrow/.test(k)) {
        e.preventDefault(); pushView();
        const { w, h } = canvasSize(); const dx = (w - RULER) * 0.1, dy = (h - RULER) * 0.1;
        if (k === 'ArrowLeft') state.view.ox += dx; if (k === 'ArrowRight') state.view.ox -= dx;
        if (k === 'ArrowUp') state.view.oy += dy; if (k === 'ArrowDown') state.view.oy -= dy;
        redraw();
      }
    });
    document.querySelectorAll('[data-fit]').forEach(b => b.addEventListener('click', () => { pushView(); fitView(b.dataset.fit); redraw(); }));
    $('zoomWinBtn').addEventListener('click', () => { setZoomWin(!state.zoomWin); if (!state.zoomWin) redraw(); });
    // ガムボールの数値入力
    $('gbInput').addEventListener('submit', (e) => {
      e.preventDefault();
      const v = parseFloat($('gbValue').value);
      const axis = $('gbInput').dataset.axis;
      hideGumInput();
      if (isFinite(v) && v) { if (axis === 'r') rotateSelection(v); else moveSelection(axis === 'x' ? mmToIn(v) : 0, axis === 'y' ? mmToIn(v) : 0); }
    });
    $('gbValue').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); hideGumInput(); } });
    // ファイルのドロップ（ページ全体で受け付け、プレビューを強調）
    ['dragenter', 'dragover'].forEach(ev => window.addEventListener(ev, (e) => { e.preventDefault(); area.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => window.addEventListener(ev, (e) => { if (ev === 'drop' || !e.relatedTarget) area.classList.remove('over'); }));
    window.addEventListener('drop', async (e) => {
      e.preventDefault();
      const fs = e.dataTransfer ? [...e.dataTransfer.files] : [];
      if (!fs.length) return;
      // Shift を押しながらドロップするとインポート（今のシェイプに追加）
      if (e.shiftKey && state.doc) { for (const f of fs) await importFile(f); }
      else loadFile(fs[0]);
    });
    // パネルの大きさが変わったら描き直す（全体表示のまま）
    if (window.ResizeObserver) {
      let last = '';
      new ResizeObserver(() => {
        const k = area.clientWidth + 'x' + area.clientHeight;
        if (k === last) return;
        last = k; state.view = null; hideGumInput(); redraw();
      }).observe(area);
    }
  }
  // ---------------- 素材設定（幅 × 奥行き mm。加工エリアの左上から赤い点線で表示） ----------------
  /** 素材の大きさ（inch）。未設定なら null */
  function stockIn() {
    const w = +state.stock.w, h = +state.stock.h;
    return w > 0 && h > 0 ? { w: w / 25.4, h: h / 25.4 } : null;
  }
  function renderStock(keepInputs) {
    const w = +state.stock.w, h = +state.stock.h;
    const mp = machineParams();
    const fmtMm = (v) => String(Math.round(v * 10) / 10);
    let html;
    if (w > 0 && h > 0) {
      html = `${esc(t('stock.label'))}: <b>${fmtMm(w)} × ${fmtMm(h)} mm</b>`;
      if (w > mm(mp.fieldW) + 0.05 || h > mm(mp.fieldH) + 0.05) html += `<br><span class="warn-note">${esc(t('stock.big', { m: mshort(), fw: mm(mp.fieldW).toFixed(0), fh: mm(mp.fieldH).toFixed(0) }))}</span>`;
    } else html = esc(t('stock.none'));
    $('stockSummary').innerHTML = html;
    if (!keepInputs) { $('stockW').value = w > 0 ? w : ''; $('stockH').value = h > 0 ? h : ''; }
  }
  function stockChanged() {
    const w = parseFloat($('stockW').value), h = parseFloat($('stockH').value);
    state.stock = { w: w > 0 ? w : 0, h: h > 0 ? h : 0 };
    saveStore();
    renderStock(true); // 入力途中の値は書き換えない
    state.rasterCache = null; recompute();
  }

  // ---------------- ネスティング（選択したシェイプを素材の中に並べる） ----------------
  // 図形を格子（0.5〜1 mm 程度）に塗りつぶして、大きいものから「上 → 左」の順に空いている場所へ置く。
  // グループは分解しない。グループでない図形は、選択した閉じた形の中にあればその形と一緒に動かす（穴など）。
  // 間隔は図形どうし・素材のふちとの最小距離。選択していない図形が素材の上にあれば避ける。
  const firstPt = (it) => ((it.pts || (it.subpaths && it.subpaths[0]) || [])[0]) || null;
  function nestUnits(ids) {
    const units = [], byKey = new Map();
    for (const id of ids) {
      const it = itemById(id);
      if (!it) continue;
      const key = it.grp ? 'G' + it.grp : 'S' + id;
      if (!byKey.has(key)) { const u = { ids: [], grouped: !!it.grp }; units.push(u); byKey.set(key, u); }
      byKey.get(key).ids.push(id);
    }
    for (const u of units) { u.items = u.ids.map(id => xfItem(itemById(id))); u.bb = G.docBBox(u.items); u.area = u.bb ? u.bb.w * u.bb.h : 0; }
    // グループでない 1 個の図形が、ほかのまとまりの閉じた形の中にあれば、そのまとまりに入れる（小さいものから）
    const singles = units.filter(u => !u.grouped && u.ids.length === 1 && u.bb).sort((a, b) => a.area - b.area);
    for (const s of singles) {
      const p = firstPt(s.items[0]);
      if (!p) continue;
      let best = null;
      for (const u of units) {
        if (u === s || u.merged || !u.bb || u.area <= s.area) continue;
        if (s.bb.x0 < u.bb.x0 || s.bb.x1 > u.bb.x1 || s.bb.y0 < u.bb.y0 || s.bb.y1 > u.bb.y1) continue;
        if (u.items.some(it => isClosedShape(it) && insideShape(it, p[0], p[1])) && (!best || u.area < best.area)) best = u;
      }
      if (best) { best.ids.push(...s.ids); best.items.push(...s.items); s.merged = true; }
    }
    return units.filter(u => !u.merged && u.bb).map(u => ({ ids: u.ids, items: u.items, area: u.area }));
  }
  let maskCanvas = null;
  /** 図形を格子に塗る。M: 回転、cell: 格子の大きさ (inch)、widen: 線の太さ（格子数。間隔の半分を両側に広げる） */
  function rasterUnit(items, M, cell, widen, pad) {
    const P = (p) => G.apply(M, p[0], p[1]);
    const ols = [];
    for (const it of items) for (const o of outlines(it)) ols.push({ pts: o.pts.map(P), fill: isClosedShape(it) && o.closed, w: it.paint === 'stroke' ? (it.width || 0) : 0 });
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const o of ols) for (const p of o.pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
    const w = Math.ceil((x1 - x0) / cell) + pad * 2 + 1, h = Math.ceil((y1 - y0) / cell) + pad * 2 + 1;
    const data = paintMask(ols, w, h, (p) => [(p[0] - x0) / cell + pad, (p[1] - y0) / cell + pad], cell, widen);
    // 行ごとの連続区間
    const rows = [];
    let filled = 0;
    for (let y = 0; y < h; y++) {
      const spans = [];
      for (let x = 0; x < w; x++) {
        if (!data[y * w + x]) continue;
        let e = x; while (e + 1 < w && data[y * w + e + 1]) e++;
        spans.push([x, e]); filled += e - x + 1; x = e;
      }
      if (spans.length) rows.push({ y, spans });
    }
    return { w, h, data, rows, filled, x0, y0 };
  }
  function paintMask(ols, w, h, map, cell, widen) {
    if (!maskCanvas) maskCanvas = document.createElement('canvas');
    maskCanvas.width = w; maskCanvas.height = h;
    const ctx = maskCanvas.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#000'; ctx.strokeStyle = '#000'; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (const o of ols) {
      if (o.pts.length < 2) continue;
      ctx.beginPath();
      let q = map(o.pts[0]); ctx.moveTo(q[0], q[1]);
      for (let k = 1; k < o.pts.length; k++) { q = map(o.pts[k]); ctx.lineTo(q[0], q[1]); }
      if (o.fill) { ctx.closePath(); ctx.fill(); }
      ctx.lineWidth = widen + 1 + o.w / cell;
      ctx.stroke();
    }
    const img = ctx.getImageData(0, 0, w, h).data;
    const out = new Uint8Array(w * h);
    for (let i = 0; i < out.length; i++) out[i] = img[i * 4 + 3] > 0 ? 1 : 0;
    return out;
  }
  async function runNesting() {
    const stk = stockIn();
    if (!stk) { setStatus(t('nest.needStock')); renderStock(); $('dlgStock').showModal(); return; }
    const ids = [...state.sel].filter(isVisibleId);
    if (!ids.length) { setStatus(t('nest.needSel')); return; }
    const units = nestUnits(withGroups(ids));
    if (!units.length) return;
    $('nestBtn').disabled = true;
    setStatus(t('nest.working', { k: 0, n: units.length }));
    await new Promise(r => setTimeout(r, 20));
    try {
      const gapMm = Math.max(0, +state.nest.gap || 0);
      const cellMm = Math.max(0.5, Math.sqrt(state.stock.w * state.stock.h / 6e5));
      const cell = cellMm / 25.4;
      const gapCells = gapMm / cellMm;
      const pad = Math.ceil(gapCells / 2) + 1;
      const W = Math.max(1, Math.floor(stk.w / cell)), Hh = Math.max(1, Math.floor(stk.h / cell));
      // 占有（ふちの余白・選択していない図形）
      const occ = new Uint8Array(W * Hh);
      const m = Math.ceil(gapCells / 2);
      for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) if (x < m || y < m || x >= W - m || y >= Hh - m) occ[y * W + x] = 1;
      const selSet = new Set(units.flatMap(u => u.ids));
      const others = [];
      for (const it0 of state.doc.items) {
        if (selSet.has(it0.id) || !isVisibleId(it0.id)) continue;
        const it = xfItem(it0);
        for (const o of outlines(it)) others.push({ pts: o.pts, fill: isClosedShape(it) && o.closed, w: it.paint === 'stroke' ? (it.width || 0) : 0 });
      }
      if (others.length) {
        const d = paintMask(others, W, Hh, (p) => [p[0] / cell, p[1] / cell], cell, gapCells);
        for (let i = 0; i < occ.length; i++) if (d[i]) occ[i] = 1;
      }
      const I = new Int32Array((W + 1) * (Hh + 1));
      const integrate = () => {
        for (let y = 0; y < Hh; y++) {
          let row = 0;
          for (let x = 0; x < W; x++) { row += occ[y * W + x]; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + row; }
        }
      };
      const rect = (x0, y0, x1, y1) => I[(y1 + 1) * (W + 1) + x1 + 1] - I[y0 * (W + 1) + x1 + 1] - I[(y1 + 1) * (W + 1) + x0] + I[y0 * (W + 1) + x0];
      integrate();
      const find = (mk) => {
        for (let gy = 0; gy + mk.h <= Hh; gy++) {
          for (let gx = 0; gx + mk.w <= W; gx++) {
            if (rect(gx, gy, gx + mk.w - 1, gy + mk.h - 1) === 0) return [gx, gy];
            let ok = true;
            for (const r of mk.rows) {
              for (const [a, b] of r.spans) if (rect(gx + a, gy + r.y, gx + b, gy + r.y)) { ok = false; break; }
              if (!ok) break;
            }
            if (ok) return [gx, gy];
          }
        }
        return null;
      };
      const angles = state.nest.rot ? [0, 90, 180, 270] : [0];
      const rotM = (deg) => {
        const r = deg * Math.PI / 180, c = Math.round(Math.cos(r)), s = Math.round(Math.sin(r));
        return [c, -s, s, c, 0, 0]; // 画面で反時計回り（Y 下向き）
      };
      const order = units.map(u => u).sort((a, b) => b.area - a.area);
      const placed = [], failed = [];
      for (let k = 0; k < order.length; k++) {
        const u = order[k];
        let best = null;
        for (const deg of angles) {
          const M = rotM(deg);
          const mk = rasterUnit(u.items, M, cell, gapCells, pad);
          if (mk.w > W || mk.h > Hh) continue;
          const pos = find(mk);
          if (pos && (!best || pos[1] < best.pos[1] || (pos[1] === best.pos[1] && pos[0] < best.pos[0]))) best = { deg, M, mk, pos };
        }
        if (!best) { failed.push(u); continue; }
        const { mk, pos } = best;
        for (const r of mk.rows) for (const [a, b] of r.spans) for (let x = a; x <= b; x++) occ[(pos[1] + r.y) * W + pos[0] + x] = 1;
        integrate();
        placed.push({ u, deg: best.deg, M: best.M, tx: pos[0] * cell + pad * cell - mk.x0, ty: pos[1] * cell + pad * cell - mk.y0 });
        setStatus(t('nest.working', { k: k + 1, n: order.length }));
        await new Promise(r => setTimeout(r, 0));
      }
      if (placed.length) {
        pushUndo();
        for (const p of placed) for (const id of p.u.ids) {
          const mm2 = G.matMul((state.edit.xf[id] || IDENT).slice(), p.M);
          mm2[4] += p.tx; mm2[5] += p.ty;
          state.edit.xf[id] = mm2;
        }
        editChanged();
      }
      const n = placed.reduce((a, p) => a + p.u.ids.length, 0), f = failed.reduce((a, u) => a + u.ids.length, 0);
      setStatus(t('nest.done', { n }) + (f ? t('nest.failed', { f }) : ''));
    } catch (err) {
      console.error(err);
      setStatus(t('nest.error', { msg: err.message || err }));
    } finally {
      $('nestBtn').disabled = false;
    }
  }

  // ---------------- 作業ファイル（.tblc） ----------------
  // 中身は JSON。読み込んだ図形そのもの（インポートした図形・グループを含む、inch）と、移動・回転・削除、
  // レイヤーの ON/OFF、色の割り当て、カラーテーブル・加工順、ジョブ設定、素材、ネスティングの設定、機種を保存する。
  // 元の AI / DXF などがなくても、作業ファイルだけで続きから作業できる（CNC アプリの .tbcnc と同じ考え方）。
  const PROJECT_EXT = 'tblc';
  const PROJECT_APP = 'tbox-laser-cutter';
  function itemOut(it) {
    const o = { id: it.id, type: it.type, rgb: it.rgb, layer: it.layer };
    if (it.grp) o.grp = it.grp;
    if (it.pts) { o.pts = it.pts.map(p => [p[0], p[1]]); o.closed = !!it.closed; }
    if (it.subpaths) { o.subpaths = it.subpaths.map(sp => sp.map(p => [p[0], p[1]])); o.subClosed = it.subpaths.map(sp => !!sp.closed); }
    if (it.paint) o.paint = it.paint;
    if (it.evenOdd) o.evenOdd = true;
    if (it.width) o.width = it.width;
    if (it.image) o.image = true;
    if (it.img) o.img = { src: it.img.src, name: it.img.name, dpi: it.img.dpi };
    return o;
  }
  function itemIn(o) {
    const it = { id: String(o.id), type: o.type === 'raster' ? 'raster' : 'vector', rgb: Array.isArray(o.rgb) ? o.rgb : [0, 0, 0], layer: o.layer || NOLAYER };
    if (o.grp) it.grp = o.grp;
    if (o.pts) { it.pts = o.pts; it.closed = !!o.closed; }
    if (o.subpaths) it.subpaths = o.subpaths.map((sp, i) => { if (o.subClosed && o.subClosed[i]) sp.closed = true; return sp; });
    if (o.paint) it.paint = o.paint;
    if (o.evenOdd) it.evenOdd = true;
    if (o.width) it.width = o.width;
    if (o.image) it.image = true;
    if (o.img && o.img.src) it.img = { src: o.img.src, name: o.img.name || '', dpi: o.img.dpi || 0 };
    return it;
  }
  function projectData() {
    const f = state.file, d = state.doc;
    return {
      app: PROJECT_APP, version: 1, savedAt: new Date().toISOString(), appVersion: APP_INFO.version,
      source: { name: f.project && !f.unsaved ? f.source : f.name, kind: d.kind, unitsName: d.unitsName, warnings: state.mainDoc.warnings || [], layers: d.layers },
      importNames: [...(f.importNames || []), ...state.imports.map(im => im.name)],
      items: d.items.map(itemOut),
      edit: state.edit, layerOn: state.layerOn, colorMap: state.colorMap,
      machine: state.machine, pens: state.pens, order: state.order, job: state.job, stock: state.stock, nest: state.nest,
      importSeq: state.importSeq,
    };
  }
  function projectName() {
    const f = state.file;
    const base = (f.project ? f.name : f.name).replace(/\.[^.]+$/, '');
    return base.replace(/[\\/:*?"<>|]+/g, '_') || 'job';
  }
  async function saveProject() {
    if (!state.doc || !state.file) { setStatus(t('proj.needFile')); return; }
    const text = JSON.stringify(projectData());
    const name = projectName() + '.' + PROJECT_EXT;
    // 対応しているブラウザ（Chrome / Edge）は保存場所を選べる。同じ作業の 2 回目以降は同じファイルに上書き
    if (window.showSaveFilePicker) {
      try {
        if (!state.projHandle || state.projHandleName !== name) {
          state.projHandle = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: t('proj.type'), accept: { 'application/json': ['.' + PROJECT_EXT] } }] });
          state.projHandleName = state.projHandle.name;
        }
        // 前回の起動から引き継いだ保存先は、書き込みの許可を確かめる
        if (state.projHandle.queryPermission && (await state.projHandle.queryPermission({ mode: 'readwrite' })) !== 'granted' &&
            (await state.projHandle.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('permission');
        const w = await state.projHandle.createWritable();
        await w.write(text); await w.close();
        afterProjectSaved(state.projHandle.name, text.length);
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return; // 保存をやめた
        console.warn(e); state.projHandle = null;
      }
    }
    const blob = new Blob([text], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    afterProjectSaved(name, text.length);
  }
  function afterProjectSaved(name, size) {
    // 保存した後は作業ファイルとして扱う（次の保存も同じ名前）
    const f = state.file;
    if (!f.project) {
      state.file = { name, ext: PROJECT_EXT, size, buffer: null, project: true, source: f.name, importNames: state.imports.map(im => im.name) };
      // インポートした図形も作業ファイルの図形としてまとめる（Ctrl+Z での取り消しはできなくなる）
      state.mainDoc = Object.assign({}, state.mainDoc, { items: state.doc.items.slice(), layers: state.doc.layers.slice(), warnings: state.doc.warnings.slice() });
      state.imports = [];
      state.undo = state.undo.map(u => { const d = JSON.parse(u); d.n = 0; return JSON.stringify(d); });
      composeDoc();
    } else {
      if (f.unsaved) { f.source = f.name; f.unsaved = false; }
      f.name = name; f.size = size;
    }
    state.editKey = 'project:' + name;
    scheduleAutosave();
    renderFileInfo();
    setStatus(t('proj.saved', { name }));
  }
  async function openProject(f) {
    let d;
    try { d = JSON.parse(await f.text()); } catch (e) { d = null; }
    if (!d || d.app !== PROJECT_APP || !Array.isArray(d.items)) { alert(t('proj.bad')); return; }
    const src = d.source || {};
    await applyProject(d, { name: f.name, ext: PROJECT_EXT, size: f.size, buffer: null, project: true, source: src.name || '', importNames: d.importNames || [] });
    setStatus(t('proj.opened', { name: f.name }));
  }
  /** 作業ファイルの中身（projectData() の形）を画面に戻す。file = 表示するファイル情報 */
  async function applyProject(d, file) {
    // 設定
    if (d.machine && E.MACHINES[d.machine]) state.machine = d.machine;
    if (d.pens) state.pens = d.pens;
    if (d.order) state.order = d.order;
    if (d.job) Object.assign(state.job, d.job);
    if (d.stock) state.stock = Object.assign({ w: 0, h: 0 }, d.stock);
    if (d.nest) Object.assign(state.nest, d.nest);
    saveStore();
    $('imageDensity').value = String(state.job.imageDensity); $('vperf').value = state.job.vperf; $('vopt').checked = state.job.vopt;
    $('showMoves').checked = !!state.job.showMoves;
    $('nestRot').checked = !!state.nest.rot; $('nestGap').value = state.nest.gap;
    // 図形
    const src = d.source || {};
    state.file = file;
    const items = d.items.map(itemIn);
    // 画像の画素を用意する（デコードできなかった画像は外す）
    const bad = new Set();
    await Promise.all(items.filter(it => it.img).map(it => window.LIMG.prepare(it.img).catch((e) => { console.warn(e); bad.add(it); })));
    state.mainDoc = { kind: src.kind || 'project', unitsName: src.unitsName || 'mm', warnings: src.warnings || [], layers: src.layers || [], items: items.filter(it => !bad.has(it)) };
    state.imports = []; state.importSeq = Math.max(+d.importSeq || 0, 0);
    state.layerOn = d.layerOn || {}; state.layerFile = file.name;
    state.colorMap = d.colorMap || {};
    resetEdit();
    state.edit = { xf: (d.edit && d.edit.xf) || {}, del: (d.edit && d.edit.del) || {} };
    state.editKey = 'project:' + file.name;
    state.projHandle = null;
    state.view = null; state.viewBack = []; state.viewFwd = [];
    $('aiPage').innerHTML = '';
    composeDoc();
    renderMachine(); renderStock(); renderFileInfo(); renderLayers(); renderPens(); renderShapeInfo();
    recompute();
  }

  // ---------------- 自動保存（ブラウザを閉じても、次に開いた時に続きから） ----------------
  // 変更のたびに（1 秒おいて）作業ファイルと同じ中身をこの PC のブラウザ（IndexedDB）に保存し、
  // 起動した時に残っていれば自動で元に戻す。画像を含むので localStorage（約 5 MB まで）ではなく IndexedDB を使う。
  const AUTO_DB = 'uls-estimator-autosave', AUTO_STORE = 'kv', AUTO_KEY = 'current';
  let autoDbP = null, autoConn = null, autoTimer = 0, restoring = false;
  function autoDb() {
    if (!autoDbP) autoDbP = new Promise((res, rej) => {
      const r = indexedDB.open(AUTO_DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(AUTO_STORE);
      r.onsuccess = () => { autoConn = r.result; res(r.result); };
      r.onerror = () => rej(r.error);
    });
    return autoDbP;
  }
  /** 書き込み・読み出し。DB を開いた後は同期で取引を始める（ページを閉じる瞬間の保存が途中で消えないように） */
  function autoTxOn(db, mode, fn) {
    return new Promise((res, rej) => {
      const tx = db.transaction(AUTO_STORE, mode);
      const req = fn(tx.objectStore(AUTO_STORE));
      tx.oncomplete = () => res(req && req.result);
      tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error);
      if (mode === 'readwrite' && tx.commit) tx.commit();
    });
  }
  async function autoTx(mode, fn) { return autoTxOn(autoConn || await autoDb(), mode, fn); }
  function scheduleAutosave() {
    if (restoring) return;
    clearTimeout(autoTimer);
    autoTimer = setTimeout(autosaveNow, 500);
  }
  function autosaveNow() {
    clearTimeout(autoTimer); autoTimer = 0;
    if (restoring || !state.doc || !state.file || !state.mainDoc || !window.indexedDB) return;
    try {
      const f = state.file;
      const rec = {
        savedAt: Date.now(), data: projectData(), view: state.view,
        file: { name: f.name, size: f.size || 0, project: !!f.project && !f.unsaved },
        handle: state.projHandle || null, handleName: state.projHandleName || '',
      };
      const put = (st) => st.put(rec, AUTO_KEY);
      (autoConn ? autoTxOn(autoConn, 'readwrite', put) : autoTx('readwrite', put)).catch(e => console.warn('autosave', e));
    } catch (e) { console.warn('autosave', e); }
  }
  async function restoreAutosave() {
    if (!window.indexedDB) return;
    let rec = null;
    try { rec = await autoTx('readonly', st => st.get(AUTO_KEY)); } catch (e) { console.warn('autosave', e); return; }
    if (!rec || !rec.data || !Array.isArray(rec.data.items) || state.file) return; // 起動中に別のファイルを開いた時は戻さない
    const d = rec.data, src = d.source || {};
    restoring = true;
    try {
      // 作業ファイルに保存したことがある作業はその名前で、まだの作業は元のファイル名で（「未保存」の印を付ける）
      const file = rec.file && rec.file.project
        ? { name: rec.file.name, ext: PROJECT_EXT, size: rec.file.size, buffer: null, project: true, source: src.name || '', importNames: d.importNames || [] }
        : { name: src.name || 'job', ext: PROJECT_EXT, size: (rec.file && rec.file.size) || 0, buffer: null, project: true, unsaved: true, source: '', importNames: d.importNames || [] };
      await applyProject(d, file);
      if (rec.handle && !file.unsaved) { state.projHandle = rec.handle; state.projHandleName = rec.handleName || rec.handle.name; }
      if (rec.view && isFinite(rec.view.s) && rec.view.s > 0) { state.view = rec.view; redraw(); }
      const when = new Date(rec.savedAt || Date.now());
      setStatus(t('auto.restored', { name: file.name, time: when.toLocaleString(isEn() ? 'en-US' : 'ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) }));
    } catch (e) {
      console.warn('restore', e);
    } finally {
      restoring = false;
    }
  }

  // ---------------- このアプリについて ----------------
  function renderAbout() {
    $('aboutBtn').textContent = `v${APP_INFO.version} · ${APP_INFO.developer}`;
    const libs = [
      ['pdf.js', '3.11.174', 'Apache-2.0', t('about.libAi')],
      ['rhino3dm', (window.LR3 && window.LR3.VERSION) || '', 'MIT', t('about.lib3dm')],
      ['@mlightcad/libredwg-web (LibreDWG)', (window.LDWG && window.LDWG.VERSION) || '', 'GPL-3.0', t('about.libDwg')],
    ];
    $('aboutBody').innerHTML = `
      <p class="about-title">${esc(t('app.title'))}</p>
      <table class="about-tbl">
        <tr><th>${esc(t('about.version'))}</th><td>${esc(APP_INFO.version)}</td></tr>
        <tr><th>${esc(t('about.developer'))}</th><td>${esc(APP_INFO.developer)}</td></tr>
      </table>
      <h3 class="sec-h">${esc(t('about.libs'))}</h3>
      <table class="about-tbl libs">${libs.map(([n, v, l, u]) => `<tr><th>${esc(n)}</th><td>${esc(v)}</td><td class="nw">${esc(l)}</td><td class="muted">${esc(u)}</td></tr>`).join('')}</table>`;
  }
  function setStatus(msg) { $('status').textContent = msg; }

  // ---------------- イベント ----------------
  function bind() {
    document.querySelectorAll('.seg').forEach(b => b.addEventListener('click', () => {
      state.machine = b.dataset.machine; state.rasterCache = null; saveStore(); renderMachine();
    }));
    $('file').addEventListener('change', (e) => { if (e.target.files[0]) loadFile(e.target.files[0]); e.target.value = ''; });
    $('importFile').addEventListener('change', async (e) => { const fs = [...e.target.files]; e.target.value = ''; for (const f of fs) await importFile(f); });
    bindPreview();

    $('dxfUnits').addEventListener('change', () => parseCurrent());
    $('imgList').addEventListener('change', (e) => {
      const inp = e.target.closest('input[data-k]'), row = e.target.closest('[data-img]');
      if (inp && row) resizeImage(row.dataset.img, inp.dataset.k, parseFloat(inp.value));
    });
    $('imgList').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) e.target.blur(); });
    $('imgList').addEventListener('focusout', () => setTimeout(() => { if (!document.activeElement || !document.activeElement.closest('#imgList')) renderImages(); }, 0));
    $('aiPage').addEventListener('change', () => parseCurrent());
    $('imageDensity').value = String(state.job.imageDensity);
    $('vperf').value = state.job.vperf;
    $('vopt').checked = state.job.vopt;
    $('showMoves').checked = state.job.showMoves;
    $('imageDensity').addEventListener('change', (e) => { state.job.imageDensity = parseInt(e.target.value, 10); saveStore(); recompute(); });
    $('vperf').addEventListener('change', (e) => { state.job.vperf = e.target.value; saveStore(); recompute(); });
    $('vopt').addEventListener('change', (e) => { state.job.vopt = e.target.checked; saveStore(); recompute(); });
    $('showMoves').addEventListener('change', (e) => { state.job.showMoves = e.target.checked; saveStore(); redraw(); });

    $('resetPens').addEventListener('click', () => {
      if (!confirm(t('save.resetConfirm', { m: mlabel() }))) return;
      delete state.pens[state.machine]; delete state.order[state.machine]; saveStore(); renderPens(); recompute();
    });
    // 作業ファイル（.tblc）の保存: アイコン・Ctrl+S
    $('saveProject').addEventListener('click', saveProject);
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 's' || e.key === 'S')) { e.preventDefault(); saveProject(); }
    });
    $('layerList').addEventListener('click', (e) => {
      const b = e.target.closest('[data-bulb]'); if (!b || !state.doc) return;
      const l = state.doc.layers[+b.dataset.bulb]; if (!l) return;
      state.layerOn[l.name] = state.layerOn[l.name] === false;
      renderLayers(); layersChanged();
    });
    // 左右のパネルを閉じる・開く（閉じるとキャンバスが広くなる。状態はブラウザに保存）
    const PANE_KEY = 'uls-estimator-panes';
    let panes = {};
    try { panes = JSON.parse(localStorage.getItem(PANE_KEY) || '{}') || {}; } catch (e) { panes = {}; }
    const setPane = (side, collapsed) => {
      const panel = document.querySelector(side === 'left' ? '.panel-left' : '.panel-right');
      panel.classList.toggle('collapsed', collapsed);
      $('workspace').classList.toggle(side === 'left' ? 'lc' : 'rc', collapsed);
      const b = panel.querySelector('.pane-toggle');
      b.setAttribute('aria-expanded', String(!collapsed));
      b.title = t(collapsed ? 'pane.expand' : 'pane.collapse');
      panes[side] = collapsed;
      try { localStorage.setItem(PANE_KEY, JSON.stringify(panes)); } catch (e) { /* 無視 */ }
    };
    document.querySelectorAll('.pane-toggle').forEach(b => b.addEventListener('click', (e) => {
      e.stopPropagation();
      setPane(b.dataset.pane, !b.closest('.panel').classList.contains('collapsed'));
    }));
    // 閉じている時は細い帯のどこをクリックしても開く
    document.querySelectorAll('.panel .pane-title').forEach(el => el.addEventListener('click', () => {
      const panel = el.closest('.panel');
      if (panel.classList.contains('collapsed')) setPane(panel.classList.contains('panel-left') ? 'left' : 'right', false);
    }));
    setPane('left', !!panes.left); setPane('right', !!panes.right);
    // ネスティング
    $('nestRot').checked = !!state.nest.rot;
    $('nestGap').value = state.nest.gap;
    $('nestRot').addEventListener('change', (e) => { state.nest.rot = e.target.checked; saveStore(); });
    $('nestGap').addEventListener('change', (e) => { const v = parseFloat(e.target.value); state.nest.gap = isFinite(v) && v >= 0 ? Math.min(50, v) : 2; e.target.value = state.nest.gap; saveStore(); });
    $('nestBtn').addEventListener('click', runNesting);
    // 上部のネスティングのアイコン: 左パネルのネスティングのセクションを表示 / 非表示
    const showNest = (on) => {
      $('nestSec').hidden = !on;
      $('nestTool').classList.toggle('on', on); $('nestTool').setAttribute('aria-pressed', String(on));
      if (on) {
        const lp = document.querySelector('.panel-left');
        if (lp.classList.contains('collapsed')) lp.querySelector('.pane-toggle').click();
        $('nestSec').scrollIntoView({ block: 'nearest' });
      }
    };
    $('nestTool').addEventListener('click', () => showNest($('nestSec').hidden));
    $('nestClose').addEventListener('click', () => showNest(false));
    // 素材設定
    $('openStock').addEventListener('click', () => { renderStock(); $('dlgStock').showModal(); $('stockW').focus(); });
    $('stockW').addEventListener('input', stockChanged);
    $('stockH').addEventListener('input', stockChanged);
    $('stockClear').addEventListener('click', () => { $('stockW').value = ''; $('stockH').value = ''; stockChanged(); });
    // ヘルプ（別タブ。いまの言語・表示テーマを渡す）
    $('helpLink').addEventListener('click', () => { $('helpLink').href = `help.html?lang=${I.lang}&theme=${currentTheme()}`; });
    // バージョン情報・開発者（ステータスバーの右端をクリック）
    $('aboutBtn').addEventListener('click', () => { renderAbout(); $('dlgAbout').showModal(); });
    // ジョブ設定のダイアログ
    $('jobBtn').addEventListener('click', () => $('dlgJob').showModal());
    document.querySelectorAll('dialog').forEach(d => {
      d.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => d.close()));
      d.addEventListener('click', (e) => { if (e.target === d) d.close(); }); // 外側をクリックで閉じる
    });
    $('exportLocal').addEventListener('click', exportLocal);
    $('exportDrive').addEventListener('click', exportDrive);
    try { $('uploaderName').value = localStorage.getItem('uls-estimator-uploader') || ''; } catch (e) { /* 無視 */ }
    $('uploaderName').addEventListener('change', () => { try { localStorage.setItem('uls-estimator-uploader', $('uploaderName').value.trim()); } catch (e) { /* 無視 */ } });
    document.querySelectorAll('.lang').forEach(b => b.addEventListener('click', () => setLanguage(b.dataset.lang)));
    document.querySelectorAll('.theme').forEach(b => b.addEventListener('click', () => setTheme(b.dataset.themeOpt)));
    // OS のライト/ダーク切り替えに追従してプレビューを描き直す
    try { window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => recompute()); } catch (e) { /* 古いブラウザ */ }
    $('reloadMat').addEventListener('click', () => initMaterials());
    if (!window.ResizeObserver) { let rt = null; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { state.view = null; redraw(); }, 120); }); }
  }
  // ---------------- 材料から設定 ----------------
  async function initMaterials() {
    $('sheetLink').href = window.LMAT.SHEET_URL;
    state.matMsgFn = () => t('mat.loading'); state.matLoading = true;
    showMatStatus();
    try {
      state.mat = await window.LMAT.load({ timeout: 8000 });
    } catch (e) {
      state.mat = null;
      state.matMsgFn = () => t('mat.loadFail', { msg: e.message }); state.matLoading = false;
      showMatStatus();
      renderPens();
      return;
    }
    const m = state.mat;
    state.matMsgFn = () => {
      const d = m.fetched ? new Date(m.fetched) : null;
      const when = d && !isNaN(d) ? d.toLocaleString(isEn() ? 'en-US' : 'ja-JP') : (m.fetched || '');
      return m.source === 'live'
        ? t('mat.live', { when, n: m.db.count })
        : t('mat.offline', { src: t(m.source === 'cache' ? 'mat.srcCache' : 'mat.srcSnap'), when }) + (m.error ? ` (${m.error})` : '');
    };
    state.matLoading = false;
    showMatStatus();
    renderPens();
  }
  /** スプレッドシートの読み込み状況: 最新を読めた時は表示せず（再読込ボタンのヒントのみ）、古いデータ・失敗の時だけ表示 */
  function showMatStatus() {
    const msg = state.matMsgFn ? state.matMsgFn() : '';
    const quiet = state.matLoading || (state.mat && state.mat.source === 'live');
    $('matStatus').textContent = quiet ? '' : msg;
    $('reloadMat').title = t('mat.reload') + (msg ? '\n' + msg : '');
  }

  // ---------------- カラーテーブルの「材料設定」 ----------------
  // 各色ごとに スプレッドシートの「材料・厚さ・切断/ケガキ」を選ぶと Power/Speed/PPI が入る。
  // 選んだ後も数値は手動で変更でき、その場合は「変更あり」と表示（↺ でシートの値に戻せる）。
  const SEP = '\t';
  const kindLabel = (k) => t(k === 'cut' ? 'mat.cut' : 'mat.score');
  const matShort = (m) => isEn() ? matName(m) : m.name.split('/')[0].trim();
  /** pen.mat = {key, thk, kind} → シートの該当行 */
  function matLookup(sel) {
    const db = state.mat && state.mat.db;
    if (!sel || !db) return null;
    const mat = db.materials.find(m => m.key === sel.key);
    const thk = mat && mat.thicknesses.find(x => x.label === sel.thk);
    const e = thk && thk[sel.kind];
    if (!e) return null;
    return { mat, thk, e, prm: e.params[state.machine] || null };
  }
  function matText(mat, thkLabel, kind) {
    return [matShort(mat), thkLabel === '—' ? '' : thkLabel, kindLabel(kind)].filter(Boolean).join(' ');
  }
  /** 表示用の名前（シートが読めない時は選んだ時の名前） */
  function matLabelOf(s) {
    const L = matLookup(s.mat);
    return L ? matText(L.mat, L.thk.label, s.mat.kind) : (s.matLabel || '');
  }
  function isEdited(s) {
    const L = matLookup(s.mat);
    if (!L || !L.prm) return false;
    return +s.power !== +L.prm.power || +s.speed !== +L.prm.speed || +s.ppi !== +L.prm.ppi;
  }
  function matCellHtml(s, pen) {
    const db = state.mat && state.mat.db;
    const cur = s.mat ? [s.mat.key, s.mat.thk, s.mat.kind].join(SEP) : '';
    let opts = `<option value="">${t('mat.manual')}</option>`;
    let found = false;
    if (db) {
      for (const m of db.materials) {
        let g = '';
        for (const th of m.thicknesses) {
          for (const kind of ['cut', 'score']) {
            const e = th[kind];
            if (!e) continue;
            const v = [m.key, th.label, kind].join(SEP);
            const prm = e.params[state.machine];
            if (v === cur) found = true;
            g += `<option value="${esc(v)}" ${v === cur ? 'selected' : ''} ${prm ? '' : 'disabled'}>` +
              esc(matText(m, th.label, kind)) + (prm ? '' : ` (${esc(t('mat.noDataFor', { m: mshort() }))})`) + '</option>';
          }
        }
        if (g) opts += `<optgroup label="${esc(matShort(m))}">${g}</optgroup>`;
      }
    }
    // シートを読めない・行が消えた場合も、選んだ設定名は残して表示
    if (cur && !found) opts += `<option value="${esc(cur)}" selected>${esc(s.matLabel || cur)}</option>`;
    const L = matLookup(s.mat);
    const tip = L ? [...new Set(L.thk.notes)].map(n => t('mat.note', { s: n })).concat([...new Set(L.thk.dates)].map(d => t('mat.updated', { s: d }))).join('\n') : '';
    return `<select data-mat aria-label="${esc(pen.name)} ${esc(t('pens.mat'))}"${tip ? ` title="${esc(tip)}"` : ''}>${opts}</select>` +
      `<small class="edited"${isEdited(s) ? '' : ' hidden'} title="${esc(t('mat.editedTip'))}">${esc(t('mat.edited'))} ` +
      `<button type="button" class="linkbtn" data-revert title="${esc(t('mat.revertTip'))}">↺ ${esc(t('mat.revert'))}</button></small>`;
  }
  function updateEdited(tr, s) {
    const el = tr.querySelector('.edited');
    if (el) el.hidden = !isEdited(s);
  }
  function applyMatToPen(s) {
    const L = matLookup(s.mat);
    if (!L || !L.prm) return false;
    Object.assign(s, { power: L.prm.power, speed: L.prm.speed, ppi: L.prm.ppi });
    s.matLabel = matText(L.mat, L.thk.label, s.mat.kind);
    if (s.mode === 'skip') s.mode = 'auto';
    return true;
  }
  function bindMatCell(tr, s) {
    const sel = tr.querySelector('select[data-mat]');
    sel.addEventListener('change', () => {
      if (!sel.value) { delete s.mat; delete s.matLabel; }
      else {
        const [key, thk, kind] = sel.value.split(SEP);
        s.mat = { key, thk, kind };
        applyMatToPen(s);
      }
      saveStore(); renderPens(); recompute();
    });
    tr.querySelector('[data-revert]').addEventListener('click', () => {
      if (applyMatToPen(s)) { saveStore(); renderPens(); recompute(); }
    });
  }
  /** 加工に使う色の材料設定名（Drive のメモ用） */
  function usedMaterials() {
    const p = pens(), used = usedPens();
    return [...new Set(p.map((s, i) => (used.has(i) && s.mode !== 'skip' && s.mat) ? matLabelOf(s) : '').filter(Boolean))];
  }

  // ---------------- UCP 用 EMF の書き出し ----------------
  /** EMF を作る。失敗・中止時は null（メッセージは表示済み） */
  async function buildEmf() {
    const msg = $('exportMsg');
    if (timer) computeNow(); // 変更した直後でも、いまの設定の図形と見積もりで書き出す
    if (!state.doc || !state.split) { msg.textContent = t('exp.needFile'); return null; }
    const mp = machineParams();
    const p = pens();
    const { vec, ras } = state.split;
    const notes = [];
    // 加工エリア外チェック
    const bb = G.docBBox(state.split.items || visItems());
    if (bb && (bb.x1 > mp.fieldW + 1e-3 || bb.y1 > mp.fieldH + 1e-3 || bb.x0 < -1e-3 || bb.y0 < -1e-3)) {
      if (!confirm(t('exp.outside', { m: mlabel() }))) return null;
    }
    if (state.job.imageDensity !== 5 && ras.some(r => r.length)) notes.push(t('exp.density'));
    msg.textContent = t('exp.working');
    await new Promise(r => setTimeout(r, 30));
    try {
      const raster = [], vector = [];
      let images = 0;
      const ord = penOrder();
      for (const i of ord) {
        const items = ras[i].filter(it => { if (it.image) { images++; return false; } return true; });
        if (!items.length) continue;
        const lines = window.LEMF.rasterLines(items);
        const passes = p[i].passes || 1;
        for (let k = 0; k < passes; k++) raster.push({ pen: i, lines });
      }
      for (const i of ord) {
        if (!vec[i].length) continue;
        const ordered = state.job.vopt ? E.orderPaths(vec[i], [0, 0]) : vec[i].map(v => ({ pts: v.pts }));
        const pls = ordered.map(o => window.LEMF.toDevice(o.pts));
        const passes = p[i].passes || 1;
        for (let k = 0; k < passes; k++) vector.push({ pen: i, polylines: pls });
      }
      if (images) notes.push(t('exp.images', { n: images }));
      if (!raster.length && !vector.length) { msg.textContent = t('exp.nothing'); return null; }
      const base = (state.file.name || 'job').replace(/\.[^.]+$/, '');
      // 機種と見積もり時間を埋め込む。EMF は Image Density 5・Vector Performance 標準で書き出すので、
      // 画面の見積もりがそれ以外の設定の時は、合わない時間を入れない
      const asShown = (state.job.imageDensity === 5 || !ras.some(r => r.length)) && state.job.vperf === 'standard' && !images;
      const info = { machine: mshort(), model: mp.model, seconds: asShown && state.lastResult ? state.lastResult.total : NaN, app: APP_INFO.version };
      const bytes = window.LEMF.build({ machine: state.machine, name: base, info, pens: p, order: ord, raster, vector });
      return { bytes, name: `${base}_${mshort()}.emf`, notes };
    } catch (err) {
      console.error(err);
      msg.textContent = t('exp.failed', { msg: err.message || err });
      return null;
    }
  }

  async function exportLocal() {
    const r = await buildEmf();
    if (!r) return;
    const blob = new Blob([r.bytes], { type: 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = r.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    $('exportMsg').textContent = t('exp.saved', { name: r.name, kb: (r.bytes.length / 1024).toFixed(0) }) + (r.notes.length ? ' ' + r.notes.join(' ') : '');
  }

  function toBase64(bytes) {
    let bin = '';
    const CH = 0x8000;
    for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(bin);
  }

  /** T-BOX Drive のフォルダへのリンク（設定されている時） */
  function folderLink() {
    const u = (window.LCONFIG || {}).DRIVE_FOLDER_URL;
    return /^https:\/\//.test(u || '') ? ` <a href="${esc(u)}" target="_blank" rel="noopener">${esc(t('exp.openFolder'))}</a>` : '';
  }
  /** T-BOX レーザーカッター用 Google Drive フォルダへアップロード（Google Apps Script 経由） */
  async function exportDrive() {
    const cfg = window.LCONFIG || {};
    const msg = $('exportMsg');
    if (!cfg.DRIVE_UPLOAD_URL) { msg.textContent = t('exp.notConfigured'); return; }
    const r = await buildEmf();
    if (!r) return;
    const mb = r.bytes.length / 1048576;
    if (mb > (cfg.DRIVE_MAX_MB || 35)) { msg.textContent = t('exp.tooLarge', { mb: mb.toFixed(1) }); return; }
    const who = ($('uploaderName').value || '').trim().replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40);
    const d = new Date(), z = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}`;
    const name = [stamp, who, r.name].filter(Boolean).join('_');
    const res = state.lastResult;
    const note = `${mlabel()} / ${res ? fmtTime(res.total) : ''} / ${state.file ? state.file.name : ''}` + (usedMaterials().length ? ` / ${usedMaterials().join(', ')}` : '');
    msg.textContent = t('exp.uploading', { kb: (r.bytes.length / 1024).toFixed(0) });
    const btns = [$('exportLocal'), $('exportDrive')];
    btns.forEach(b => b.disabled = true);
    try {
      const resp = await fetch(cfg.DRIVE_UPLOAD_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // プリフライトなしの単純リクエストにする
        body: JSON.stringify({ app: 'uls-estimator', name, note, data: toBase64(r.bytes) }),
      });
      let j = null;
      try { j = await resp.json(); } catch (e) { /* 応答を読めない */ }
      if (j && j.ok) {
        msg.innerHTML = esc(t('exp.uploaded', { name: j.name || name })) +
          (j.url ? ` <a href="${esc(j.url)}" target="_blank" rel="noopener">${esc(t('exp.viewFile'))}</a>` : '') +
          (r.notes.length ? ' ' + esc(r.notes.join(' ')) : '');
      } else if (j) {
        msg.textContent = t('exp.uploadFail', { msg: j.error || resp.status });
      } else {
        msg.innerHTML = esc(t('exp.uploadUnknown')) + folderLink();
      }
    } catch (err) {
      console.error(err);
      // 通信の失敗（Failed to fetch など）: Apps Script はファイルを保存してから結果を返すので、
      // 結果の受け取りだけが止められた（広告・トラッキング防止の拡張機能、ネットワークの制限など）場合も、ファイルは届いていることがある
      if (err && err.name === 'TypeError') msg.innerHTML = esc(t('exp.uploadNet', { msg: err.message || err })) + folderLink();
      else msg.textContent = t('exp.uploadFail', { msg: err.message || err });
    } finally {
      btns.forEach(b => b.disabled = false);
    }
  }

  // ---------------- 表示テーマ ----------------
  const THEME_KEY = 'uls-estimator-theme';
  function currentTheme() {
    try { const v = localStorage.getItem(THEME_KEY); return v === 'light' || v === 'dark' ? v : 'auto'; } catch (e) { return 'auto'; }
  }
  function renderThemeButtons() {
    const cur = currentTheme();
    document.querySelectorAll('.theme').forEach(b => {
      const on = b.dataset.themeOpt === cur;
      b.classList.toggle('on', on); b.setAttribute('aria-checked', on);
    });
  }
  function setTheme(v) {
    try { if (v === 'auto') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, v); } catch (e) { /* 無視 */ }
    if (v === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = v;
    renderThemeButtons();
    recompute(); // プレビュー（canvas）の色を描き直す
  }

  // ---------------- 表示言語 ----------------
  function renderLangButtons() {
    document.querySelectorAll('.lang').forEach(b => {
      const on = b.dataset.lang === I.lang;
      b.classList.toggle('on', on); b.setAttribute('aria-checked', on);
    });
  }
  function setLanguage(l) {
    if (l === I.lang) return;
    I.setLang(l);
    renderAbout();
    renderStock();
    document.querySelectorAll('.pane-toggle').forEach(b => { b.title = t(b.closest('.panel').classList.contains('collapsed') ? 'pane.expand' : 'pane.collapse'); });
    renderLangButtons();
    $('exportMsg').textContent = '';
    renderMachine();
    showMatStatus();
    renderShapeInfo();
    if (state.file) parseCurrent(); else { renderFileInfo(); renderLayers(); setStatus(t('status.ready')); }
  }

  loadStore();
  I.apply();
  renderLangButtons();
  renderThemeButtons();
  bind();
  renderStock();
  renderMachine();
  renderAbout();
  renderFileInfo();
  renderLayers();
  renderShapeInfo();
  setStatus(t('status.ready'));
  initMaterials();
  // ページを閉じる・隠れる時は、待たずに自動保存する
  window.addEventListener('pagehide', () => { if (autoTimer) autosaveNow(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && autoTimer) autosaveNow(); });
  restoreAutosave();
})();
