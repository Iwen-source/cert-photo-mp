/**
 * 全功能二进制级单测 & 端到端业务全链路验收测试套件
 * 覆盖：
 * 1. dpiInjector: JFIF 原地改写 / Exif 缺失自动补头 / PNG pHYs 插入与 CRC32 独立重算校验
 * 2. kbCompressor: 二分质量收敛 / 纯白小图破下限 COM(0xFFFE) 无损垫字节 / 超上限低通降熵升级
 * 3. mattingFloodFill: 蓝底换白底 100% 净空 / 人像内部同色领带防击穿保护 / 发丝边缘消蓝溢与羽化
 * 4. requirementParser: 多格式报名公告自然语言正则提取
 * 5. layoutEngine: 六寸冲印 4 套晶格不越界零重叠 / 证件 A4 150DPI 1:1 物理原大几何校验
 * 6. pdfBuilder: 多页 JPEG 直出 %PDF-1.4 二进制头尾、SOF0 宽高解析与 20 字节 xref 绝对偏移对齐校验
 * 7. E2E 全业务闭环: 粘贴报名要求 -> runPhotoPipeline 双缓冲生成 -> 烤死水印像素差异验证 -> 激励视频中途关闭拒止 -> 完播解锁落盘 -> 落盘文件字节与 300DPI 反向核验
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const MP = path.join(ROOT, 'miniprogram');

const { injectDpi, readImageDpi } = require(path.join(MP, 'core/dpiInjector'));
const { compressToKbRangeCore, padJpegToTargetBytes } = require(path.join(MP, 'core/kbCompressor'));
const { replaceSolidBackground } = require(path.join(MP, 'core/mattingFloodFill'));
const { parseRequirementText } = require(path.join(MP, 'core/requirementParser'));
const watermarkGuard = require(path.join(MP, 'core/watermarkGuard'));
const { getPhotoProgress, runPhotoPipeline } = require(path.join(MP, 'core/imagePipeline'));
const { downsamplePortrait } = require(path.join(MP, 'core/photoResample'));
const { detectCollarFit, fitFormalWear } = require(path.join(MP, 'core/formalWear'));
const { STYLES, getFormalStyle } = require(path.join(MP, 'config/formalStyles'));
const { computeSixInchLayout, computeA4IdCardLayout, PRINT_TEMPLATES } = require(path.join(
  MP,
  'subpackages/print-layout/layoutEngine'
));
const { buildPdfFromJpegs, parseJpegSofInfo } = require(path.join(
  MP,
  'core/pdfBuilder'
));

// 辅助：构造带真实 SOF0 (width x height) 与可变熵负载的合法二进制 JPEG
function buildSyntheticJpeg({ width = 295, height = 413, payloadBytes = 18000, withJfif = true, exifFirst = false }) {
  const parts = [Buffer.from([0xff, 0xd8])];
  if (exifFirst) {
    // 模拟 iOS 相机直出 Exif APP1 在前、无 JFIF 头
    parts.push(Buffer.from([0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00]));
  }
  if (withJfif) {
    parts.push(
      Buffer.from([
        0xff, 0xe0, 0x00, 0x10,
        0x4a, 0x46, 0x49, 0x46, 0x00,
        0x01, 0x01, 0x01,
        0x00, 0x48, 0x00, 0x48, // 默认 72 DPI
        0x00, 0x00,
      ])
    );
  }
  // SOF0 Baseline DCT (0xFFC0)
  const sof0 = Buffer.from([
    0xff, 0xc0, 0x00, 0x11,
    0x08,
    (height >>> 8) & 0xff, height & 0xff,
    (width >>> 8) & 0xff, width & 0xff,
    0x03,
    0x01, 0x22, 0x00,
    0x02, 0x11, 0x01,
    0x03, 0x11, 0x01,
  ]);
  parts.push(sof0);
  // SOS + 模拟熵编码段 + EOI
  parts.push(Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]));
  const entropy = Buffer.alloc(Math.max(32, payloadBytes), 0x5a);
  parts.push(entropy);
  parts.push(Buffer.from([0xff, 0xd9]));
  const total = Buffer.concat(parts);
  return total.buffer.slice(total.byteOffset, total.byteOffset + total.byteLength);
}

// 辅助：构造真实合法 PNG
function buildSyntheticPng(width = 60, height = 80) {
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const mkChunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(height * (1 + width * 4), 200);
  for (let y = 0; y < height; y++) raw[y * (1 + width * 4)] = 0;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    mkChunk('IHDR', ihdr),
    mkChunk('IDAT', zlib.deflateSync(raw)),
    mkChunk('IEND', Buffer.alloc(0)),
  ]);
  return {
    buffer: png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength),
    crc32,
  };
}

async function runAllTests() {
  const report = [];

  // =========================================================================
  // Suite 1: 300/600 DPI 文件头二进制读写与 CRC 校验
  // =========================================================================
  {
    const jpg72 = buildSyntheticJpeg({ withJfif: true, payloadBytes: 4000 });
    assert.strictEqual(readImageDpi(jpg72).dpiX, 72);
    const jpg300 = injectDpi(jpg72, 300);
    assert.strictEqual(jpg300.byteLength, jpg72.byteLength, '原地改写不应膨胀字节');
    assert.deepStrictEqual(readImageDpi(jpg300), { format: 'jpg', dpiX: 300, dpiY: 300, hasHeader: true });

    // iOS 无 JFIF Exif 图自动补头测试
    const iosExifJpg = buildSyntheticJpeg({ withJfif: false, exifFirst: true, payloadBytes: 4000 });
    assert.strictEqual(readImageDpi(iosExifJpg).hasHeader, false);
    const ios600 = injectDpi(iosExifJpg, 600);
    assert.strictEqual(ios600.byteLength, iosExifJpg.byteLength + 18);
    assert.deepStrictEqual(readImageDpi(ios600), { format: 'jpg', dpiX: 600, dpiY: 600, hasHeader: true });

    // PNG pHYs 块插入与独立 CRC32 校验
    const { buffer: pngBuf, crc32 } = buildSyntheticPng(40, 50);
    const png300 = injectDpi(pngBuf, 300);
    assert.strictEqual(readImageDpi(png300).dpiX, 300);
    const u8 = new Uint8Array(png300);
    // pHYs 紧跟 8(sig)+25(IHDR)=33 偏移处，总长 21 字节
    const physType = Buffer.from(u8.subarray(37, 41)).toString('ascii');
    assert.strictEqual(physType, 'pHYs');
    const expectedCrc = crc32(Buffer.from(u8.subarray(37, 50)));
    const actualCrc = Buffer.from(u8.subarray(50, 54)).readUInt32BE(0);
    assert.strictEqual(actualCrc, expectedCrc, 'PNG pHYs CRC32 必须 100% 精确匹配');

    report.push('Suite1_DPI_Binary:PASS');
  }

  // =========================================================================
  // Suite 2: 双向闭区间锁 KB [minKB, maxKB] 三种工况验证
  // =========================================================================
  {
    // 工况 A: 大图二分压缩进入 [20, 40] KB
    let callsA = 0;
    const resA = await compressToKbRangeCore({
      minKB: 20,
      maxKB: 40,
      dpi: 300,
      format: 'jpg',
      encodeFrame: async (q) => {
        callsA++;
        const simBytes = Math.round(6000 + 110000 * Math.pow(q, 1.5));
        return buildSyntheticJpeg({ payloadBytes: simBytes });
      },
    });
    assert.strictEqual(resA.withinRange, true);
    assert.ok(resA.sizeBytes >= 20 * 1024 && resA.sizeBytes <= 40 * 1024, `Size out of range: ${resA.sizeKB}KB`);
    assert.ok(callsA <= 8, `Binary search took too many iterations: ${callsA}`);
    assert.strictEqual(readImageDpi(resA.buffer).dpiX, 300);

    // 工况 B: 纯白小寸照即使 q=0.99 也仅 ~11KB，要求严卡 [20, 35] KB -> 触发 COM 段无损补齐
    const resB = await compressToKbRangeCore({
      minKB: 20,
      maxKB: 35,
      dpi: 300,
      format: 'jpg',
      encodeFrame: async () => buildSyntheticJpeg({ payloadBytes: 11000 }),
    });
    assert.strictEqual(resB.withinRange, true);
    assert.ok(resB.paddedBytes > 8000, 'Should pad COM segment bytes');
    assert.ok(resB.sizeBytes >= 20 * 1024 && resB.sizeBytes <= 35 * 1024);
    const bBytes = new Uint8Array(resB.buffer);
    assert.strictEqual(bBytes[0], 0xff);
    assert.strictEqual(bBytes[1], 0xd8);
    assert.strictEqual(bBytes[bBytes.length - 2], 0xff);
    assert.strictEqual(bBytes[bBytes.length - 1], 0xd9, '补齐后结尾必须仍是合法 JPEG EOI FF D9');

    // 工况 C: 超高细节大图在 smoothLevel=0 压不进 30KB，自动升级 smoothLevel=1 达标
    const resC = await compressToKbRangeCore({
      minKB: 15,
      maxKB: 30,
      dpi: 300,
      format: 'jpg',
      encodeFrame: async (q, smoothLevel) => {
        const base = smoothLevel === 0 ? 45000 : 16000;
        return buildSyntheticJpeg({ payloadBytes: Math.round(base + 40000 * q) });
      },
    });
    assert.strictEqual(resC.withinRange, true);
    assert.strictEqual(resC.smoothLevel, 1);

    const portraitOptions = {
      minKB: 20,
      maxKB: 80,
      preferFullDetail: true,
      encodeFrame: async (quality, smoothLevel) => {
        assert.strictEqual(smoothLevel, 0, '寸照压缩应保留一次裁剪结果的细节');
        return buildSyntheticJpeg({ payloadBytes: Math.round(17500 + 60000 * quality ** 2) });
      },
    };
    const fullDetail = await compressToKbRangeCore(portraitOptions);
    assert.strictEqual(fullDetail.qualityUsed, 1, '预算充足时，寸照应使用最高 JPG 质量');
    const strictDetail = await compressToKbRangeCore({ ...portraitOptions, maxKB: 40 });
    assert.strictEqual(strictDetail.withinRange, true);
    assert.ok(strictDetail.qualityUsed > 0.61 && strictDetail.qualityUsed < 0.63,
      `寸照应在不降采样的前提下接近限额: ${strictDetail.qualityUsed}`);

    report.push('Suite2_KB_ClosedRange:PASS');
  }

  // =========================================================================
  // Suite 3: L1 漫水纯色换底、内部同色衣物防击穿与发丝消蓝溢核验
  // =========================================================================
  {
    const W = 120;
    const H = 160;
    const data = new Uint8ClampedArray(W * H * 4);
    const setPx = (x, y, r, g, b) => {
      const i = (y * W + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    };

    // 1. 铺设带轻微光照渐变的证件蓝背景 [67, 142, 219]
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const shade = Math.round((y / H) * 8);
        setPx(x, y, 65 + shade, 140 + shade, 215 + Math.min(10, shade));
      }
    }
    // 2. 绘制封闭深色西装与头部轮廓 (x: 28..92, y: 36..159)
    for (let y = 36; y < H; y++) {
      for (let x = 28; x <= 92; x++) {
        setPx(x, y, 28, 30, 36);
      }
    }
    // 3. 在头发外圈加 1px 典型蓝底反光毛边 [52, 95, 155]
    for (let x = 28; x <= 92; x++) {
      setPx(x, 35, 52, 95, 155);
    }
    // 4. 人脸肤色区 (x: 42..78, y: 50..95)
    for (let y = 50; y <= 95; y++) {
      for (let x = 42; x <= 78; x++) {
        setPx(x, y, 232, 192, 168);
      }
    }
    // 5. 【关键防击穿测试】在封闭西装内部放置一块与背景完全同色的蓝色领带 (x: 55..65, y: 120..145)
    for (let y = 120; y <= 145; y++) {
      for (let x = 55; x <= 65; x++) {
        setPx(x, y, 67, 142, 219);
      }
    }

    replaceSolidBackground({ data, width: W, height: H }, [255, 255, 255], { tolerance: 34 });

    const getRgb = (x, y) => {
      const i = (y * W + x) * 4;
      return [data[i], data[i + 1], data[i + 2]];
    };

    // 外部背景必须 100% 变为纯白
    assert.deepStrictEqual(getRgb(5, 5), [255, 255, 255]);
    assert.deepStrictEqual(getRgb(115, 80), [255, 255, 255]);
    // 人脸肤色必须毫发无损
    assert.deepStrictEqual(getRgb(60, 70), [232, 192, 168]);
    // 西装内部包裹的同色蓝领带绝不能被漫水击穿！
    assert.deepStrictEqual(getRgb(60, 130), [67, 142, 219], '封闭人像内部的同色领带不应被误穿');
    // 发丝边缘反光像素经过羽化+消色溢后，亮度提升向白底过渡且蓝通道溢色显著收敛
    const halo = getRgb(60, 35);
    assert.ok(halo[0] > 52 && halo[2] - halo[0] < 155 - 52, `发丝消色溢异常: ${halo}`);

    // 白底换蓝底时，约半透明的发丝像素不能保留旧白底的混色。
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) setPx(x, y, 246, 246, 246);
    }
    for (let y = 36; y < H; y++) {
      setPx(27, y, 153, 150, 149);
      for (let x = 28; x <= 92; x++) setPx(x, y, 40, 32, 30);
    }
    setPx(31, 39, 246, 246, 246);
    setPx(60, 130, 246, 246, 246);
    replaceSolidBackground({ data, width: W, height: H }, [67, 142, 219]);
    assert.deepStrictEqual(getRgb(26, 80), [67, 142, 219]);
    assert.deepStrictEqual(getRgb(29, 80), [40, 32, 30]);
    assert.deepStrictEqual(getRgb(31, 39), [67, 142, 219], '发丝围起的原白底小块应同步换色');
    assert.deepStrictEqual(getRgb(60, 130), [246, 246, 246], '人像内部相同颜色的细节必须保留');
    assert.ok(getRgb(27, 80).every((channel, i) => Math.abs(channel - [55, 93, 134][i]) <= 3),
      `发丝边缘混入旧底色: ${getRgb(27, 80)}`);

    const strip = Uint8ClampedArray.from([255, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255]);
    const reduced = { width: 2, height: 1, data: new Uint8ClampedArray(8) };
    downsamplePortrait({ width: 3, height: 1, data: strip }, reduced);
    assert.deepStrictEqual(Array.from(reduced.data), [167, 167, 167, 255, 0, 0, 0, 255]);

    const portrait = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(248) };
    const layer = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
    const paint = (frame, x, y, rgb) => frame.data.set([...rgb, 255], (y * W + x) * 4);
    assert.strictEqual(detectCollarFit(portrait), null, '没有肩颈时应拒绝自动贴合');
    for (let y = 106; y < H; y++) {
      const half = Math.min(55, 18 + (y - 106) * 3);
      for (let x = 60 - half; x <= 60 + half; x++) paint(portrait, x, y, [73, 133, 112]);
    }
    for (let y = 60; y < 134; y++) {
      const half = y < 105 ? 28 : 17;
      for (let x = 60 - half; x <= 60 + half; x++) paint(portrait, x, y, [202, 148, 121]);
    }
    for (let y = 134; y < 142; y++) {
      for (let x = 49; x <= 71; x++) paint(portrait, x, y, [248, 248, 248]);
    }
    for (let y = 123; y < H; y++) {
      for (let x = 0; x < W; x++) paint(layer, x, y, [23, 41, 68]);
    }
    const beforeOutfit = portrait.data.slice();
    const fit = detectCollarFit(portrait);
    assert.ok(fit && Math.abs(fit.center - 60) <= 1);
    const shortNeckPortrait = { ...portrait, data: portrait.data.slice() };
    const neckline = Math.round(fit.top + H * 0.022) + 8;
    for (let y = neckline; y < 134; y++) {
      for (let x = 43; x <= 77; x++) paint(shortNeckPortrait, x, y, [73, 133, 112]);
    }
    assert.ok(detectCollarFit(shortNeckPortrait), '肩颈达到整行采样阈值时应允许换装');
    assert.strictEqual(STYLES.length, 7);
    assert.strictEqual(getFormalStyle(true).id, 'navy');
    for (const style of STYLES.slice(1)) {
      for (const asset of [style.thumbnail, style.color, style.mask]) assert.ok(fs.existsSync(path.join(MP, asset.slice(1))), asset);
      assert.ok(style.neckTop < style.neckTip);
    }
    const suitMask = { data: new Uint8ClampedArray(layer.data.length) };
    for (let i = 0; i < layer.data.length; i += 4) suitMask.data[i] = layer.data[i + 3];
    let framesRead = 0;
    const wardrobeAssets = [];
    await fitFormalWear(portrait, {
      createImage() { return { width: W, height: H, set src(asset) { wardrobeAssets.push(asset); queueMicrotask(() => this.onload()); } }; },
      getContext() { return { drawImage() {}, clearRect() {}, getImageData() { return framesRead++ === 0 ? layer : suitMask; } }; },
    }, getFormalStyle('cream'));
    assert.deepStrictEqual(wardrobeAssets, [getFormalStyle('cream').color, getFormalStyle('cream').mask]);
    assert.deepStrictEqual(portrait.data.slice(0, 99 * W * 4), beforeOutfit.slice(0, 99 * W * 4));
    const shoulderPixel = (119 * W + 22) * 4;
    assert.deepStrictEqual(Array.from(portrait.data.slice(shoulderPixel, shoulderPixel + 3)), [23, 41, 68]);
    const neckPixel = (131 * W + 60) * 4;
    const collarPixel = (136 * W + 60) * 4;
    assert.deepStrictEqual(Array.from(portrait.data.slice(neckPixel, neckPixel + 3)), [202, 148, 121]);
    assert.deepStrictEqual(Array.from(portrait.data.slice(collarPixel, collarPixel + 3)), [23, 41, 68], '白色旧衣领应该被新衣领覆盖');
    const outerPixel = 112 * W * 4;
    assert.deepStrictEqual(portrait.data.slice(outerPixel, outerPixel + 4), beforeOutfit.slice(outerPixel, outerPixel + 4));

    report.push('Suite3_Matting_FloodFill:PASS');
  }

  // =========================================================================
  // Suite 4 & 5: 报名公告 NLP 解析 & 六寸/A4 排版几何零重叠校验
  // =========================================================================
  {
    const parsed = parseRequirementText('请上传宽358像素，高441像素的红底免冠JPG照片，大小在15KB~45KB之间，300DPI');
    assert.strictEqual(parsed.ok, true);
    assert.strictEqual(parsed.parsed.widthPx, 358);
    assert.strictEqual(parsed.parsed.heightPx, 441);
    assert.strictEqual(parsed.parsed.bgColorKey, 'RED');
    assert.strictEqual(parsed.parsed.minKB, 15);
    assert.strictEqual(parsed.parsed.maxKB, 45);

    for (const tpl of PRINT_TEMPLATES) {
      const layout = computeSixInchLayout(tpl.id);
      assert.strictEqual(layout.placements.length, tpl.cols * tpl.rows);
      for (let i = 0; i < layout.placements.length; i++) {
        const a = layout.placements[i];
        assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.width <= layout.paperWidth && a.y + a.height <= layout.paperHeight);
        for (let j = i + 1; j < layout.placements.length; j++) {
          const b = layout.placements[j];
          const overlap =
            a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
          assert.strictEqual(overlap, false, `Template ${tpl.id} has overlapping photos`);
        }
      }
    }

    const a4 = computeA4IdCardLayout();
    const mmW = (a4.frontSlot.width / a4.dpi) * 25.4;
    const mmH = (a4.frontSlot.height / a4.dpi) * 25.4;
    assert.ok(Math.abs(mmW - 85.6) < 0.25 && Math.abs(mmH - 54.0) < 0.25, '二代证 A4 必须满足 1:1 真实物理尺寸');

    report.push('Suite4_5_NLP_LayoutGeometry:PASS');
  }

  // =========================================================================
  // Suite 6: 多图转 %PDF-1.4 二进制结构与 20 字节 xref 偏移严苛校验
  // =========================================================================
  {
    const j1 = buildSyntheticJpeg({ width: 295, height: 413, payloadBytes: 6000 });
    const j2 = buildSyntheticJpeg({ width: 1000, height: 700, payloadBytes: 9000 });
    const j3 = buildSyntheticJpeg({ width: 506, height: 319, payloadBytes: 5000 });

    assert.deepStrictEqual(parseJpegSofInfo(new Uint8Array(j2)), { width: 1000, height: 700, components: 3 });

    const pdfAb = buildPdfFromJpegs([{ jpegBuffer: j1 }, { jpegBuffer: j2 }, { jpegBuffer: j3 }]);
    const pdfBuf = Buffer.from(pdfAb);
    const pdfLatin1 = pdfBuf.toString('latin1');

    assert.ok(pdfLatin1.startsWith('%PDF-1.4\n'), 'PDF 必须以 %PDF-1.4 开头');
    assert.ok(pdfLatin1.endsWith('%%EOF\n'), 'PDF 必须以 %%EOF 结尾');
    assert.ok(pdfLatin1.includes('/Count 3'), '页数必须为 3 页');

    const startXrefMatch = pdfLatin1.match(/startxref\n(\d+)\n%%EOF/);
    assert.ok(startXrefMatch, '缺少 startxref');
    const xrefPos = Number(startXrefMatch[1]);
    assert.strictEqual(pdfLatin1.slice(xrefPos, xrefPos + 5), 'xref\n', 'startxref 字节偏移必须精确命中 xref 表头');

    // 校验每一条 xref 记录严格为 20 字节，且每个偏移精确指向对应 "N 0 obj"
    const totalObjs = 2 + 3 * 3; // 11 objects
    const tableStart = pdfLatin1.indexOf('\n', xrefPos + 5) + 1;
    for (let idx = 0; idx <= totalObjs; idx++) {
      const entry = pdfLatin1.slice(tableStart + idx * 20, tableStart + (idx + 1) * 20);
      assert.strictEqual(entry.length, 20);
      if (idx >= 1) {
        const objOffset = Number(entry.slice(0, 10));
        const expectedPrefix = `${idx} 0 obj\n`;
        assert.strictEqual(
          pdfLatin1.slice(objOffset, objOffset + expectedPrefix.length),
          expectedPrefix,
          `PDF xref Object ${idx} 偏移失准`
        );
      }
    }

    report.push('Suite6_PDF14_XrefExact:PASS');
  }

  // =========================================================================
  // Suite 7: 端到端完整业务流验收 (模拟用户操作 -> 图像管线 -> 广告门禁 -> 落盘核验)
  // =========================================================================
  {
    const tmpSandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'certphoto-e2e-'));
    const storageMap = new Map();
    const previewFrames = new Map();
    let failPreviewWrite = false;
    let mockAdChoice = 'ABORT'; // 先模拟用户中途关掉广告，验证必须拦截！

    // 挂载贴合真实微信小程序行为的 wx 沙盒环境
    global.wx = {
      env: { USER_DATA_PATH: tmpSandbox },
      getStorageSync: (k) => storageMap.get(k),
      setStorageSync: (k, v) => storageMap.set(k, v),
      removeStorageSync: (k) => storageMap.delete(k),
      base64ToArrayBuffer: (b64) => {
        const b = Buffer.from(b64, 'base64');
        return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
      },
      getFileSystemManager: () => ({
        readdirSync: (d) => fs.readdirSync(d),
        unlinkSync: (p) => fs.unlinkSync(p),
        writeFileSync: (p, data) => fs.writeFileSync(p, Buffer.from(data)),
        readFileSync: (p) => {
          const b = fs.readFileSync(p);
          return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
        },
      }),
      showActionSheet: ({ success }) => {
        // tapIndex 1 = 中途关闭拦截, tapIndex 0 = 完整看完激励视频
        success({ tapIndex: mockAdChoice === 'ABORT' ? 1 : 0 });
      },
      canvasToTempFilePath: ({ canvas, quality = 0.9, success, fail }) => {
        if (failPreviewWrite) return fail({ errMsg: '预览写入失败' });
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        const b64 = dataUrl.split(',')[1];
        const outFile = path.join(tmpSandbox, `preview_${previewFrames.size}.jpg`);
        fs.writeFileSync(outFile, Buffer.from(b64, 'base64'));
        previewFrames.set(outFile, canvas.firstRgb());
        success({ tempFilePath: outFile });
      },
    };

    // 构造带真实像素缓冲区与水印着色的内存 2D Canvas 模拟器
    function createMock2DCanvas() {
      let w = 300;
      let h = 400;
      let pixels = new Uint8ClampedArray(w * h * 4).fill(255);
      let watermarkStrokes = 0;
      let clippedWatermark = false;

      const canvas = {
        get width() { return w; },
        set width(val) {
          w = val;
          pixels = new Uint8ClampedArray(w * h * 4).fill(255);
          watermarkStrokes = 0;
          clippedWatermark = false;
        },
        get height() { return h; },
        set height(val) {
          h = val;
          pixels = new Uint8ClampedArray(w * h * 4).fill(255);
          watermarkStrokes = 0;
        },
        get watermarkStrokes() { return watermarkStrokes; },
        firstRgb() { return Array.from(pixels.slice(0, 3)); },
        createImage() {
          const img = { width: 600, height: 800 };
          setImmediate(() => img.onload && img.onload());
          return img;
        },
        getContext() {
          return {
            save() {},
            restore() {},
            translate() {},
            rotate() {},
            beginPath() {},
            moveTo() {},
            lineTo() {},
            rect() {},
            clip() { clippedWatermark = true; },
            clearRect() {},
            fillRect(x, y, rw, rh) {
              for (let py = Math.max(0, y); py < Math.min(h, y + rh); py++) {
                for (let px = Math.max(0, x); px < Math.min(w, x + rw); px++) {
                  const o = (py * w + px) * 4;
                  pixels[o] = 67;
                  pixels[o + 1] = 142;
                  pixels[o + 2] = 219;
                  pixels[o + 3] = 255;
                }
              }
            },
            drawImage() {
              // 模拟绘制蓝底证件人像（中间人像深色，四周蓝底）
              for (let py = 0; py < h; py++) {
                for (let px = 0; px < w; px++) {
                  const o = (py * w + px) * 4;
                  const inBody = px > w * 0.25 && px < w * 0.75 && py > h * 0.22;
                  pixels[o] = inBody ? 45 : 67;
                  pixels[o + 1] = inBody ? 45 : 142;
                  pixels[o + 2] = inBody ? 52 : 219;
                  pixels[o + 3] = 255;
                }
              }
            },
            getImageData(sx, sy, sw, sh) {
              return { width: sw, height: sh, data: new Uint8ClampedArray(pixels) };
            },
            putImageData(imgData) {
              pixels = new Uint8ClampedArray(imgData.data);
            },
            stroke() { watermarkStrokes++; },
            strokeText() { watermarkStrokes++; },
            fillText() {
              watermarkStrokes++;
              // 实际向预览像素注入水印痕迹，证明预览文件与无水印真图字节不同
              if (pixels.length >= 16) {
                const offset = clippedWatermark ? pixels.length - 4 : 0;
                pixels.set([15, 23, 42], offset);
              }
            },
          };
        },
        toDataURL(mime, q = 0.9) {
          // 根据当前像素均值与质量参数输出真实合法 JPEG 流
          const simBytes = Math.round(7000 + 48000 * Math.pow(q, 1.4) + (pixels[0] === 255 ? 0 : 128));
          const ab = buildSyntheticJpeg({ width: w, height: h, payloadBytes: simBytes });
          return `data:image/jpeg;base64,${Buffer.from(ab).toString('base64')}`;
        },
      };
      return canvas;
    }

    // Suite7 模拟开发者工具 develop 环境：模拟广告与本地云降级仅在此环境允许。
    wx.getAccountInfoSync = () => ({ miniProgram: { envVersion: 'develop' } });
    require(path.join(MP, 'config/adUnits')).useMockInDev = true;
    const unlockGate = require(path.join(MP, 'services/unlockGate'));
    const exporter = require(path.join(MP, 'services/exporter'));
    const historyStore = require(path.join(MP, 'services/historyStore'));

    // Step A: 用户粘贴报名要求自动识别参数
    const req = parseRequirementText('近期免冠白底照片，JPG格式，295*413像素，20KB-40KB，300dpi');
    assert.strictEqual(req.ok, true);

    // Step B: 执行完整端侧图像管线（蓝底 -> 换纯白底 + 295x413 + 锁 20~40KB + 300DPI + 双缓冲烤水印）
    const mainCanvas = createMock2DCanvas();
    const helperCanvas = createMock2DCanvas();
    const pipelineOut = await runPhotoPipeline({
      canvas: mainCanvas,
      helperCanvas,
      modeKey: req.parsed.mode,
      sourceImagePath: 'mock_portrait.jpg',
      spec: req.parsed,
      bgColorKey: req.parsed.bgColorKey,
    });

    assert.strictEqual(pipelineOut.meta.widthPx, 295);
    assert.strictEqual(pipelineOut.meta.heightPx, 413);
    assert.strictEqual(pipelineOut.meta.withinRange, true);
    assert.strictEqual(pipelineOut.meta.dpi, 300);
    assert.ok(mainCanvas.watermarkStrokes > 10, '预览画布必须真实绘制防截屏斜纹与文字水印');
    assert.ok(fs.existsSync(pipelineOut.watermarkPreviewPath), '带水印预览临时文件必须成功生成');

    // Step C: 用户点保存 -> 中途关闭激励视频 -> 必须严词拦截，且隔离仓拒绝释放无水印原图
    mockAdChoice = 'ABORT';
    const abortAttempt = await unlockGate.unlockByRewardVideo();
    assert.strictEqual(abortAttempt.allowed, false);
    assert.throws(
      () => watermarkGuard.releaseCleanBuffer(pipelineOut.sessionId, abortAttempt),
      /未通过解锁校验/
    );

    // Step D: 用户完整看完激励视频 -> 签发核销通过 -> 释放无水印真图落盘 + 记录本地历史配方
    mockAdChoice = 'ENDED';
    const passProof = await unlockGate.unlockByRewardVideo();
    assert.strictEqual(passProof.allowed, true);

    const cleanBuffer = watermarkGuard.releaseCleanBuffer(pipelineOut.sessionId, passProof);
    const exportName = `达标图_${pipelineOut.meta.widthPx}x${pipelineOut.meta.heightPx}_${pipelineOut.meta.actualKB}KB_300DPI.jpg`;
    const saved = exporter.writeCleanTempFile(cleanBuffer, exportName);
    assert.strictEqual(saved.ok, true);
    assert.ok(fs.existsSync(saved.filePath));

    // 对最终落盘到用户手机沙盒的导出文件做字节级反向体检！
    const diskBytes = fs.readFileSync(saved.filePath);
    const diskAb = diskBytes.buffer.slice(diskBytes.byteOffset, diskBytes.byteOffset + diskBytes.byteLength);
    const diskKB = diskAb.byteLength / 1024;
    assert.ok(diskKB >= 20 && diskKB <= 40, `最终导出文件体积未命中 20~40KB: ${diskKB.toFixed(2)}KB`);
    assert.deepStrictEqual(readImageDpi(diskAb), { format: 'jpg', dpiX: 300, dpiY: 300, hasHeader: true });
    assert.deepStrictEqual(parseJpegSofInfo(new Uint8Array(diskAb)), { width: 295, height: 413, components: 3 });

    historyStore.recordHistory({
      kind: 'ID_PHOTO',
      modeKey: 'ID_PHOTO',
      title: '智能识别 (295×413px)',
      summary: '295×413px · 300DPI',
      spec: req.parsed,
    });
    assert.strictEqual(historyStore.getSummaryCounts().idPhotoCount, 1);
    // 后续流程模拟正式版未配广告位（<500UV 免广告直通），关闭开发模拟开关。
    require(path.join(MP, 'config/adUnits')).useMockInDev = false;

    // 同一张无水印照片从预览页导出，电脑版必须把文件交给磁盘保存对话框。
    const selectedPath = path.join(tmpSandbox, '用户选择的保存位置.jpg');
    let platform = 'windows';
    let diskCalls = 0;
    let shareCalls = 0;
    let notices = [];
    Object.assign(wx, {
      getDeviceInfo: () => ({ platform }),
      showModal: (notice) => notices.push(notice),
      showToast: (notice) => notices.push(notice),
      saveFileToDisk({filePath, success}) {
        diskCalls++;
        fs.copyFileSync(filePath, selectedPath);
        success({ savedFilePath: selectedPath });
      },
      shareFileMessage({filePath, success}) {
        shareCalls++;
        assert.deepStrictEqual(fs.readFileSync(filePath), diskBytes);
        success();
      },
      navigateTo({url}) { assert.strictEqual(url, '/subpackages/print-layout/pages/index/index'); },
    });
    let pageDefinition;
    const app = { globalData: { dualBufferSession: pipelineOut } };
    const mountPage = () => ({
      ...pageDefinition,
      data: { ...pageDefinition.data },
      setData(values, done) {
        Object.assign(this.data, values);
        if (done) done();
      },
    });
    global.Page = (page) => { pageDefinition = page; };
    global.getApp = () => app;
    require(path.join(MP, 'pages/preview/index'));
    const previewDefinition = pageDefinition;
    const preview = mountPage();
    preview.onLoad();
    assert.strictEqual(preview.data.desktopExport, true);
    await preview.onGoSixInchPrint();
    assert.strictEqual(path.basename(app.globalData.pendingPrintPhotoPath), 'print-source.jpg');
    assert.deepStrictEqual(fs.readFileSync(app.globalData.pendingPrintPhotoPath), diskBytes);
    await preview.onRequestExport({ currentTarget: { dataset: { channel: 'PC_FILE' } } });
    assert.deepStrictEqual([diskCalls, shareCalls], [1, 0]);
    assert.deepStrictEqual(fs.readFileSync(selectedPath), diskBytes);
    assert.ok(notices.some((notice) => notice.title === '已保存到电脑'));
    if (path.isAbsolute(selectedPath) && process.platform === 'win32') {
      assert.ok(notices.some((notice) => notice.content === selectedPath), '电脑版返回的实际保存路径应告知用户');
    }

    notices = [];
    wx.saveFileToDisk = ({fail}) => fail({ errMsg: 'saveFileToDisk:fail cancel' });
    assert.deepStrictEqual(await exporter.deliverOriginalFile(saved.filePath, exportName), { ok: false, cancelled: true });
    assert.strictEqual(notices.length, 0, '用户取消另存为时不能提示成功或错误');

    platform = 'devtools';
    wx.saveFileToDisk = () => assert.fail('模拟器不应调用不受支持的系统另存为');
    assert.deepStrictEqual(await exporter.deliverOriginalFile(saved.filePath, exportName), {
      ok: true, filePath: saved.filePath, sandboxOnly: true,
    });
    assert.ok(notices.some((notice) => notice.title === '测试文件已生成' && notice.content.includes(saved.filePath)));
    assert.strictEqual(shareCalls, 0);

    platform = 'ios';
    assert.strictEqual((await exporter.deliverOriginalFile(saved.filePath, exportName)).ok, true);
    assert.strictEqual(shareCalls, 1);

    // 从首页寸照规格进入，按实际页面事件导入照片、对比、换底、排版及保存成品。
    const tap = (dataset) => ({ currentTarget: { dataset } });
    const routed = [];
    let pickerSource;
    let zoomRequest;
    const cropRect = { sx: 25, sy: 30, sWidth: 500, sHeight: 700, rotateDeg: 0 };
    const portraitCanvas = createMock2DCanvas();
    platform = 'windows';
    Object.assign(wx, {
      navigateTo: ({ url }) => routed.push(url),
      setNavigationBarTitle() {},
      showLoading() {},
      hideLoading() {},
      chooseMedia({ sourceType, success, fail, complete }) {
        [pickerSource] = sourceType;
        if (pickerSource === 'camera') fail({ errMsg: 'chooseMedia:fail cancel' });
        else success({ tempFiles: [{ tempFilePath: 'mock_portrait.jpg' }] });
        complete();
      },
      createSelectorQuery() {
        return {
          in() { return this; },
          select() { return this; },
          fields() { return this; },
          exec(callback) { callback([{ node: portraitCanvas }, {}]); },
        };
      },
      previewImage: (request) => { zoomRequest = request; },
      saveFileToDisk({ filePath, success }) {
        fs.copyFileSync(filePath, selectedPath);
        success({ savedFilePath: selectedPath });
      },
    });
    require(path.join(MP, 'pages/home/index'));
    mountPage().onTapQuickSpec(tap({ id: 'std_1inch' }));
    assert.strictEqual(routed.shift(), '/pages/editor/index?specId=std_1inch');
    require(path.join(MP, 'pages/editor/index'));
    const editor = mountPage();
    const observedStages = [];
    const setEditorData = editor.setData;
    editor.setData = function updateEditor(values, done) {
      if (values.processingStep >= 0) observedStages.push(this.data.processingSteps[values.processingStep]);
      setEditorData.call(this, values, done);
    };
    editor.selectComponent = () => ({ getCropRect: () => cropRect });
    editor.onLoad({ specId: 'std_1inch' });
    assert.deepStrictEqual([editor.data.spec.widthPx, editor.data.spec.heightPx, editor.data.imageSrc], [295, 413, '']);
    editor.onChoosePortrait(tap({ source: 'camera' }));
    assert.deepStrictEqual([pickerSource, editor.data.imageSrc], ['camera', '']);
    editor.onChoosePortrait(tap({ source: 'album' }));
    assert.deepStrictEqual([pickerSource, editor.data.imageSrc], ['album', 'mock_portrait.jpg']);
    editor.onToggleAdvanced();
    assert.strictEqual(editor.data.showAdvanced, true);
    editor.onPickBg(tap({ key: 'WHITE' }));
    await editor.onGeneratePreview();
    assert.strictEqual(routed.shift(), '/pages/preview/index');
    assert.deepStrictEqual(observedStages, [
      '读取照片', '按规格裁剪', '替换底色并处理边缘', '生成文件并核对规格', '准备电子照预览',
    ]);
    assert.deepStrictEqual(getPhotoProgress({ outfitId: 'black', bgColorKey: 'KEEP' }), [
      '读取照片', '按规格裁剪', '识别肩颈并贴合正装', '生成文件并核对规格', '准备电子照预览',
    ]);
    const creamStages = getPhotoProgress({ outfitId: 'cream', bgColorKey: 'RED' });
    assert.ok(creamStages.indexOf('替换底色并处理边缘') < creamStages.indexOf('识别肩颈并贴合正装'));

    pageDefinition = previewDefinition;
    const resultPage = mountPage();
    resultPage.onLoad();
    const initialSession = resultPage.data.session;
    assert.ok(resultPage.data.portrait && fs.existsSync(initialSession.sourcePreviewPath));
    // 全画幅水印：原图对比预览与成品预览首像素均被水印覆盖，不再只盖底部。
    assert.deepStrictEqual(previewFrames.get(initialSession.sourcePreviewPath), [15, 23, 42]);
    assert.deepStrictEqual(previewFrames.get(initialSession.watermarkPreviewPath), [15, 23, 42]);
    resultPage.onToggleZoom();
    resultPage.onCompare(tap({ view: 'source' }));
    assert.strictEqual(resultPage.data.zoomed, true);
    resultPage.onPreviewZoom();
    assert.deepStrictEqual(zoomRequest, {
      current: initialSession.sourcePreviewPath,
      urls: [initialSession.sourcePreviewPath, initialSession.watermarkPreviewPath],
    });

    assert.deepStrictEqual(resultPage.data.outfitStyles.map((item) => item.id), ['original']);
    await resultPage.onOutfitGroup(tap({ group: 'women' }));
    assert.deepStrictEqual(resultPage.data.outfitStyles.map((item) => item.id), ['original', 'black', 'cream']);
    await resultPage.onChangeOutfit(tap({ outfit: 'navy' }));
    assert.strictEqual(resultPage.data.outfitTip, '', '未展示的男款不应进入换装');
    await resultPage.onChangeOutfit(tap({ outfit: 'cream' }));
    assert.match(resultPage.data.outfitTip, /未找到清楚的肩颈/);
    assert.strictEqual(resultPage.data.activeOutfitId, 'original');
    assert.strictEqual(resultPage.data.session.sessionId, initialSession.sessionId);

    failPreviewWrite = true;
    await resultPage.onChangeBg(tap({ key: 'RED' }));
    assert.strictEqual(resultPage.data.session.sessionId, initialSession.sessionId);
    assert.ok(watermarkGuard.peekMetrics(initialSession.sessionId), '换底失败不能让上一次成品失效');
    failPreviewWrite = false;
    await resultPage.onChangeBg(tap({ key: 'RED' }));
    const redResult = resultPage.data.session;
    assert.notStrictEqual(redResult.sessionId, initialSession.sessionId);
    assert.strictEqual(redResult.sourcePreviewPath, initialSession.sourcePreviewPath);
    assert.strictEqual(app.globalData.photoPreviewInput.cropRect, cropRect);
    assert.strictEqual(resultPage.data.showingSource, false);
    assert.strictEqual(redResult.meta.bgColorKey, 'RED');
    assert.deepStrictEqual(previewFrames.get(redResult.watermarkPreviewPath), [15, 23, 42], '换底预览同样全画幅水印');

    resultPage.onViewTab(tap({ tab: 'print' }));
    assert.strictEqual(resultPage.data.viewTab, 'print');
    assert.strictEqual(resultPage.data.printPreview.slots.length, 8);
    assert.strictEqual(resultPage.data.printPreview.heightPct, 100 * 1200 / 1800);
    await resultPage.onGoSixInchPrint();
    assert.strictEqual(routed.shift(), '/subpackages/print-layout/pages/index/index');
    const printInputBytes = fs.readFileSync(app.globalData.pendingPrintPhotoPath);
    require(path.join(MP, 'subpackages/print-layout/pages/index/index'));
    const printPage = mountPage();
    printPage.getWorkCanvas = () => createMock2DCanvas();
    printPage.onLoad();
    assert.strictEqual(printPage.data.activeTplId, '1inch_8');
    await printPage.onReady();
    const printBuffer = watermarkGuard.releaseCleanBuffer(printPage.data.sessionId, { allowed: true });
    assert.deepStrictEqual(parseJpegSofInfo(new Uint8Array(printBuffer)), { width: 1800, height: 1200, components: 3 });
    assert.strictEqual(readImageDpi(printBuffer).dpiX, 300);
    await resultPage.onShow();
    assert.ok(watermarkGuard.peekMetrics(resultPage.data.session.sessionId));
    editor.onShow();
    assert.strictEqual(editor.data.activeBgKey, 'RED');
    await resultPage.onRequestExport(tap({ channel: 'PC_FILE' }));
    const exportedBytes = fs.readFileSync(selectedPath);
    assert.deepStrictEqual(exportedBytes, printInputBytes);
    const exported = Uint8Array.from(exportedBytes);
    assert.deepStrictEqual(parseJpegSofInfo(exported), { width: 295, height: 413, components: 3 });
    assert.strictEqual(readImageDpi(exported.buffer).dpiX, 300);
    assert.ok(exported.length >= 20 * 1024 && exported.length <= 80 * 1024);
    const sof = exportedBytes.indexOf(Buffer.from([0xff, 0xc0]));
    assert.ok(sof >= 0);
    assert.deepStrictEqual([11, 14, 17].map((offset) => exportedBytes[sof + offset]), [0x11, 0x11, 0x11]);

    resultPage.onViewTab(tap({ tab: 'photo' }));
    resultPage.onToggleBatch();
    resultPage.onBatchKeys({ detail: { value: ['RED', 'BLUE'] } });
    const activeSessionId = resultPage.data.session.sessionId;
    const zipPath = path.join(tmpSandbox, 'batch.zip');
    wx.saveFileToDisk = ({ filePath, success }) => {
      assert.ok(filePath.endsWith('295x413.zip'));
      fs.copyFileSync(filePath, zipPath);
      success({ savedFilePath: zipPath });
    };
    await resultPage.onRequestExport(tap({ channel: 'BATCH' }));
    const zip = fs.readFileSync(zipPath);
    const savedColors = [];
    let entry = 0;
    while (zip.readUInt32LE(entry) === 0x04034b50) {
      const fileLength = zip.readUInt32LE(entry + 18);
      const nameLength = zip.readUInt16LE(entry + 26);
      const nameStart = entry + 30;
      const dataStart = nameStart + nameLength;
      const name = zip.toString('utf8', nameStart, dataStart);
      const jpg = Uint8Array.from(zip.subarray(dataStart, dataStart + fileLength));
      savedColors.push(name);
      assert.deepStrictEqual(parseJpegSofInfo(jpg), { width: 295, height: 413, components: 3 });
      assert.strictEqual(readImageDpi(jpg.buffer).dpiX, 300);
      if (name === 'red.jpg') assert.deepStrictEqual(Buffer.from(jpg), exportedBytes);
      entry = dataStart + fileLength;
    }
    assert.deepStrictEqual(savedColors, ['blue.jpg', 'red.jpg']);
    assert.ok(watermarkGuard.peekMetrics(activeSessionId), '批量保存应保留正在预览的电子照');

    delete global.Page;
    delete global.getApp;

    // 清理临时沙盒目录
    fs.rmSync(tmpSandbox, { recursive: true, force: true });
    delete global.wx;

    report.push(`Suite7_E2E_FullChain:PASS(Exported=${diskKB.toFixed(1)}KB,300DPI,295x413; PortraitFlow+Print+ZIP:PASS)`);
  }

  // =========================================================================
  // Suite 8: 主激励视频失败自动降级重试备用激励视频单元核验
  // =========================================================================
  {
    const adConfig = require(path.join(MP, 'config/adUnits'));
    const adManager = require(path.join(MP, 'services/adManager'));
    const origMock = adConfig.useMockInDev;
    adConfig.useMockInDev = false;
    adConfig.slots.rewardPrimary = 'adunit-primary-fail';
    adConfig.slots.rewardBackup = 'adunit-backup-ok';

    const triedUnits = [];
    global.wx = {
      createRewardedVideoAd({ adUnitId }) {
        triedUnits.push(adUnitId);
        let closeCb = null;
        return {
          onClose(fn) { closeCb = fn; },
          offClose() {},
          load() {
            return adUnitId === 'adunit-primary-fail'
              ? Promise.reject({ errCode: 1004 })
              : Promise.resolve();
          },
          show() {
            if (adUnitId === 'adunit-primary-fail') return Promise.reject({ errCode: 1004 });
            setImmediate(() => closeCb && closeCb({ isEnded: true }));
            return Promise.resolve();
          },
        };
      },
    };

    const adRes = await adManager.playRewardedVideo();
    assert.strictEqual(adRes.status, 'ENDED');
    assert.deepStrictEqual(triedUnits, ['adunit-primary-fail', 'adunit-backup-ok']);

    adConfig.useMockInDev = origMock;
    adConfig.slots.rewardPrimary = '';
    adConfig.slots.rewardBackup = '';
    delete global.wx;
    report.push('Suite8_BackupAdFallback:PASS');
  }

  // =========================================================================
  // Suite 9: 首次提审与 <500UV 正式版防拒审安全门禁校验
  // =========================================================================
  {
    const adConfig = require(path.join(MP, 'config/adUnits'));
    const unlockGate = require(path.join(MP, 'services/unlockGate'));

    // 即使开发者忘了关 useMockInDev=true，只要微信处于 release/trial 正式提审环境，必须强制屏蔽模拟广告并免弹窗放行无水印导出
    adConfig.useMockInDev = true;
    adConfig.slots.rewardPrimary = '';
    adConfig.slots.rewardBackup = '';
    global.wx = {
      getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
    };

    assert.strictEqual(adConfig.isMockEnabled(), false, 'release 环境下必须强制关闭一切模拟广告');
    const passRes = await unlockGate.checkDirectPass({ globalData: {} });
    assert.strictEqual(passRes.allowed, true);
    assert.strictEqual(passRes.unlockType, 'PRE_500UV_FREE_PASS');

    adConfig.useMockInDev = false;
    delete global.wx;
    report.push('Suite9_AuditReleaseGuard:PASS');
  }

  console.log('ALL_TESTS_PASSED =>', report.join(' | '));
}

runAllTests().catch((err) => {
  console.error('TEST_FAILED:', err);
  process.exit(1);
});
