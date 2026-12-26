/* ULS ジョブファイル（UCP がインポートできる .EMF）の書き出し
 *
 * UCP の印刷データ（C:\ProgramData\ULSMVX\~*.tmp）を解析した構造をそのまま再現する。
 *   - 先頭: 中身が空の EMR_HEADER
 *   - EMR_COMMENT に "KEY(value)\0" 形式のジョブ設定（ドライバが出力するものと同じ並び）
 *   - PENS(8): 8 色 × 27 個の int32（[18]=Speed×10, [19]=Power×10, [20]=PPI, [21]=Z）
 *   - ラスター: PENCOLOR(n) の後に SCAN(x,y,w|e,バイト数hex,画素数hex)\0 + PackBits 形式の 0/255 画素列
 *   - ベクター: PENCOLOR(n) の後に EMR_POLYLINE（座標は 1/16000 inch、加工エリア左上原点・Y 下向き）
 *   - 画像（JPG / PNG）は誤差拡散で 0/255 の点にしてから、同じ SCAN で出す
 * 単位: 1/16000 inch。ラスターは 500 dpi × 500 LPI（Image Density 5）固定、各行の左右に 125 画素の余白。
 */
(function (root) {
  'use strict';

  const UNIT = 16000;           // 座標単位 / inch
  const PX = 32;                // 1 画素 = 32 単位 = 1/500 inch
  const DPI = UNIT / PX;        // 500
  const PAD = 125;              // 各走査行の左右余白（画素）
  const T = (k, v) => (root.LI18N ? root.LI18N.t(k, v) : k);

  // 機種ごとのドライバ既定値（この PC のドライバで印刷したジョブから取得）
  const TEMPLATES = {
    'VLS6.60': {
      machineId: 64, fieldW: 8128, fieldH: 4572, maxZ: 9000, watts: 30,
      colorOrder: [0, 2, 4, 1, 3, 5, 6, 7],
      flags: [[1, 0], [0, 0], [1, 0], [1, 0], [1, 0], [1, 0], [1, 0], [1, 0]], // PENS[24], PENS[26]
    },
    'VLS2.30': {
      machineId: 50, fieldW: 4064, fieldH: 3048, maxZ: 4000, watts: 75,
      colorOrder: [0, 1, 2, 3, 4, 5, 6, 7],
      flags: [[1, 1], [0, 0], [1, 1], [1, 1], [1, 1], [1, 1], [1, 1], [1, 1]],
    },
  };
  // PENS[16] = COLORREF, PENS[17] = 表示色（ドライバの値そのまま）
  const PEN_COLORS = [[0, 0], [255, 16711680], [65280, 65280], [65535, 16776960], [16711680, 255], [16711935, 13369574], [16776960, 65535], [26367, 16745984]];

  // ---------------- バイト列ビルダー ----------------
  class Bytes {
    constructor() { this.buf = new Uint8Array(1 << 16); this.len = 0; this.records = 0; }
    ensure(n) {
      if (this.len + n <= this.buf.length) return;
      let cap = this.buf.length;
      while (cap < this.len + n) cap *= 2;
      const nb = new Uint8Array(cap); nb.set(this.buf.subarray(0, this.len)); this.buf = nb;
    }
    u32(v) { this.ensure(4); new DataView(this.buf.buffer).setUint32(this.len, v >>> 0, true); this.len += 4; }
    i32(v) { this.ensure(4); new DataView(this.buf.buffer).setInt32(this.len, v | 0, true); this.len += 4; }
    bytes(arr) { this.ensure(arr.length); this.buf.set(arr, this.len); this.len += arr.length; }
    result() { return this.buf.slice(0, this.len); }
  }
  const ascii = (s) => { const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 0xff; return a; };
  function concat(parts) {
    let n = 0; parts.forEach(p => n += p.length);
    const out = new Uint8Array(n); let o = 0;
    parts.forEach(p => { out.set(p, o); o += p.length; });
    return out;
  }

  function comment(b, payload) {
    const n = payload.length;
    const size = (12 + n + 3) & ~3;
    b.u32(70); b.u32(size); b.u32(n); b.bytes(payload);
    for (let i = 12 + n; i < size; i++) b.bytes([0]);
    b.records++;
  }
  const textComment = (b, s) => comment(b, ascii(s + '\0'));

  function header(b) {
    b.u32(1); b.u32(108);
    for (let i = 0; i < 32; i++) b.bytes([0]);
    b.bytes(ascii(' EMF')); b.u32(0x10000);
    for (let i = 0; i < 60; i++) b.bytes([0]);
    b.records++;
  }

  function polyline(b, pts) {
    const n = pts.length;
    b.u32(4); b.u32(28 + 8 * n);
    for (let i = 0; i < 4; i++) b.i32(0);  // 境界（ドライバ同様 0）
    b.u32(n);
    for (const p of pts) { b.i32(p[0]); b.i32(p[1]); }
    b.records++;
  }

  /** PackBits 形式で 0/255 の画素列を圧縮（UCP の SCAN と同じ形式） */
  function packBits(px, n) {
    const out = [];
    let i = 0;
    while (i < n) {
      let r = 1;
      while (i + r < n && r < 127 && px[i + r] === px[i]) r++;
      if (r >= 2) { out.push(r, px[i]); i += r; continue; }
      // リテラル: 次に 2 連続が始まるまで
      let j = i + 1;
      while (j < n && j - i < 127 && !(j + 1 < n && px[j] === px[j + 1])) j++;
      out.push(0x80 | (j - i));
      for (let k = i; k < j; k++) out.push(px[k]);
      i = j;
    }
    return Uint8Array.from(out);
  }

  /** 加工順（色番号の並び。UCP の COLORORDER と同じ）。不正なら機種の既定 */
  function validOrder(o, machine) {
    const ok = Array.isArray(o) && o.length === 8 && [...o].sort().join() === '0,1,2,3,4,5,6,7';
    return ok ? o.map(Number) : TEMPLATES[machine].colorOrder.slice();
  }

  function pensBlob(machine, pens, order) {
    const t = TEMPLATES[machine];
    const dv = new DataView(new ArrayBuffer(8 * 108));
    for (let k = 0; k < 8; k++) {
      const s = pens[k];
      const v = new Array(27).fill(0);
      v[0] = 30000; v[1] = 200; v[3] = k === 5 ? 97 : 0; v[5] = order[k]; // PENS[k] は色 k の設定、[5] は COLORORDER の k 番目（UCP と同じ）
      v[16] = PEN_COLORS[k][0]; v[17] = PEN_COLORS[k][1];
      v[18] = Math.round(Math.min(100, Math.max(0.1, s.speed)) * 10);
      v[19] = Math.round(Math.min(100, Math.max(0, s.power)) * 10);
      v[20] = Math.round(Math.min(1000, Math.max(1, s.ppi)));
      v[21] = 4000;
      v[24] = t.flags[k][0]; v[26] = t.flags[k][1];
      v.forEach((x, i) => dv.setInt32(k * 108 + i * 4, x, true));
    }
    return new Uint8Array(dv.buffer);
  }

  function powerTable() {
    const dv = new DataView(new ArrayBuffer(1024));
    for (let i = 0; i < 256; i++) dv.setInt32(i * 4, Math.round(i * 1000 / 255), true);
    return new Uint8Array(dv.buffer);
  }

  function jobNameW(name) {
    const u = new Uint8Array(name.length * 2 + 2);
    for (let i = 0; i < name.length; i++) { const c = name.charCodeAt(i); u[i * 2] = c & 0xff; u[i * 2 + 1] = c >> 8; }
    return concat([ascii('JOBNAMEW()\0'), u]);
  }

  /**
   * 書き出し元の情報（機種・見積もり時間）を 1 行のコメントにする。加工には影響しない（ポータルなどがファイルから読むためのもの）
   * 例: COMMENT(TBOX:V=1;MACHINE=KODAMA;MODEL=VLS6.75;TIME=754;APP=2026.12.26)
   * TIME は秒（画面と同じ四捨五入）。分からない時は項目ごと省く。UCP が知っているキー（COMMENT）だけを使い、値は英数字と . _ - に限る
   */
  function infoTag(info) {
    const out = ['V=1'];
    const add = (k, v) => { const s = String(v == null ? '' : v).replace(/[^A-Za-z0-9._-]/g, ''); if (s) out.push(`${k}=${s}`); };
    add('MACHINE', info.machine); add('MODEL', info.model);
    if (Number.isFinite(info.seconds) && info.seconds > 0) add('TIME', Math.max(1, Math.round(info.seconds)));
    add('APP', info.app);
    return `COMMENT(TBOX:${out.join(';')})`;
  }

  /**
   * ジョブファイルを組み立てる
   * job = { machine, name, pens:[{power,speed,ppi}×8],
   *         info: {machine, model, seconds, app},                // 省略可（infoTag）
   *         raster: [{pen, lines:[{x, y, px:Uint8Array, n}]}],   // x,y,px は 1/16000 inch / 画素
   *         vector: [{pen, polylines:[[[x,y],...], ...]}] }        // 1/16000 inch
   */
  function build(job) {
    const t = TEMPLATES[job.machine];
    if (!t) throw new Error('未対応の機種: ' + job.machine);
    const order = validOrder(job.order, job.machine);
    const b = new Bytes();
    header(b);
    const H = (s) => textComment(b, s);
    H('COMMENT(JOBHEADER)');
    H('COMMENT((C) ULS 2023-11-14 XP/Vista/7/8/10/11 V1.10 Q)');
    H('COMMENT(DRIVER COMPILED TIMESTAMP:Nov 14 2023 18:40:00)');
    if (job.info) H(infoTag(job.info));
    H('EXHAUSTFACTOR(0)');
    H(`MACHINEID(${t.machineId})`);
    H('MAXSPEED(10000)');
    H('ROTORCIRCUMMMT(0)');
    H('FIXTURETYPE(0)');
    H('ADOBECROPLINES(0)');
    H('CENTERIMAGE(0)');
    H(`COLORORDER(${order.join(',')})`);
    H('DITHERTYPE(1)');
    H('DUALHEAD(0)');
    H('ENHANCECONTRAST(0)');
    H('ENHANCEDEFINITION(0)');
    H('ENHANCEDENSITY(1000)');
    H('ESTIMATORLASERMODE(0)');
    H(`FIELDHEIGHT(${t.fieldH})`);
    H(`FIELDWIDTH(${t.fieldW})`);
    H('FRAMERASTERS(0)');
    H('INTENSITYADJ(BLK=0,BLU=0,RED=0)');
    comment(b, jobNameW(job.name || 'Untitled'));
    H('MARGINENABLE(1)');
    H('MATERIALCODE(0)');
    H('MATERIALORIGIN(0)');
    H('MATERIALTHICKNESS(0)');
    H(`MAXZMILS(${t.maxZ})`);
    H('MERGEPAGES(0)');
    H('MINSPEED(10)');
    comment(b, concat([ascii('PENS(8)\0'), pensBlob(job.machine, job.pens, order)]));
    H('PHOTOMODE(0)');
    H('PRINTDIR(D)');
    H('PRINTMODE(0)');
    H('RASTERENHANCED(0)');
    H('SUPERSPEED(0)');
    H('TEXTURIZE(0 0)');
    H('ROTARYFACTOR(10000)');
    H('ROTARYSTEPS(19200)');
    H('VECTOPT(3)');
    H('VECTPERFORMANCE(1)');
    H('VECTSCALEX(10000)');
    H('VECTSCALEY(10000)');
    H('USEZPOS(0)');
    H(`LASERWATTS(${job.watts || t.watts},0)`);
    comment(b, concat([ascii('POWERTABLE()\0'), powerTable()]));
    H('COMMENT(PAGEHEADER)');
    H('LASERCALIB(100,100)');
    H('SPIX(1000)');
    H('SPIY(2000)');
    H('STEPDPI(2)');
    H('STEPLPI(4)');
    H('IMAGEDENSITY(53)');
    H('MECHTWEAK(0)');
    H('LLTWEAK(0)');
    for (const r of job.raster || []) {
      if (!r.lines.length) continue;
      H(`PENCOLOR(${r.pen})`);
      let dir = 0;
      for (const ln of r.lines) {
        const data = packBits(ln.px, ln.n);
        const head = `SCAN(${ln.x},${ln.y},${dir ? 'e' : 'w'},${data.length.toString(16).toUpperCase()},${ln.n.toString(16).toUpperCase()})\0`;
        comment(b, concat([ascii(head), data]));
        dir ^= 1;
      }
    }
    for (const v of job.vector || []) {
      if (!v.polylines.length) continue;
      H(`PENCOLOR(${v.pen})`);
      for (const pl of v.polylines) if (pl.length >= 2) polyline(b, pl);
    }
    H('COMMENT(PAGETRAILER)');
    H('COMMENT(JOBTRAILER)');
    b.u32(14); b.u32(20); b.u32(0); b.u32(0); b.u32(20);
    return b.result();
  }

  /**
   * ラスター対象（塗り・太線など）を 500 dpi で 2 値化し、SCAN 行を作る（ブラウザ専用）
   * 画像（it.img、JPG / PNG）は濃さを誤差拡散（Floyd–Steinberg、往復走査）で 0/255 の点にする
   * items: app.js の raster アイテム（inch 座標）
   */
  function rasterLines(items) {
    const G = root.LG;
    const bb = G.docBBox(items);
    if (!bb) return [];
    const x0px = Math.floor(bb.x0 * DPI) - 2, x1px = Math.ceil(bb.x1 * DPI) + 2;
    const y0px = Math.floor(bb.y0 * DPI) - 2, y1px = Math.ceil(bb.y1 * DPI) + 2;
    const W = Math.max(1, x1px - x0px);
    if (W > 32000) throw new Error(T('emf.tooWide'));
    const BAND = Math.max(16, Math.min(512, Math.floor(8e6 / W)));
    const shapes = items.filter(it => !it.img), imgs = items.filter(it => it.img && it.img._mask);
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = BAND;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    // 画像用（濃さ = 不透明度）と誤差拡散の誤差（今の行・次の行）
    let ictx = null, errA = null, errB = null, ix0 = 0, ix1 = -1, iy0 = 0, iy1 = -1;
    if (imgs.length) {
      const ic = document.createElement('canvas'); ic.width = W; ic.height = BAND;
      ictx = ic.getContext('2d', { willReadFrequently: true });
      errA = new Float32Array(W + 2); errB = new Float32Array(W + 2);
      const ib = G.docBBox(imgs);
      ix0 = Math.max(0, Math.floor(ib.x0 * DPI) - x0px - 1); ix1 = Math.min(W - 1, Math.ceil(ib.x1 * DPI) - x0px + 1);
      iy0 = Math.floor(ib.y0 * DPI) - 1; iy1 = Math.ceil(ib.y1 * DPI) + 1;
    }
    const on = new Uint8Array(W);
    let serp = 0;
    const lines = [];
    for (let by = y0px; by < y1px; by += BAND) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, BAND);
      // 画素中心がサンプル点になるよう配置
      ctx.setTransform(DPI, 0, 0, DPI, -x0px, -by);
      ctx.fillStyle = '#000'; ctx.strokeStyle = '#000'; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      for (const it of shapes) {
        const p = new Path2D();
        for (const sp of (it.subpaths || [it.pts])) {
          if (!sp || !sp.length) continue;
          p.moveTo(sp[0][0], sp[0][1]);
          for (let k = 1; k < sp.length; k++) p.lineTo(sp[k][0], sp[k][1]);
          if (it.paint === 'fill') p.closePath();
        }
        if (it.paint === 'fill') ctx.fill(p, it.evenOdd ? 'evenodd' : 'nonzero');
        else { ctx.lineWidth = Math.max(it.width || 0, 1 / DPI); ctx.stroke(p); }
      }
      const h = Math.min(BAND, y1px - by);
      const data = new Uint32Array(ctx.getImageData(0, 0, W, h).data.buffer);
      let idata = null;
      if (ictx && by + h > iy0 && by < iy1) {
        ictx.setTransform(1, 0, 0, 1, 0, 0);
        ictx.clearRect(0, 0, W, BAND);
        ictx.setTransform(DPI, 0, 0, DPI, -x0px, -by);
        for (const it of imgs) root.LIMG.draw(ictx, it, 'mask');
        idata = ictx.getImageData(0, 0, W, h).data;
      }
      for (let r = 0; r < h; r++) {
        const off = r * W;
        for (let x = 0; x < W; x++) on[x] = (data[off + x] >>> 24) >= 128 ? 1 : 0;
        if (idata) {
          // 誤差拡散（行ごとに向きを変える）。白い画素（濃さ 0）は誤差を持ち越さない（画像の外や白地に点が出ないように）
          const dir = serp ? -1 : 1;
          const xs = serp ? ix1 : ix0, xe = serp ? ix0 - 1 : ix1 + 1;
          for (let x = xs; x !== xe; x += dir) {
            const a = idata[(off + x) * 4 + 3];
            if (!a) { errA[x + 1] = 0; continue; }
            const v = a + errA[x + 1];
            const o = v >= 128 ? 255 : 0;
            const e = v - o;
            if (o) on[x] = 1;
            errA[x + 1 + dir] += e * 7 / 16;
            errB[x + 1 - dir] += e * 3 / 16;
            errB[x + 1] += e * 5 / 16;
            errB[x + 1 + dir] += e / 16;
          }
          const tmp = errA; errA = errB; errB = tmp; errB.fill(0);
          serp ^= 1;
        }
        let a = -1, z = -1;
        for (let x = 0; x < W; x++) if (on[x]) { a = x; break; }
        if (a < 0) continue;
        for (let x = W - 1; x >= a; x--) if (on[x]) { z = x; break; }
        const n = (z - a + 1) + PAD * 2;
        const px = new Uint8Array(n);
        for (let x = a; x <= z; x++) px[PAD + x - a] = on[x] ? 255 : 0;
        lines.push({ x: (x0px + a - PAD) * PX, y: (by + r) * PX, px, n });
      }
    }
    return lines;
  }

  // ドライバと同じく 1/500 inch 格子に丸め、+1 画素ずらす（UCP の出力と一致することを確認済み）
  const toDevice = (pts) => {
    const out = [];
    for (const p of pts) {
      const q = [(Math.round(p[0] * DPI) + 1) * PX, (Math.round(p[1] * DPI) + 1) * PX];
      const l = out[out.length - 1];
      if (!l || l[0] !== q[0] || l[1] !== q[1]) out.push(q);
    }
    return out;
  };

  root.LEMF = { build, rasterLines, toDevice, packBits, validOrder, TEMPLATES, UNIT };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.LEMF;
})(typeof self !== 'undefined' ? self : this);
