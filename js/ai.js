/* Illustrator (.ai) / PDF パーサ
 * - PDF 互換 AI（通常の保存形式）: pdf.js のオペレーターリストからパスと色を取得
 * - 旧形式 AI（PostScript ベース, AI8 以前など）: 簡易 PostScript 解釈
 * ULS ドライバと同じく、線幅 0.001 inch (0.0254mm) 以下の線 → ベクター、それ以外の線・塗り → ラスター
 */
(function (root) {
  'use strict';
  const G = root.LG;
  const T = (k, v) => (root.LI18N ? root.LI18N.t(k, v) : k);
  const HAIRLINE = 0.001;   // inch
  const TOL = 0.0015;       // 曲線分割の許容誤差 inch（ULS ドライバの分割数に合わせた値）

  async function parse(arrayBuffer, opts) {
    opts = opts || {};
    const bytes = new Uint8Array(arrayBuffer);
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 2048)));
    if (head.indexOf('%PDF') >= 0) return parsePdf(bytes, opts);
    if (head.startsWith('%!PS-Adobe')) {
      const text = new TextDecoder('latin1').decode(bytes);
      // PDF 部分が埋め込まれている場合もある
      const pi = text.indexOf('%PDF-');
      if (pi > 0) return parsePdf(bytes.subarray(pi), opts);
      return parseLegacy(text);
    }
    throw new Error(T('ai.notAi'));
  }

  async function parsePdf(bytes, opts) {
    if (!root.pdfjsLib) throw new Error(T('ai.noPdfjs'));
    const pdfjs = root.pdfjsLib;
    const OPS = pdfjs.OPS;
    // グループ用のネイティブデータは先に読み始める（pdf.js はバイト列をワーカーへ渡して空にするため、複製を使う）
    const natP = readNativePaints(bytes.slice()).catch((e) => { console.warn('AI groups:', e); return null; });
    const doc = await pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise;
    const pageNo = Math.min(Math.max(1, opts.page || 1), doc.numPages);
    const page = await doc.getPage(pageNo);
    let ocConfig = null;
    try { ocConfig = await doc.getOptionalContentConfig(); } catch (e) { /* なし */ }
    const opList = await page.getOperatorList();
    const view = page.view; // [x0, y0, x1, y1] pt
    const userUnit = page.userUnit || 1;
    const warnings = [];
    const items = [];
    let textCount = 0, shadingCount = 0, imageCount = 0, patternCount = 0;

    // ページ座標(pt, Y 上向き) → inch(Y 下向き, 左上原点)
    const pageM = [userUnit / 72, 0, 0, -userUnit / 72, -view[0] * userUnit / 72, view[3] * userUnit / 72];

    let st = { ctm: [1, 0, 0, 1, 0, 0], stroke: [0, 0, 0], fill: [0, 0, 0], lw: 1, fillPattern: false, clip: -1 };
    const stack = [];
    const mcStack = []; // optional content（Illustrator のレイヤー）: {name, visible} か null
    const hidden = 0;   // 非表示レイヤーも読み込む（レイヤー一覧で OFF にする）
    const layerVis = new Map();
    const curLayer = () => { for (let k = mcStack.length - 1; k >= 0; k--) if (mcStack[k]) return mcStack[k].name; return '(レイヤーなし)'; };
    const ocName = (props) => {
      try {
        if (props && props.type === 'OCG' && ocConfig && ocConfig.getGroup) { const g = ocConfig.getGroup(props.id); if (g && g.name) return g.name; }
      } catch (e) { /* 無視 */ }
      return (props && (props.name || props.id)) || 'レイヤー';
    };
    let path = []; // サブパス配列（ページ座標 inch）
    const clips = []; // クリップの形（st.clip はこの番号）。グラデーションの塗りは「クリップ + sh」で書かれるので、その形に使う
    let clipNext = null; // W / W* の後の endPath で有効になるクリップ
    let cur = null, startPt = null;

    const toPage = (x, y) => { const p = G.apply(st.ctm, x, y); return G.apply(pageM, p[0], p[1]); };
    const lineWidthInch = () => {
      const m = st.ctm; const s = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
      return st.lw * s * userUnit / 72;
    };
    const parseColor = (args) => {
      if (!args) return [0, 0, 0];
      if (typeof args[0] === 'string') {
        const h = args[0].replace('#', '');
        return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
      }
      if (args.length >= 3) return [args[0], args[1], args[2]].map(v => Math.round(v));
      return [0, 0, 0];
    };

    function buildPath(ops, args) {
      let ai = 0;
      for (let k = 0; k < ops.length; k++) {
        const op = ops[k];
        if (op === OPS.moveTo) {
          const x = args[ai++], y = args[ai++];
          const p = toPage(x, y);
          cur = [p]; path.push(cur); startPt = p;
        } else if (op === OPS.lineTo) {
          const p = toPage(args[ai++], args[ai++]);
          if (!cur) { cur = [p]; path.push(cur); startPt = p; } else cur.push(p);
        } else if (op === OPS.curveTo || op === OPS.curveTo2 || op === OPS.curveTo3) {
          let c1, c2, e;
          const last = cur ? cur[cur.length - 1] : [0, 0];
          if (op === OPS.curveTo) {
            c1 = toPage(args[ai++], args[ai++]); c2 = toPage(args[ai++], args[ai++]); e = toPage(args[ai++], args[ai++]);
          } else if (op === OPS.curveTo2) { // v: 第1制御点 = 現在点
            c1 = last; c2 = toPage(args[ai++], args[ai++]); e = toPage(args[ai++], args[ai++]);
          } else { // y: 第2制御点 = 終点
            c1 = toPage(args[ai++], args[ai++]); e = toPage(args[ai++], args[ai++]); c2 = e;
          }
          if (!cur) { cur = [last]; path.push(cur); }
          G.flattenCubic(last, c1, c2, e, TOL, cur);
        } else if (op === OPS.closePath) {
          if (cur && cur.length) { const s = cur[0]; cur.push([s[0], s[1]]); cur.closed = true; cur = null; }
        } else if (op === OPS.rectangle) {
          const x = args[ai++], y = args[ai++], w = args[ai++], h = args[ai++];
          const r = [toPage(x, y), toPage(x + w, y), toPage(x + w, y + h), toPage(x, y + h)];
          r.push(r[0].slice()); r.closed = true;
          path.push(r); cur = null;
        }
      }
    }

    const pdfPaints = []; // 塗り・線 1 回ごとの範囲の中心と大きさ（ページ座標 pt, Y 上向き）
    function paint(doStroke, doFill, evenOdd, close) {
      if (clipNext) { applyClip(clipNext === 'eo'); clipNext = null; }
      if (hidden > 0) { path = []; cur = null; return; }
      const subs = path.filter(sp => sp.length >= 2);
      const n0 = items.length;
      if (subs.length && (doStroke || doFill)) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const sp of subs) for (const p of sp) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
        const k = 72 / userUnit; // inch（Y 下向き）→ pt（Y 上向き）
        pdfPaints.push({ c: [(x0 + x1) / 2 * k + view[0], view[3] - (y0 + y1) / 2 * k], size: Math.max(x1 - x0, y1 - y0) * k });
      }
      const pidx = pdfPaints.length - 1;
      if (close) subs.forEach(sp => { const a = sp[0], b = sp[sp.length - 1]; if (a[0] !== b[0] || a[1] !== b[1]) sp.push(a.slice()); sp.closed = true; });
      if (doFill && subs.length) {
        if (st.fillPattern) patternCount++;
        items.push({ type: 'raster', rgb: st.fill.slice(), subpaths: subs.map(sp => sp.map(p => p.slice())), paint: 'fill', evenOdd: !!evenOdd, layer: curLayer() });
      }
      if (doStroke && subs.length) {
        const w = lineWidthInch();
        if (w <= HAIRLINE + 1e-9) {
          for (const sp of subs) {
            const a = sp[0], b = sp[sp.length - 1];
            items.push({ type: 'vector', rgb: st.stroke.slice(), pts: sp.map(p => p.slice()), closed: !!sp.closed || (a[0] === b[0] && a[1] === b[1]), layer: curLayer() });
          }
        } else {
          items.push({ type: 'raster', rgb: st.stroke.slice(), subpaths: subs.map(sp => sp.map(p => p.slice())), paint: 'stroke', width: w, evenOdd: false, layer: curLayer() });
        }
      }
      for (let k = n0; k < items.length; k++) items[k].pidx = pidx;
      path = []; cur = null;
    }

    /** クリップを重ねる。入れ子の時は小さい方（グラデーションの形）を使う */
    function applyClip(evenOdd) {
      const subs = path.filter(sp => sp.length >= 3).map(sp => sp.map(p => p.slice()));
      if (!subs.length) return;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const sp of subs) for (const p of sp) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
      const area = (x1 - x0) * (y1 - y0);
      if (st.clip >= 0 && clips[st.clip].area < area) return;
      clips.push({ subs, evenOdd, area });
      st.clip = clips.length - 1;
    }
    /** グラデーション（sh）: 今のクリップの形を黒の塗りとして扱う */
    function paintShading() {
      if (st.clip < 0) { shadingCount++; return; }
      const c = clips[st.clip], keep = st.fill, pat = st.fillPattern;
      path = c.subs.map(sp => { const q = sp.map(p => p.slice()); q.closed = true; return q; }); cur = null;
      st.fill = [0, 0, 0]; st.fillPattern = true; // パターン塗りと同じ注意を出す
      paint(false, true, c.evenOdd, true);
      st.fill = keep; st.fillPattern = pat;
    }

    function imageQuad(rgb) {
      if (hidden > 0) return;
      const q = [toPage(0, 0), toPage(1, 0), toPage(1, 1), toPage(0, 1)];
      q.push(q[0].slice());
      items.push({ type: 'raster', rgb, subpaths: [q], paint: 'fill', evenOdd: false, image: true, layer: curLayer() });
      imageCount++;
    }

    const fnArray = opList.fnArray, argsArray = opList.argsArray;
    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i], args = argsArray[i];
      switch (fn) {
        case OPS.save: stack.push(JSON.parse(JSON.stringify(st))); break;
        case OPS.restore: if (stack.length) st = stack.pop(); break;
        case OPS.transform: st.ctm = G.matMul(args, st.ctm); break;
        case OPS.paintFormXObjectBegin:
          stack.push(JSON.parse(JSON.stringify(st)));
          if (args && args[0] && args[0].length === 6) st.ctm = G.matMul(Array.from(args[0]), st.ctm);
          break;
        case OPS.paintFormXObjectEnd: if (stack.length) st = stack.pop(); break;
        case OPS.setLineWidth: st.lw = args[0]; break;
        case OPS.setGState:
          for (const [k, v] of (args[0] || [])) if (k === 'LW') st.lw = v;
          break;
        case OPS.setStrokeRGBColor: st.stroke = parseColor(args); break;
        case OPS.setFillRGBColor: st.fill = parseColor(args); st.fillPattern = false; break;
        case OPS.setStrokeGray: st.stroke = [args[0] * 255, args[0] * 255, args[0] * 255].map(Math.round); break;
        case OPS.setFillGray: st.fill = [args[0] * 255, args[0] * 255, args[0] * 255].map(Math.round); break;
        case OPS.setFillColorN: st.fillPattern = true; st.fill = [0, 0, 0]; break; // pdf.js ではパターン塗りのみここに来る
        case OPS.constructPath: buildPath(args[0], args[1]); break;
        case OPS.moveTo: case OPS.lineTo: case OPS.curveTo: case OPS.curveTo2: case OPS.curveTo3: case OPS.closePath: case OPS.rectangle:
          buildPath([fn], args || []); break;
        case OPS.stroke: paint(true, false, false, false); break;
        case OPS.closeStroke: paint(true, false, false, true); break;
        case OPS.fill: paint(false, true, false, true); break;
        case OPS.eoFill: paint(false, true, true, true); break;
        case OPS.fillStroke: paint(true, true, false, false); break;
        case OPS.eoFillStroke: paint(true, true, true, false); break;
        case OPS.closeFillStroke: paint(true, true, false, true); break;
        case OPS.closeEOFillStroke: paint(true, true, true, true); break;
        case OPS.endPath: if (clipNext) applyClip(clipNext === 'eo'); clipNext = null; path = []; cur = null; break;
        case OPS.clip: clipNext = 'nz'; break; // クリップで図形を切り取ることはしない（形はグラデーションにだけ使う）
        case OPS.eoClip: clipNext = 'eo'; break;
        case OPS.showText: case OPS.showSpacedText: case OPS.nextLineShowText: case OPS.nextLineSetSpacingShowText:
          if (!hidden) textCount++; break;
        case OPS.shadingFill: if (!hidden) paintShading(); break;
        case OPS.paintImageXObject: case OPS.paintInlineImageXObject: case OPS.paintImageXObjectRepeat:
          imageQuad([0, 0, 0]); break;
        case OPS.paintImageMaskXObject: case OPS.paintSolidColorImageMask: case OPS.paintImageMaskXObjectGroup:
          imageQuad(st.fill.slice()); break;
        case OPS.beginMarkedContentProps: {
          if (args && args[0] === 'OC' && args[1]) {
            let vis = true;
            try { if (ocConfig) vis = ocConfig.isVisible(args[1]); } catch (e) { vis = true; }
            const name = ocName(args[1]);
            if (!layerVis.has(name)) layerVis.set(name, vis);
            mcStack.push({ name, visible: vis });
          } else mcStack.push(null);
          break;
        }
        case OPS.beginMarkedContent: mcStack.push(null); break;
        case OPS.endMarkedContent: mcStack.pop(); break;
        default: break;
      }
    }

    // Illustrator のグループ（AI のネイティブデータから読み、PDF の塗り・線と順番で対応付ける）
    try {
      const nat = await natP;
      if (nat && nat.groups > 0) {
        if (!applyNativeGroups(items, pdfPaints, nat.paints)) warnings.push(T('ai.noGroups'));
      }
    } catch (e) { console.warn('AI groups:', e); }
    if (textCount) warnings.push(T('ai.text', { n: textCount }));
    if (shadingCount) warnings.push(T('ai.shading', { n: shadingCount }));
    if (patternCount) warnings.push(T('ai.pattern', { n: patternCount }));
    if (imageCount) warnings.push(T('ai.image', { n: imageCount }));
    const artW = (view[2] - view[0]) * userUnit / 72, artH = (view[3] - view[1]) * userUnit / 72;
    const usedL = new Set(items.map(it => it.layer));
    const layerList = [...layerVis.entries()].filter(([n]) => usedL.has(n)).map(([name, visible]) => ({ name, visible }));
    if (usedL.has('(レイヤーなし)')) layerList.push({ name: '(レイヤーなし)', visible: true });
    return { items, warnings, unitsName: T('units.pt'), numPages: doc.numPages, page: pageNo, artboard: { w: artW, h: artH }, layers: layerList };
  }

  /** 旧形式（PostScript ベース）AI の簡易解釈 */
  function parseLegacy(text) {
    const warnings = [];
    const items = [];
    let bb = null;
    const m1 = text.match(/%%HiResBoundingBox:\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)/) || text.match(/%%BoundingBox:\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)/);
    if (m1) bb = m1.slice(1, 5).map(Number);
    const top = bb ? bb[3] : 0, left = bb ? bb[0] : 0;
    const P = (x, y) => [(x - left) / 72, (top - y) / 72];
    let body = text;
    const se = text.indexOf('%%EndSetup');
    if (se >= 0) body = text.slice(se);
    const lines = body.split(/\r\n|\r|\n/);
    let fill = [0, 0, 0], stroke = [0, 0, 0], lw = 1;
    let path = [], cur = null, last = [0, 0];
    let textCount = 0;
    const cmyk = (c, m, y, k) => [255 * (1 - c) * (1 - k), 255 * (1 - m) * (1 - k), 255 * (1 - y) * (1 - k)].map(Math.round);
    const flush = (doStroke, doFill, close) => {
      const subs = path.filter(sp => sp.length >= 2);
      if (close) subs.forEach(sp => { const a = sp[0], b = sp[sp.length - 1]; if (a[0] !== b[0] || a[1] !== b[1]) sp.push(a.slice()); sp.closed = true; });
      const n0 = items.length;
      if (doFill && subs.length) items.push({ type: 'raster', rgb: fill.slice(), subpaths: subs, paint: 'fill', evenOdd: false });
      if (doStroke && subs.length) {
        const w = lw / 72;
        if (w <= HAIRLINE + 1e-9) subs.forEach(sp => items.push({ type: 'vector', rgb: stroke.slice(), pts: sp, closed: !!sp.closed }));
        else items.push({ type: 'raster', rgb: stroke.slice(), subpaths: subs, paint: 'stroke', width: w });
      }
      if (gDepth > 0) for (let k = n0; k < items.length; k++) items[k].grp = 'g' + gTop;
      path = []; cur = null;
    };
    let gDepth = 0, gTop = -1, gN = 0; // グループ（u … U）
    let inText = false;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line[0] === '%') continue;
      if (/^\d+\s+To$/.test(line) || line === 'TO' && false) { inText = true; textCount++; continue; }
      if (line === 'TO') { inText = false; continue; }
      if (inText) continue;
      if (line === 'u') { if (gDepth === 0) gTop = gN++; gDepth++; continue; }
      if (line === 'U') { gDepth = Math.max(0, gDepth - 1); continue; }
      const tok = line.split(/\s+/);
      const op = tok[tok.length - 1];
      const n = tok.slice(0, -1).map(Number);
      switch (op) {
        case 'm': { const p = P(n[0], n[1]); cur = [p]; path.push(cur); last = p; break; }
        case 'l': case 'L': { const p = P(n[0], n[1]); if (!cur) { cur = [last]; path.push(cur); } cur.push(p); last = p; break; }
        case 'c': case 'C': { const c1 = P(n[0], n[1]), c2 = P(n[2], n[3]), e = P(n[4], n[5]); if (!cur) { cur = [last]; path.push(cur); } G.flattenCubic(last, c1, c2, e, TOL, cur); last = e; break; }
        case 'v': case 'V': { const c2 = P(n[0], n[1]), e = P(n[2], n[3]); if (!cur) { cur = [last]; path.push(cur); } G.flattenCubic(last, last, c2, e, TOL, cur); last = e; break; }
        case 'y': case 'Y': { const c1 = P(n[0], n[1]), e = P(n[2], n[3]); if (!cur) { cur = [last]; path.push(cur); } G.flattenCubic(last, c1, e, e, TOL, cur); last = e; break; }
        case 'S': flush(true, false, false); break;
        case 's': flush(true, false, true); break;
        case 'f': flush(false, true, true); break;
        case 'F': flush(false, true, false); break;
        case 'b': flush(true, true, true); break;
        case 'B': flush(true, true, false); break;
        case 'n': case 'N': path = []; cur = null; break;
        case 'w': if (n.length === 1 && !isNaN(n[0])) lw = n[0]; break;
        case 'k': if (n.length === 4) fill = cmyk(...n); break;
        case 'K': if (n.length === 4) stroke = cmyk(...n); break;
        case 'g': if (n.length === 1) fill = [1, 1, 1].map(() => Math.round(n[0] * 255)); break;
        case 'G': if (n.length === 1) stroke = [1, 1, 1].map(() => Math.round(n[0] * 255)); break;
        case 'Xa': if (n.length === 3) fill = n.map(v => Math.round(v * 255)); break;
        case 'XA': if (n.length === 3) stroke = n.map(v => Math.round(v * 255)); break;
        case 'x': case 'X': {
          const nums = tok.filter(t => /^[-\d.]+$/.test(t)).map(Number);
          if (nums.length >= 4) { const c = cmyk(nums[0], nums[1], nums[2], nums[3]); if (op === 'x') fill = c; else stroke = c; }
          break;
        }
        default: break;
      }
    }
    if (textCount) warnings.push(T('ai.text', { n: textCount }));
    warnings.push(T('ai.legacy'));
    return { items, warnings, unitsName: 'pt', numPages: 1, page: 1, artboard: bb ? { w: (bb[2] - bb[0]) / 72, h: (bb[3] - bb[1]) / 72 } : null };
  }

  // ---------------- Illustrator のネイティブデータ（グループ構造） ----------------
  // PDF 互換 AI の /AIPrivateData にある Illustrator 本来のデータ（PostScript 風のテキスト）を読む。
  // AI 2020 以降は Zstandard 圧縮（%AI24_ZStandard_Data）、それより前は zlib 圧縮（%AI12_CompressedData）。
  // グループは u … U、複合パスは *u … *U。塗り・線（s S f F b B）の順番は PDF の描画順と同じ。
  const FZSTD = 'https://cdn.jsdelivr.net/npm/fzstd@0.1.1/umd/index.js';
  let zstdPromise = null;
  function loadZstd() {
    if (!zstdPromise) {
      zstdPromise = new Promise((resolve, reject) => {
        if (root.fzstd) return resolve(root.fzstd);
        const s = document.createElement('script');
        s.src = FZSTD;
        s.onload = () => root.fzstd ? resolve(root.fzstd) : reject(new Error('fzstd'));
        s.onerror = () => reject(new Error('fzstd'));
        document.head.appendChild(s);
      });
      zstdPromise.catch(() => { zstdPromise = null; });
    }
    return zstdPromise;
  }
  async function inflate(u8) {
    const ds = new DecompressionStream('deflate');
    const out = await new Response(new Blob([u8]).stream().pipeThrough(ds)).arrayBuffer();
    return new Uint8Array(out);
  }
  async function readNativePaints(bytes) {
    const txt = new TextDecoder('latin1').decode(bytes);
    const refs = [...txt.matchAll(/\/AIPrivateData(\d+) (\d+) 0 R/g)].map(m => [+m[1], +m[2]]).sort((a, b) => a[0] - b[0]);
    if (!refs.length) return null;
    const seen = new Set(), parts = [];
    for (const [n, oid] of refs) {
      if (seen.has(n)) continue; seen.add(n);
      const re = new RegExp('(?:^|[^0-9])' + oid + ' 0 obj', 'g');
      let m, p = -1; while ((m = re.exec(txt))) p = m.index + m[0].length; // 最後の定義（追記保存に対応）
      if (p < 0) return null;
      let s = txt.indexOf('stream', p);
      const dict = txt.slice(p, s);
      s += 6; if (txt[s] === '\r') s++; if (txt[s] === '\n') s++;
      const lm = dict.match(/\/Length (\d+)(?!\d| \d+ R)/);
      const e = lm ? s + +lm[1] : txt.indexOf('endstream', s);
      let chunk = bytes.subarray(s, e);
      if (/FlateDecode/.test(dict)) chunk = await inflate(chunk);
      parts.push(chunk);
    }
    let len = 0; for (const c of parts) len += c.length;
    const data = new Uint8Array(len); let o = 0; for (const c of parts) { data.set(c, o); o += c.length; }
    const head = new TextDecoder('latin1').decode(data.subarray(0, 64));
    let text;
    const mz = head.match(/^%AI\d+_ZStandard_Data/), mc = head.match(/^%AI\d+_CompressedData/);
    if (mz) { const z = await loadZstd(); text = new TextDecoder('latin1').decode(z.decompress(data.subarray(mz[0].length))); }
    else if (mc) text = new TextDecoder('latin1').decode(await inflate(data.subarray(mc[0].length)));
    else text = new TextDecoder('latin1').decode(data);
    return parseNative(text);
  }
  /** 塗り・線 1 回ごとに {grp: いちばん外側のグループ番号（-1 = なし）, b: 範囲の中心と大きさ} */
  function parseNative(text) {
    const a = text.indexOf('%AI5_BeginLayer');
    if (a < 0) return null;
    const b = text.lastIndexOf('%AI5_EndLayer');
    const lines = text.slice(a, b > a ? b : undefined).split(/\r\n|\r|\n/);
    const paints = [];
    let depth = 0, top = -1, groups = 0, comp = 0, compPainted = false, inText = false;
    let bb = null, cbb = null; // 今のパス・複合パスの範囲
    const addPt = (box, x, y) => { if (!box) return [x, y, x, y]; if (x < box[0]) box[0] = x; if (y < box[1]) box[1] = y; if (x > box[2]) box[2] = x; if (y > box[3]) box[3] = y; return box; };
    const done = (box) => box ? { c: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], size: Math.max(box[2] - box[0], box[3] - box[1]) } : null;
    for (const raw of lines) {
      const l = raw.trim();
      if (!l || l[0] === '%') continue;
      if (inText) { if (l === 'TO') inText = false; continue; }
      if (/^\d+\s+To$/.test(l)) { inText = true; continue; }
      if (l === 'u') { if (depth === 0) top = groups++; depth++; continue; }
      if (l === 'U') { depth = Math.max(0, depth - 1); continue; }
      if (l === '*u') { comp++; compPainted = false; cbb = null; continue; }
      if (l === '*U') {
        comp = Math.max(0, comp - 1);
        if (!comp && compPainted) paints.push({ grp: depth > 0 ? top : -1, b: done(cbb) });
        compPainted = false; continue;
      }
      const tok = l.split(/\s+/);
      const op = tok[tok.length - 1];
      if (/^[mLlCcVvYy]$/.test(op) && tok.length >= 3 && tok.length % 2 === 1) {
        for (let k = 0; k + 1 < tok.length - 1; k += 2) {
          const x = +tok[k], y = +tok[k + 1];
          if (isNaN(x) || isNaN(y)) continue;
          bb = addPt(bb, x, y);
          if (comp) cbb = addPt(cbb, x, y);
        }
        continue;
      }
      if (tok.length === 1 && /^[sSfFbB]$/.test(op)) {
        if (comp) compPainted = true; else paints.push({ grp: depth > 0 ? top : -1, b: done(bb) });
        bb = null; continue;
      }
      if (tok.length === 1 && (op === 'n' || op === 'N')) { bb = null; continue; }
    }
    return { paints, groups };
  }
  /** PDF の塗り・線と数・位置が合えば、図形にグループを付ける */
  function applyNativeGroups(items, pdfPaints, nat) {
    if (!nat.length || nat.length !== pdfPaints.length) return false;
    // 範囲の中心の差（平行移動。Y は同じ向きか反転）がすべてほぼ同じか。曲線は制御点の分だけずれるので大きさに応じて許す
    const pairs = [];
    for (let i = 0; i < nat.length; i++) if (nat[i].b && pdfPaints[i]) pairs.push([pdfPaints[i], nat[i].b]);
    if (pairs.length) {
      const ok = (sy) => {
        const dx = pairs[0][0].c[0] - pairs[0][1].c[0], dy = pairs[0][0].c[1] - sy * pairs[0][1].c[1];
        return pairs.every(([p, q]) => {
          const tol = 1.5 + 0.15 * Math.max(p.size, q.size);
          return Math.abs(p.c[0] - q.c[0] - dx) < tol && Math.abs(p.c[1] - sy * q.c[1] - dy) < tol;
        });
      };
      if (!ok(1) && !ok(-1)) return false;
    }
    for (const it of items) if (it.pidx != null && nat[it.pidx] && nat[it.pidx].grp >= 0) it.grp = 'g' + nat[it.pidx].grp;
    return true;
  }

  root.LAI = { parse, parseNative };
})(typeof self !== 'undefined' ? self : this);
