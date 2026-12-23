/* Rhinoceros (.3dm) パーサ
 * McNeel 公式の rhino3dm.js（WebAssembly 版 openNURBS）を CDN から読み込んで使う。
 * - 曲線（Line / Polyline / Arc / NURBS / PolyCurve）を上面図（XY）でベクターとして読み込む
 * - 色は Rhino と同じ規則（レイヤー / オブジェクト / 親）で決める。非表示のオブジェクトは除外、
 *   非表示のレイヤーは読み込んだうえでレイヤー一覧で初期状態 OFF にする
 * - ブロック（インスタンス参照）は展開する
 * - ハッチは、塗り（Solid・グラデーション）をラスター（彫刻）、線の模様（Hatch1・Grid など）を境界で切り取った線（ベクター）として読み込む
 * - 3D の形状（ポリサーフェス・押し出し・メッシュ）、文字・寸法は読み込まない（警告を出す）
 * 出力は DXF と同じ形式: { items, warnings, unitsName }
 */
(function (root) {
  'use strict';
  const VERSION = '9.2.0'; // 9.2 から API が変わった（点は {X, Y, Z}、一部の関数がプロパティに）
  const CDN = `https://cdn.jsdelivr.net/npm/rhino3dm@${VERSION}/`;
  const SAG = 0.0015; // 曲線分割の許容誤差 [inch]（AI と同じ値。円の分割数が ULS ドライバとほぼ一致する）
  const HATCH_MAX = 30000; // 1 つのハッチから作る線の上限（細かすぎる模様で固まらないように）
  const T = (k, v) => (root.LI18N ? root.LI18N.t(k, v) : k);

  let libPromise = null;
  function loadLib() {
    if (!libPromise) {
      libPromise = new Promise((resolve, reject) => {
        if (root.rhino3dm) return resolve();
        const s = document.createElement('script');
        s.src = CDN + 'rhino3dm.min.js';
        s.onload = () => resolve();
        s.onerror = () => reject(new Error(T('r3.noLib')));
        document.head.appendChild(s);
      }).then(() => root.rhino3dm({ locateFile: (f) => CDN + f }));
      libPromise.catch(() => { libPromise = null; });
    }
    return libPromise;
  }

  // UnitSystem の値 → [表示名, inch への倍率]
  const UNITS = {
    1: ['µm', 1 / 25400], 2: ['mm', 1 / 25.4], 3: ['cm', 1 / 2.54], 4: ['m', 1000 / 25.4],
    8: ['inch', 1], 9: ['feet', 12], 13: ['mil', 0.001],
  };

  const enumVal = (e) => (e && typeof e === 'object' && 'value' in e) ? e.value : e;
  const rgbOf = (c) => c ? [c.r | 0, c.g | 0, c.b | 0] : [0, 0, 0];

  // 4×4 変換行列（Rhino の Transform）を 2D アフィン [a,b,c,d,e,f]（x' = a x + c y + e, y' = b x + d y + f）に
  function xformToAffine(x) {
    return [x.M00, x.M10, x.M01, x.M11, x.M03, x.M13];
  }

  /**
   * ハッチパターンの線の定義 [{angle, base:[x,y], offset:[x,y], dashes:[…]}]。
   * rhino3dm には線の定義を返す関数がないので、encode() が返す openNURBS の保存形式（ON_HatchPattern）から読む。
   * 形: クラスのデータの中の「目印 0x40008000 + 長さ(8) + 版(4+4)」のかたまり。angle などは double、dashes は + が線・− が空き。
   */
  function patternLines(pattern) {
    const bin = atob(pattern.encode().data);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const dv = new DataView(u8.buffer);
    const i32 = (o) => dv.getInt32(o, true), f64 = (o) => dv.getFloat64(o, true);
    const chunk = (o) => {
      if (dv.getUint32(o, true) !== 0x40008000) throw new Error('hatch pattern: chunk');
      return { body: o + 20, end: o + 12 + dv.getUint32(o + 4, true) }; // body: 版の後ろ
    };
    let o = 0;
    while (dv.getUint32(o, true) !== 0x40008000) o++;
    const outer = chunk(o);
    o = chunk(outer.body).end;        // 名前・ID
    o += 4;                           // 塗りの種類
    o += 4 + 2 * i32(o);              // 説明の文字列（UTF-16）
    if (dv.getUint32(o, true) !== 0x40008000) throw new Error('hatch pattern: list');
    const n = i32(o + 12);           // 線の一覧のかたまりには版がなく、すぐ個数が入る
    const out = [];
    o += 16;
    for (let i = 0; i < n; i++) {
      const c = chunk(o), b = c.body, nd = i32(b + 40);
      const dashes = [];
      for (let k = 0; k < nd; k++) dashes.push(f64(b + 44 + 8 * k));
      out.push({ angle: f64(b), base: [f64(b + 8), f64(b + 16)], offset: [f64(b + 24), f64(b + 32)], dashes });
      o = c.end;
    }
    return out;
  }

  /**
   * 模様の線を境界（loops: 模様の座標での点列。穴は偶奇で抜く）で切り取る → [[x0,y0,x1,y1], …]。
   * 線が多すぎる時は null
   */
  function clipPattern(lines, loops, max) {
    const out = [];
    for (const L of lines) {
      const dx = Math.cos(L.angle), dy = Math.sin(L.angle);
      const step = L.offset[1];
      if (Math.abs(step) < 1e-9) continue;
      // 線に沿った座標 t と、直角な座標 s（base を原点に、線の間隔を 1 とする）
      const edges = [];
      let s0 = Infinity, s1 = -Infinity;
      for (const lp of loops) {
        const q = lp.map(p => { const x = p[0] - L.base[0], y = p[1] - L.base[1]; return [x * dx + y * dy, (y * dx - x * dy) / step]; });
        for (let i = 0; i < q.length; i++) {
          const a = q[i], b = q[(i + 1) % q.length];
          if (a[1] < s0) s0 = a[1]; if (a[1] > s1) s1 = a[1];
          if (a[1] !== b[1]) edges.push(a[1] < b[1] ? [a, b] : [b, a]);
        }
      }
      const k0 = Math.ceil(s0), k1 = Math.floor(s1);
      if (k1 - k0 > max) return null;
      const hits = new Map();
      for (const [a, b] of edges) {
        for (let k = Math.ceil(a[1]); k < b[1]; k++) { // 下端を含み上端を含まない（頂点の数え落とし・二重を防ぐ）
          const t = a[0] + (b[0] - a[0]) * (k - a[1]) / (b[1] - a[1]);
          if (hits.has(k)) hits.get(k).push(t); else hits.set(k, [t]);
        }
      }
      const period = L.dashes.reduce((v, d) => v + Math.abs(d), 0);
      const add = (k, t0, t1) => {
        const s = k * step;
        const x = L.base[0] - s * dy, y = L.base[1] + s * dx;
        out.push([x + t0 * dx, y + t0 * dy, x + t1 * dx, y + t1 * dy]);
      };
      for (const k of [...hits.keys()].sort((a, b) => a - b)) {
        if (k - s0 < 1e-6 || s1 - k < 1e-6) continue;    // 境界の端にちょうど重なる線は引かない（Rhino と同じ）
        const ts = hits.get(k).sort((a, b) => a - b);
        for (let i = 0; i + 1 < ts.length; i += 2) {
          const a = ts[i], b = ts[i + 1];
          if (b - a < 1e-9) continue;
          if (period < 1e-9) add(k, a, b);
          else {
            if ((b - a) / period * L.dashes.length > max) return null;
            const org = k * L.offset[0];
            let t = org + Math.floor((a - org) / period) * period;
            while (t < b) {
              for (const d of L.dashes) {
                const e = t + Math.abs(d);
                if (d > 0) { const u = Math.max(t, a), v = Math.min(e, b); if (v - u > 1e-9) add(k, u, v); }
                t = e;
              }
            }
          }
          if (out.length > max) return null;
        }
      }
    }
    return out;
  }

  async function parse(arrayBuffer) {
    const R = await loadLib();
    const doc = R.File3dm.fromByteArray(new Uint8Array(arrayBuffer));
    if (!doc) throw new Error(T('r3.bad'));
    const warnings = [];
    const counts = { solid: 0, text: 0, hatch: 0, hatchLines: 0, hatchDense: 0, other: {} };
    let nonPlanar = false;

    // 単位
    const u = UNITS[enumVal(doc.settings.modelUnitSystem)];
    const unitsName = u ? u[0] : T('units.mmUnknown');
    const scale = u ? u[1] : 1 / 25.4;
    const tol = SAG / scale; // モデル単位での弦誤差

    // レイヤー（親レイヤーが非表示なら子も非表示）
    const layers = [];
    const layerById = {};
    const lt = doc.layers;
    for (let i = 0; i < lt.count; i++) {
      const l = lt.get(i);
      const info = { color: rgbOf(l.color), visible: l.isVisible, id: l.id, parentId: l.parentLayerId, name: l.fullPath || l.name };
      layers[l.index !== undefined ? l.index : i] = info;
      layerById[l.id] = info;
    }
    const layerVisible = (info) => {
      for (let k = 0, cur = info; cur && k < 64; k++) {
        if (!cur.visible) return false;
        cur = layerById[cur.parentId];
      }
      return true;
    };

    const items = [];
    const objTable = doc.objects;
    const idefTable = doc.instanceDefinitions;
    const patterns = new Map(); // ハッチパターンの番号 → { solid, lines }
    for (const hp of doc.hatchPatterns) {
      const solid = enumVal(hp.fillType) !== 1;
      let lines = null;
      if (!solid) { try { lines = patternLines(hp); } catch (e) { console.warn('hatch pattern:', hp.name, e); } }
      patterns.set(hp.index, { solid, lines });
    }

    function colorFor(attr, parentRgb) {
      const src = enumVal(attr.colorSource);
      const layer = layers[attr.layerIndex];
      if (src === 1) return rgbOf(attr.objectColor);              // オブジェクト
      if (src === 3 && parentRgb) return parentRgb.slice();        // 親（ブロック）
      return layer ? layer.color.slice() : [0, 0, 0];              // レイヤー（マテリアルもレイヤー色で代用）
    }

    /** 曲線 → モデル座標の点列 [[x,y,z], …]（曲線でなければ null） */
    function curvePoints(curve) {
      const nc = curve.toNurbsCurve ? curve.toNurbsCurve() : null;
      if (!nc) return null;
      try {
        const dom = [nc.domain.T0, nc.domain.T1];
        const deg = nc.degree;
        const kl = nc.knots;
        const breaks = [dom[0]];
        const eps = Math.abs(dom[1] - dom[0]) * 1e-9;
        for (let i = 0; i < kl.count; i++) {
          const k = kl.get(i);
          if (k > breaks[breaks.length - 1] + eps && k < dom[1] - eps) breaks.push(k);
        }
        breaks.push(dom[1]);
        const P = (t) => { const p = nc.pointAt(t); return [p.X, p.Y, p.Z]; };
        const p0 = P(dom[0]);
        const z0 = p0[2];
        const out = [p0];
        const sub = (a, b, pa, pb, d) => {
          const tm = (a + b) / 2, pm = P(tm);
          const dx = pb[0] - pa[0], dy = pb[1] - pa[1];
          const L = Math.hypot(dx, dy);
          const dev = L > 1e-12 ? Math.abs((pm[0] - pa[0]) * dy - (pm[1] - pa[1]) * dx) / L : Math.hypot(pm[0] - pa[0], pm[1] - pa[1]);
          if (d < 14 && (dev > tol || d < 2)) { sub(a, tm, pa, pm, d + 1); sub(tm, b, pm, pb, d + 1); }
          else out.push(pb);
        };
        for (let s = 0; s + 1 < breaks.length; s++) {
          const a = breaks[s], b = breaks[s + 1];
          const pa = out[out.length - 1], pb = P(b);
          if (deg <= 1) out.push(pb); else sub(a, b, pa, pb, 0);
        }
        for (const p of out) if (Math.abs(p[2] - z0) > tol * 10) { nonPlanar = true; break; }
        return out;
      } finally { try { if (nc.delete) nc.delete(); } catch (e) { /* 無視 */ } }
    }
    const closeUp = (pts) => { const a = pts[0], b = pts[pts.length - 1]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-9) pts.push(a.slice()); return pts; };
    function flattenCurve(curve, m) {
      const out = curvePoints(curve);
      if (!out) return null;
      const pts = out.map(p => G().apply(m, p[0], p[1]));
      const closed = !!curve.isClosed;
      if (closed) closeUp(pts);
      return { pts, closed };
    }

    /** ハッチ → 塗り（ラスター 1 個）か、模様の線（ベクター）。読めなければ false */
    function addHatch(h, m, rgb, layer, grp) {
      const loops = [];
      const brep = h.toBrep();
      if (!brep) return false;
      for (let i = 0; i < brep.loops.count; i++) {
        const c = brep.loops.get(i).to3dCurve();
        const pts = c && curvePoints(c);
        if (pts && pts.length >= 3) loops.push(pts);
      }
      if (!loops.length) return false;
      const pat = patterns.get(h.patternIndex);
      if (!pat || pat.solid) {
        items.push({ type: 'raster', rgb, subpaths: loops.map(lp => closeUp(lp.map(p => G().apply(m, p[0], p[1])))), paint: 'fill', evenOdd: true, layer, grp });
        return true;
      }
      if (!pat.lines) return false;
      // 模様の座標（ハッチの平面で、基点を原点に、回転と倍率を戻したもの）で切り取ってから、モデル座標に戻す
      const pl = h.plane, X = pl.XAxis, Y = pl.YAxis, O = pl.Origin, B = h.basePoint;
      const dot = (p, V) => p[0] * V.X + p[1] * V.Y + p[2] * V.Z;
      const o3 = [O.X, O.Y, O.Z], b3 = [B.X - O.X, B.Y - O.Y, B.Z - O.Z];
      const bx = dot(b3, X), by = dot(b3, Y);
      const cs = Math.cos(h.patternRotation), sn = Math.sin(h.patternRotation), sc = h.patternScale || 1;
      const toPat = (p) => {
        const d = [p[0] - o3[0], p[1] - o3[1], p[2] - o3[2]];
        const x = dot(d, X) - bx, y = dot(d, Y) - by;
        return [(x * cs + y * sn) / sc, (y * cs - x * sn) / sc];
      };
      const toPage = (px, py) => {
        const x = (px * cs - py * sn) * sc + bx, y = (px * sn + py * cs) * sc + by;
        return G().apply(m, o3[0] + x * X.X + y * Y.X, o3[1] + x * X.Y + y * Y.Y);
      };
      const segs = clipPattern(pat.lines, loops.map(lp => lp.map(toPat)), HATCH_MAX);
      if (!segs) { counts.hatchDense++; return true; }
      for (const q of segs) items.push({ type: 'vector', rgb, pts: [toPage(q[0], q[1]), toPage(q[2], q[3])], closed: false, layer, grp });
      if (segs.length) counts.hatchLines++;
      return true;
    }

    function processObject(obj, m, parentRgb, depth, grp, key) {
      const attr = obj.attributes;
      const geo = obj.geometry;
      try {
        const mode = enumVal(attr.mode);
        if (attr.visible === false || mode === 1) return;               // 非表示
        const layer = layers[attr.layerIndex];
        const lname = layer ? layer.name : '(レイヤーなし)';
        if (layer) layer.used = true;
        const rgb = colorFor(attr, parentRgb);
        const type = geo && geo.constructor ? geo.constructor.name : '';
        if (geo && typeof geo.toNurbsCurve === 'function' && /Curve$/.test(type)) {
          const c = flattenCurve(geo, m);
          if (c && c.pts.length >= 2) { items.push({ type: 'vector', rgb, pts: c.pts, closed: c.closed, layer: lname, grp: grp || undefined }); if (layer) layer.hasItems = true; }
        } else if (type === 'InstanceReferenceGeometry') {
          if (depth > 16) { warn(T('dxf.deepBlock')); return; }
          const idef = idefTable.findId(geo.parentIdefId);
          if (!idef) { warn(T('r3.noIdef')); return; }
          const xf = geo.xform;
          const mm = G().matMul(xformToAffine(xf), m);
          const ids = idef.getObjectIds() || [];
          for (const id of ids) {
            const child = objTable.findId(id);
            if (child) processObject(child, mm, rgb, depth + 1, grp, key);
          }
        } else if (/Brep|Extrusion|Mesh|SubD|Surface|PointCloud/.test(type)) {
          counts.solid++;
        } else if (/Text|Dimension|Leader|Annotation|Centermark/.test(type)) {
          counts.text++;
        } else if (type === 'Hatch') {
          // 模様の線は 1 つのまとまりとして選択・移動できるようにグループにする
          let ok = false;
          const n0 = items.length;
          try { ok = addHatch(geo, m, rgb, lname, grp || 'h' + key); } catch (e) { console.warn('hatch:', e); items.length = n0; }
          if (!ok) counts.hatch++;
          else if (items.length > n0 && layer) layer.hasItems = true;
        } else if (type === 'Point') {
          // 点は無視
        } else {
          counts.other[type || '不明'] = (counts.other[type || '不明'] || 0) + 1;
        }
      } finally {
        // ObjectAttributes / GeometryBase の delete() は rhino3dm 8.17 でクラッシュするため呼ばない
      }
    }
    function warn(s) { if (!warnings.includes(s)) warnings.push(s); }

    // グループ: 同じグループに属するオブジェクトをまとめる（入れ子・複数のグループは 1 つにまとめる）
    const gParent = new Map();
    const gFind = (g) => { while (gParent.has(g) && gParent.get(g) !== g) g = gParent.get(g); return g; };
    const gUnion = (a, b) => { const ra = gFind(a), rb = gFind(b); if (ra !== rb) gParent.set(rb, ra); };
    const groupsOf = (attr) => {
      try { const gl = attr.groupCount > 0 && attr.getGroupList ? Array.from(attr.getGroupList() || []) : []; return gl; } catch (e) { return []; }
    };
    const top = [];
    for (const obj of objTable) {
      const attr = obj.attributes;
      const isIdefObj = attr.isInstanceDefinitionObject || enumVal(attr.mode) === 3;
      if (isIdefObj) continue; // ブロック定義の中身（インスタンス参照から描く）
      const gl = groupsOf(attr);
      for (const g of gl) { if (!gParent.has(g)) gParent.set(g, g); gUnion(gl[0], g); }
      top.push({ obj, gl });
    }
    // モデル単位 → inch、Y 反転（左上原点への平行移動は app 側で行う）
    const base = [scale, 0, 0, -scale, 0, 0];
    top.forEach(({ obj, gl }, i) => {
      // グループの図形・ブロック（インスタンス）は 1 つのまとまりとして選択・移動する
      let grp = gl.length ? 'g' + gFind(gl[0]) : null;
      if (!grp) { try { const g = obj.geometry; if (g && g.constructor && g.constructor.name === 'InstanceReferenceGeometry') grp = 'b' + i; } catch (e) { /* 無視 */ } }
      processObject(obj, base, null, 0, grp, i);
    });

    if (!items.length) warnings.push(T('r3.noCurves'));
    if (counts.solid) warnings.push(T('r3.solid', { n: counts.solid }));
    if (counts.text) warnings.push(T('r3.text', { n: counts.text }));
    if (counts.hatchLines) warnings.push(T('r3.hatchLines', { n: counts.hatchLines }));
    if (counts.hatchDense) warnings.push(T('r3.hatchDense', { n: counts.hatchDense }));
    if (counts.hatch) warnings.push(T('r3.hatch', { n: counts.hatch }));
    for (const k in counts.other) warnings.push(T('r3.other', { t: k, n: counts.other[k] }));
    if (nonPlanar) warnings.push(T('r3.nonPlanar'));
    const layerList = layers.filter(l => l && l.hasItems).map(l => ({ name: l.name, visible: layerVisible(l) }));
    if (items.some(it => it.layer === '(レイヤーなし)')) layerList.push({ name: '(レイヤーなし)', visible: true });
    return { items, warnings, unitsName, layers: layerList };
  }

  const G = () => root.LG;
  root.LR3 = { parse, loadLib, VERSION };
})(typeof self !== 'undefined' ? self : this);
