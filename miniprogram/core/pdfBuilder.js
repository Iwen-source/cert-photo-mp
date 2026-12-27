/**
 * 零依赖纯 JS 多张 JPEG 无损嵌入 PDF 1.4 二进制构建引擎 (< 4KB)
 * 严格遵循 ISO 32000-1 标准：
 * - 自动解析 JPEG SOF0/SOF2 帧头获取真实像素宽高与色彩通道数 (DeviceRGB / DeviceGray)
 * - 采用 /Filter /DCTDecode 直接挂载原始 JPEG 压缩流，不二次重编码、零内存膨胀
 * - 严格生成 20 字节对齐 xref 交叉引用表，兼容微信 openDocument、Adobe、Chrome 与政务报名后台
 */

function asciiBytes(str) {
  const arr = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    arr[i] = str.charCodeAt(i) & 0xff;
  }
  return arr;
}

function parseJpegSofInfo(jpegBytes) {
  if (!jpegBytes || jpegBytes.length < 12 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    throw new Error('INVALID_JPEG_STREAM: PDF 引擎需要合法的 JPEG 字节流');
  }
  let offset = 2;
  while (offset + 8 < jpegBytes.length) {
    if (jpegBytes[offset] !== 0xff) break;
    while (offset < jpegBytes.length && jpegBytes[offset] === 0xff) offset++;
    if (offset >= jpegBytes.length) break;
    const marker = jpegBytes[offset++];

    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;

    const segLen = (jpegBytes[offset] << 8) | jpegBytes[offset + 1];
    if (segLen < 2 || offset + segLen > jpegBytes.length) break;

    // SOF0 (Baseline) / SOF1 / SOF2 (Progressive)
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const height = (jpegBytes[offset + 3] << 8) | jpegBytes[offset + 4];
      const width = (jpegBytes[offset + 5] << 8) | jpegBytes[offset + 6];
      const components = jpegBytes[offset + 7] || 3;
      return { width, height, components };
    }
    offset += segLen;
  }
  return null;
}

function computeA4Placement(imgW, imgH, marginPt = 28) {
  const pageW = 595.28;
  const pageH = 841.89;
  const availW = pageW - marginPt * 2;
  const availH = pageH - marginPt * 2;
  const scale = Math.min(availW / imgW, availH / imgH);
  const drawW = imgW * scale;
  const drawH = imgH * scale;
  const drawX = (pageW - drawW) * 0.5;
  const drawY = (pageH - drawH) * 0.5;
  return { pageW, pageH, drawX, drawY, drawW, drawH };
}

/**
 * @param {Array<{ jpegBuffer: ArrayBuffer, width?: number, height?: number }>} pages
 * @param {{ marginPt?: number }} [options]
 * @returns {ArrayBuffer} 标准 %PDF-1.4 文件字节流
 */
function buildPdfFromJpegs(pages, options = {}) {
  if (!Array.isArray(pages) || pages.length === 0) {
    throw new Error('至少需要 1 张图片以生成 PDF 文档');
  }

  const marginPt = options.marginPt !== undefined ? Number(options.marginPt) : 24;
  const chunks = [];
  let cursor = 0;

  const pushBytes = (u8) => {
    chunks.push(u8);
    cursor += u8.length;
  };
  const pushStr = (s) => pushBytes(asciiBytes(s));

  // PDF 1.4 文件头 + 4 字节高位二进制标识
  pushStr('%PDF-1.4\n');
  pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  // Object ID 规划: 1 = Catalog, 2 = Pages, 每页占 3 个对象 (Image, Content, Page)
  const totalObjs = 2 + pages.length * 3;
  const offsets = new Array(totalObjs + 1).fill(0);
  const pageObjRefs = pages.map((_, idx) => `${3 + idx * 3 + 2} 0 R`).join(' ');

  // 1 0 obj: Catalog
  offsets[1] = cursor;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // 2 0 obj: Pages
  offsets[2] = cursor;
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [ ${pageObjRefs} ] /Count ${pages.length} >>\nendobj\n`);

  for (let i = 0; i < pages.length; i++) {
    const item = pages[i];
    const jpegBytes =
      item.jpegBuffer instanceof Uint8Array
        ? item.jpegBuffer
        : new Uint8Array(item.jpegBuffer);

    const sof = parseJpegSofInfo(jpegBytes);
    const imgW = (sof && sof.width) || Number(item.width) || 595;
    const imgH = (sof && sof.height) || Number(item.height) || 842;
    const colorSpace = sof && sof.components === 1 ? '/DeviceGray' : '/DeviceRGB';

    const imgObjId = 3 + i * 3;
    const contentObjId = imgObjId + 1;
    const pageObjId = imgObjId + 2;

    // Image XObject
    offsets[imgObjId] = cursor;
    pushStr(
      `${imgObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace ${colorSpace} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
    );
    pushBytes(jpegBytes);
    pushStr('\nendstream\nendobj\n');

    // Page Content Stream
    const box = computeA4Placement(imgW, imgH, marginPt);
    const cmd = `q ${box.drawW.toFixed(2)} 0 0 ${box.drawH.toFixed(2)} ${box.drawX.toFixed(2)} ${box.drawY.toFixed(2)} cm /Im0 Do Q`;
    offsets[contentObjId] = cursor;
    pushStr(`${contentObjId} 0 obj\n<< /Length ${cmd.length} >>\nstream\n${cmd}\nendstream\nendobj\n`);

    // Page Object
    offsets[pageObjId] = cursor;
    pushStr(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${box.pageW.toFixed(2)} ${box.pageH.toFixed(2)}] /Resources << /XObject << /Im0 ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );
  }

  // 标准 20 字节固定行宽 xref 表
  const xrefOffset = cursor;
  pushStr(`xref\n0 ${totalObjs + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let id = 1; id <= totalObjs; id++) {
    const offStr = String(offsets[id]).padStart(10, '0');
    pushStr(`${offStr} 00000 n \n`);
  }

  pushStr(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(cursor);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out.buffer;
}

module.exports = {
  parseJpegSofInfo,
  computeA4Placement,
  buildPdfFromJpegs,
};
