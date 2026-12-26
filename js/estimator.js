/* 加工時間見積もりエンジン
 *
 * ベクター: 折れ線ごとに台形速度プロファイル（加速度一定）。
 *   頂点での通過速度 = sqrt(曲線加速度 × 局所半径)（局所半径 = 隣接区間長 / (2 sin(折れ角/2))）。
 *   折れ角が cornerAngle を超える角では cornerDwell 秒の停止時間を加算。
 *   パス 1 本ごとに pathOverhead、パス間はペンアップで直線移動。
 * ラスター: 走査ライン毎に「(その行の左端〜右端の幅 + rasterPad) / 速度 + 速度/rasterAccel + lineOverhead」。
 *
 * 既定パラメータは、この PC の UCP の Estimate 結果（過去ジョブ 5 件 + 較正用テストジョブ 10 件）に
 * 合わせて最適化した値（ベクターは全件 ±1.3% 以内、ラスターは 4 件に一致）。
 * 単位: inch, 秒, ips (inch/s), in/s^2
 */
(function (root) {
  'use strict';

  const COMMON = {
    vecAccel: 53,          // ベクター加速度 [in/s^2]
    cornerAccel: 0.19,     // 曲線・角での減速の強さ（向心加速度の上限）[in/s^2]
    cornerAngle: 80,       // これより鋭い折れ角では一旦停止 [deg]
    penupSpeed: 40,        // ペンアップ移動速度 [ips]
    penupAccel: 80,        // ペンアップ加速度 [in/s^2]
    pathOverhead: 0.152,   // パス 1 本ごとの固定時間 [s]
    rasterAccel: 636,      // ラスター折り返しの加速度 [in/s^2]
    lineOverhead: 0.0816,  // ラスター 1 行ごとの固定時間 [s]
    rasterPad: 0.5,        // 各走査行に加わる余白 [in]（UCP の走査データより）
    jobOverhead: 0,        // ジョブ全体の固定時間 [s]
    homeX: 0, homeY: 0,    // 移動計算の起点
  };
  const MACHINES = {
    'VLS6.60': Object.assign({}, COMMON, {
      label: 'KODAMA（VLS6.75）', short: 'KODAMA', model: 'VLS6.75', fieldW: 32, fieldH: 18,
      vecVmax: 9.87,       // 速度 100% のベクター速度 [ips]
      cornerDwell: 0.143,  // 鋭角での停止時間 [s]
      rasterVmax: 49.4,    // 速度 100% のラスター速度 [ips]
    }),
    'VLS2.30': Object.assign({}, COMMON, {
      label: 'UROCO（VLS2.30）', short: 'UROCO', model: 'VLS2.30', fieldW: 16, fieldH: 12,
      vecVmax: 12.75,
      cornerDwell: 0.223,
      rasterVmax: 47.1,
    }),
  };

  // イメージ密度 → LPI（VLS ユーザーガイドより）
  const IMAGE_DENSITY_LPI = { 1: 83, 2: 200, 3: 250, 4: 333, 5: 500, 6: 1000, 7: 2000 };

  // Vector Performance 設定による曲線速度の係数（近似。UCP では未検証）
  const VPERF = { quality: 0.5, standard: 1, throughput: 2 };

  /** 長さ l の区間を v0 → (最大 vmax) → v1 で走る時間（台形/三角形プロファイル） */
  function segTime(l, v0, v1, vmax, a) {
    if (l <= 0) return 0;
    let vp = Math.sqrt((2 * a * l + v0 * v0 + v1 * v1) / 2);
    if (vp > vmax) vp = vmax;
    if (vp < v0) vp = v0;
    if (vp < v1) vp = v1;
    const d1 = (vp * vp - v0 * v0) / (2 * a);
    const d2 = (vp * vp - v1 * v1) / (2 * a);
    const dc = Math.max(0, l - d1 - d2);
    return (vp - v0) / a + (vp - v1) / a + (vp > 0 ? dc / vp : 0);
  }

  /** 折れ線 1 本の加工時間 */
  function polylineTime(pts, vmax, mp, curveFactor) {
    const a = mp.vecAccel, ac = mp.cornerAccel * (curveFactor || 1);
    const dwellCos = Math.cos(mp.cornerAngle * Math.PI / 180);
    // 長さゼロの区間を除いた単位ベクトル列
    const L = [], ux = [], uy = [];
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1];
      const l = Math.hypot(dx, dy);
      if (l < 1e-7) continue;
      L.push(l); ux.push(dx / l); uy.push(dy / l);
    }
    const m = L.length;
    if (m === 0) return { t: 0, len: 0, corners: 0 };
    const vj = new Float64Array(m + 1);
    vj[0] = 0; vj[m] = 0;
    let corners = 0;
    for (let k = 1; k < m; k++) {
      const c = Math.max(-1, Math.min(1, ux[k - 1] * ux[k] + uy[k - 1] * uy[k]));
      const th = Math.acos(c); // 折れ角
      if (th < 1e-4) { vj[k] = vmax; continue; }
      const R = Math.min(L[k - 1], L[k]) / (2 * Math.sin(th / 2));
      vj[k] = Math.min(vmax, Math.sqrt(ac * R));
      if (c < dwellCos) corners++;
    }
    for (let k = 1; k <= m; k++) { // 前進パス（加速制限）
      const lim = Math.sqrt(vj[k - 1] * vj[k - 1] + 2 * a * L[k - 1]);
      if (vj[k] > lim) vj[k] = lim;
    }
    for (let k = m - 1; k >= 0; k--) { // 後退パス（減速制限）
      const lim = Math.sqrt(vj[k + 1] * vj[k + 1] + 2 * a * L[k]);
      if (vj[k] > lim) vj[k] = lim;
    }
    let t = corners * mp.cornerDwell, len = 0;
    for (let k = 0; k < m; k++) { t += segTime(L[k], vj[k], vj[k + 1], vmax, a); len += L[k]; }
    return { t, len, corners };
  }

  /** 最近傍法でパス順を最適化（グリッド索引付き）。開いたパスは逆向きも考慮。 */
  function orderPaths(paths, start) {
    const n = paths.length;
    if (n <= 1) return paths.map(p => ({ pts: p.pts, item: p }));
    const cell = 0.5;
    const grid = new Map();
    const key = (x, y) => Math.floor(x / cell) + ',' + Math.floor(y / cell);
    const ends = [];
    paths.forEach((p, i) => {
      const a = p.pts[0], b = p.pts[p.pts.length - 1];
      ends.push([i, 0, a]);
      if (!p.closed) ends.push([i, 1, b]);
    });
    for (const e of ends) {
      const k = key(e[2][0], e[2][1]);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(e);
    }
    const used = new Uint8Array(n);
    const out = [];
    let cur = start.slice();
    for (let c = 0; c < n; c++) {
      let best = null, bd = Infinity;
      const cx = Math.floor(cur[0] / cell), cy = Math.floor(cur[1] / cell);
      for (let r = 0; r < 200 && !best; r++) {
        // リング r を探索。見つかったら r+1 まで確認して確定
        for (let rr = r; rr <= r + 1; rr++) {
          for (let ix = cx - rr; ix <= cx + rr; ix++) {
            for (let iy = cy - rr; iy <= cy + rr; iy++) {
              if (Math.max(Math.abs(ix - cx), Math.abs(iy - cy)) !== rr) continue;
              const list = grid.get(ix + ',' + iy);
              if (!list) continue;
              for (const e of list) {
                if (used[e[0]]) continue;
                const d = Math.hypot(e[2][0] - cur[0], e[2][1] - cur[1]);
                if (d < bd) { bd = d; best = e; }
              }
            }
          }
        }
      }
      if (!best) { // 遠すぎる場合の総当たり
        for (const e of ends) {
          if (used[e[0]]) continue;
          const d = Math.hypot(e[2][0] - cur[0], e[2][1] - cur[1]);
          if (d < bd) { bd = d; best = e; }
        }
      }
      used[best[0]] = 1;
      const p = paths[best[0]];
      const pts = best[1] === 1 ? p.pts.slice().reverse() : p.pts;
      out.push({ pts, item: p });
      cur = pts[pts.length - 1];
    }
    return out;
  }

  /**
   * ベクター加工の見積もり
   * groups: [{pen, speedPct, passes, paths:[{pts, closed}]}]（実行順）
   * opts: {optimize, vperf}
   */
  function estimateVectors(groups, mp, opts) {
    opts = opts || {};
    const cf = VPERF[opts.vperf || 'standard'] || 1;
    let pos = [mp.homeX, mp.homeY];
    const res = [];
    const moves = []; // プレビュー用ペンアップ移動
    for (const g of groups) {
      const r = { pen: g.pen, cutTime: 0, travelTime: 0, overhead: 0, cutLen: 0, travelLen: 0, paths: 0 };
      const v = Math.max(0.001, mp.vecVmax * g.speedPct / 100);
      const passes = Math.max(1, g.passes | 0);
      for (let pass = 0; pass < passes; pass++) {
        const ordered = opts.optimize === false ? g.paths.map(p => ({ pts: p.pts, item: p })) : orderPaths(g.paths, pos);
        for (const o of ordered) {
          const p0 = o.pts[0];
          const d = Math.hypot(p0[0] - pos[0], p0[1] - pos[1]);
          if (d > 1e-6) {
            r.travelTime += segTime(d, 0, 0, mp.penupSpeed, mp.penupAccel);
            r.travelLen += d;
            if (moves.length < 20000) moves.push([pos[0], pos[1], p0[0], p0[1]]);
          }
          const pt = polylineTime(o.pts, v, mp, cf);
          r.cutTime += pt.t; r.cutLen += pt.len;
          r.overhead += mp.pathOverhead;
          r.paths++;
          pos = o.pts[o.pts.length - 1];
        }
      }
      r.time = r.cutTime + r.travelTime + r.overhead;
      res.push(r);
    }
    // 原点へ戻る
    const dHome = Math.hypot(pos[0] - mp.homeX, pos[1] - mp.homeY);
    const homeTime = dHome > 1e-6 ? segTime(dHome, 0, 0, mp.penupSpeed, mp.penupAccel) : 0;
    return { groups: res, homeTime, homeLen: dHome, moves, endPos: pos };
  }

  /**
   * ラスター加工の見積もり
   * rows: Float32Array の幅配列（サンプリング行ごとの走査幅 [in]、0 は空行）
   * rowsPerInch: サンプリング解像度, lpi: 実際の走査線密度
   */
  function estimateRaster(rows, rowsPerInch, lpi, speedPct, mp) {
    const v = Math.max(0.001, mp.rasterVmax * speedPct / 100);
    const linesPerRow = lpi / rowsPerInch;
    let t = 0, lines = 0, scanLen = 0;
    const ramp = v / mp.rasterAccel; // 折り返しの加減速による追加時間
    for (let i = 0; i < rows.length; i++) {
      const w = rows[i];
      if (w <= 0) continue;
      const ws = w + (mp.rasterPad || 0);
      t += linesPerRow * (ws / v + ramp + mp.lineOverhead);
      lines += linesPerRow;
      scanLen += linesPerRow * ws;
    }
    return { time: t, lines, scanLen };
  }

  const E = { MACHINES, IMAGE_DENSITY_LPI, VPERF, segTime, polylineTime, orderPaths, estimateVectors, estimateRaster };
  if (typeof module !== 'undefined' && module.exports) module.exports = E; else root.LE = E;
})(typeof self !== 'undefined' ? self : this);
