/**
 * 微信小程序 Canvas 2D 图像加载与二进制编码桥接器
 * 优先走内存级 canvas.toDataURL -> ArrayBuffer（二分法 7 轮零磁盘 IO 极速完成），
 * 若部分机型 WebView 的 toDataURL 不支持 JPEG 质量调节，自动无缝回退至 wx.canvasToTempFilePath + readFileSync
 */

function base64ToBuffer(b64) {
  if (typeof wx !== 'undefined' && typeof wx.base64ToArrayBuffer === 'function') {
    return wx.base64ToArrayBuffer(b64);
  }
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  }
  throw new Error('NO_BASE64_DECODER');
}

function loadCanvasImage(canvas, src) {
  return new Promise((resolve, reject) => {
    if (!canvas || typeof canvas.createImage !== 'function') {
      reject(new Error('当前画布不支持 Canvas 2D createImage'));
      return;
    }
    const img = canvas.createImage();
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(new Error(`图片加载失败: ${(err && err.errMsg) || src}`));
    img.src = src;
  });
}

function canvasToTempPath(canvas, fileType = 'jpg', quality = 0.92) {
  return new Promise((resolve, reject) => {
    wx.canvasToTempFilePath({
      canvas,
      fileType: fileType === 'png' ? 'png' : 'jpg',
      quality,
      success: (res) => resolve(res.tempFilePath),
      fail: (err) => reject(new Error((err && err.errMsg) || '画布导出临时文件失败')),
    });
  });
}

async function encodeCanvasToArrayBuffer(canvas, format = 'jpg', quality = 0.92) {
  const isPng = format === 'png';
  const mime = isPng ? 'image/png' : 'image/jpeg';
  const clampedQ = Math.max(0.01, Math.min(1, Number(quality)));

  if (canvas && typeof canvas.toDataURL === 'function') {
    try {
      const dataUrl = canvas.toDataURL(mime, clampedQ);
      const expectedPrefix = isPng ? 'data:image/png;base64,' : 'data:image/jpeg;base64,';
      if (typeof dataUrl === 'string' && dataUrl.startsWith(expectedPrefix)) {
        const b64 = dataUrl.slice(expectedPrefix.length);
        const ab = base64ToBuffer(b64);
        if (ab && ab.byteLength > 64) {
          return ab;
        }
      }
    } catch (_) {
      // 回退至微信原生 canvasToTempFilePath
    }
  }

  const tempPath = await canvasToTempPath(canvas, isPng ? 'png' : 'jpg', clampedQ);
  const fs = wx.getFileSystemManager();
  const data = fs.readFileSync(tempPath);
  if (data instanceof ArrayBuffer) return data;
  if (data && data.buffer) {
    return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  }
  throw new Error('读取画布编码字节流失败');
}

module.exports = {
  base64ToBuffer,
  loadCanvasImage,
  canvasToTempPath,
  encodeCanvasToArrayBuffer,
};
