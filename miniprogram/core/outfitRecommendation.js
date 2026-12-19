const { loadCanvasImage } = require('./canvasHelper');

const MODEL_PATH = '/assets/portrait/style-recommendation.onnx';
const FACE_SIZE = 32;
const RGB_MEAN = [122.781998, 117.000999, 104.297997];
let modelSession;

function detectSingleFace(pixels) {
  return new Promise((resolve, reject) => {
    const gl = wx.createOffscreenCanvas({ type: 'webgl', width: 1, height: 1 }).getContext('webgl');
    const session = wx.createVKSession({ version: 'v1', track: { face: { mode: 2 } }, gl });
    let finished = false;
    const finish = (error, face) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      try { session.destroy(); } catch (_) {}
      if (error) reject(error);
      else resolve(face);
    };
    const timeout = setTimeout(() => finish(null, null), 1600);
    try {
      session.on('updateAnchors', (anchors) => {
        finish(null, anchors && anchors.length === 1 ? anchors[0] : null);
      });
      session.start((error) => {
        if (finished) return;
        if (error) return finish(error);
        try {
          session.detectFace({
            frameBuffer: pixels.data.buffer,
            width: pixels.width,
            height: pixels.height,
            scoreThreshold: 0.75,
            sourceType: 1,
            modelMode: 1,
          });
        } catch (err) {
          finish(err);
        }
      });
    } catch (err) {
      finish(err);
    }
  });
}

function getModel() {
  if (!modelSession) {
    modelSession = new Promise((resolve, reject) => {
      const session = wx.createInferenceSession({ model: MODEL_PATH, precisionLevel: 1, allowNPU: false, allowQuantize: false });
      const timeout = setTimeout(() => reject(new Error('款式模型加载超时')), 1600);
      session.onLoad(() => { clearTimeout(timeout); resolve(session); });
      session.onError((error) => { clearTimeout(timeout); reject(error); });
    }).catch((error) => {
      modelSession = null;
      throw error;
    });
  }
  return modelSession;
}

async function inferOutfitGroup(sourceImagePath) {
  const canvas = wx.createOffscreenCanvas({ type: '2d', width: 1, height: 1 });
  const image = await loadCanvasImage(canvas, sourceImagePath);
  const ratio = Math.min(1, 480 / Math.max(image.width, image.height));
  canvas.width = Math.max(1, Math.round(image.width * ratio));
  canvas.height = Math.max(1, Math.round(image.height * ratio));
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const face = await detectSingleFace(ctx.getImageData(0, 0, canvas.width, canvas.height));
  if (!face || !face.origin || !face.size) return '';
  const width = face.size.width * image.width;
  const height = face.size.height * image.height;
  const centerX = face.origin.x * image.width + width / 2;
  const centerY = face.origin.y * image.height + height / 2;
  const size = Math.max(width, height) * 1.24;
  const left = centerX - size / 2;
  const top = centerY - size / 2;
  if (!Number.isFinite(left + top + size) || Math.min(width, height) < FACE_SIZE
    || left < 0 || top < 0 || left + size > image.width || top + size > image.height) return '';
  canvas.width = FACE_SIZE;
  canvas.height = FACE_SIZE;
  ctx.drawImage(image, left, top, size, size, 0, 0, FACE_SIZE, FACE_SIZE);
  const pixels = ctx.getImageData(0, 0, FACE_SIZE, FACE_SIZE).data;
  const area = FACE_SIZE * FACE_SIZE;
  const input = new Float32Array(3 * area);
  for (let channel = 0; channel < 3; channel++) {
    for (let i = 0; i < area; i++) input[channel * area + i] = (pixels[i * 4 + channel] - RGB_MEAN[channel]) / 256;
  }
  const session = await getModel();
  const output = await session.run({ images: { shape: [1, 3, FACE_SIZE, FACE_SIZE], data: input.buffer, type: 'float32' } });
  const values = new Float32Array(output.probabilities.data);
  if (values[0] >= 0.96) return 'women';
  if (values[1] >= 0.96) return 'men';
  return '';
}

async function recommendOutfitGroup(sourceImagePath) {
  if (typeof wx === 'undefined' || typeof wx.createVKSession !== 'function'
    || typeof wx.createInferenceSession !== 'function' || typeof wx.createOffscreenCanvas !== 'function') return '';
  let timeout;
  const deadline = new Promise((resolve) => { timeout = setTimeout(() => resolve(''), 3500); });
  try {
    return await Promise.race([inferOutfitGroup(sourceImagePath), deadline]);
  } catch (_) {
    // 无可用推荐时交给用户选择款式。
    return '';
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { recommendOutfitGroup };
