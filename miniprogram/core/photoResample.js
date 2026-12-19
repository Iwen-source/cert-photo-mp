function sinc(x) {
  return x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
}

function sampleWeights(input, output) {
  const scale = input / output;
  const support = Math.max(1, scale);
  return Array.from({ length: output }, (_, i) => {
    const center = (i + 0.5) * scale - 0.5;
    const start = Math.max(0, Math.ceil(center - 2 * support));
    const end = Math.min(input - 1, Math.floor(center + 2 * support));
    const weights = new Float32Array(end - start + 1);
    let sum = 0;
    for (let j = 0; j < weights.length; j++) {
      const distance = (start + j - center) / support;
      weights[j] = sinc(distance) * sinc(distance * 0.5);
      sum += weights[j];
    }
    for (let j = 0; j < weights.length; j++) weights[j] /= sum;
    return { start, weights };
  });
}

function resampleAxis(source, target, lines, fromPixel, toPixel, fromLine, toLine, table, opaque) {
  for (let line = 0; line < lines; line++) {
    for (let x = 0; x < table.length; x++) {
      const { start, weights } = table[x];
      const base = line * fromLine + start * fromPixel;
      const out = line * toLine + x * toPixel;
      for (let channel = 0; channel < 3; channel++) {
        let value = 0;
        let low = 255;
        let high = 0;
        for (let j = 0; j < weights.length; j++) {
          const sample = source[base + j * fromPixel + channel];
          value += sample * weights[j];
          if (weights[j] > 0) {
            low = Math.min(low, sample);
            high = Math.max(high, sample);
          }
        }
        // 限制在中心采样范围内，防止高反差边缘产生新的亮边或暗边。
        target[out + channel] = Math.max(low, Math.min(high, value));
      }
      if (opaque) target[out + 3] = 255;
    }
  }
}

function downsamplePortrait(source, target) {
  // 可分离 Lanczos2，在缩图时保留原图纹理，并过滤超出成品分辨率的高频。
  const rowSize = target.width * 3;
  const intermediate = new Float32Array(rowSize * source.height);
  resampleAxis(source.data, intermediate, source.height, 4, 3, source.width * 4, rowSize,
    sampleWeights(source.width, target.width), false);
  resampleAxis(intermediate, target.data, target.width, rowSize, target.width * 4, 3, 4,
    sampleWeights(source.height, target.height), true);
}

module.exports = { downsamplePortrait };
