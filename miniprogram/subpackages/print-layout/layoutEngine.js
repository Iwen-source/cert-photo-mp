/**
 * 六寸冲印晶格排版 (300DPI) & 证件正反面 1:1 A4 防盗水印几何引擎
 * 纯函数实现，可直接在 Node 端自动化校验所有坐标不越界、无重叠
 */

const { PRINT_TEMPLATES, computeSixInchLayout } = require('../../core/sixInchLayout');

function computeA4IdCardLayout() {
  // 标准 A4 @ 150 DPI = 1240 × 1754 px
  // 二代证标准尺寸 85.6 × 54.0 mm => 150 DPI 下精确对应 506 × 319 px（打印即 1:1 真实原大）
  const paperWidth = 1240;
  const paperHeight = 1754;
  const cardW = 506;
  const cardH = 319;
  const centerX = Math.round((paperWidth - cardW) * 0.5);

  return {
    paperWidth,
    paperHeight,
    dpi: 150,
    frontSlot: { x: centerX, y: 390, width: cardW, height: cardH },
    backSlot: { x: centerX, y: 860, width: cardW, height: cardH },
  };
}

function drawCropCrosshairs(ctx, placements) {
  ctx.save();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  const tick = 14;
  for (const box of placements) {
    const corners = [
      [box.x, box.y],
      [box.x + box.width, box.y],
      [box.x, box.y + box.height],
      [box.x + box.width, box.y + box.height],
    ];
    for (const [cx, cy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx - tick, cy);
      ctx.lineTo(cx + tick, cy);
      ctx.moveTo(cx, cy - tick);
      ctx.lineTo(cx, cy + tick);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawAntiTheftText(ctx, areaX, areaY, areaW, areaH, text, colorRgba = 'rgba(37, 99, 235, 0.28)') {
  const cleanText = String(text || '').trim();
  if (!cleanText) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(areaX - 60, areaY - 40, areaW + 120, areaH + 80);
  ctx.clip();

  ctx.translate(areaX + areaW * 0.5, areaY + areaH * 0.5);
  ctx.rotate((-22 * Math.PI) / 180);
  ctx.font = 'bold 24px sans-serif';
  ctx.fillStyle = colorRgba;
  ctx.textAlign = 'center';

  for (let y = -areaH; y <= areaH; y += 84) {
    for (let x = -areaW; x <= areaW; x += 340) {
      ctx.fillText(cleanText, x, y);
    }
  }
  ctx.restore();
}

module.exports = {
  PRINT_TEMPLATES,
  computeSixInchLayout,
  computeA4IdCardLayout,
  drawCropCrosshairs,
  drawAntiTheftText,
};
