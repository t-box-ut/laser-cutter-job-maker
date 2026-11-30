/* 画像（JPG / PNG）の読み込み — ラスター彫刻用
 *
 * 画像 1 枚を 1 つの「ラスター」図形として扱う。形は画像の四隅の四角形（subpaths[0] = 左上・右上・右下・左下、inch）で、
 * 移動・回転・選択・ネスティングはほかの図形と同じように動く。画素は it.img に持つ。
 *   - 大きさ: ファイルに書かれた解像度（JFIF / EXIF / PNG の pHYs）。書かれていなければ 96 dpi。
 *             加工エリアに入らなければ、入る大きさに縮める。
 *   - 色: 明るさ（グレースケール）だけを使う。白は彫らず、黒いほど点が多くなる。
 *   - 見積もり: 白でない部分の範囲を走査する（rasterRows）。
 *   - 書き出し: 500 dpi で誤差拡散（Floyd–Steinberg）して 0/255 の点にする（emf.js の rasterLines）。
 */
(function (root) {
  'use strict';
  const T = (k, v) => (root.LI18N ? root.LI18N.t(k, v) : k);

  const DEFAULT_DPI = 96;
  const MAX_PX = 12e6;    // 読み込む画素数の上限（これより大きい画像は縮めて使う）
  const PREV_PX = 2e6;    // プレビュー用
  const SOLID_PX = 1e6;   // 見積もり用（白でない範囲）
  const WHITE = 8;        // 濃さ（0〜255）がこれ未満は白とみなす（JPEG のノイズで白地に点が出ないように）
  const BLACK = 248;      // これ以上は黒

  const EXTS = ['jpg', 'jpeg', 'png'];

  // ---------- 解像度（dpi）の読み取り ----------
  function u16(b, o, le) { return le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]; }
  function u32(b, o, le) { return le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0 : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0; }

  function exifDpi(b, s, end) {
    // s = TIFF ヘッダーの先頭
    const le = b[s] === 0x49;
    const ifd = s + u32(b, s + 4, le);
    if (ifd + 2 > end) return 0;
    const n = u16(b, ifd, le);
    let xres = 0, unit = 2;
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      if (e + 12 > end) break;
      const tag = u16(b, e, le);
      if (tag === 0x011A) { const o = s + u32(b, e + 8, le); if (o + 8 <= end) { const d = u32(b, o + 4, le); xres = d ? u32(b, o, le) / d : 0; } }
      else if (tag === 0x0128) unit = u16(b, e + 8, le);
    }
    if (!xres) return 0;
    return unit === 3 ? xres * 2.54 : unit === 2 ? xres : 0;
  }

  function jpegDpi(b) {
    let o = 2, jfif = 0, exif = 0;
    while (o + 4 < b.length && b[o] === 0xFF) {
      const m = b[o + 1];
      if (m === 0xD9 || m === 0xDA) break;
      const len = u16(b, o + 2, false);
      const s = o + 4;
      if (m === 0xE0 && b[s] === 0x4A && b[s + 1] === 0x46 && b[s + 2] === 0x49 && b[s + 3] === 0x46) {
        const units = b[s + 7], xd = u16(b, s + 8, false);
        if (units === 1) jfif = xd; else if (units === 2) jfif = xd * 2.54;
      } else if (m === 0xE1 && b[s] === 0x45 && b[s + 1] === 0x78 && b[s + 2] === 0x69 && b[s + 3] === 0x66) {
        exif = exifDpi(b, s + 6, o + 2 + len);
      }
      o += 2 + len;
    }
    return jfif || exif || 0;
  }

  function pngDpi(b) {
    let o = 8;
    while (o + 12 <= b.length) {
      const len = u32(b, o, false);
      const type = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]);
      if (type === 'pHYs' && b[o + 16] === 1) return u32(b, o + 8, false) * 0.0254;
      if (type === 'IDAT' || type === 'IEND') break;
      o += 12 + len;
    }
    return 0;
  }

  function readDpi(bytes, ext) {
    try { return ext === 'png' ? pngDpi(bytes) : jpegDpi(bytes); } catch (e) { return 0; }
  }

  function toBase64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function shrink(src, maxPx) {
    const k = Math.min(1, Math.sqrt(maxPx / (src.width * src.height)));
    if (k >= 1) return src;
    const c = canvas(Math.max(1, Math.round(src.width * k)), Math.max(1, Math.round(src.height * k)));
    const x = c.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, c.width, c.height);
    return c;
  }

  /** 画像をデコードして、表示・見積もり・書き出し用の画素を用意する（img._gray / _mask / _solid） */
  async function prepare(img) {
    if (img._mask) return img;
    const blob = await (await fetch(img.src)).blob();
    const bmp = await createImageBitmap(blob); // EXIF の向きは反映される
    img.pw = bmp.width; img.ph = bmp.height;
    const k = Math.min(1, Math.sqrt(MAX_PX / (bmp.width * bmp.height)));
    const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
    const c = canvas(w, h);
    const x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); // 透明部分は白（彫らない）
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    const id = x.getImageData(0, 0, w, h), d = id.data;
    const dark = new Uint8Array(w * h);
    let any = 0;
    for (let i = 0, j = 0; j < dark.length; i += 4, j++) {
      let v = 255 - Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
      if (v < WHITE) v = 0; else if (v >= BLACK) v = 255;
      dark[j] = v; any |= v;
    }
    // 表示用（グレースケール）
    for (let i = 0, j = 0; j < dark.length; i += 4, j++) { const g = 255 - dark[j]; d[i] = d[i + 1] = d[i + 2] = g; d[i + 3] = 255; }
    x.putImageData(id, 0, 0);
    img._gray = shrink(c, PREV_PX);
    if (img._gray === c) { img._gray = canvas(w, h); img._gray.getContext('2d').drawImage(c, 0, 0); }
    // 見積もり用: 白でない所
    for (let i = 0, j = 0; j < dark.length; i += 4, j++) { d[i] = d[i + 1] = d[i + 2] = 0; d[i + 3] = dark[j] ? 255 : 0; }
    x.putImageData(id, 0, 0);
    img._solid = shrink(c, SOLID_PX);
    if (img._solid === c) { img._solid = canvas(w, h); img._solid.getContext('2d').drawImage(c, 0, 0); }
    // 書き出し用: 濃さ = 不透明度
    for (let i = 0, j = 0; j < dark.length; i += 4, j++) d[i + 3] = dark[j];
    x.putImageData(id, 0, 0);
    img._mask = c;
    img._empty = !any;
    return img;
  }

  /** 画像ファイルを読む。opts = { ext, name, maxW, maxH（加工エリア, inch） } */
  async function parse(buffer, opts) {
    const o = opts || {};
    const ext = (o.ext || 'jpg').toLowerCase();
    const bytes = new Uint8Array(buffer);
    const mime = ext === 'png' ? 'image/png' : 'image/jpeg';
    const img = { src: `data:${mime};base64,${toBase64(bytes)}`, name: o.name || '' };
    try { await prepare(img); } catch (e) { throw new Error(T('img.decode')); }
    const warnings = [];
    let dpi = readDpi(bytes, ext);
    if (!(dpi >= 10 && dpi <= 10000)) { dpi = DEFAULT_DPI; warnings.push(T('img.noDpi', { dpi })); }
    let W = img.pw / dpi, H = img.ph / dpi;
    if (o.maxW && o.maxH && (W > o.maxW || H > o.maxH)) {
      const k = Math.min(o.maxW / W, o.maxH / H);
      W *= k; H *= k;
      warnings.push(T('img.fit', { w: (W * 25.4).toFixed(1), h: (H * 25.4).toFixed(1) }));
    }
    img.dpi = Math.round(dpi);
    if (img._empty) warnings.push(T('img.white'));
    const corners = [[0, 0], [W, 0], [W, H], [0, H]];
    corners.closed = true;
    const it = { type: 'raster', paint: 'fill', rgb: [0, 0, 0], subpaths: [corners], img };
    return { items: [it], layers: [], unitsName: `${img.dpi} dpi`, warnings };
  }

  /** 画像の (0,0)-(1,1) を図形の四隅に合わせる変換 [a,b,c,d,e,f]（canvas の transform と同じ並び） */
  function matrix(it) {
    const c = it.subpaths[0];
    return [c[1][0] - c[0][0], c[1][1] - c[0][1], c[3][0] - c[0][0], c[3][1] - c[0][1], c[0][0], c[0][1]];
  }

  /** 画像の今の大きさ（inch）: 幅 = 上辺、高さ = 左辺 */
  function size(it) {
    const c = it.subpaths[0];
    return { w: Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]), h: Math.hypot(c[3][0] - c[0][0], c[3][1] - c[0][1]) };
  }

  /** 画像を描く（ctx の今の変換は inch 座標）。kind = 'gray' | 'mask' | 'solid' */
  function draw(ctx, it, kind) {
    const src = it.img && it.img['_' + kind];
    if (!src) return;
    ctx.save();
    ctx.transform.apply(ctx, matrix(it));
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, 1, 1);
    ctx.restore();
  }

  root.LIMG = { parse, prepare, matrix, size, draw, EXTS };
})(typeof window !== 'undefined' ? window : globalThis);
