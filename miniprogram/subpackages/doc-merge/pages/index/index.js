const { buildPdfFromJpegs } = require('../../../../core/pdfBuilder');
const canvasHelper = require('../../../../core/canvasHelper');
const watermarkGuard = require('../../../../core/watermarkGuard');
const unlockGate = require('../../../../services/unlockGate');
const exporter = require('../../../../services/exporter');

const QUALITY_MODES = [
  { key: 'COMPACT', label: '紧凑报名档', maxEdge: 1240, quality: 0.72, desc: '单页约120KB，适合限制总体积系统' },
  { key: 'HD', label: '清晰打印档', maxEdge: 1654, quality: 0.86, desc: '单页约280KB，适合打印存档' },
];

Page({
  data: {
    images: [],
    qualityModes: QUALITY_MODES,
    activeQualityKey: 'COMPACT',
    marginPt: 24,
    building: false,
    pdfReadyMeta: null,
    sessionId: '',
    showUnlockModal: false,
    abortTip: '',
    pendingAction: 'SHARE', // SHARE | OPEN
    unlockedProof: null,
    desktopExport: false,
  },

  onLoad() {
    this.setData({ desktopExport: exporter.isDesktopExport() });
  },

  onAddImages() {
    const remain = 9 - this.data.images.length;
    if (remain <= 0) {
      wx.showToast({ title: '单次最多合并 9 张图片', icon: 'none' });
      return;
    }
    wx.chooseMedia({
      count: remain,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['original'],
      success: (res) => {
        const added = (res.tempFiles || []).map((f, idx) => ({
          id: `img_${Date.now()}_${idx}`,
          path: f.tempFilePath,
        }));
        this.setData({
          images: this.data.images.concat(added),
          pdfReadyMeta: null,
          unlockedProof: null,
        });
      },
    });
  },

  onMoveUp(e) {
    const idx = Number(e.currentTarget.dataset.index);
    if (idx <= 0) return;
    const list = this.data.images.slice();
    const tmp = list[idx - 1];
    list[idx - 1] = list[idx];
    list[idx] = tmp;
    this.setData({ images: list, pdfReadyMeta: null });
  },

  onMoveDown(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const list = this.data.images.slice();
    if (idx < 0 || idx >= list.length - 1) return;
    const tmp = list[idx + 1];
    list[idx + 1] = list[idx];
    list[idx] = tmp;
    this.setData({ images: list, pdfReadyMeta: null });
  },

  onRemoveImg(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const list = this.data.images.slice();
    list.splice(idx, 1);
    this.setData({ images: list, pdfReadyMeta: null });
  },

  onPickQuality(e) {
    this.setData({ activeQualityKey: e.currentTarget.dataset.key, pdfReadyMeta: null });
  },

  getWorkCanvas() {
    return new Promise((resolve) => {
      wx.createSelectorQuery()
        .in(this)
        .select('#pdfCanvas')
        .fields({ node: true })
        .exec((res) => resolve(res && res[0] && res[0].node));
    });
  },

  async onBuildPdf() {
    if (this.data.building) return;
    if (this.data.images.length === 0) {
      wx.showToast({ title: '请先添加需要合并的图片', icon: 'none' });
      return;
    }

    const qCfg = QUALITY_MODES.find((m) => m.key === this.data.activeQualityKey) || QUALITY_MODES[0];
    this.setData({ building: true });
    wx.showLoading({ title: '本地编码 PDF 中...', mask: true });

    try {
      const canvas = await this.getWorkCanvas();
      const ctx = canvas.getContext('2d');
      const pages = [];

      for (const item of this.data.images) {
        const img = await canvasHelper.loadCanvasImage(canvas, item.path);
        const scale = Math.min(1, qCfg.maxEdge / Math.max(img.width, img.height));
        const w = Math.max(32, Math.round(img.width * scale));
        const h = Math.max(32, Math.round(img.height * scale));
        canvas.width = w;
        canvas.height = h;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);

        const jpegBuffer = await canvasHelper.encodeCanvasToArrayBuffer(canvas, 'jpg', qCfg.quality);
        pages.push({ jpegBuffer, width: w, height: h });
      }

      const pdfBuffer = buildPdfFromJpegs(pages, { marginPt: this.data.marginPt });
      const sizeKB = Number((pdfBuffer.byteLength / 1024).toFixed(1));
      const sessionId = `pdf_${Date.now()}`;
      const fileName = `合并材料_${pages.length}页_${sizeKB}KB.pdf`;

      watermarkGuard.storeCleanBuffer({
        sessionId,
        arrayBuffer: pdfBuffer,
        meta: { pageCount: pages.length, sizeKB, fileName },
      });

      this.setData({
        sessionId,
        pdfReadyMeta: { pageCount: pages.length, sizeKB, fileName },
        unlockedProof: null,
      });
      wx.hideLoading();
    } catch (err) {
      wx.hideLoading();
      wx.showToast({ title: err.message || '生成 PDF 失败', icon: 'none' });
    } finally {
      this.setData({ building: false });
    }
  },

  async onRequestDeliver(e) {
    const action = e.currentTarget.dataset.action || 'SHARE';
    this.setData({ pendingAction: action, abortTip: '' });

    if (this.data.unlockedProof && this.data.unlockedProof.allowed) {
      await this.deliverPdf(this.data.unlockedProof, action);
      return;
    }

    const app = getApp();
    const direct = await unlockGate.checkDirectPass(app);
    if (direct && direct.allowed) {
      this.setData({ unlockedProof: direct });
      await this.deliverPdf(direct, action);
      return;
    }
    this.setData({ showUnlockModal: true });
  },

  async onConfirmWatchAd(e) {
    const mockOutcome = (e && e.detail && e.detail.mockOutcome) || '';
    const res = await unlockGate.unlockByRewardVideo(mockOutcome);
    if (!res || !res.allowed) {
      this.setData({ abortTip: (res && res.message) || '请完整观看激励视频后导出 PDF' });
      return;
    }
    this.setData({ showUnlockModal: false, unlockedProof: res });
    await this.deliverPdf(res, this.data.pendingAction);
  },

  onCloseUnlockModal() {
    this.setData({ showUnlockModal: false });
  },

  async deliverPdf(proof, action) {
    try {
      const pdfBuf = watermarkGuard.releaseCleanBuffer(this.data.sessionId, proof);
      const { fileName } = this.data.pdfReadyMeta;
      const written = exporter.writeCleanTempFile(pdfBuf, fileName);

      if (action === 'OPEN') {
        wx.openDocument({
          filePath: written.filePath,
          fileType: 'pdf',
          showMenu: true,
          fail: () => {
            wx.showModal({
              title: 'PDF 已在本地生成',
              content: `已生成标准 PDF 文件：${fileName}（真机可直接预览并另存到手机文件管理）。`,
              showCancel: false,
            });
          },
        });
      } else {
        await exporter.deliverOriginalFile(written.filePath, fileName);
      }
    } catch (err) {
      wx.showToast({ title: err.message || '导出失败', icon: 'none' });
    }
  },
});
