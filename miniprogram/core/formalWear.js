const { estimateBorderBackgroundRgb } = require('./mattingFloodFill');
const { loadCanvasImage } = require('./canvasHelper');
const { getFormalStyle } = require('../config/formalStyles');

function looksLikeSkin(data, offset) {
  const r = data[offset];
  const g = data[offset + 1];
  const b = data[offset + 2];
  return g >= 36 && r - g >= 7 && g - b >= 2 && r - b >= 13 && r - b <= 130;
}

function isBackdrop(data, offset, bg) {
  return Math.max(Math.abs(data[offset] - bg[0]), Math.abs(data[offset + 1] - bg[1]), Math.abs(data[offset + 2] - bg[2])) <= 36;
}

function subjectSpan(frame, y, bg) {
  const { data, width } = frame;
  let left = width;
  let right = -1;
  for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    if (isBackdrop(data, i, bg)) continue;
    if (x < left) left = x;
    right = x;
  }
  return { left, right, width: Math.max(0, right - left + 1), center: (left + right) * 0.5 };
}

function skinSpan(frame, y) {
  const { data, width } = frame;
  let left = width;
  let right = -1;
  let count = 0;
  for (let x = Math.round(width * 0.16); x <= width * 0.84; x++) {
    if (!looksLikeSkin(data, (y * width + x) * 4)) continue;
    if (x < left) left = x;
    right = x;
    count++;
  }
  return { width: right - left + 1, center: (left + right) * 0.5, count };
}

function detectCollarFit(frame) {
  const { width, height, data } = frame;
  const bg = estimateBorderBackgroundRgb(data, width, height);
  const step = Math.max(1, Math.round(height / 180));
  const faces = [];
  for (let y = Math.round(height * 0.42); y < height * 0.60; y += step) {
    const span = skinSpan(frame, y);
    if (span.width > width * 0.26 && span.width < width * 0.66 && span.count >= span.width * 0.72) faces.push(span);
  }
  if (faces.length < 4) return null;
  faces.sort((a, b) => a.width - b.width);
  const face = faces[Math.floor(faces.length / 2)];
  if (Math.abs(face.center - width / 2) > width * 0.17) return null;

  let neck = null;
  for (let y = Math.round(height * 0.63); y < height * 0.86; y += step) {
    const skin = skinSpan(frame, y);
    if (skin.width < face.width * 0.42 || skin.width > face.width * 0.85 || skin.count < skin.width * 0.78) continue;
    if (Math.abs(skin.center - face.center) > width * 0.08) continue;
    const shoulder = subjectSpan(frame, y, bg);
    const sideRoom = (shoulder.width - skin.width) / 2;
    if (sideRoom < width * 0.07 || Math.abs(shoulder.center - skin.center) > sideRoom * 0.56) continue;
    neck = { ...skin, y };
    break;
  }
  if (!neck) return null;

  const center = Math.round(neck.center);
  const probe = Math.max(1, Math.round(neck.width * 0.075));
  let end = neck.y;
  let missed = 0;
  for (let y = neck.y; y < height * 0.92; y += step) {
    const i = (y * width + center) * 4;
    const visible = looksLikeSkin(data, i - probe * 4) || looksLikeSkin(data, i) || looksLikeSkin(data, i + probe * 4);
    if (visible) {
      end = y;
      missed = 0;
    } else if (++missed >= 3) {
      break;
    }
  }
  // 采样行按 step 递增，最短可见距离也应按相同粒度比较。
  const minNeckSpan = Math.floor(height * 0.045 / step) * step;
  if (end - neck.y < minNeckSpan || missed < 3) return null;
  const shoulders = subjectSpan(frame, Math.min(Math.round(end + height * 0.04), height - 1), bg);
  if (shoulders.width < neck.width * 1.75) return null;

  return {
    center,
    top: neck.y - height * 0.022,
    tip: end - height * 0.004,
    width: Math.max(neck.width / 0.235, shoulders.width * 1.24),
    neckWidth: neck.width,
    bg,
  };
}

function fitCollarEdges(frame, garment, fit) {
  const { width, height, data } = frame;
  const source = new Int32Array(width).fill(height);
  const template = new Int32Array(width).fill(height);
  const searchTop = Math.max(Math.ceil(height * 0.60), Math.floor(fit.top - height * 0.06));
  const join = Math.min(height - 1, Math.ceil(fit.tip + height * 0.20));
  const neckEnd = Math.min(join, Math.ceil(fit.tip + height * 0.018));
  const probe = Math.max(1, Math.round(height * 0.004));

  // 连通中央颈部逐行找出可见皮肤的范围，避免按固定的 V 字盖住脖子。
  const lastSkin = new Int32Array(width).fill(-1);
  const neckReach = Math.round(fit.neckWidth * 0.64);
  const neckLeft = Math.max(0, fit.center - neckReach);
  const neckRight = Math.min(width - 1, fit.center + neckReach);
  for (let y = searchTop; y <= neckEnd; y++) {
    const row = y * width * 4;
    if (!looksLikeSkin(data, row + fit.center * 4)) continue;
    let left = fit.center;
    let right = fit.center;
    while (left > neckLeft && looksLikeSkin(data, row + (left - 1) * 4)) left--;
    while (right < neckRight && looksLikeSkin(data, row + (right + 1) * 4)) right++;
    // 忽略单个暖色像素，避免原衬衫的局部色斑延长衣领开口。
    if (right - left < fit.neckWidth * 0.12) continue;
    lastSkin.fill(y, left, right + 1);
  }

  for (let x = 0; x < width; x++) {
    let y = lastSkin[x] + 1;
    // 颈部下方是原衣领，浅色衬衫的像素可能与旧底同色。
    if (!y) {
      for (y = searchTop; y < join - probe; y++) {
        const i = (y * width + x) * 4;
        if (!isBackdrop(data, i, fit.bg) && !isBackdrop(data, i + probe * width * 4, fit.bg)) break;
      }
    }
    if (y >= join - probe) continue;
    source[x] = y;
    let top = Math.max(0, Math.floor(fit.top));
    while (top < join && garment.data[(top * width + x) * 4 + 3] < 242) top++;
    template[x] = top;
  }
  return { source, template, searchTop, join };
}

function blendSuit(frame, garment, fit, original) {
  const { width, height, data } = frame;
  const feather = Math.max(1, Math.round(width / 430));
  const radius = Math.max(1, Math.round(width / 205));
  const { source, template, searchTop, join } = fitCollarEdges(original, garment, fit);
  const shift = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    if (template[x] >= join) continue;
    let total = 0;
    let count = 0;
    for (let nx = Math.max(0, x - radius); nx <= Math.min(width - 1, x + radius); nx++) {
      if (template[nx] >= join || Math.abs(source[nx] - source[x]) > radius * 3) continue;
      total += template[nx] - source[nx];
      count++;
    }
    shift[x] = count ? total / count : 0;
  }
  for (let y = searchTop; y < height; y++) {
    const { left, right } = subjectSpan(original, y, fit.bg);
    for (let x = left; x <= right; x++) {
      if (y < source[x] && y < join) continue;
      const i = (y * width + x) * 4;
      if (y < fit.top && looksLikeSkin(original.data, i)) continue;
      const reach = y < join ? (join - y) / (join - source[x]) : 0;
      const lift = Math.max(reach * shift[x], template[x] < join ? template[x] - y : 0);
      const sampleY = Math.min(height - 1, Math.round(y + lift));
      let layer = (sampleY * width + x) * 4;
      if (y < join && y >= source[x] + feather && x - left > feather && right - x > feather
        && garment.data[layer + 3] < 242) {
        // 领片之间有窄缝时，沿同一行借相邻布料盖住残余旧衣领。
        for (let dx = 1; dx <= radius * 3; dx++) {
          const nearby = x < fit.center ? x - dx : x + dx;
          if (nearby < 0 || nearby >= width) break;
          const material = (sampleY * width + nearby) * 4;
          if (garment.data[material + 3] < 242) continue;
          layer = material;
          break;
        }
      }
      const alpha = Math.min(1, garment.data[layer + 3] / 242, (x - left + 1) / feather,
        (right - x + 1) / feather, (y - Math.min(source[x], join) + 1) / feather);
      data[i] += (garment.data[layer] - data[i]) * alpha;
      data[i + 1] += (garment.data[layer + 1] - data[i + 1]) * alpha;
      data[i + 2] += (garment.data[layer + 2] - data[i + 2]) * alpha;
    }
  }
}

async function fitFormalWear(frame, helperCanvas, style = getFormalStyle('navy'), original = frame) {
  const fit = detectCollarFit(original);
  if (!fit) throw new Error('未找到清楚的肩颈。请换一张露出颈部和双肩的正脸照');
  if (!helperCanvas) throw new Error('换装画布暂不可用，请重试');

  helperCanvas.width = frame.width;
  helperCanvas.height = frame.height;
  const ctx = helperCanvas.getContext('2d');
  const [image, mask] = await Promise.all([
    loadCanvasImage(helperCanvas, style.color), loadCanvasImage(helperCanvas, style.mask),
  ]);
  const cropTop = Math.round(image.height * style.neckTop);
  const cropTip = Math.round(image.height * style.neckTip);
  const top = Math.round(fit.top);
  const tip = Math.round(fit.tip);
  const x = fit.center - fit.width / 2;
  const scaleY = (tip - top) / (cropTip - cropTop);
  const below = Math.max(frame.height - tip, (image.height - cropTip) * scaleY);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const draw = (layer) => {
    ctx.drawImage(layer, 0, cropTop, layer.width, cropTip - cropTop, x, top, fit.width, tip - top);
    ctx.drawImage(layer, 0, cropTip, layer.width, layer.height - cropTip, x, tip, fit.width, below);
  };
  draw(image);
  const garment = ctx.getImageData(0, 0, frame.width, frame.height);
  ctx.clearRect(0, 0, frame.width, frame.height);
  draw(mask);
  const alpha = ctx.getImageData(0, 0, frame.width, frame.height).data;
  // 颜色和透明度分开压缩，保留白领口的连续明暗和透明边缘。
  for (let i = 0; i < alpha.length; i += 4) garment.data[i + 3] = alpha[i];
  blendSuit(frame, garment, fit, original);
}

module.exports = { detectCollarFit, fitFormalWear };
