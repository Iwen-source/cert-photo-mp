/**
 * 双向闭区间精准锁体积引擎 [minKB, maxKB]
 * 核心三级逼近策略：
 * 1. 二分质量搜索：在 quality ∈ [0.04, 0.96] 内最多 7 轮搜索最清晰且 <= maxBytes 的编码流
 * 2. 超上限低通降熵兜底：当极端高细节大图在 q=0.04 仍超过 maxKB 时，通知画布启用低通平滑重采样（保持输出宽高像素一字不变）
 * 3. 破下限无损补齐黑科技：当纯色底小寸照在 q=0.98 仍低于报名系统要求的 minKB 时，在 JPEG EOI (0xFFD9) 前插入标准 COM (0xFFFE) 注释元数据段，字节级精准落入闭区间且 0 画质损失
 */

const { injectDpi } = require('./dpiInjector');

function findJpegEoiOffset(bytes) {
  for (let i = bytes.length - 2; i >= 2; i--) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) {
      return i;
    }
  }
  return -1;
}

function padJpegToTargetBytes(arrayBuffer, targetBytes) {
  const src = new Uint8Array(arrayBuffer);
  if (src.length >= targetBytes) return arrayBuffer;
  if (src.length < 4 || src[0] !== 0xff || src[1] !== 0xd8) {
    return arrayBuffer;
  }

  let diff = targetBytes - src.length;
  // 单个 JPEG COM 段最小开销为 4 字节 (FF FE 00 02)；若差值 < 4 则无需强凑或至少补 4 字节
  if (diff < 4) return arrayBuffer;

  const eoiOffset = findJpegEoiOffset(src);
  const insertPos = eoiOffset !== -1 ? eoiOffset : src.length;

  const segments = [];
  while (diff > 0) {
    // 若剩余差值切完本段后留下的尾巴不足 4 字节（如 1~3 字节），提前让本段少占一点留足 >=4 字节给下一段
    let segTotal = Math.min(diff, 65500);
    if (diff - segTotal > 0 && diff - segTotal < 4) {
      segTotal -= 4 - (diff - segTotal);
    }
    const segLenField = segTotal - 2; // 不含 FF FE 两个标记字节
    const seg = new Uint8Array(segTotal);
    seg[0] = 0xff;
    seg[1] = 0xfe;
    seg[2] = (segLenField >>> 8) & 0xff;
    seg[3] = segLenField & 0xff;
    // 填充可打印标准 ASCII 空白符 (0x20)，兼容所有严格图像解析器
    seg.fill(0x20, 4);
    segments.push(seg);
    diff -= segTotal;
  }

  const totalPad = segments.reduce((acc, s) => acc + s.length, 0);
  const out = new Uint8Array(src.length + totalPad);
  out.set(src.subarray(0, insertPos), 0);
  let cursor = insertPos;
  for (const seg of segments) {
    out.set(seg, cursor);
    cursor += seg.length;
  }
  out.set(src.subarray(insertPos), cursor);
  return out.buffer;
}

function computeSafeTargetBytes(minBytes, maxBytes) {
  const span = Math.max(0, maxBytes - minBytes);
  const margin = Math.max(512, Math.min(2560, Math.floor(span * 0.38)));
  return Math.min(maxBytes - 128, minBytes + margin);
}

/**
 * 纯函数核心压缩搜索器（与微信 API 解耦，支持 Node 单测与小程序双环境）
 * @param {Object} opts
 * @param {number} opts.minKB
 * @param {number} opts.maxKB
 * @param {number} [opts.dpi=300]
 * @param {string} [opts.format='jpg'] - 'jpg' | 'png'
 * @param {boolean} [opts.preferFullDetail=false] - 优先最高 JPEG 质量，并禁止额外缩放降细节
 * @param {(quality: number, smoothLevel: number) => Promise<ArrayBuffer>} opts.encodeFrame
 */
async function compressToKbRangeCore(opts) {
  const {
    minKB,
    maxKB,
    dpi = 300,
    format = 'jpg',
    preferFullDetail = false,
    encodeFrame,
  } = opts;

  if (typeof encodeFrame !== 'function') {
    throw new TypeError('compressToKbRangeCore requires an encodeFrame callback');
  }

  const minBytes = Math.max(1024, Math.round(Number(minKB || 10) * 1024));
  const maxBytes = Math.max(minBytes + 1024, Math.round(Number(maxKB || 100) * 1024));

  const encodeWithDpi = async (q, smoothLevel = 0) => {
    const raw = await encodeFrame(q, smoothLevel);
    return injectDpi(raw, dpi);
  };

  if (format === 'png') {
    const pngBuf = await encodeWithDpi(1.0, 0);
    const sizeKB = Number((pngBuf.byteLength / 1024).toFixed(1));
    return {
      buffer: pngBuf,
      sizeBytes: pngBuf.byteLength,
      sizeKB,
      qualityUsed: 1.0,
      smoothLevel: 0,
      paddedBytes: 0,
      withinRange: pngBuf.byteLength >= minBytes && pngBuf.byteLength <= maxBytes,
    };
  }

  // 寸照优先使用最高编码质量，并保留裁剪后的原有锐度。
  const highQuality = preferFullDetail ? 1 : 0.95;
  const maxSmoothLevel = preferFullDetail ? 0 : 2;
  for (let smoothLevel = 0; smoothLevel <= maxSmoothLevel; smoothLevel++) {
    const highProbe = await encodeWithDpi(highQuality, smoothLevel);
    if (highProbe.byteLength <= maxBytes) {
      if (highProbe.byteLength >= minBytes) {
        return {
          buffer: highProbe,
          sizeBytes: highProbe.byteLength,
          sizeKB: Number((highProbe.byteLength / 1024).toFixed(1)),
          qualityUsed: highQuality,
          smoothLevel,
          paddedBytes: 0,
          withinRange: true,
        };
      }

      // 普通图片可再提一档画质；已使用最高质量时直接补齐下限。
      const maxQuality = Math.max(highQuality, 0.99);
      const maxQualityBuf = maxQuality === highQuality ? highProbe : await encodeWithDpi(maxQuality, smoothLevel);
      if (maxQualityBuf.byteLength >= minBytes && maxQualityBuf.byteLength <= maxBytes) {
        return {
          buffer: maxQualityBuf,
          sizeBytes: maxQualityBuf.byteLength,
          sizeKB: Number((maxQualityBuf.byteLength / 1024).toFixed(1)),
          qualityUsed: maxQuality,
          smoothLevel,
          paddedBytes: 0,
          withinRange: true,
        };
      }

      const baseBuf = maxQualityBuf.byteLength <= maxBytes ? maxQualityBuf : highProbe;
      const aimBytes = computeSafeTargetBytes(minBytes, maxBytes);
      if (aimBytes - baseBuf.byteLength >= 4) {
        const padded = padJpegToTargetBytes(baseBuf, aimBytes);
        return {
          buffer: padded,
          sizeBytes: padded.byteLength,
          sizeKB: Number((padded.byteLength / 1024).toFixed(1)),
          qualityUsed: baseBuf === maxQualityBuf ? maxQuality : highQuality,
          smoothLevel,
          paddedBytes: padded.byteLength - baseBuf.byteLength,
          withinRange: padded.byteLength >= minBytes && padded.byteLength <= maxBytes,
        };
      }
    }

    // 第 2 阶段：在允许的文件体积内逼近最高可用画质。
    let low = 0.04;
    let high = preferFullDetail ? highQuality : 0.94;
    let bestInRange = null;
    let bestInRangeQ = 0;
    let bestUnderMax = null;
    let bestUnderMaxQ = 0;

    for (let iter = 0; iter < 7; iter++) {
      const mid = Number(((low + high) / 2).toFixed(3));
      const candidate = await encodeWithDpi(mid, smoothLevel);
      const len = candidate.byteLength;

      if (len > maxBytes) {
        high = mid;
      } else {
        if (!bestUnderMax || mid > bestUnderMaxQ) {
          bestUnderMax = candidate;
          bestUnderMaxQ = mid;
        }
        if (len >= minBytes) {
          if (!bestInRange || mid > bestInRangeQ) {
            bestInRange = candidate;
            bestInRangeQ = mid;
          }
          // 已命中区间且逼近上沿（>= 75% 区间位置）可提前收敛省耗时
          if (!preferFullDetail && (len >= minBytes + (maxBytes - minBytes) * 0.65 || high - low < 0.05)) {
            break;
          }
        }
        low = mid;
      }
    }

    if (bestInRange) {
      return {
        buffer: bestInRange,
        sizeBytes: bestInRange.byteLength,
        sizeKB: Number((bestInRange.byteLength / 1024).toFixed(1)),
        qualityUsed: bestInRangeQ,
        smoothLevel,
        paddedBytes: 0,
        withinRange: true,
      };
    }

    if (bestUnderMax) {
      const aimBytes = computeSafeTargetBytes(minBytes, maxBytes);
      const padded =
        aimBytes - bestUnderMax.byteLength >= 4
          ? padJpegToTargetBytes(bestUnderMax, aimBytes)
          : bestUnderMax;
      return {
        buffer: padded,
        sizeBytes: padded.byteLength,
        sizeKB: Number((padded.byteLength / 1024).toFixed(1)),
        qualityUsed: bestUnderMaxQ,
        smoothLevel,
        paddedBytes: padded.byteLength - bestUnderMax.byteLength,
        withinRange: padded.byteLength >= minBytes && padded.byteLength <= maxBytes,
      };
    }

    // 再测最低边界 q=0.04 是否能压进 maxBytes
    const floorProbe = await encodeWithDpi(0.04, smoothLevel);
    if (floorProbe.byteLength <= maxBytes) {
      const aimBytes = computeSafeTargetBytes(minBytes, maxBytes);
      const finalBuf =
        floorProbe.byteLength < minBytes && aimBytes - floorProbe.byteLength >= 4
          ? padJpegToTargetBytes(floorProbe, aimBytes)
          : floorProbe;
      return {
        buffer: finalBuf,
        sizeBytes: finalBuf.byteLength,
        sizeKB: Number((finalBuf.byteLength / 1024).toFixed(1)),
        qualityUsed: 0.04,
        smoothLevel,
        paddedBytes: finalBuf.byteLength - floorProbe.byteLength,
        withinRange: finalBuf.byteLength >= minBytes && finalBuf.byteLength <= maxBytes,
      };
    }
    // 否则进入下一级 smoothLevel 低通降高频熵重采样
  }

  // 极端兜底：返回当前模式允许的最小结果并如实标记 withinRange。
  const lastResort = await encodeWithDpi(0.04, maxSmoothLevel);
  return {
    buffer: lastResort,
    sizeBytes: lastResort.byteLength,
    sizeKB: Number((lastResort.byteLength / 1024).toFixed(1)),
    qualityUsed: 0.04,
    smoothLevel: maxSmoothLevel,
    paddedBytes: 0,
    withinRange: lastResort.byteLength >= minBytes && lastResort.byteLength <= maxBytes,
  };
}

module.exports = {
  padJpegToTargetBytes,
  compressToKbRangeCore,
};
