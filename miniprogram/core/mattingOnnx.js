/**
 * L2 生活照端侧 AI 人像分割引擎（基于微信原生 wx.createInferenceSession + ONNX 懒加载缓存）
 * 说明：
 * - 当云端 app_config 配置了 onnxModelFileId（如上传 selfie_segmentation.onnx ~450KB 至云存储）且运行在真机时自动激活
 * - 未配置模型文件或处于 PC 模拟器时，返回 { ready: false } 由总管线无缝使用 L1 边缘漫水引擎处理
 */

const MODEL_INPUT_SIZE = 256;
let _activeSession = null;
let _sessionPromise = null;
let _cachedModelPath = '';

function modelCacheName(cloudFileId) {
  // 缓存文件名绑定模型标识哈希：云端换模型后不会永久误用旧缓存。
  let h = 0x811c9dc5;
  const s = String(cloudFileId);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `selfie_seg_${h.toString(16)}.onnx`;
}

function isSupported() {
  return typeof wx !== 'undefined' && typeof wx.createInferenceSession === 'function';
}

async function ensureModelCached(cloudFileId) {
  if (!cloudFileId) {
    return { ready: false, reason: 'MODEL_FILE_ID_EMPTY' };
  }
  if (!isSupported()) {
    return { ready: false, reason: 'INFERENCE_API_UNSUPPORTED' };
  }

  const fs = wx.getFileSystemManager();
  const localPath = `${wx.env.USER_DATA_PATH}/${modelCacheName(cloudFileId)}`;
  try {
    fs.accessSync(localPath);
    _cachedModelPath = localPath;
    return { ready: true, modelPath: localPath };
  } catch (_) {
    // 本地尚未缓存，从云存储或 HTTPS 按需拉取
  }

  try {
    let tempFilePath = '';
    if (cloudFileId.startsWith('cloud://') && wx.cloud) {
      const res = await wx.cloud.downloadFile({ fileID: cloudFileId });
      tempFilePath = res.tempFilePath;
    } else if (/^https:\/\//.test(cloudFileId)) {
      const res = await new Promise((resolve, reject) => {
        wx.downloadFile({ url: cloudFileId, success: resolve, fail: reject });
      });
      tempFilePath = res.tempFilePath;
    }
    if (!tempFilePath) {
      return { ready: false, reason: 'DOWNLOAD_EMPTY' };
    }
    fs.saveFileSync(tempFilePath, localPath);
    _cachedModelPath = localPath;
    return { ready: true, modelPath: localPath };
  } catch (err) {
    return { ready: false, reason: (err && err.errMsg) || 'MODEL_DOWNLOAD_FAILED' };
  }
}

async function getOrCreateSession(modelPath) {
  if (_activeSession) return _activeSession;
  if (_sessionPromise) return _sessionPromise;
  _sessionPromise = new Promise((resolve, reject) => {
    const session = wx.createInferenceSession({
      model: modelPath,
      precisionLevel: 1,
      allowNPU: true,
      allowQuantize: false,
    });
    session.onLoad(() => {
      _activeSession = session;
      resolve(session);
    });
    session.onError((err) => {
      _sessionPromise = null;
      reject(new Error((err && err.errMsg) || 'ONNX_SESSION_INIT_ERROR'));
    });
  });
  return _sessionPromise;
}

function resizeRgbToFloatTensor(imageData, dstSize) {
  const { data, width, height } = imageData;
  const tensor = new Float32Array(1 * dstSize * dstSize * 3);
  let ptr = 0;
  for (let y = 0; y < dstSize; y++) {
    const sy = Math.min(height - 1, Math.floor((y * height) / dstSize));
    for (let x = 0; x < dstSize; x++) {
      const sx = Math.min(width - 1, Math.floor((x * width) / dstSize));
      const off = (sy * width + sx) * 4;
      tensor[ptr++] = data[off] / 255;
      tensor[ptr++] = data[off + 1] / 255;
      tensor[ptr++] = data[off + 2] / 255;
    }
  }
  return tensor;
}

async function replaceBackgroundWithOnnx(imageData, targetRgb, cloudFileId) {
  const prep = await ensureModelCached(cloudFileId);
  if (!prep.ready) {
    return { applied: false, reason: prep.reason };
  }

  let outputs;
  try {
    const session = await getOrCreateSession(_cachedModelPath);
    const inputTensor = resizeRgbToFloatTensor(imageData, MODEL_INPUT_SIZE);
    outputs = await session.run({
      input: {
        shape: [1, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE, 3],
        data: inputTensor.buffer,
        type: 'float32',
      },
    });
  } catch (err) {
    // 推理失败降级 L1 漫水，绝不中断整条管线。
    return { applied: false, reason: (err && err.message) || 'ONNX_RUN_FAILED' };
  }

  const firstKey = Object.keys(outputs || {})[0];
  if (!firstKey || !outputs[firstKey] || !outputs[firstKey].data) {
    return { applied: false, reason: 'EMPTY_INFERENCE_OUTPUT' };
  }

  const maskArr = new Float32Array(outputs[firstKey].data);
  if (maskArr.length !== MODEL_INPUT_SIZE * MODEL_INPUT_SIZE) {
    return { applied: false, reason: `MASK_SIZE_MISMATCH:${maskArr.length}` };
  }
  const { data, width, height } = imageData;
  const [tgR, tgG, tgB] = targetRgb;

  // 双线性插值还原至原图分辨率并融合目标纯色背景
  for (let y = 0; y < height; y++) {
    const gy = (y / Math.max(1, height - 1)) * (MODEL_INPUT_SIZE - 1);
    const y0 = Math.floor(gy);
    const y1 = Math.min(MODEL_INPUT_SIZE - 1, y0 + 1);
    const wy = gy - y0;

    for (let x = 0; x < width; x++) {
      const gx = (x / Math.max(1, width - 1)) * (MODEL_INPUT_SIZE - 1);
      const x0 = Math.floor(gx);
      const x1 = Math.min(MODEL_INPUT_SIZE - 1, x0 + 1);
      const wxWeight = gx - x0;

      const m00 = maskArr[y0 * MODEL_INPUT_SIZE + x0];
      const m10 = maskArr[y0 * MODEL_INPUT_SIZE + x1];
      const m01 = maskArr[y1 * MODEL_INPUT_SIZE + x0];
      const m11 = maskArr[y1 * MODEL_INPUT_SIZE + x1];
      const top = m00 * (1 - wxWeight) + m10 * wxWeight;
      const bot = m01 * (1 - wxWeight) + m11 * wxWeight;
      const fgAlpha = Math.max(0, Math.min(1, top * (1 - wy) + bot * wy));

      const off = (y * width + x) * 4;
      data[off] = Math.round(data[off] * fgAlpha + tgR * (1 - fgAlpha));
      data[off + 1] = Math.round(data[off + 1] * fgAlpha + tgG * (1 - fgAlpha));
      data[off + 2] = Math.round(data[off + 2] * fgAlpha + tgB * (1 - fgAlpha));
      data[off + 3] = 255;
    }
  }

  return { applied: true };
}

function destroySession() {
  if (_activeSession && typeof _activeSession.destroy === 'function') {
    _activeSession.destroy();
  }
  _activeSession = null;
  _sessionPromise = null;
}

module.exports = {
  isSupported,
  ensureModelCached,
  replaceBackgroundWithOnnx,
  destroySession,
};
