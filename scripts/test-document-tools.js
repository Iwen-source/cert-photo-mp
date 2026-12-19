const assert = require('assert');
const zlib = require('zlib');
const path = require('path');

const MP_ROOT = path.resolve(__dirname, '../miniprogram');
const CORE = path.join(MP_ROOT, 'subpackages/document-tools/core');

const { utf8Encode, utf8Decode, inflateRaw, inflateZlib, buildZip, parseZip } = require(path.join(CORE, 'zipUtil'));
const { buildDocx, parseDocx, parsePlainTextToParagraphs } = require(path.join(CORE, 'docxCodec'));
const { extractPdfText } = require(path.join(CORE, 'pdfTextExtractor'));
const { analyzeSimilarity, analyzeAigc, generateRevisions } = require(path.join(CORE, 'paperAnalyzer'));

// 构造合法的最小 JPEG 二进制（带 SOF0 794x1123 帧头，供无头 Canvas 2D 模拟器输出）
function makeValidMinimalJpeg(w = 794, h = 1123) {
  const bytes = [
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x11, 0x08, (h >> 8) & 0xff, h & 0xff, (w >> 8) & 0xff, w & 0xff,
    0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00,
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
    0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f,
    0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x1b, 0x1c, 0x1d, 0x1e, 0x1f,
    0xff, 0xd9, // EOI
  ];
  return Buffer.from(bytes);
}

// ============ Part A: 底层编解码与算法引擎单元测试 ============
{
  const sample = '社区阅读调研报告 2026 —— Community Reading & AI Detection!'.repeat(20);
  const rawBytes = utf8Encode(sample);
  assert.strictEqual(utf8Decode(rawBytes), sample);
  assert.strictEqual(utf8Decode(inflateRaw(zlib.deflateRawSync(Buffer.from(rawBytes)))), sample);
  assert.strictEqual(utf8Decode(inflateZlib(zlib.deflateSync(Buffer.from(rawBytes)))), sample);

  const docxBuf = buildDocx({
    title: '社区数字阅读提升方案',
    subtitle: '2026 年度申报材料',
    paragraphs: [
      { text: '一、项目背景', isHeading: true, level: 2 },
      { text: '通过引入自助借阅终端 & 周末读书会，提升居民阅读覆盖率 > 40%。', isHeading: false },
    ],
  });
  const parsed = parseDocx(docxBuf);
  assert.strictEqual(parsed.title, '社区数字阅读提升方案');
  assert.ok(parsed.paragraphs.some((p) => p.text.includes('自助借阅终端 & 周末读书会')));

  const zipBuf = buildZip([{ name: 'hello.txt', content: '你好世界' }]);
  assert.strictEqual(utf8Decode(parseZip(zipBuf).get('hello.txt')), '你好世界');

  // PDF 提取（含 FlateDecode + ToUnicode + 加密拦截 + 扫描件识别）
  const cmapStr = '/CIDInit /ProcSet findresource begin\nbegincmap\n3 beginbfchar\n<0001> <793E>\n<0002> <533A>\n<0003> <9605>\nendbfchar\n1 beginbfrange\n<0004> <0005> <8BFB>\nendbfrange\nendcmap\n';
  const contentStr = 'BT /F1 12 Tf 50 750 Td <0001000200030004> Tj 0 -20 Td (Survey 2026) Tj ET';
  const compContent = zlib.deflateSync(Buffer.from(contentStr, 'latin1'));
  const pdfBuf = Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nendobj\n', 'latin1'),
    Buffer.from(`2 0 obj\n<< /Length ${cmapStr.length} >>\nstream\n${cmapStr}\nendstream\nendobj\n`, 'latin1'),
    Buffer.from(`3 0 obj\n<< /Filter /FlateDecode /Length ${compContent.length} >>\nstream\n`, 'latin1'),
    compContent,
    Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1'),
  ]);
  const res = extractPdfText(pdfBuf);
  assert.strictEqual(res.isScanned, false);
  assert.ok(res.paragraphs.some((p) => p.text.includes('社区阅读')));
  assert.throws(() => extractPdfText(Buffer.from('%PDF-1.4\n1 0 obj\n<< /Encrypt 2 0 R >>\nendobj\n%%EOF', 'latin1')), /ENCRYPTED_PDF/);
  assert.strictEqual(
    extractPdfText(Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nendobj\n2 0 obj\n<< /Subtype /Image /Length 4 >>\nstream\n1234\nendstream\nendobj\n%%EOF', 'latin1')).isScanned,
    true
  );

  // 论文引擎校验
  const sim = analyzeSimilarity(
    parsePlainTextToParagraphs('标题\n社区图书角通过延长开放时间，为居民提供更灵活的阅读空间。\n参考文献\n[1] 周宁'),
    parsePlainTextToParagraphs('社区图书角通过延长开放时间，为居民提供更灵活的阅读空间，有效提升了借阅效率。')
  );
  assert.ok(parseFloat(sim.metricValue) > 40);

  const aigc = analyzeAigc(
    parsePlainTextToParagraphs(
      '综上所述，值得注意的是，阅读服务需要统筹多方资源，并在运行过程中持续优化。与此同时，不仅要提升硬件水平，而且要全方位赋能基层治理，实现高质量发展。\n' +
        '本次走访覆盖三个街道社区，共回收有效问卷 218 份（回收率 90.8%），受访者平均停留时长为 42 分钟。'
    )
  );
  assert.ok(aigc.paragraphs[0].score > aigc.paragraphs[1].score + 20);

  const rev = generateRevisions(parsePlainTextToParagraphs('调查说明阅读活动十分有效，参与者的阅读次数明显变多（周宁，2024）。'));
  assert.strictEqual(rev.changedCount, 1);
  assert.ok(rev.items[0].suggested.includes('（周宁，2024）'));
}

// ============ Part B: 无头微信小程序 Page 全生命周期 E2E 测试 ============
(async () => {
  const memFiles = new Map();
  const memStorage = new Map();
  const navLog = [];
  const modalLog = [];
  const toastLog = [];
  const clipboardLog = [];
  const previewImageLog = [];
  const openDocLog = [];
  const drawnTexts = [];

  const jpegB64 = makeValidMinimalJpeg(794, 1123).toString('base64');

  global.wx = {
    env: { USER_DATA_PATH: '/sandbox' },
    getDeviceInfo: () => ({ platform: 'devtools' }),
    base64ToArrayBuffer: (b64) => {
      const buf = Buffer.from(b64, 'base64');
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    },
    getFileSystemManager: () => ({
      writeFileSync: (p, data) => {
        const u8 = data instanceof Uint8Array ? Buffer.from(data) : Buffer.from(new Uint8Array(data));
        memFiles.set(p, u8);
      },
      readFileSync: (p) => {
        const buf = memFiles.get(p);
        if (!buf) throw new Error(`ENOENT: ${p}`);
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      },
      readdirSync: () => Array.from(memFiles.keys()).map((k) => k.replace(/^\/sandbox\//, '')),
      unlinkSync: (p) => memFiles.delete(p),
    }),
    getStorageSync: (k) => memStorage.get(k),
    setStorageSync: (k, v) => memStorage.set(k, JSON.parse(JSON.stringify(v))),
    setNavigationBarTitle: () => {},
    navigateTo: ({ url }) => navLog.push(url),
    switchTab: ({ url }) => navLog.push(`TAB:${url}`),
    showToast: (opts) => toastLog.push(opts.title),
    showModal: (opts) => {
      modalLog.push(opts);
      if (opts.success) opts.success({ confirm: true });
    },
    setClipboardData: ({ data, success }) => {
      clipboardLog.push(data);
      if (success) success();
    },
    previewImage: (opts) => previewImageLog.push(opts),
    openDocument: (opts) => {
      openDocLog.push(opts);
      if (opts.success) opts.success();
    },
    createSelectorQuery: () => ({
      in() { return this; },
      select() { return this; },
      fields() { return this; },
      exec(cb) {
        const fakeCanvas = {
          width: 794,
          height: 1123,
          getContext: () => ({
            font: '17px sans-serif',
            fillStyle: '#000',
            textAlign: 'left',
            textBaseline: 'top',
            fillRect: () => {},
            measureText: (txt) => ({ width: String(txt).length * 16 }),
            fillText: (txt) => drawnTexts.push(txt),
          }),
          toDataURL: () => `data:image/jpeg;base64,${jpegB64}`,
        };
        cb([{ node: fakeCanvas, width: 794, height: 1123 }]);
      },
    }),
  };

  function instantiatePage(relPath) {
    let capturedDef = null;
    global.Page = (def) => { capturedDef = def; };
    const full = path.join(MP_ROOT, relPath);
    delete require.cache[require.resolve(full)];
    require(full);
    const instance = Object.assign({}, capturedDef, {
      data: JSON.parse(JSON.stringify(capturedDef.data || {})),
      setData(patch) { Object.assign(this.data, patch); },
    });
    return instance;
  }

  function extractTaskIdFromLastNav() {
    const last = navLog[navLog.length - 1] || '';
    const m = last.match(/taskId=([^&]+)/);
    assert.ok(m, `Expected navigation with taskId, got: ${last}`);
    return decodeURIComponent(m[1]);
  }

  // 1. Word 转 PDF 全链路（加载页面 -> 一键体验写入真 .docx -> 解析预览 -> 改字号/文件名 -> Canvas 渲染分页 -> 生成真 PDF -> 结果页真预览图 + 导出）
  {
    const toolPage = instantiatePage('subpackages/document-tools/pages/tool/index.js');
    toolPage.onLoad({ type: 'word-to-pdf' });
    toolPage.onFillSample();
    assert.strictEqual(toolPage.data.canRun, true);
    assert.ok(toolPage.data.parsedPreview && toolPage.data.parsedPreview.lines.length >= 2, '选文件后必须即时解析预览');
    toolPage.onPickFontPreset({ currentTarget: { dataset: { key: 'comfort' } } });
    toolPage.onOutputNameInput({ detail: { value: '自定义申报材料' } });
    await toolPage.onStartProcess();

    const taskId = extractTaskIdFromLastNav();
    assert.ok(drawnTexts.some((t) => t.includes('社区数字阅读服务提升方案')), 'Canvas 必须真实绘制了文档标题');

    const resultPage = instantiatePage('subpackages/document-tools/pages/result/index.js');
    resultPage.onLoad({ taskId });
    assert.strictEqual(resultPage.data.result.output, '自定义申报材料.pdf');
    assert.ok(resultPage.data.result.previewImages.length >= 1, '结果页必须包含真实 A4 渲染预览图');

    const pdfBytes = memFiles.get(resultPage.data.result.outputPath);
    assert.ok(pdfBytes && pdfBytes.toString('latin1', 0, 8) === '%PDF-1.4', '生成的 PDF 必须具备标准 %PDF-1.4 文件头');
    assert.ok(pdfBytes.toString('latin1').includes('%%EOF'), '生成的 PDF 必须具备标准 %%EOF 结尾');

    resultPage.onPreviewRenderedPage({ currentTarget: { dataset: { index: 0 } } });
    assert.strictEqual(previewImageLog.length, 1);
    await resultPage.onShareOutputFile();
    resultPage.onOpenOutputFile();
    assert.strictEqual(openDocLog[openDocLog.length - 1].fileType, 'pdf');
  }

  // 2. PDF 转 Word 全链路（一键体验中文 PDF -> 提取中文 -> 生成真 .docx -> 反向解析校验中文无损 -> 复制纯文本）
  {
    const toolPage = instantiatePage('subpackages/document-tools/pages/tool/index.js');
    toolPage.onLoad({ type: 'pdf-to-word' });
    toolPage.onFillSample();
    assert.strictEqual(toolPage.data.canRun, true);
    assert.ok(toolPage.data.parsedPreview.lines[0].includes('社区阅读调研提纲'), '示例 PDF 必须提取出中文标题');
    await toolPage.onStartProcess();

    const taskId = extractTaskIdFromLastNav();
    const resultPage = instantiatePage('subpackages/document-tools/pages/result/index.js');
    resultPage.onLoad({ taskId });
    const docxBytes = memFiles.get(resultPage.data.result.outputPath);
    const reParsed = parseDocx(docxBytes);
    assert.ok(reParsed.paragraphs.some((p) => p.text.includes('记录居民阅读频率')), '生成的 .docx 必须可被反向解析且中文完整');
    resultPage.onCopyConvertedText();
    assert.ok(clipboardLog[clipboardLog.length - 1].includes('社区阅读调研提纲'));
  }

  // 3. 论文查重 + AIGC 检测 + 论文修改建议（含筛选、导出报告 .docx、逐条接受/撤销、导出修订稿 .docx）
  for (const paperType of ['similarity', 'aigc', 'revision']) {
    const toolPage = instantiatePage('subpackages/document-tools/pages/tool/index.js');
    toolPage.onLoad({ type: paperType });
    toolPage.onFillSample();
    await toolPage.onStartProcess();
    const taskId = extractTaskIdFromLastNav();

    const resultPage = instantiatePage('subpackages/document-tools/pages/result/index.js');
    resultPage.onLoad({ taskId });

    if (paperType === 'revision') {
      assert.ok(resultPage.data.revisionItems.length >= 2);
      const before = resultPage.data.acceptedCount;
      resultPage.onToggleItemRevision({ currentTarget: { dataset: { index: 0 } } });
      assert.strictEqual(resultPage.data.acceptedCount, before - 1);
      resultPage.onToggleAllRevisions();
      await resultPage.onExportRevisedDocx();
      resultPage.onCopyRevisedText();
    } else {
      resultPage.onSwitchFilter({ currentTarget: { dataset: { filter: 'flagged' } } });
      await resultPage.onExportReportDocx();
      resultPage.onCopyReportSummary();
    }
  }

  // 4. 文档主页最近任务联动 + 任务中心筛选与删除
  {
    const docHome = instantiatePage('pages/documents/index.js');
    docHome.onShow();
    assert.strictEqual(docHome.data.taskCount, 5, '5 项工具任务均应已持久化');
    assert.strictEqual(docHome.data.recentTasks.length, 2, '文档主页应展示最近 2 条任务');

    const tasksPage = instantiatePage('subpackages/document-tools/pages/tasks/index.js');
    tasksPage.onShow();
    assert.strictEqual(tasksPage.data.tasks.length, 5);
    tasksPage.onSwitchTab({ currentTarget: { dataset: { tab: 'file' } } });
    assert.strictEqual(tasksPage.data.filteredTasks.length, 2);
    tasksPage.onSwitchTab({ currentTarget: { dataset: { tab: 'paper' } } });
    assert.strictEqual(tasksPage.data.filteredTasks.length, 3);
    tasksPage.onDeleteTask({ currentTarget: { dataset: { id: tasksPage.data.tasks[0].id } } });
    assert.strictEqual(tasksPage.data.tasks.length, 4);
  }

  console.log('✅ 无头全页面 E2E 测试全部通过 (5 项工具 + 结果页真预览/导出 + 任务中心 + 二进制往返校验)');
})().catch((err) => {
  console.error('❌ E2E 测试失败:', err);
  process.exit(1);
});
