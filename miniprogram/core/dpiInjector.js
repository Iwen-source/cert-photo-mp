/**
 * 无损 DPI 分辨率文件头读写引擎（纯 ArrayBuffer / Uint8Array 零依赖实现）
 * 参考 shutterstock/changeDPI (MIT) 移植并增强：
 * 1. JPEG: 原地改写现有 JFIF APP0 段；若 iOS/Canvas 导出的 JPEG 缺失 JFIF 段（如直出 Exif APP1），自动在 SOI 后无损插入标准 18 字节 JFIF APP0 头
 * 2. PNG: 原地改写或插入标准 pHYs 物理像素密度块并重算 IEEE 802.3 CRC32
 * 3. readImageDpi: 从二进制流反向解析真实写入的水平/垂直 DPI，供预览体检单与自动化单测做字节级核验
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes, start, end) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function isJpeg(bytes) {
  return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8;
}

function isPng(bytes) {
  return (
    bytes.length >= 33 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  );
}

function matchAscii(bytes, offset, str) {
  if (offset + str.length > bytes.length) return false;
  for (let i = 0; i < str.length; i++) {
    if (bytes[offset + i] !== str.charCodeAt(i)) return false;
  }
  return true;
}

function findJfifSegment(bytes) {
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) break;
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) break;
    const marker = bytes[offset];
    offset++;

    // SOS (Start of Scan) 或 EOI：后续为熵编码像素区，停止扫描
    if (marker === 0xda || marker === 0xd9) break;
    // 无长度字节的独立标记
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;

    if (offset + 2 > bytes.length) break;
    const segLen = (bytes[offset] << 8) | bytes[offset + 1];
    if (segLen < 2 || offset + segLen > bytes.length) break;

    if (
      marker === 0xe0 &&
      segLen >= 16 &&
      matchAscii(bytes, offset + 2, 'JFIF') &&
      bytes[offset + 6] === 0x00
    ) {
      // offset 指向 length 高字节:
      // +2..+6: "JFIF\0", +7..+8: version, +9: units, +10..+11: Xdensity, +12..+13: Ydensity
      return offset;
    }
    offset += segLen;
  }
  return -1;
}

function injectJpegDpi(srcBytes, dpi) {
  const safeDpi = Math.max(1, Math.min(65535, Math.round(dpi)));
  const jfifLenOffset = findJfifSegment(srcBytes);

  if (jfifLenOffset !== -1) {
    const out = new Uint8Array(srcBytes.length);
    out.set(srcBytes);
    out[jfifLenOffset + 9] = 1; // 1 = dots per inch
    out[jfifLenOffset + 10] = (safeDpi >>> 8) & 0xff;
    out[jfifLenOffset + 11] = safeDpi & 0xff;
    out[jfifLenOffset + 12] = (safeDpi >>> 8) & 0xff;
    out[jfifLenOffset + 13] = safeDpi & 0xff;
    return out.buffer;
  }

  // 缺失 JFIF APP0 段时，在 SOI (FF D8) 后插入标准 18 字节 APP0 JFIF 头
  const app0 = new Uint8Array([
    0xff, 0xe0,
    0x00, 0x10, // length = 16
    0x4a, 0x46, 0x49, 0x46, 0x00, // "JFIF\0"
    0x01, 0x01, // version 1.1
    0x01, // units = 1 (DPI)
    (safeDpi >>> 8) & 0xff, safeDpi & 0xff,
    (safeDpi >>> 8) & 0xff, safeDpi & 0xff,
    0x00, 0x00, // no thumbnail
  ]);
  const out = new Uint8Array(srcBytes.length + app0.length);
  out.set(srcBytes.subarray(0, 2), 0);
  out.set(app0, 2);
  out.set(srcBytes.subarray(2), 2 + app0.length);
  return out.buffer;
}

function writeUint32BE(buf, offset, val) {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

function readUint32BE(buf, offset) {
  return (
    ((buf[offset] << 24) >>> 0) +
    ((buf[offset + 1] << 16) | (buf[offset + 2] << 8) | buf[offset + 3])
  );
}

function buildPhysChunk(dpi) {
  const ppm = Math.round(dpi / 0.0254); // 300 DPI => 11811 pixels/meter
  const chunk = new Uint8Array(21);
  writeUint32BE(chunk, 0, 9); // data length = 9
  chunk[4] = 0x70; // 'p'
  chunk[5] = 0x48; // 'H'
  chunk[6] = 0x59; // 'Y'
  chunk[7] = 0x73; // 's'
  writeUint32BE(chunk, 8, ppm);
  writeUint32BE(chunk, 12, ppm);
  chunk[16] = 1; // unit = meter
  const crc = crc32(chunk, 4, 17);
  writeUint32BE(chunk, 17, crc);
  return chunk;
}

function injectPngDpi(srcBytes, dpi) {
  const phys = buildPhysChunk(dpi);
  // 扫描全部块：剔除所有旧 pHYs（包括误放在 IDAT 之后的），只在 IHDR 后留一块。
  const parts = [srcBytes.subarray(0, 8)];
  let offset = 8;
  let inserted = false;
  while (offset + 12 <= srcBytes.length) {
    const dataLen = readUint32BE(srcBytes, offset);
    const chunkTotal = 12 + dataLen;
    if (offset + chunkTotal > srcBytes.length) break;
    const type = String.fromCharCode(srcBytes[offset + 4], srcBytes[offset + 5], srcBytes[offset + 6], srcBytes[offset + 7]);
    if (type !== 'pHYs') parts.push(srcBytes.subarray(offset, offset + chunkTotal));
    if (type === 'IHDR' && !inserted) { parts.push(phys); inserted = true; }
    offset += chunkTotal;
  }
  if (offset < srcBytes.length) parts.push(srcBytes.subarray(offset));
  if (!inserted) parts.splice(1, 0, phys);
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const part of parts) { out.set(part, cursor); cursor += part.length; }
  return out.buffer;
}

function injectDpi(arrayBuffer, dpi = 300) {
  if (!(arrayBuffer instanceof ArrayBuffer)) {
    throw new TypeError('injectDpi expects an ArrayBuffer');
  }
  if (!Number.isFinite(Number(dpi)) || Number(dpi) < 1 || Number(dpi) > 65535) {
    throw new RangeError(`DPI 无效: ${dpi}`);
  }
  const bytes = new Uint8Array(arrayBuffer);
  if (isJpeg(bytes)) {
    return injectJpegDpi(bytes, dpi);
  }
  if (isPng(bytes)) {
    return injectPngDpi(bytes, dpi);
  }
  throw new Error('UNSUPPORTED_IMAGE_HEADER: 仅支持标准 JPEG 或 PNG 二进制流');
}

function readImageDpi(arrayBuffer) {
  if (!(arrayBuffer instanceof ArrayBuffer)) return null;
  const bytes = new Uint8Array(arrayBuffer);

  if (isJpeg(bytes)) {
    const jfifOffset = findJfifSegment(bytes);
    if (jfifOffset === -1) return { format: 'jpg', dpiX: 72, dpiY: 72, hasHeader: false };
    const units = bytes[jfifOffset + 9];
    const rawX = (bytes[jfifOffset + 10] << 8) | bytes[jfifOffset + 11];
    const rawY = (bytes[jfifOffset + 12] << 8) | bytes[jfifOffset + 13];
    if (units === 1) {
      return { format: 'jpg', dpiX: rawX, dpiY: rawY, hasHeader: true };
    }
    if (units === 2) {
      return {
        format: 'jpg',
        dpiX: Math.round(rawX * 2.54),
        dpiY: Math.round(rawY * 2.54),
        hasHeader: true,
      };
    }
    return { format: 'jpg', dpiX: rawX || 72, dpiY: rawY || 72, hasHeader: false };
  }

  if (isPng(bytes)) {
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const dataLen = readUint32BE(bytes, offset);
      const type = String.fromCharCode(
        bytes[offset + 4],
        bytes[offset + 5],
        bytes[offset + 6],
        bytes[offset + 7]
      );
      if (type === 'pHYs' && dataLen === 9 && bytes[offset + 16] === 1) {
        const ppmX = readUint32BE(bytes, offset + 8);
        const ppmY = readUint32BE(bytes, offset + 12);
        return {
          format: 'png',
          dpiX: Math.round(ppmX * 0.0254),
          dpiY: Math.round(ppmY * 0.0254),
          hasHeader: true,
        };
      }
      if (offset + 12 + dataLen > bytes.length) break;
      offset += 12 + dataLen;
    }
    return { format: 'png', dpiX: 72, dpiY: 72, hasHeader: false };
  }

  return null;
}

module.exports = {
  crc32,
  injectDpi,
  readImageDpi,
};
