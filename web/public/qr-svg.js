(function (global) {
  'use strict';
  const VERSIONS = [
    null,
    [26, 7, 1, []],
    [44, 10, 1, [6, 18]],
    [70, 15, 1, [6, 22]],
    [100, 20, 1, [6, 26]],
    [134, 26, 1, [6, 30]],
    [172, 18, 2, [6, 34]],
  ];
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) {
    EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11D;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

  function gfMul(a, b) { return (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]]; }
  function rsGenerator(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0), factor = EXP[i];
      for (let j = 0; j < poly.length; j++) { next[j] ^= poly[j]; next[j + 1] ^= gfMul(poly[j], factor); }
      poly = next;
    }
    return poly;
  }
  function rsRemainder(data, ecLen) {
    const gen = rsGenerator(ecLen), rem = new Uint8Array(ecLen);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      for (let j = 0; j < ecLen - 1; j++) rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
      rem[ecLen - 1] = gfMul(gen[ecLen], factor);
    }
    return rem;
  }
  function toUtf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(String(str || '')));
    const out = []; for (let i = 0; i < str.length; i++) out.push(str.charCodeAt(i) & 0xFF); return out;
  }
  function encodeMatrix(text) {
    const bytes = toUtf8Bytes(String(text || 'https://abu-tamim-foundation.fly.dev/store'));
    let ver = 0;
    for (let v = 1; v < VERSIONS.length; v++) {
      const dataCap = VERSIONS[v][0] - VERSIONS[v][1] * VERSIONS[v][2];
      if (12 + bytes.length * 8 <= dataCap * 8) { ver = v; break; }
    }
    if (!ver) ver = VERSIONS.length - 1;
    const [totalCW, ecLen, numBlocks, align] = VERSIONS[ver];
    const dataCap = totalCW - ecLen * numBlocks;
    const payload = bytes.slice(0, dataCap - 2);
    const bits = [];
    const pushBits = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    pushBits(0b0100, 4); pushBits(payload.length, 8);
    for (const b of payload) pushBits(b, 8);
    const capBits = dataCap * 8;
    for (let i = 0; i < 4 && bits.length < capBits; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);
    const padBytes = [0xEC, 0x11]; let padIdx = 0;
    while (bits.length < capBits) { pushBits(padBytes[padIdx % 2], 8); padIdx++; }
    const dataCW = new Uint8Array(dataCap);
    for (let i = 0; i < dataCap; i++) {
      let v = 0; for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b]; dataCW[i] = v;
    }
    const blockSize = Math.floor(dataCap / numBlocks), dataBlocks = [], ecBlocks = [];
    for (let b = 0; b < numBlocks; b++) {
      const slice = dataCW.slice(b * blockSize, (b + 1) * blockSize);
      dataBlocks.push(slice); ecBlocks.push(rsRemainder(slice, ecLen));
    }
    const finalCW = [];
    for (let i = 0; i < blockSize; i++) for (let b = 0; b < numBlocks; b++) finalCW.push(dataBlocks[b][i]);
    for (let i = 0; i < ecLen; i++) for (let b = 0; b < numBlocks; b++) finalCW.push(ecBlocks[b][i]);
    const size = ver * 4 + 17;
    const mat = Array.from({ length: size }, () => new Int8Array(size));
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));
    const setMod = (r, c, dark) => { if (r >= 0 && r < size && c >= 0 && c < size) { mat[r][c] = dark ? 1 : 0; isFunc[r][c] = 1; } };
    const drawFinder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) for (let dc = -1; dc <= 7; dc++) {
        const d = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        setMod(r0 + dr, c0 + dc, d !== 2 && d !== 4);
      }
    };
    drawFinder(0, 0); drawFinder(0, size - 7); drawFinder(size - 7, 0);
    for (let i = 8; i < size - 8; i++) { setMod(6, i, i % 2 === 0); setMod(i, 6, i % 2 === 0); }
    for (const r of align) for (const c of align) {
      if ((r <= 8 && c <= 8) || (r <= 8 && c >= size - 9) || (r >= size - 9 && c <= 8)) continue;
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) setMod(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
    }
    for (let i = 0; i < 9; i++) if (i !== 6) { setMod(8, i, false); setMod(i, 8, false); }
    for (let i = 0; i < 8; i++) { setMod(8, size - 1 - i, false); setMod(size - 1 - i, 8, false); }
    setMod(size - 8, 8, true);
    const allBits = []; for (const cw of finalCW) for (let b = 7; b >= 0; b--) allBits.push((cw >>> b) & 1);
    let bitIdx = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      const upward = (((size - 1 - right) >> 1) & 1) === 0;
      for (let step = 0; step < size; step++) {
        const r = upward ? (size - 1 - step) : step;
        for (let k = 0; k < 2; k++) {
          const c = right - k;
          if (!isFunc[r][c]) {
            const bit = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
            mat[r][c] = bit ^ (((r + c) % 2 === 0) ? 1 : 0);
          }
        }
      }
    }
    const fmt = 0x77C4;
    for (let i = 0; i < 6; i++) setMod(i, 8, ((fmt >>> i) & 1) === 1);
    setMod(7, 8, ((fmt >>> 6) & 1) === 1); setMod(8, 8, ((fmt >>> 7) & 1) === 1); setMod(8, 7, ((fmt >>> 8) & 1) === 1);
    for (let i = 9; i < 15; i++) setMod(8, 14 - i, ((fmt >>> i) & 1) === 1);
    for (let i = 0; i < 8; i++) setMod(8, size - 1 - i, ((fmt >>> i) & 1) === 1);
    for (let i = 8; i < 15; i++) setMod(size - 15 + i, 8, ((fmt >>> i) & 1) === 1);
    setMod(size - 8, 8, true);
    return { size, mat };
  }
  function renderQrSvg(text, pxSize) {
    const { size, mat } = encodeMatrix(text), quiet = 3, dim = size + quiet * 2, outPx = Number(pxSize) || 120, parts = [];
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (mat[r][c]) parts.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${outPx}" height="${outPx}" viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges" role="img" aria-label="QR Code"><rect width="${dim}" height="${dim}" fill="#ffffff"/><path d="${parts.join('')}" fill="#0A2540"/></svg>`;
  }
  global.AbuTamimQR = { renderQrSvg, encodeMatrix };
})(window);
