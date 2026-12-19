/**
 * 双缓冲防绕过隔离仓 (Dual-Buffer Isolation Vault)
 * 1. 闭包私有托管无水印原图 ArrayBuffer，绝不向 Page.data 暴露无水印文件路径
 * 2. 仅在 unlockGate 核销通过 ({ allowed: true }) 后才释放无水印二进制流
 * 3. drawBakedWatermark 在预览图画布像素底层直接烤入交叉防截屏斜纹与样张字样
 */

let _privateVault = null;

function storeCleanBuffer({ sessionId, arrayBuffer, meta }) {
  if (!(arrayBuffer instanceof ArrayBuffer)) {
    throw new TypeError('storeCleanBuffer requires a valid ArrayBuffer');
  }
  _privateVault = {
    sessionId,
    arrayBuffer,
    meta,
    createdAt: Date.now(),
  };
}

function peekMetrics(sessionId) {
  if (!_privateVault || _privateVault.sessionId !== sessionId) {
    return null;
  }
  return Object.assign({}, _privateVault.meta);
}

function releaseCleanBuffer(sessionId, unlockProof) {
  if (!_privateVault || _privateVault.sessionId !== sessionId) {
    throw new Error('预览会话已过期，请返回重新生成');
  }
  if (!unlockProof || unlockProof.allowed !== true) {
    throw new Error('未通过解锁校验，拒绝导出无水印原图');
  }
  return _privateVault.arrayBuffer;
}

function clearVault() {
  _privateVault = null;
}

function drawBakedWatermark(ctx, width, height, text = '达标预览样张 · 解锁去水印') {
  if (!ctx || !width || !height) return;
  ctx.save();

  // 第一层：全画幅防抠图交叉细斜线网
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
  ctx.lineWidth = Math.max(1, Math.round(width * 0.004));
  const diagStep = Math.max(36, Math.round(Math.min(width, height) * 0.14));
  for (let d = -height; d < width + height; d += diagStep) {
    ctx.beginPath();
    ctx.moveTo(d, 0);
    ctx.lineTo(d - height, height);
    ctx.stroke();
  }

  // 第二层：双色描边高对比满屏斜排文字水印（深浅底色下均清晰可见且不可截屏白嫖）
  ctx.translate(width * 0.5, height * 0.5);
  ctx.rotate((-26 * Math.PI) / 180);
  const fontSize = Math.max(13, Math.round(Math.min(width, height) * 0.062));
  ctx.font = `bold ${fontSize}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const stepX = Math.max(140, Math.round(fontSize * 9.5));
  const stepY = Math.max(54, Math.round(fontSize * 3.1));
  const span = Math.hypot(width, height);

  for (let y = -span; y <= span; y += stepY) {
    const rowShift = Math.floor(y / stepY) % 2 === 0 ? 0 : stepX * 0.5;
    for (let x = -span; x <= span; x += stepX) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = Math.max(2, Math.round(fontSize * 0.14));
      ctx.strokeText(text, x + rowShift, y);

      ctx.fillStyle = 'rgba(15, 23, 42, 0.28)';
      ctx.fillText(text, x + rowShift, y);
    }
  }

  ctx.restore();
}

module.exports = {
  storeCleanBuffer,
  peekMetrics,
  releaseCleanBuffer,
  clearVault,
  drawBakedWatermark,
};
