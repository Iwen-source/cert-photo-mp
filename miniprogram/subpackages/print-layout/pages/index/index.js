const {
  PRINT_TEMPLATES,
  computeSixInchLayout,
  computeA4IdCardLayout,
  drawCropCrosshairs,
  drawAntiTheftText,
} = require('../../layoutEngine');
const canvasHelper = require('../../../../core/canvasHelper');
const { injectDpi } = require('../../../../core/dpiInjector');
const watermarkGuard = require('../../../../core/watermarkGuard');
const unlockGate = require('../../../../services/unlockGate');
const exporter = require('../../../../services/exporter');

Page({
  data: {
    tab: 'SIX_INCH', // SIX_INCH | A4_WATERMARK
    templates: PRINT_TEMPLATES,
    activeTplId: '1inch_8',
    photoPath: '',
    frontCardPath: '',
    backCardPath: '',
    antiTheftText: '仅供办理相关业务核验使用 他用无效',
    antiTheftColor: 'rgba(220, 38, 38, 0.26)',
    previewImgPath: '',
    sessionId: '',
    outputFileName: '',
    generating: false,
    showUnlockModal: false,
    abortTip: '',
    pendingChannel: 'ALBUM',
    unlockedProof: null,
    desktopExport: false,
  },

  onLoad() {
    this.setData({ desktopExport: exporter.isDesktopExport() });
    const app = getApp();
    if (app && app.globalData && app.globalData.pendingPrintPhotoPath) {
      const initPath = app.globalData.pendingPrintPhotoPath;
      const template = PRINT_TEMPLATES.find((item) => item.id === app.globalData.pendingPrintTemplateId);
      app.globalData.pendingPrintPhotoPath = '';
      app.globalData.pendingPrintTemplateId = '';
      this._autoLayout = Boolean(template);
      this.setData({ tab: 'SIX_INCH', photoPath: initPath, activeTplId: template ? template.id : this.data.activeTplId });
    }
  },

  onReady() {
    if (this._autoLayout) return this.onGenerateLayout();
  },

  onSwitchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    this.setData({ tab, previewImgPath: '', sessionId: '', unlockedProof: null });
  },

  onSelectTpl(e) {
    if (this.data.generating) return;
    this.setData({ activeTplId: e.currentTarget.dataset.id, previewImgPath: '', sessionId: '', unlockedProof: null });
  },

  onPickImage(e) {
    const target = e.currentTarget.dataset.target;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['original'],
      success: (res) => {
        const path = res.tempFiles && res.tempFiles[0] && res.tempFiles[0].tempFilePath;
        if (path) {
          this.setData({ [target]: path, previewImgPath: '', unlockedProof: null });
        }
      },
    });
  },

  onWatermarkInput(e) {
    this.setData({ antiTheftText: e.detail.value || '' });
  },

  onPickWmColor(e) {
    this.setData({ antiTheftColor: e.currentTarget.dataset.color });
  },

  getWorkCanvas() {
    return new Promise((resolve) => {
      wx.createSelectorQuery()
        .in(this)
        .select('#layoutCanvas')
        .fields({ node: true })
        .exec((res) => resolve(res && res[0] && res[0].node));
    });
  },

  drawCoverImage(ctx, img, dx, dy, dw, dh) {
    const targetRatio = dw / dh;
    const srcRatio = img.width / img.height;
    let sx = 0;
    let sy = 0;
    let sw = img.width;
    let sh = img.height;
    if (srcRatio > targetRatio) {
      sw = img.height * targetRatio;
      sx = (img.width - sw) * 0.5;
    } else {
      sh = img.width / targetRatio;
      sy = (img.height - sh) * 0.3;
    }
    ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
  },

  async onGenerateLayout() {
    if (this.data.generating) return;
    const { tab, activeTplId, photoPath, frontCardPath, backCardPath, antiTheftText, antiTheftColor } = this.data;

    if (tab === 'SIX_INCH' && !photoPath) {
      wx.showToast({ title: '请先选择一张寸照', icon: 'none' });
      return;
    }
    if (tab === 'A4_WATERMARK' && !frontCardPath && !backCardPath) {
      wx.showToast({ title: '请至少选择一张证件图片', icon: 'none' });
      return;
    }

    this.setData({ generating: true });
    wx.showLoading({ title: '本地合成排版中...', mask: true });

    try {
      const canvas = await this.getWorkCanvas();
      const ctx = canvas.getContext('2d');
      let targetDpi = 300;
      let fileName = '';

      if (tab === 'SIX_INCH') {
        const layout = computeSixInchLayout(activeTplId);
        targetDpi = layout.dpi;
        canvas.width = layout.paperWidth;
        canvas.height = layout.paperHeight;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const img = await canvasHelper.loadCanvasImage(canvas, photoPath);
        drawCropCrosshairs(ctx, layout.placements);
        for (const box of layout.placements) {
          this.drawCoverImage(ctx, img, box.x, box.y, box.width, box.height);
        }
        fileName = `六寸冲印_${layout.count}张版_300DPI.jpg`;
      } else {
        const a4 = computeA4IdCardLayout();
        targetDpi = a4.dpi;
        canvas.width = a4.paperWidth;
        canvas.height = a4.paperHeight;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        if (frontCardPath) {
          const fImg = await canvasHelper.loadCanvasImage(canvas, frontCardPath);
          this.drawCoverImage(ctx, fImg, a4.frontSlot.x, a4.frontSlot.y, a4.frontSlot.width, a4.frontSlot.height);
          drawAntiTheftText(ctx, a4.frontSlot.x, a4.frontSlot.y, a4.frontSlot.width, a4.frontSlot.height, antiTheftText, antiTheftColor);
        }
        if (backCardPath) {
          const bImg = await canvasHelper.loadCanvasImage(canvas, backCardPath);
          this.drawCoverImage(ctx, bImg, a4.backSlot.x, a4.backSlot.y, a4.backSlot.width, a4.backSlot.height);
          drawAntiTheftText(ctx, a4.backSlot.x, a4.backSlot.y, a4.backSlot.width, a4.backSlot.height, antiTheftText, antiTheftColor);
        }
        fileName = `证件A4原大排版_带防盗水印.jpg`;
      }

      // 编码高清无水印排版图并注入真实 DPI，锁入私有双缓冲仓
      const rawJpeg = await canvasHelper.encodeCanvasToArrayBuffer(canvas, 'jpg', 0.93);
      const dpiBuffer = injectDpi(rawJpeg, targetDpi);
      const sessionId = `layout_${Date.now()}`;
      watermarkGuard.storeCleanBuffer({
        sessionId,
        arrayBuffer: dpiBuffer,
        meta: { dpi: targetDpi, bytes: dpiBuffer.byteLength },
      });

      // 绘制预览防截屏样张遮罩后输出给界面预览
      watermarkGuard.drawBakedWatermark(ctx, canvas.width, canvas.height, '排版预览样张 · 解锁导出高清版');
      const previewImgPath = await canvasHelper.canvasToTempPath(canvas, 'jpg', 0.85);

      this.setData({
        previewImgPath,
        sessionId,
        outputFileName: fileName,
        unlockedProof: null,
      });
      wx.hideLoading();
    } catch (err) {
      wx.hideLoading();
      wx.showToast({ title: err.message || '排版失败', icon: 'none' });
    } finally {
      this.setData({ generating: false });
    }
  },

  async onExportTap(e) {
    const channel = e.currentTarget.dataset.channel || 'ALBUM';
    this.setData({ pendingChannel: channel, abortTip: '' });

    if (this.data.unlockedProof && this.data.unlockedProof.allowed) {
      await this.deliverResult(this.data.unlockedProof, channel);
      return;
    }

    const app = getApp();
    const direct = await unlockGate.checkDirectPass(app);
    if (direct && direct.allowed) {
      this.setData({ unlockedProof: direct });
      await this.deliverResult(direct, channel);
      return;
    }
    this.setData({ showUnlockModal: true });
  },

  async onConfirmWatchAd(e) {
    const mockOutcome = (e && e.detail && e.detail.mockOutcome) || '';
    const res = await unlockGate.unlockByRewardVideo(mockOutcome);
    if (!res || !res.allowed) {
      this.setData({ abortTip: (res && res.message) || '请完整观看视频后导出高清排版图' });
      return;
    }
    this.setData({ showUnlockModal: false, unlockedProof: res });
    await this.deliverResult(res, this.data.pendingChannel);
  },

  onCloseUnlockModal() {
    this.setData({ showUnlockModal: false });
  },

  async deliverResult(proof, channel) {
    try {
      const cleanBuf = watermarkGuard.releaseCleanBuffer(this.data.sessionId, proof);
      const written = exporter.writeCleanTempFile(cleanBuf, this.data.outputFileName);
      if (channel === 'PC_FILE') {
        await exporter.deliverOriginalFile(written.filePath, this.data.outputFileName);
      } else {
        const res = await exporter.saveToPhotosAlbum(written.filePath);
        if (res.ok) wx.showToast({ title: '已保存高清排版图', icon: 'success' });
      }
    } catch (err) {
      wx.showToast({ title: err.message || '导出失败', icon: 'none' });
    }
  },
});
