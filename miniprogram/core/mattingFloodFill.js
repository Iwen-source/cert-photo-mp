/**
 * L1 纯端侧证件照纯色背景替换引擎（0 模型下载、纯 TypedArray 零 GC 高速实现）
 * 算法管线：
 * 1. 上/左/右外框多点中位数背景色采样（避开底部肩膀衣物区域，抗发丝噪点干扰）
 * 2. Redmean 感知加权色差度量（归一至 0~255 尺度，对肤色/深色发丝与蓝红白底区分度显著优于欧氏 RGB）
 * 3. 外缘种子八邻域连通填充，覆盖发丝之间斜向相通的背景。
 * 4. 在边缘用邻近人像颜色估计透明度，替换混入像素的原底色。
 */

function perceptualColorDist(r1, g1, b1, r2, g2, b2) {
  const rMean = (r1 + r2) * 0.5;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  const wR = 2 + rMean / 256;
  const wG = 4;
  const wB = 2 + (255 - rMean) / 256;
  return Math.sqrt((wR * dr * dr + wG * dg * dg + wB * db * db) / 9);
}

function medianOf(arr) {
  if (!arr.length) return 255;
  const sorted = arr.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function estimateBorderBackgroundRgb(data, width, height) {
  const rs = [];
  const gs = [];
  const bs = [];
  const stepX = Math.max(1, Math.floor(width / 24));
  const upperLimitY = Math.max(2, Math.floor(height * 0.45));
  const stepY = Math.max(1, Math.floor(upperLimitY / 16));

  const pushPx = (x, y) => {
    const off = (y * width + x) * 4;
    if (data[off + 3] < 128) return;
    rs.push(data[off]);
    gs.push(data[off + 1]);
    bs.push(data[off + 2]);
  };

  // 顶部边缘采样
  for (let x = 0; x < width; x += stepX) {
    pushPx(x, 0);
    if (height > 2) pushPx(x, 2);
  }
  // 左右上半部边缘采样（避开下半部肩膀）
  for (let y = 0; y < upperLimitY; y += stepY) {
    pushPx(0, y);
    pushPx(width - 1, y);
    if (width > 4) {
      pushPx(2, y);
      pushPx(width - 3, y);
    }
  }

  return [medianOf(rs), medianOf(gs), medianOf(bs)];
}

function replaceSolidBackground(imageData, targetRgb, options = {}) {
  if (!imageData || !imageData.data || !targetRgb) {
    return { imageData, replacedRatio: 0 };
  }

  const { data, width, height } = imageData;
  const total = width * height;
  if (total === 0) return { imageData, replacedRatio: 0 };

  const hardTol = Number(options.tolerance || 34);
  const stepGradMax = Number(options.stepGradMax || 26);
  const edgeRadius = Math.max(2, Math.min(10, Math.round(Number(options.edgeRadius) || 2)));

  const [bgR, bgG, bgB] = options.sourceBgRgb || estimateBorderBackgroundRgb(data, width, height);
  const [tgR, tgG, tgB] = targetRgb;
  const targetPixel = [tgR, tgG, tgB, 255];

  // state: 0 = 未访问, 1 = 已探测非背景, 2 = 连通背景
  const state = new Uint8Array(total);
  const queue = new Int32Array(total);
  let qHead = 0;
  let qTail = 0;

  const trySeed = (x, y) => {
    const idx = y * width + x;
    if (state[idx] !== 0) return;
    const off = idx * 4;
    const dist = perceptualColorDist(data[off], data[off + 1], data[off + 2], bgR, bgG, bgB);
    if (dist <= hardTol) {
      state[idx] = 2;
      queue[qTail++] = idx;
    } else {
      state[idx] = 1;
    }
  };

  // 植入外框种子：顶边全宽 + 左右两侧至 92% 高度
  for (let x = 0; x < width; x++) {
    trySeed(x, 0);
  }
  const sideMaxY = Math.floor(height * 0.92);
  for (let y = 1; y < sideMaxY; y++) {
    trySeed(0, y);
    trySeed(width - 1, y);
  }

  // 允许斜向连通，保留发丝之间能通向外框的空隙。
  while (qHead < qTail) {
    const curr = queue[qHead++];
    const cx = curr % width;
    const cy = (curr - cx) / width;
    const cOff = curr * 4;
    const cR = data[cOff];
    const cG = data[cOff + 1];
    const cB = data[cOff + 2];

    const neighbors = [];
    if (cx > 0) neighbors.push(curr - 1);
    if (cx + 1 < width) neighbors.push(curr + 1);
    if (cy > 0) {
      neighbors.push(curr - width);
      if (cx > 0) neighbors.push(curr - width - 1);
      if (cx + 1 < width) neighbors.push(curr - width + 1);
    }
    if (cy + 1 < height) {
      neighbors.push(curr + width);
      if (cx > 0) neighbors.push(curr + width - 1);
      if (cx + 1 < width) neighbors.push(curr + width + 1);
    }

    for (let i = 0; i < neighbors.length; i++) {
      const nIdx = neighbors[i];
      if (state[nIdx] !== 0) continue;
      const nOff = nIdx * 4;
      const nR = data[nOff];
      const nG = data[nOff + 1];
      const nB = data[nOff + 2];

      const globalDist = perceptualColorDist(nR, nG, nB, bgR, bgG, bgB);
      const stepDist = perceptualColorDist(nR, nG, nB, cR, cG, cB);

      // 与背景足够相近时可直接连通，阴影区域还需满足局部梯度条件。
      if (globalDist <= hardTol || (globalDist <= hardTol * 1.28 && stepDist <= stepGradMax * 0.5)) {
        state[nIdx] = 2;
        queue[qTail++] = nIdx;
      } else if (globalDist > hardTol * 1.28) {
        state[nIdx] = 1;
      }
    }
  }

  // 细发丝也会把原底圈成小块。仅在人像上缘、靠近外部背景处补找明确的原底像素。
  const upperRows = Math.ceil(height * 0.43);
  const gapRadius = edgeRadius * 3;
  const nearUpperEdge = new Uint8Array(width * upperRows);
  const edge = new Uint8Array(total);

  const markBoundary = (callback) => {
    for (let i = 0; i < qTail; i++) {
      const index = queue[i];
      const x = index % width;
      const y = (index - x) / width;
      if ((x === 0 || state[index - 1] === 2) && (x === width - 1 || state[index + 1] === 2)
        && (y === 0 || state[index - width] === 2) && (y === height - 1 || state[index + width] === 2)) continue;
      callback(x, y);
    }
  };
  const markNeighborhood = (target, x, y, radius, rows) => {
    const left = Math.max(0, x - radius);
    const right = Math.min(width, x + radius + 1);
    for (let row = Math.max(0, y - radius); row <= Math.min(rows - 1, y + radius); row++) {
      target.fill(1, row * width + left, row * width + right);
    }
  };

  markBoundary((x, y) => {
    if (y < upperRows + gapRadius) markNeighborhood(nearUpperEdge, x, y, gapRadius, upperRows);
  });
  const gapThreshold = Math.max(13, Math.min(28, hardTol * 0.82));
  for (let index = 0; index < nearUpperEdge.length; index++) {
    if (!nearUpperEdge[index] || state[index] === 2) continue;
    const off = index * 4;
    if (perceptualColorDist(data[off], data[off + 1], data[off + 2], bgR, bgG, bgB) <= gapThreshold) {
      state[index] = 2;
      queue[qTail++] = index;
    }
  }

  markBoundary((x, y) => markNeighborhood(edge, x, y, edgeRadius, height));

  const source = new Uint8ClampedArray(data);
  const noise = Math.max(5, Math.min(14, hardTol * 0.3));
  const searchRadius = edgeRadius * 2;
  const strongContrast = 3 * (hardTol * 2.65) ** 2;
  const lightNeutralBackground = Math.min(bgR, bgG, bgB) >= 210
    && Math.max(bgR, bgG, bgB) - Math.min(bgR, bgG, bgB) <= 24;
  const correctLightHairFringe = lightNeutralBackground
    && Math.max(Math.abs(tgR - bgR), Math.abs(tgG - bgG), Math.abs(tgB - bgB)) >= 64;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (!edge[idx] && state[idx] !== 2) continue;
      const off = idx * 4;
      const r = source[off] - bgR;
      const g = source[off + 1] - bgG;
      const b = source[off + 2] - bgB;
      const distance = r * r + g * g + b * b;
      const hairEdge = correctLightHairFringe && nearUpperEdge[idx];
      const noiseFloor = hairEdge ? Math.min(6, noise) : noise;
      if ((!edge[idx] && !hairEdge) || distance <= 3 * noiseFloor * noiseFloor) {
        data.set(targetPixel, off);
        continue;
      }

      let bestScore = 3 * 18 * 18;
      let bestAlpha = -1;
      let hairScore = 3 * 32 * 32;
      let hairAlpha = -1;
      // 靠近发顶时，用可信的深色像素估计发丝覆盖率。
      const minForegroundDistance = Math.max(3 * hardTol * hardTol, distance * 1.16);
      const radius = hairEdge ? searchRadius + edgeRadius : searchRadius;
      for (let ny = Math.max(0, y - radius); ny <= Math.min(height - 1, y + radius); ny++) {
        for (let nx = Math.max(0, x - radius); nx <= Math.min(width - 1, x + radius); nx++) {
          const neighbor = ny * width + nx;
          if (state[neighbor] === 2) continue;
          const nOff = neighbor * 4;
          const nr = source[nOff] - bgR;
          const ng = source[nOff + 1] - bgG;
          const nb = source[nOff + 2] - bgB;
          const signal = nr * nr + ng * ng + nb * nb;
          if (signal < minForegroundDistance || (edge[neighbor] && signal < strongContrast)) continue;

          // 仅校正能由原底色和局部前景混合解释的像素，避免染色皮肤和衣物。
          const alpha = (r * nr + g * ng + b * nb) / signal;
          if (alpha <= 0 || alpha >= 0.96) continue;
          const dr = r - alpha * nr;
          const dg = g - alpha * ng;
          const db = b - alpha * nb;
          const score = dr * dr + dg * dg + db * db + 3 * ((x - nx) ** 2 + (y - ny) ** 2);
          const strandScore = score - ((x - nx) ** 2 + (y - ny) ** 2);
          if (hairEdge && strandScore < hairScore && Math.max(nr, ng, nb) <= -135 && alpha <= 0.93) {
            hairScore = strandScore;
            hairAlpha = alpha;
          }
          if (Math.abs(x - nx) > searchRadius || Math.abs(y - ny) > searchRadius) continue;
          const foregroundScore = score + (edge[neighbor] ? 2 * hardTol : 0);
          if (foregroundScore >= bestScore) continue;
          bestScore = foregroundScore;
          bestAlpha = alpha;
        }
      }
      if (hairAlpha >= 0) {
        // 仅减去混入的原底份额，保留该像素原有的发丝对比和颜色变化。
        const background = 1 - hairAlpha;
        data[off] = source[off] + background * (tgR - bgR);
        data[off + 1] = source[off + 1] + background * (tgG - bgG);
        data[off + 2] = source[off + 2] + background * (tgB - bgB);
      } else if (bestAlpha >= 0) {
        const background = 1 - bestAlpha;
        data[off] = source[off] + background * (tgR - bgR);
        data[off + 1] = source[off + 1] + background * (tgG - bgG);
        data[off + 2] = source[off + 2] + background * (tgB - bgB);
      } else if (state[idx] === 2) {
        data.set(targetPixel, off);
      }
    }
  }

  return {
    imageData,
    sourceBgRgb: [bgR, bgG, bgB],
    replacedRatio: Number((qTail / total).toFixed(4)),
  };
}

module.exports = {
  perceptualColorDist,
  estimateBorderBackgroundRgb,
  replaceSolidBackground,
};
