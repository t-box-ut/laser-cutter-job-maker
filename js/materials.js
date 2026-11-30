/* 材料パラメータ（Google スプレッドシート「Laser Cutter Setting Sheet」）
 *
 * 読み込み順: ① スプレッドシートを直接取得（CSV）→ ② 前回取得分（ブラウザに保存）→ ③ 同梱スナップショット（materials-data.js）
 * 列は 1 行目の見出しで探す（"Kodama" / "Uroco" の列から Power・Speed・PPI の 3 列）ので、列が増えても動く。
 */
(function (root) {
  'use strict';
  const SHEET_ID = '1soNI6l4xvOJfpHCQvZXwBVBKYXmMWyT0V0HyI8KtBn8';
  const SHEET_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`;
  const CSV_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=0`;
  const CACHE_KEY = 'uls-estimator-materials-v1';
  const T = (k, v) => (root.LI18N ? root.LI18N.t(k, v) : k);
  // アプリ内部の機種キー → スプレッドシートの見出し
  const MACHINE_COLUMN = { 'VLS6.60': /kodama/i, 'VLS2.30': /uroco/i };

  function parseCSV(text) {
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  const num = (s) => { const v = parseFloat(String(s || '').replace(/[^\d.\-]/g, '')); return isFinite(v) ? v : null; };
  const norm = (s) => String(s || '').trim();
  /** 材料名の正規化キー（「シナ合板」と「シナ合板 / Plywood」を同じ材料に） */
  const matKey = (s) => norm(s).split('/')[0].replace(/\s+/g, '').replace(/ニ/g, 'ニ').replace(/二(?=ュ)/g, 'ニ');

  function build(rows) {
    if (!rows || !rows.length) throw new Error(T('mat.e.empty'));
    const head = rows[0].map(norm);
    const find = (re) => head.findIndex(h => re.test(h));
    const cols = {};
    for (const m in MACHINE_COLUMN) cols[m] = find(MACHINE_COLUMN[m]);
    const noteCol = find(/note/i), dateCol = find(/更新|date/i);
    if (Object.values(cols).every(c => c < 0)) throw new Error(T('mat.e.cols'));
    const entries = [];
    const names = {}; // key -> 表示名（一番長い表記）
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const mat = norm(row[0]);
      if (!mat) continue;
      const kindText = norm(row[2]);
      const kind = /切断|cut/i.test(kindText) ? 'cut' : /ケガキ|score/i.test(kindText) ? 'score' : null;
      if (!kind) continue;
      const key = matKey(mat);
      if (!names[key] || mat.length > names[key].length) names[key] = mat;
      const params = {};
      for (const m in cols) {
        const c = cols[m];
        if (c < 0) { params[m] = null; continue; }
        const p = num(row[c]), s = num(row[c + 1]), ppi = num(row[c + 2]);
        params[m] = (p !== null && s !== null) ? { power: p, speed: s, ppi: ppi !== null ? ppi : 500 } : null;
      }
      entries.push({
        key, thickness: norm(row[1]) || '—', kind, kindText, params,
        note: noteCol >= 0 ? norm(row[noteCol]) : '', date: dateCol >= 0 ? norm(row[dateCol]) : '',
      });
    }
    // 材料 → 厚さ → {cut, score}
    const materials = [];
    const byKey = new Map();
    for (const e of entries) {
      if (!byKey.has(e.key)) { const m = { key: e.key, name: names[e.key], thicknesses: [] }; byKey.set(e.key, m); materials.push(m); }
      const m = byKey.get(e.key);
      let t = m.thicknesses.find(x => x.label === e.thickness);
      if (!t) { t = { label: e.thickness, cut: null, score: null, notes: [], dates: [] }; m.thicknesses.push(t); }
      t[e.kind] = e;
      if (e.note) t.notes.push(e.note);
      if (e.date) t.dates.push(e.date);
    }
    const tnum = (l) => { const v = parseFloat(l); return isFinite(v) ? v : -1; };
    materials.forEach(m => m.thicknesses.sort((a, b) => tnum(a.label) - tnum(b.label)));
    return { materials, count: entries.length };
  }

  /** CSV を fetch で取得（http/https で開いた時。file:// ではブラウザの CORS 制限で失敗する） */
  async function fetchCSV(timeoutMs) {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => ctl && ctl.abort(), timeoutMs || 8000);
    try {
      const r = await fetch(CSV_URL, { cache: 'no-store', signal: ctl ? ctl.signal : undefined });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const text = await r.text();
      if (/^\s*</.test(text)) throw new Error(T('mat.e.share'));
      return parseCSV(text);
    } finally { clearTimeout(timer); }
  }

  /** Google Visualization API を <script> で読み込む（JSONP）。index.html を直接開いた file:// でも使える。
   *  先頭 2 行を見出しとして取得し、見出し＋データの行配列に変換する。 */
  let jsonpSeq = 0;
  function fetchJSONP(timeoutMs) {
    return new Promise((resolve, reject) => {
      const cb = '__ulsSheetCb' + (++jsonpSeq) + '_' + Date.now();
      const s = document.createElement('script');
      const done = (fn, v) => { clearTimeout(timer); try { delete root[cb]; } catch (e) { root[cb] = undefined; } s.remove(); fn(v); };
      const timer = setTimeout(() => done(reject, new Error(T('mat.e.timeout'))), timeoutMs || 8000);
      root[cb] = (d) => {
        try {
          if (!d || d.status !== 'ok' || !d.table) throw new Error((d && d.errors && d.errors[0] && d.errors[0].detailed_message) || T('mat.e.fetch'));
          const t = d.table;
          const val = (c) => c == null ? '' : (c.f != null ? String(c.f) : (c.v == null ? '' : String(c.v)));
          const rows = [t.cols.map(c => c.label || '')].concat(t.rows.map(r => (r.c || []).map(val)));
          done(resolve, rows);
        } catch (e) { done(reject, e); }
      };
      s.onerror = () => done(reject, new Error(T('mat.e.connect')));
      s.src = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:json;responseHandler:${cb}&headers=2&gid=0&_=${Date.now()}`;
      document.head.appendChild(s);
    });
  }

  async function fetchLive(timeoutMs) {
    const isFile = typeof location !== 'undefined' && location.protocol === 'file:';
    if (!isFile) {
      try { return await fetchCSV(timeoutMs); } catch (e) { /* JSONP で再試行 */ }
    }
    return fetchJSONP(timeoutMs);
  }

  /** データ読み込み。戻り値 {db, source:'live'|'cache'|'snapshot', fetched, error} */
  async function load(opts) {
    opts = opts || {};
    let error = null;
    if (!opts.offlineOnly) {
      try {
        const rows = await fetchLive(opts.timeout);
        const db = build(rows);
        const fetched = new Date().toISOString();
        try { localStorage.setItem(CACHE_KEY, JSON.stringify({ fetched, rows })); } catch (e) { /* 保存不可 */ }
        return { db, source: 'live', fetched };
      } catch (e) { error = e.message || String(e); }
    }
    try {
      const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (c && c.rows) return { db: build(c.rows), source: 'cache', fetched: c.fetched, error };
    } catch (e) { /* 無視 */ }
    const s = root.LMAT_SNAPSHOT;
    if (s) return { db: build(s.rows), source: 'snapshot', fetched: s.fetched, error };
    throw new Error(error || T('mat.e.none'));
  }

  root.LMAT = { load, build, parseCSV, SHEET_URL, CSV_URL };
})(typeof self !== 'undefined' ? self : this);
