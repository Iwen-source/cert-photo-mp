const { getDocumentTool } = require('../../../../config/documentTools');
const canvasHelper = require('../../../../core/canvasHelper');
const { buildPdfFromJpegs } = require('../../../../core/pdfBuilder');
const { utf8Decode } = require('../../core/zipUtil');
const { parseDocx, parsePlainTextToParagraphs, buildDocx } = require('../../core/docxCodec');
const { extractPdfText } = require('../../core/pdfTextExtractor');
const { analyzeSimilarity, analyzeAigc, generateRevisions } = require('../../core/paperAnalyzer');
const taskStore = require('../../core/taskStore');

const FONT_PRESETS = [
  { key: 'compact', label: '紧凑', titleSize: 23, hSize: 18, bodySize: 15, lineH: 24, gap: 10 },
  { key: 'normal', label: '标准', titleSize: 26, hSize: 21, bodySize: 17, lineH: 28, gap: 12 },
  { key: 'comfort', label: '舒展', titleSize: 28, hSize: 23, bodySize: 19, lineH: 32, gap: 15 },
];

const SAMPLE_TEXTS = {
  'word-to-pdf': {
    name: '社区数字阅读服务提升方案.docx',
    text:
      '社区数字阅读服务提升方案\n' +
      '一、项目背景与建设目标\n' +
      '为进一步改善居民阅读体验，本项目计划在三个街道图书角引入自助借阅终端与周末主题读书会，提升公共文化服务覆盖率。\n' +
      '二、实施步骤与时间安排\n' +
      '第一阶段（第1-2周）：完成场地勘测、书架改造与网络部署；第二阶段（第3-4周）：上线小程序预约系统并开展首批居民体验活动。\n' +
      '三、预期成效\n' +
      '预计半年内月均借阅人次提升 40%，形成可复制的社区阅读服务样本。',
  },
  similarity: {
    name: '社区阅读研究初稿.docx',
    text:
      '社区图书角服务效率的实证分析\n' +
      '引言\n' +
      '随着社会经济的不断发展，社区公共文化空间在提升居民文化获得感方面具有重要的理论意义和现实意义。社区图书角通过延长开放时间，为居民提供更灵活的阅读空间。\n' +
      '方法与数据\n' +
      '本研究以三个社区图书角为样本，通过问卷调查和深度访谈相结合的方法收集 240 份有效问卷，记录居民访问频率与借阅时长。\n' +
      '讨论\n' +
      '社区图书角通过延长开放时间，为居民提供更灵活的阅读空间，同时周末亲子活动明显带动了家庭读者的复访率。\n' +
      '参考文献\n' +
      '[1] 周宁. 公共阅读空间服务评估[J]. 图书情报研究, 2024.',
  },
  aigc: {
    name: '社区阅读研究正文.docx',
    text:
      '一、结论与建议\n' +
      '综上所述，值得注意的是，阅读服务需要统筹多方资源，并在运行过程中持续优化。与此同时，不仅要提升硬件设施水平，而且要全方位赋能基层治理，实现生态体系的高质量发展。\n' +
      '二、实地调研记录\n' +
      '本次走访覆盖三个街道社区，共回收有效问卷 218 份（回收率 90.8%），访谈安排在 2025 年 3 月每周三下午和周六上午，受访者平均停留时长为 42 分钟。\n' +
      '参考文献\n' +
      '[1] 李明. 社区图书馆运营实践[M]. 2023.',
  },
  revision: {
    name: '社区阅读研究修改稿.docx',
    text:
      '调查说明阅读活动十分有效，参与者的阅读次数明显变多（周宁，2024）。\n' +
      '我们觉得很多居民在周末来做调查时反馈很好，完全证明了延长开放时间的价值[1]。\n' +
      '值得注意的是，社区图书角需要统筹多方资源，并在运行过程中持续优化，从而搞清楚不同年龄段读者的真实需求。',
  },
};

function formatFileSize(bytes) {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getBaseName(fileName) {
  return String(fileName || '文档').replace(/\.[^.]+$/, '');
}

/**
 * 构建包含真实中文 ToUnicode CMap 的示例 PDF，供 PDF 转 Word 一键体验
 */
function buildChineseSamplePdf() {
  const lines = [
    '社区阅读调研提纲',
    '一、调研对象与范围',
    '记录居民阅读频率、借阅渠道与周末活动参与情况。',
    '二、访谈安排',
    '围绕三个街道图书角收集使用反馈与改进建议。',
  ];

  // 为所有不重复字符建立 ToUnicode CMap 编码
  const charToCode = new Map();
  const cmapEntries = [];
  let nextCode = 1;
  for (const line of lines) {
    for (const ch of line) {
      if (!charToCode.has(ch)) {
        const hexId = nextCode.toString(16).toUpperCase().padStart(4, '0');
        const uniHex = ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0');
        charToCode.set(ch, hexId);
        cmapEntries.push(`<${hexId}> <${uniHex}>`);
        nextCode++;
      }
    }
  }

  const cmapStr =
    '/CIDInit /ProcSet findresource begin\nbegincmap\n' +
    `${cmapEntries.length} beginbfchar\n${cmapEntries.join('\n')}\nendbfchar\nendcmap\n`;

  const drawCmds = ['BT', '/F1 12 Tf', '50 760 Td'];
  lines.forEach((line, idx) => {
    if (idx > 0) drawCmds.push('0 -24 Td');
    const hexStr = Array.from(line)
      .map((ch) => charToCode.get(ch))
      .join('');
    drawCmds.push(`<${hexStr}> Tj`);
  });
  drawCmds.push('ET');
  const contentStr = drawCmds.join('\n');

  const pdfStr =
    '%PDF-1.4\n' +
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n' +
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 5 0 R >>\nendobj\n' +
    `4 0 obj\n<< /Length ${cmapStr.length} >>\nstream\n${cmapStr}endstream\nendobj\n` +
    `5 0 obj\n<< /Length ${contentStr.length} >>\nstream\n${contentStr}\nendstream\nendobj\n` +
    'trailer\n<< /Root 1 0 R >>\n%%EOF\n';

  const bytes = new Uint8Array(pdfStr.length);
  for (let i = 0; i < pdfStr.length; i++) bytes[i] = pdfStr.charCodeAt(i) & 0xff;
  return bytes.buffer;
}

Page({
  data: {
    tool: null,
    supportsTextMode: true,
    inputMode: 'file',
    selectedFile: null,
    parsedPreview: null,
    pastedText: '',
    refFile: null,
    refText: '',
    fontPresets: FONT_PRESETS,
    pdfFontKey: 'normal',
    pdfShowPageNo: true,
    outputBaseName: '',
    processing: false,
    processingText: '处理中...',
    canRun: false,
    actionLabel: '开始处理',
    actionHint: '',
  },

  onLoad({ type } = {}) {
    const tool = getDocumentTool(type);
    if (!tool || tool.local) {
      wx.switchTab({ url: '/pages/documents/index' });
      return;
    }

    const supportsTextMode = tool.id !== 'pdf-to-word';
    const actionMap = {
      'word-to-pdf': {
        label: '立即生成 A4 PDF',
        hint: '按上方字号与页码设置自动分页渲染，生成标准多页 PDF 并保留逐页预览图。',
      },
      'pdf-to-word': {
        label: '提取并生成 Word (.docx)',
        hint: '解析文本型 PDF 内容并重新排版为标准 .docx，纯图片扫描件会自动提示。',
      },
      similarity: {
        label: '开始论文相似度检测',
        hint: '自动排除参考文献，逐段定位相似内容并支持导出 .docx 完整报告。',
      },
      aigc: {
        label: '开始 AIGC 痕迹检测',
        hint: '多维度评估高频生成词、句长均匀度与实证锚点，输出逐段风险诊断。',
      },
      revision: {
        label: '生成逐段学术修改建议',
        hint: '自动锁定引文标记，支持逐条接受或撤销并一键导出修订后的 .docx。',
      },
    };
    const meta = actionMap[tool.id] || { label: '开始处理', hint: '' };

    this.setData({
      tool,
      supportsTextMode,
      inputMode: 'file',
      actionLabel: meta.label,
      actionHint: meta.hint,
    });
    wx.setNavigationBarTitle({ title: tool.title });
  },

  updateCanRun(patch = {}) {
    const next = Object.assign({}, this.data, patch);
    const canRun =
      next.inputMode === 'file'
        ? Boolean(next.selectedFile && next.selectedFile.path)
        : Boolean(String(next.pastedText || '').trim().length >= 6);
    this.setData(Object.assign({}, patch, { canRun }));
  },

  onSwitchInputMode(e) {
    const mode = e.currentTarget.dataset.mode;
    if (!mode || mode === this.data.inputMode) return;
    this.updateCanRun({ inputMode: mode });
  },

  onClearInput() {
    this.updateCanRun({
      selectedFile: null,
      parsedPreview: null,
      pastedText: '',
      outputBaseName: '',
    });
  },

  onTextInput(e) {
    this.updateCanRun({ pastedText: e.detail.value });
  },

  onOutputNameInput(e) {
    this.setData({ outputBaseName: e.detail.value });
  },

  onPickFontPreset(e) {
    const key = e.currentTarget.dataset.key;
    if (key) this.setData({ pdfFontKey: key });
  },

  onTogglePageNo(e) {
    this.setData({ pdfShowPageNo: e.currentTarget.dataset.val === '1' });
  },

  onRefTextInput(e) {
    this.setData({ refText: e.detail.value });
  },

  onClearRef() {
    this.setData({ refFile: null, refText: '' });
  },

  onPasteClipboard() {
    wx.getClipboardData({
      success: (res) => {
        const text = (res.data || '').trim();
        if (!text) {
          wx.showToast({ title: '剪贴板为空', icon: 'none' });
          return;
        }
        this.updateCanRun({ inputMode: 'text', pastedText: text });
      },
      fail: () => wx.showToast({ title: '读取剪贴板失败', icon: 'none' }),
    });
  },

  onFillSample() {
    const toolId = this.data.tool.id;
    const fs = wx.getFileSystemManager();

    if (toolId === 'pdf-to-word') {
      const samplePdf = buildChineseSamplePdf();
      const path = `${wx.env.USER_DATA_PATH}/sample_outline_${Date.now()}.pdf`;
      fs.writeFileSync(path, samplePdf);
      const preview = this.inspectSelectedFile(path, '社区阅读调研提纲示例.pdf', samplePdf.byteLength);
      this.updateCanRun({
        inputMode: 'file',
        selectedFile: {
          name: '社区阅读调研提纲示例.pdf',
          path,
          size: samplePdf.byteLength,
          meta: `${formatFileSize(samplePdf.byteLength)} · 示例中文文本型 PDF`,
        },
        parsedPreview: preview,
      });
      wx.showToast({ title: '已载入示例 PDF', icon: 'success' });
      return;
    }

    const sample = SAMPLE_TEXTS[toolId];
    if (!sample) return;

    if (toolId === 'word-to-pdf') {
      // 为 Word 转 PDF 实时写入一份真 .docx 文件，让用户直接体验真实文件模式！
      const paragraphs = parsePlainTextToParagraphs(sample.text);
      const docxBuf = buildDocx({ title: paragraphs[0].text, paragraphs: paragraphs.slice(1) });
      const path = `${wx.env.USER_DATA_PATH}/sample_word_${Date.now()}.docx`;
      fs.writeFileSync(path, docxBuf);
      const preview = this.inspectSelectedFile(path, sample.name, docxBuf.byteLength);
      this.updateCanRun({
        inputMode: 'file',
        selectedFile: {
          name: sample.name,
          path,
          size: docxBuf.byteLength,
          meta: `${formatFileSize(docxBuf.byteLength)} · 示例 Word 文档`,
        },
        outputBaseName: getBaseName(sample.name),
        parsedPreview: preview,
      });
      wx.showToast({ title: '已载入示例 Word', icon: 'success' });
      return;
    }

    this.updateCanRun({
      inputMode: 'text',
      pastedText: sample.text,
    });
    wx.showToast({ title: '已载入体验文稿', icon: 'success' });
  },

  inspectSelectedFile(filePath, fileName) {
    try {
      const buf = wx.getFileSystemManager().readFileSync(filePath);
      if (this.data.tool.id === 'pdf-to-word') {
        const res = extractPdfText(buf);
        if (res.isScanned) {
          return {
            stats: `${res.pageCount} 页 · 未检测到可提取文本层（疑似扫描件）`,
            lines: ['提示：该 PDF 为图片扫描件，当前版本仅支持文本型 PDF 转 Word。'],
          };
        }
        return {
          stats: `${res.pageCount} 页 · ${res.paragraphs.length} 段 · ${res.charCount} 字`,
          lines: res.paragraphs.slice(0, 3).map((p) => p.text),
        };
      }
      if (/\.txt$/i.test(fileName)) {
        const paragraphs = parsePlainTextToParagraphs(utf8Decode(new Uint8Array(buf)));
        const charCount = paragraphs.reduce((s, p) => s + p.text.replace(/\s+/g, '').length, 0);
        return {
          stats: `${paragraphs.length} 段 · ${charCount} 字`,
          lines: paragraphs.slice(0, 3).map((p) => p.text),
        };
      }
      const parsed = parseDocx(buf);
      return {
        stats: `${parsed.paragraphs.length} 段 · ${parsed.charCount} 字`,
        lines: parsed.paragraphs.slice(0, 3).map((p) => p.text),
      };
    } catch (err) {
      return {
        stats: '预检提醒',
        lines: [(err && err.message) || '文件格式解析异常，请确认文件未损坏或未加密'],
      };
    }
  },

  onChooseFile() {
    const extensions = (this.data.tool && this.data.tool.extensions) || ['docx'];
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: extensions,
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0];
        if (!file) return;
        if (file.size && file.size > 15 * 1024 * 1024) {
          wx.showToast({ title: '单文件请控制在 15MB 以内', icon: 'none' });
          return;
        }
        const fileName = file.name || `document.${extensions[0]}`;
        const parsedPreview = this.inspectSelectedFile(file.path, fileName, file.size);
        this.updateCanRun({
          selectedFile: {
            name: fileName,
            path: file.path,
            size: file.size || 0,
            meta: `${formatFileSize(file.size)} · 点击可重新选择`,
          },
          outputBaseName: this.data.outputBaseName || getBaseName(fileName),
          parsedPreview,
        });
      },
      fail: (err) => {
        if (err && /cancel/i.test(err.errMsg || '')) return;
        wx.showToast({ title: '请在微信聊天记录中选择文件', icon: 'none' });
      },
    });
  },

  onChooseRefFile() {
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['docx', 'txt'],
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0];
        if (!file) return;
        this.setData({
          refFile: {
            name: file.name || '参考稿.docx',
            path: file.path,
            size: file.size || 0,
          },
        });
      },
      fail: (err) => {
        if (err && /cancel/i.test(err.errMsg || '')) return;
        wx.showToast({ title: '选择参考稿失败', icon: 'none' });
      },
    });
  },

  readInputParagraphs() {
    if (this.data.inputMode === 'text') {
      const paragraphs = parsePlainTextToParagraphs(this.data.pastedText);
      if (paragraphs.length === 0) throw new Error('请输入至少一段有效文本');
      const title = paragraphs[0].text.slice(0, 24) || '文稿';
      return {
        fileName: `${title}.docx`,
        title,
        paragraphs,
        charCount: paragraphs.reduce((s, p) => s + p.text.replace(/\s+/g, '').length, 0),
      };
    }

    const file = this.data.selectedFile;
    if (!file || !file.path) throw new Error('请先选择文件');
    const fs = wx.getFileSystemManager();
    const buf = fs.readFileSync(file.path);

    if (/\.txt$/i.test(file.name)) {
      const text = utf8Decode(new Uint8Array(buf));
      const paragraphs = parsePlainTextToParagraphs(text);
      return {
        fileName: file.name,
        title: getBaseName(file.name),
        paragraphs,
        charCount: paragraphs.reduce((s, p) => s + p.text.replace(/\s+/g, '').length, 0),
      };
    }

    const parsed = parseDocx(buf);
    return {
      fileName: file.name,
      title: parsed.title || getBaseName(file.name),
      paragraphs: parsed.paragraphs,
      charCount: parsed.charCount,
    };
  },

  readRefParagraphs() {
    const refs = [];
    if (this.data.refFile && this.data.refFile.path) {
      const fs = wx.getFileSystemManager();
      const buf = fs.readFileSync(this.data.refFile.path);
      if (/\.txt$/i.test(this.data.refFile.name)) {
        refs.push(...parsePlainTextToParagraphs(utf8Decode(new Uint8Array(buf))));
      } else {
        refs.push(...parseDocx(buf).paragraphs);
      }
    }
    if (String(this.data.refText || '').trim()) {
      refs.push(...parsePlainTextToParagraphs(this.data.refText));
    }
    return refs;
  },

  async onStartProcess() {
    if (this.data.processing || !this.data.canRun) return;
    const tool = this.data.tool;
    this.setData({ processing: true, processingText: '正在解析文档...' });

    try {
      let taskRecord = null;
      if (tool.id === 'word-to-pdf') {
        taskRecord = await this.runWordToPdf();
      } else if (tool.id === 'pdf-to-word') {
        taskRecord = await this.runPdfToWord();
      } else if (tool.id === 'similarity') {
        taskRecord = this.runPaperAnalysis('similarity');
      } else if (tool.id === 'aigc') {
        taskRecord = this.runPaperAnalysis('aigc');
      } else if (tool.id === 'revision') {
        taskRecord = this.runPaperAnalysis('revision');
      }

      if (taskRecord) {
        wx.navigateTo({ url: `../result/index?taskId=${encodeURIComponent(taskRecord.id)}` });
      }
    } catch (err) {
      const msg = (err && err.message) || '处理失败，请检查文件格式';
      taskStore.saveTask({
        name: (this.data.selectedFile && this.data.selectedFile.name) || `${tool.title}任务`,
        tool: tool.title,
        type: tool.id,
        status: '失败',
        tone: 'failed',
        detail: msg,
      });
      wx.showModal({
        title: '处理未完成',
        content: msg,
        showCancel: false,
      });
    } finally {
      this.setData({ processing: false });
    }
  },

  async runWordToPdf() {
    const doc = this.readInputParagraphs();
    const preset = FONT_PRESETS.find((f) => f.key === this.data.pdfFontKey) || FONT_PRESETS[1];
    this.setData({ processingText: '正在分页渲染 A4...' });

    const { jpegPages, previewImages } = await this.renderParagraphsToA4Jpegs(
      doc.paragraphs,
      preset,
      this.data.pdfShowPageNo
    );
    this.setData({ processingText: '正在合成标准 PDF...' });

    const pdfBuffer = buildPdfFromJpegs(jpegPages, { marginPt: 0 });
    const baseName = String(this.data.outputBaseName || '').trim() || getBaseName(doc.fileName);
    const safeBase = baseName.replace(/[\\/:*?"<>|]/g, '_');
    const outName = `${safeBase}.pdf`;
    const outPath = `${wx.env.USER_DATA_PATH}/doc_${Date.now()}.pdf`;
    wx.getFileSystemManager().writeFileSync(outPath, pdfBuffer);

    return taskStore.saveTask({
      name: doc.fileName,
      tool: 'Word 转 PDF',
      type: 'word-to-pdf',
      detail: `共 ${jpegPages.length} 页 · ${formatFileSize(pdfBuffer.byteLength)}`,
      outputPath: outPath,
      outputName: outName,
      fileType: 'pdf',
      result: {
        kind: 'convert',
        file: doc.fileName,
        output: outName,
        fileType: 'pdf',
        outputPath: outPath,
        meta: `PDF · 共 ${jpegPages.length} 页 · ${formatFileSize(pdfBuffer.byteLength)} · ${preset.label}字号`,
        preview: 'A4 排版实景预览（点击放大）',
        previewImages,
        pageTitle: doc.title,
        pageLines: doc.paragraphs.slice(0, 12).map((p) => p.text),
        note: '已完成标准 A4 分页排版与 PDF 封装，可直接预览、另存或转发。',
      },
    });
  },

  renderParagraphsToA4Jpegs(paragraphs, preset, showPageNo) {
    return new Promise((resolve, reject) => {
      wx.createSelectorQuery()
        .in(this)
        .select('#docPdfCanvas')
        .fields({ node: true, size: true })
        .exec(async (res) => {
          try {
            const node = res && res[0] && res[0].node;
            if (!node) throw new Error('离屏画布初始化失败，请重试');

            const W = 794;
            const H = 1123;
            node.width = W;
            node.height = H;
            const ctx = node.getContext('2d');

            const marginX = 64;
            const marginTop = 74;
            const marginBottom = 78;
            const maxW = W - marginX * 2;

            const pages = [[]];
            let cursorY = marginTop;

            const wrapText = (text, fontStr) => {
              ctx.font = fontStr;
              const lines = [];
              let current = '';
              for (let i = 0; i < text.length; i++) {
                const ch = text[i];
                if (ch === '\n') {
                  lines.push(current);
                  current = '';
                  continue;
                }
                const test = current + ch;
                if (ctx.measureText(test).width > maxW && current) {
                  lines.push(current);
                  current = ch;
                } else {
                  current = test;
                }
              }
              if (current) lines.push(current);
              return lines;
            };

            for (let idx = 0; idx < paragraphs.length; idx++) {
              const p = paragraphs[idx];
              const isTitle = idx === 0 && p.isHeading;
              const fontSize = isTitle ? preset.titleSize : p.isHeading ? preset.hSize : preset.bodySize;
              const fontStr = `${p.isHeading ? 'bold ' : ''}${fontSize}px sans-serif`;
              const lineH = Math.round(fontSize * 1.62);
              const paraGap = isTitle ? preset.gap + 10 : p.isHeading ? preset.gap + 4 : preset.gap;
              const lines = wrapText(p.text, fontStr);

              for (const line of lines) {
                if (cursorY + lineH > H - marginBottom) {
                  pages.push([]);
                  cursorY = marginTop;
                }
                pages[pages.length - 1].push({
                  text: line,
                  x: isTitle ? W / 2 : marginX,
                  y: cursorY,
                  fontStr,
                  color: p.isHeading ? '#0F172A' : '#1E293B',
                  align: isTitle ? 'center' : 'left',
                });
                cursorY += lineH;
              }
              cursorY += paraGap;
            }

            const fs = wx.getFileSystemManager();
            const jpegPages = [];
            const previewImages = [];
            const stamp = Date.now();

            for (let pIdx = 0; pIdx < pages.length; pIdx++) {
              ctx.fillStyle = '#FFFFFF';
              ctx.fillRect(0, 0, W, H);

              for (const drawItem of pages[pIdx]) {
                ctx.font = drawItem.fontStr;
                ctx.fillStyle = drawItem.color;
                ctx.textAlign = drawItem.align;
                ctx.textBaseline = 'top';
                ctx.fillText(drawItem.text, drawItem.x, drawItem.y);
              }

              if (showPageNo) {
                ctx.font = '13px sans-serif';
                ctx.fillStyle = '#94A3B8';
                ctx.textAlign = 'center';
                ctx.fillText(`第 ${pIdx + 1} 页 / 共 ${pages.length} 页`, W / 2, H - 42);
              }

              // 复用主包成熟编码器：优先内存 toDataURL，回退 canvasToTempFilePath
              const jpegBuffer = await canvasHelper.encodeCanvasToArrayBuffer(node, 'jpg', 0.9);
              jpegPages.push({ jpegBuffer, width: W, height: H });

              // 保存前 3 页真实渲染图用于结果页实景预览
              if (pIdx < 3) {
                const previewPath = `${wx.env.USER_DATA_PATH}/pdf_prev_${stamp}_${pIdx}.jpg`;
                fs.writeFileSync(previewPath, jpegBuffer);
                previewImages.push(previewPath);
              }
            }

            resolve({ jpegPages, previewImages });
          } catch (e) {
            reject(e);
          }
        });
    });
  },

  async runPdfToWord() {
    const file = this.data.selectedFile;
    if (!file || !file.path) throw new Error('请先选择 PDF 文件');

    const fs = wx.getFileSystemManager();
    const pdfBuf = fs.readFileSync(file.path);
    this.setData({ processingText: '正在提取 PDF 文本...' });

    const extracted = extractPdfText(pdfBuf);
    if (extracted.isScanned) {
      throw new Error('该 PDF 为纯图片扫描件（无文本层），当前版本仅支持文本型 PDF 直接转 Word。');
    }

    this.setData({ processingText: '正在生成 Word 文档...' });
    const title = getBaseName(file.name);
    const docxBuffer = buildDocx({
      title,
      subtitle: `由文本型 PDF 本地转换 · 共 ${extracted.pageCount} 页 · ${extracted.charCount} 字`,
      paragraphs: extracted.paragraphs,
    });

    const outName = `${title}.docx`;
    const outPath = `${wx.env.USER_DATA_PATH}/doc_${Date.now()}.docx`;
    fs.writeFileSync(outPath, docxBuffer);

    return taskStore.saveTask({
      name: file.name,
      tool: 'PDF 转 Word',
      type: 'pdf-to-word',
      detail: `${extracted.paragraphs.length} 段 · ${formatFileSize(docxBuffer.byteLength)}`,
      outputPath: outPath,
      outputName: outName,
      fileType: 'docx',
      result: {
        kind: 'convert',
        file: file.name,
        output: outName,
        fileType: 'docx',
        outputPath: outPath,
        meta: `DOCX · ${extracted.paragraphs.length} 段 · ${formatFileSize(docxBuffer.byteLength)}`,
        preview: '提取内容预览',
        pageTitle: title,
        pageLines: extracted.paragraphs.slice(0, 15).map((p) => p.text),
        fullText: extracted.paragraphs.map((p) => p.text).join('\n\n'),
        note: '已将 PDF 文本层转换为标准可编辑 .docx 文档，支持预览、另存或复制全文。',
      },
    });
  },

  runPaperAnalysis(type) {
    const doc = this.readInputParagraphs();
    this.setData({ processingText: '正在深度分析段落...' });

    if (type === 'similarity') {
      const refParagraphs = this.readRefParagraphs();
      const report = analyzeSimilarity(doc.paragraphs, refParagraphs);
      return taskStore.saveTask({
        name: doc.fileName,
        tool: '论文相似度查重',
        type: 'similarity',
        detail: `${report.metricLabel} ${report.metricValue}`,
        result: Object.assign({ kind: 'report', file: doc.fileName, toolType: 'similarity' }, report),
      });
    }

    if (type === 'aigc') {
      const report = analyzeAigc(doc.paragraphs);
      return taskStore.saveTask({
        name: doc.fileName,
        tool: 'AIGC 痕迹检测',
        type: 'aigc',
        detail: `${report.metricLabel} ${report.metricValue} (${report.riskLevel})`,
        result: Object.assign({ kind: 'report', file: doc.fileName, toolType: 'aigc' }, report),
      });
    }

    const rev = generateRevisions(doc.paragraphs);
    return taskStore.saveTask({
      name: doc.fileName,
      tool: '论文修改建议',
      type: 'revision',
      detail: `共 ${rev.totalCount} 段 · ${rev.changedCount} 处可优化`,
      result: Object.assign({ kind: 'revision', file: doc.fileName, title: doc.title }, rev),
    });
  },
});
