/**
 * 端侧图像处理统一编排总管线（100% 本地真实像素与二进制流处理）
 * 串联：
 * 1. 源图旋转与裁剪视窗精确重采样（支持保留原比例模式与指定像素裁剪模式）
 * 2. 在接近源图分辨率时换底，完整前景采用原图一次采样的像素。
 * 3. 双向闭区间锁 KB [minKB, maxKB]（二分质量搜索 + 离屏低通降高频熵 + JPEG COM 段无损下限补齐）
 * 4. JFIF APP0 / PNG pHYs 300/600 DPI 字节注入 + readImageDpi 反向自校验
 * 5. 物理双缓冲输出：私有内存托管无水印 cleanBuffer，画布烤死斜纹水印输出预览图
 */

const { getBgColorByKey } = require('../config/bgColors');
const { injectDpi, readImageDpi } = require('./dpiInjector');
const { compressToKbRangeCore } = require('./kbCompressor');
const mattingFloodFill = require('./mattingFloodFill');
const mattingOnnx = require('./mattingOnnx');
const watermarkGuard = require('./watermarkGuard');
const canvasHelper = require('./canvasHelper');
const { downsamplePortrait } = require('./photoResample');
const encodePortraitJpeg = require('./vendor/jpeg-encoder');
const { fitFormalWear } = require('./formalWear');
const { getFormalStyle } = require('../config/formalStyles');

const PHOTO_STAGES = {
  read: '读取照片',
  crop: '按规格裁剪',
  fit: '识别肩颈并贴合正装',
  background: '替换底色并处理边缘',
  encode: '生成文件并核对规格',
  preview: '准备电子照预览',
};

function getPhotoProgress({ bgColorKey, outfitId, formalWear }) {
  const stages = [PHOTO_STAGES.read, PHOTO_STAGES.crop];
  if (Array.isArray(getBgColorByKey(bgColorKey).rgb)) stages.push(PHOTO_STAGES.background);
  if (getFormalStyle(outfitId || formalWear).id !== 'original') stages.push(PHOTO_STAGES.fit);
  return stages.concat(PHOTO_STAGES.encode, PHOTO_STAGES.preview);
}

function computeDefaultCoverCrop(srcW, srcH, targetW, targetH) {
  const targetRatio = targetW / targetH;
  const srcRatio = srcW / srcH;
  if (srcRatio > targetRatio) {
    const sWidth = srcH * targetRatio;
    return { sx: (srcW - sWidth) * 0.5, sy: 0, sWidth, sHeight: srcH, rotateDeg: 0 };
  }
  const sHeight = srcW / targetRatio;
  // 人像默认偏上裁剪（保留头顶适当留白，裁掉多余下摆）
  return { sx: 0, sy: Math.max(0, (srcH - sHeight) * 0.25), sWidth: srcW, sHeight, rotateDeg: 0 };
}

function drawCroppedToCanvas(canvas, ctx, img, cropRect, outW, outH) {
  canvas.width = outW;
  canvas.height = outH;
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // 先铺白底防止透明 PNG 转 JPG 时透明通道变纯黑
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, outW, outH);

  const rot = (((cropRect && cropRect.rotateDeg) || 0) % 360 + 360) % 360;
  if (cropRect && cropRect.affine && cropRect.affine.vpW > 0 && cropRect.affine.vpH > 0) {
    const { vpW, vpH, dispW, dispH, offsetX, offsetY } = cropRect.affine;
    const kx = outW / vpW;
    const ky = outH / vpH;
    ctx.translate(outW * 0.5 + offsetX * kx, outH * 0.5 + offsetY * ky);
    ctx.rotate((rot * Math.PI) / 180);
    ctx.drawImage(img, -dispW * kx * 0.5, -dispH * ky * 0.5, dispW * kx, dispH * ky);
  } else if (rot === 0 && cropRect) {
    const sx = Math.max(0, cropRect.sx);
    const sy = Math.max(0, cropRect.sy);
    const sw = Math.max(1, Math.min(img.width - sx, cropRect.sWidth));
    const sh = Math.max(1, Math.min(img.height - sy, cropRect.sHeight));
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
  } else {
    ctx.translate(outW * 0.5, outH * 0.5);
    ctx.rotate((rot * Math.PI) / 180);
    const swapped = rot === 90 || rot === 270;
    const effW = swapped ? img.height : img.width;
    const effH = swapped ? img.width : img.height;
    const scale = Math.max(outW / effW, outH / effH);
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    ctx.drawImage(img, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
  }
  ctx.restore();
}

function queryPhotoCanvases(page) {
  return new Promise((resolve) => {
    wx.createSelectorQuery().in(page)
      .select('#pipelineCanvas').fields({ node: true })
      .select('#helperCanvas').fields({ node: true })
      .exec((nodes) => resolve({
        canvas: nodes && nodes[0] && nodes[0].node,
        helperCanvas: nodes && nodes[1] && nodes[1].node,
      }));
  });
}

function drawPreviewWatermark(ctx, width, height, portrait) {
  // 全画幅水印：只盖下部会被截图裁切绕过，上部必须同样有斜纹与样张字。
  watermarkGuard.drawBakedWatermark(ctx, width, height, portrait ? '预览样张' : undefined);
}

async function runPhotoPipeline(draft) {
  const {
    canvas,
    helperCanvas,
    modeKey = 'ALL_IN_ONE',
    sourceImagePath,
    spec,
    bgColorKey = 'KEEP',
    bgTolerance = 34,
    cropRect = null,
    includeSourcePreview = false,
    portraitPreview = includeSourcePreview,
    canPublish = () => true,
    onProgress = () => {},
    exportOnly = false,
    outfitId,
    formalWear: legacyFormalWear = false,
  } = draft || {};
  const style = getFormalStyle(modeKey === 'ID_PHOTO' ? outfitId || legacyFormalWear : 'original');
  const formalWear = Boolean(style.color);

  if (!sourceImagePath || !spec) {
    throw new Error('缺少源图片或目标规格参数');
  }
  const specW = Number(spec.widthPx);
  const specH = Number(spec.heightPx);
  if (!Number.isFinite(specW) || !Number.isFinite(specH)
    || specW < 16 || specH < 16 || specW > 4000 || specH > 4000) {
    throw new Error(`目标像素规格无效: ${spec.widthPx}×${spec.heightPx}`);
  }
  const workCanvas =
    canvas ||
    (typeof wx !== 'undefined' && typeof wx.createOffscreenCanvas === 'function'
      ? wx.createOffscreenCanvas({ type: '2d', width: 300, height: 400 })
      : null);
  if (!workCanvas) {
    throw new Error('画布节点未就绪，请稍后重试');
  }

  await onProgress(PHOTO_STAGES.read);
  const ctx = workCanvas.getContext('2d');
  const img = await canvasHelper.loadCanvasImage(workCanvas, sourceImagePath);

  // 纯压缩或纯转格式/改DPI模式下，默认保持原图真实宽高不裁切（超大图限制长边 <= 2400 防低端机 OOM）
  const keepOriginalSize = modeKey === 'COMPRESS_KB' || modeKey === 'FORMAT_DPI';
  let outW = Number(spec.widthPx) || 295;
  let outH = Number(spec.heightPx) || 413;
  let effectiveCrop = cropRect;

  if (keepOriginalSize) {
    const maxEdge = 2400;
    const ratio = Math.min(1, maxEdge / Math.max(img.width, img.height));
    outW = Math.max(16, Math.round(img.width * ratio));
    outH = Math.max(16, Math.round(img.height * ratio));
    effectiveCrop = { sx: 0, sy: 0, sWidth: img.width, sHeight: img.height, rotateDeg: (cropRect && cropRect.rotateDeg) || 0 };
  } else if (!effectiveCrop) {
    effectiveCrop = computeDefaultCoverCrop(img.width, img.height, outW, outH);
  }

  const bgItem = getBgColorByKey(bgColorKey);
  const replaceBackground = bgItem.key !== 'KEEP' && Array.isArray(bgItem.rgb);
  const portrait = modeKey === 'ID_PHOTO';
  const scale = (portrait || replaceBackground) && helperCanvas && helperCanvas !== workCanvas
    ? Math.max(1, Math.min(4, 1536 / Math.max(outW, outH), img.width / outW, img.height / outH))
    : 1;
  const workW = Math.round(outW * scale);
  const workH = Math.round(outH * scale);
  const needsResize = workW !== outW || workH !== outH;
  const resamplePortrait = portrait && needsResize;
  await onProgress(PHOTO_STAGES.crop);
  let sourcePreviewPath = '';
  if (includeSourcePreview && !resamplePortrait) {
    drawCroppedToCanvas(workCanvas, ctx, img, effectiveCrop, outW, outH);
    drawPreviewWatermark(ctx, outW, outH, true);
    sourcePreviewPath = await canvasHelper.canvasToTempPath(workCanvas, 'png');
  }
  drawCroppedToCanvas(workCanvas, ctx, img, effectiveCrop, workW, workH);
  const frameData = replaceBackground || resamplePortrait || formalWear ? ctx.getImageData(0, 0, workW, workH) : null;
  if (includeSourcePreview && resamplePortrait) {
    helperCanvas.width = outW;
    helperCanvas.height = outH;
    const helperCtx = helperCanvas.getContext('2d');
    const originalCrop = helperCtx.getImageData(0, 0, outW, outH);
    downsamplePortrait(frameData, originalCrop);
    helperCtx.putImageData(originalCrop, 0, 0);
    drawPreviewWatermark(helperCtx, outW, outH, true);
    sourcePreviewPath = await canvasHelper.canvasToTempPath(helperCanvas, 'png');
  }

  // 先沿原图换底，避免把浅色西装当作旧背景；贴合时仍参考原肩颈和轮廓。
  const originalForOutfit = formalWear && replaceBackground
    ? { width: workW, height: workH, data: new Uint8ClampedArray(frameData.data) }
    : frameData;
  if (replaceBackground) {
    await onProgress(PHOTO_STAGES.background);
    const sourcePixels = needsResize && !resamplePortrait ? new Uint8ClampedArray(frameData.data) : null;
    const onnxResult = await mattingOnnx.replaceBackgroundWithOnnx(
      frameData,
      bgItem.rgb,
      draft && draft.onnxModelFileId
    );
    if (!onnxResult.applied) {
      mattingFloodFill.replaceSolidBackground(frameData, bgItem.rgb, {
        tolerance: bgTolerance,
        edgeRadius: Math.round(3 * scale),
      });
    }
    if (!resamplePortrait) ctx.putImageData(frameData, 0, 0);

    if (sourcePixels) {
      helperCanvas.width = outW;
      helperCanvas.height = outH;
      const helperCtx = helperCanvas.getContext('2d');
      helperCtx.imageSmoothingEnabled = true;
      helperCtx.imageSmoothingQuality = 'high';
      helperCtx.drawImage(workCanvas, 0, 0, workW, workH, 0, 0, outW, outH);
      const matted = helperCtx.getImageData(0, 0, outW, outH);

      // 同尺寸采样换底区域掩码。未受换底影响的像素直接取一次裁剪缩放结果。
      const mask = frameData.data;
      for (let i = 0; i < mask.length; i += 4) {
        const changed = mask[i] !== sourcePixels[i] || mask[i + 1] !== sourcePixels[i + 1]
          || mask[i + 2] !== sourcePixels[i + 2] || mask[i + 3] !== sourcePixels[i + 3];
        mask[i] = 0;
        mask[i + 1] = 0;
        mask[i + 2] = 0;
        mask[i + 3] = changed ? 255 : 0;
      }
      ctx.putImageData(frameData, 0, 0);
      helperCtx.clearRect(0, 0, outW, outH);
      helperCtx.drawImage(workCanvas, 0, 0, workW, workH, 0, 0, outW, outH);
      const affected = helperCtx.getImageData(0, 0, outW, outH).data;

      drawCroppedToCanvas(workCanvas, ctx, img, effectiveCrop, outW, outH);
      const direct = ctx.getImageData(0, 0, outW, outH);
      for (let i = 0; i < affected.length; i += 4) {
        if (affected[i + 3] !== 0) continue;
        matted.data[i] = direct.data[i];
        matted.data[i + 1] = direct.data[i + 1];
        matted.data[i + 2] = direct.data[i + 2];
        matted.data[i + 3] = direct.data[i + 3];
      }
      ctx.putImageData(matted, 0, 0);
    }
  }

  if (formalWear) {
    await onProgress(PHOTO_STAGES.fit);
    await fitFormalWear(frameData, helperCanvas, style, originalForOutfit);
    if (!resamplePortrait) ctx.putImageData(frameData, 0, 0);
  }

  if (resamplePortrait) {
    workCanvas.width = outW;
    workCanvas.height = outH;
    const output = ctx.getImageData(0, 0, outW, outH);
    downsamplePortrait(frameData, output);
    ctx.putImageData(output, 0, 0);
  }

  // 保存干净无水印像素快照，供多级降熵重采样与后续烤死水印使用
  const cleanSnapshot = ctx.getImageData(0, 0, outW, outH);
  const cleanCopyBytes = new Uint8ClampedArray(cleanSnapshot.data);

  const restoreCleanPixels = () => {
    workCanvas.width = outW;
    workCanvas.height = outH;
    cleanSnapshot.data.set(cleanCopyBytes);
    ctx.putImageData(cleanSnapshot, 0, 0);
  };

  const targetFormat = spec.format === 'png' ? 'png' : 'jpg';
  const targetDpi = Number(spec.dpi) || 300;
  // 纯 FORMAT_DPI 模式不强压小体积，放宽区间为 [5, 4096]KB 保留高画质
  const minKB = modeKey === 'FORMAT_DPI' ? 5 : Number(spec.minKB || 15);
  const maxKB = modeKey === 'FORMAT_DPI' ? 4096 : Number(spec.maxKB || 80);
  const useFullChroma = portrait && targetFormat === 'jpg' && outW * outH <= 500000;

  // 3 & 4. 双向闭区间锁 KB + 300/600 DPI 字节注入
  await onProgress(PHOTO_STAGES.encode);
  const compressed = await compressToKbRangeCore({
    minKB,
    maxKB,
    dpi: targetDpi,
    format: targetFormat,
    preferFullDetail: modeKey === 'ID_PHOTO',
    encodeFrame: async (quality, smoothLevel) => {
      if (useFullChroma) return encodePortraitJpeg(cleanSnapshot, Math.round(quality * 100)).data.buffer;
      restoreCleanPixels();
      if (smoothLevel > 0 && helperCanvas) {
        // 低通平滑降高频噪点（保持输出像素 outW × outH 绝对不变！）
        const factor = smoothLevel === 1 ? 0.78 : 0.6;
        const midW = Math.max(16, Math.round(outW * factor));
        const midH = Math.max(16, Math.round(outH * factor));
        const hCtx = helperCanvas.getContext('2d');
        helperCanvas.width = midW;
        helperCanvas.height = midH;
        hCtx.drawImage(workCanvas, 0, 0, outW, outH, 0, 0, midW, midH);
        ctx.clearRect(0, 0, outW, outH);
        ctx.drawImage(helperCanvas, 0, 0, midW, midH, 0, 0, outW, outH);
      }
      return await canvasHelper.encodeCanvasToArrayBuffer(workCanvas, targetFormat, quality);
    },
  });

  // 反向解析真实生成的二进制头做自检；读不到就如实标记未验证，绝不伪造通过。
  const verifiedHeader = readImageDpi(compressed.buffer) || {
    format: targetFormat,
    dpiX: 0,
    dpiY: 0,
    hasHeader: false,
  };

  const sessionId = `sess_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const meta = {
    widthPx: outW,
    heightPx: outH,
    minKB,
    maxKB,
    actualKB: compressed.sizeKB,
    actualBytes: compressed.sizeBytes,
    dpi: verifiedHeader.dpiX || 0,
    targetDpi,
    dpiVerified: Boolean(verifiedHeader.hasHeader && verifiedHeader.dpiX === targetDpi),
    format: verifiedHeader.format || targetFormat,
    bgColorKey,
    formalWear,
    outfitId: style.id,
    qualityUsed: compressed.qualityUsed,
    paddedBytes: compressed.paddedBytes,
    withinRange: compressed.withinRange,
  };

  if (exportOnly) return { buffer: compressed.buffer, meta };

  // 两张预览就绪后再发布会话，换底失败时上一次的成品仍可导出。
  await onProgress(PHOTO_STAGES.preview);
  restoreCleanPixels();
  drawPreviewWatermark(ctx, outW, outH, portraitPreview);
  const watermarkPreviewPath = await canvasHelper.canvasToTempPath(workCanvas, portraitPreview ? 'png' : 'jpg', 0.9);
  if (!canPublish()) return null;

  watermarkGuard.storeCleanBuffer({
    sessionId,
    arrayBuffer: compressed.buffer,
    meta,
  });

  return {
    sessionId,
    watermarkPreviewPath,
    sourcePreviewPath,
    meta,
  };
}

module.exports = {
  drawPreviewWatermark,
  getPhotoProgress,
  computeDefaultCoverCrop,
  queryPhotoCanvases,
  runPhotoPipeline,
  engines: {
    injectDpi,
    readImageDpi,
    compressToKbRangeCore,
    mattingFloodFill,
    mattingOnnx,
  },
};
