const { EXAMPLES } = require('../../examples');
const exporter = require('../../../../services/exporter');
const taskStore = require('../../core/taskStore');
const { buildDocx } = require('../../core/docxCodec');

function normalizeExample(type) {
  const ex = EXAMPLES[type];
  if (!ex) return null;
  if (ex.output) {
    return Object.assign({ kind: 'convert', fileType: type === 'word-to-pdf' ? 'pdf' : 'docx' }, ex);
  }
  if (ex.report) {
    return Object.assign({ kind: 'report', toolType: type }, ex);
  }
  return {
    kind: 'revision',
    file: ex.file,
    title: '论文修改示例',
    totalCount: 1,
    changedCount: 1,
    items: [
      {
        id: 'ex_0',
        label: '第 1 段',
        original: ex.original,
        suggested: ex.suggested,
        hasChange: true,
        accepted: true,
        summary: '口语化表达转规范学术措辞，保留原引文',
      },
    ],
    note: ex.note,
  };
}

Page({
  data: {
    result: null,
    isPaper: false,
    isSample: false,
    desktopExport: false,
    filterMode: 'all',
    visibleParagraphs: [],
    revisionItems: [],
    acceptedCount: 0,
  },

  onLoad({ taskId, type } = {}) {
    let result = null;
    let isSample = false;

    if (taskId) {
      const task = taskStore.getTaskById(decodeURIComponent(taskId));
      if (task && task.result) {
        result = task.result;
      }
    }

    if (!result && type && Object.prototype.hasOwnProperty.call(EXAMPLES, type)) {
      result = normalizeExample(type);
      isSample = true;
    }

    if (!result) {
      wx.switchTab({ url: '/pages/documents/index' });
      return;
    }

    const isPaper = result.kind !== 'convert';
    const revisionItems = result.kind === 'revision' ? (result.items || []).map((it) => Object.assign({}, it)) : [];
    const acceptedCount = revisionItems.filter((it) => it.accepted).length;

    this.setData({
      result,
      isPaper,
      isSample,
      desktopExport: exporter.isDesktopExport(),
      visibleParagraphs: result.paragraphs || [],
      revisionItems,
      acceptedCount,
    });

    wx.setNavigationBarTitle({
      title: result.report || (result.kind === 'convert' ? '转换结果' : '论文修改建议'),
    });
  },

  onPreviewRenderedPage(e) {
    const idx = Number(e.currentTarget.dataset.index) || 0;
    const urls = (this.data.result && this.data.result.previewImages) || [];
    if (!urls.length) return;
    wx.previewImage({
      urls,
      current: urls[idx] || urls[0],
    });
  },

  onSwitchFilter(e) {
    const mode = e.currentTarget.dataset.filter || 'all';
    const all = (this.data.result && this.data.result.paragraphs) || [];
    const visibleParagraphs =
      mode === 'flagged' ? all.filter((p) => p.tone === 'danger' || p.tone === 'warning') : all;
    this.setData({ filterMode: mode, visibleParagraphs });
  },

  onOpenOutputFile() {
    const { outputPath, output, fileType } = this.data.result || {};
    if (!outputPath) {
      wx.showToast({ title: '请先在工具页生成正式文档', icon: 'none' });
      return;
    }
    wx.openDocument({
      filePath: outputPath,
      fileType: fileType || 'pdf',
      showMenu: true,
      fail: () => {
        wx.showModal({
          title: '文档已在本地生成',
          content: `文件名：${output}\n真机微信可直接预览并另存；当前环境可点击主按钮导出。\n路径：${outputPath}`,
          showCancel: false,
        });
      },
    });
  },

  async onShareOutputFile() {
    const { outputPath, output, fileType } = this.data.result || {};
    if (!outputPath) {
      wx.showToast({ title: '暂无可导出文件', icon: 'none' });
      return;
    }
    await exporter.deliverOriginalFile(outputPath, output || `document.${fileType || 'pdf'}`);
  },

  onCopyConvertedText() {
    const text = (this.data.result && this.data.result.fullText) || '';
    if (!text) return;
    wx.setClipboardData({
      data: text,
      success: () => wx.showToast({ title: '已复制全文', icon: 'success' }),
    });
  },

  onGoTasks() {
    wx.navigateTo({ url: '../tasks/index' });
  },

  async onExportReportDocx() {
    const r = this.data.result;
    if (!r) return;
    const paragraphs = [];
    for (const d of r.details || []) {
      paragraphs.push({ text: `${d.label}：${d.value}`, isHeading: false });
    }
    paragraphs.push({ text: r.section || '逐段分析结果', isHeading: true, level: 2 });
    for (const p of r.paragraphs || []) {
      paragraphs.push({ text: `${p.label} [${p.tag}]`, isHeading: true, level: 2 });
      paragraphs.push({ text: p.text, isHeading: false });
      if (p.source) paragraphs.push({ text: `分析说明：${p.source}`, isHeading: false });
    }

    const fileName = `${r.report || '论文分析报告'}_${Date.now()}.docx`;
    const buf = buildDocx({
      title: r.report || '论文分析报告',
      subtitle: `文稿：${r.file} · ${r.metricLabel}：${r.metricValue}`,
      paragraphs,
    });
    const written = exporter.writeCleanTempFile(buf, fileName);
    await exporter.deliverOriginalFile(written.filePath, fileName);
  },

  onCopyReportSummary() {
    const r = this.data.result;
    if (!r) return;
    const lines = [
      `${r.report}（${r.file}）`,
      `${r.metricLabel}：${r.metricValue}`,
      ...(r.details || []).map((d) => `${d.label}：${d.value}`),
    ];
    wx.setClipboardData({
      data: lines.join('\n'),
      success: () => wx.showToast({ title: '已复制报告摘要', icon: 'success' }),
    });
  },

  onToggleItemRevision(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const items = this.data.revisionItems.slice();
    if (!items[idx]) return;
    items[idx] = Object.assign({}, items[idx], { accepted: !items[idx].accepted });
    this.setData({
      revisionItems: items,
      acceptedCount: items.filter((it) => it.accepted).length,
    });
  },

  onToggleAllRevisions() {
    const shouldAccept = this.data.acceptedCount === 0;
    const items = this.data.revisionItems.map((it) =>
      Object.assign({}, it, { accepted: it.hasChange ? shouldAccept : false })
    );
    this.setData({
      revisionItems: items,
      acceptedCount: items.filter((it) => it.accepted).length,
    });
  },

  buildFinalRevisedParagraphs() {
    return this.data.revisionItems.map((it) => ({
      text: it.accepted ? it.suggested : it.original,
      isHeading: false,
    }));
  },

  async onExportRevisedDocx() {
    const paragraphs = this.buildFinalRevisedParagraphs();
    const title = (this.data.result && this.data.result.title) || '论文修订稿';
    const fileName = `${title}_修订版.docx`;
    const buf = buildDocx({
      title: `${title}（修订版）`,
      subtitle: `已应用 ${this.data.acceptedCount} 处学术润色建议`,
      paragraphs,
    });
    const written = exporter.writeCleanTempFile(buf, fileName);
    await exporter.deliverOriginalFile(written.filePath, fileName);
  },

  onCopyRevisedText() {
    const text = this.buildFinalRevisedParagraphs()
      .map((p) => p.text)
      .join('\n\n');
    wx.setClipboardData({
      data: text,
      success: () => wx.showToast({ title: '已复制修订全文', icon: 'success' }),
    });
  },
});
