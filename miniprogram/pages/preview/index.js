const watermarkGuard = require('../../core/watermarkGuard');
const unlockGate = require('../../services/unlockGate');
const exporter = require('../../services/exporter');
const adManager = require('../../services/adManager');
const historyStore = require('../../services/historyStore');
const { BG_COLORS, getBgColorByKey } = require('../../config/bgColors');
const { getPhotoProgress, queryPhotoCanvases, runPhotoPipeline } = require('../../core/imagePipeline');
const { getFormalStyle, getFormalStyles } = require('../../config/formalStyles');
const { PRINT_TEMPLATES, computeSixInchLayout } = require('../../core/sixInchLayout');
const { packPhotos } = require('../../core/photoZip');

Page({
  data: {
    session: null,
    checkItems: [],
    allPassed: true,
    showUnlockModal: false,
    abortTip: '',
    pendingChannel: 'ALBUM',
    unlockedProof: null,
    isVip: false,
    enablePay: false,
    desktopExport: false,
    openingLayout: false,
    portrait: false,
    showingSource: false,
    zoomed: false,
    activeBgKey: 'KEEP',
    bgColors: BG_COLORS,
    changingBgLabel: '',
    exporting: false,
    viewTab: 'photo',
    printPreview: null,
    showBatch: false,
    batchChecks: { WHITE: true, BLUE: true, RED: true },
    batchStatus: '',
    outfitTip: '',
    outfitStyles: getFormalStyles(''),
    outfitGroup: '',
    autoOutfitGroup: false,
    activeOutfitId: 'original',
    processingTitle: '',
    processingSteps: [],
    processingStep: -1,
  },

  onLoad() {
    const app = getApp();
    const session = app && app.globalData && app.globalData.dualBufferSession;
    if (!session) {
      wx.switchTab({ url: '/pages/home/index' });
      return;
    }
    this._photoInput = app.globalData.photoPreviewInput;
    const portrait = Boolean(this._photoInput && session.sourcePreviewPath);
    const savedGroup = this._photoInput && this._photoInput.outfitGroup;
    const currentStyle = getFormalStyle(session.meta.outfitId || session.meta.formalWear);
    const outfitGroup = currentStyle.group || savedGroup || '';
    if (portrait) wx.setNavigationBarTitle({ title: '检查与保存' });
    this.setData({
      portrait,
      isVip: Boolean(app.globalData.userState && app.globalData.userState.isVip),
      enablePay: Boolean(app.globalData.remoteConfig && app.globalData.remoteConfig.enableVirtualPay),
      desktopExport: exporter.isDesktopExport(),
      outfitGroup,
      outfitStyles: getFormalStyles(outfitGroup),
      autoOutfitGroup: Boolean(savedGroup && this._photoInput.autoOutfitGroup),
    });
    this.displaySession(session);
  },

  onShow() {
    const { portrait, session } = this.data;
    // 排版使用同一缓冲仓。从排版返回后按当前构图补回电子照会话。
    if (portrait && session && !watermarkGuard.peekMetrics(session.sessionId)) {
      return this.refreshPortrait(session.meta.bgColorKey);
    }
  },

  onUnload() {
    this._unloaded = true;
  },

  displaySession(session) {
    const m = session.meta;
    const fmtUpper = String(m.format || 'jpg').toUpperCase();
    const checkItems = [
      { label: '尺寸', value: `${m.widthPx} × ${m.heightPx} px`, pass: true },
      {
        label: '大小',
        value: `${m.actualKB} KB${m.withinRange ? '' : `（目标 ${m.minKB}–${m.maxKB} KB）`}`,
        pass: Boolean(m.withinRange),
      },
      {
        label: '分辨率',
        value: `${m.dpi} DPI${m.targetDpi && m.dpi !== m.targetDpi ? `（目标 ${m.targetDpi} DPI）` : ''}`,
        pass: Boolean(m.dpiVerified !== undefined ? m.dpiVerified : m.dpi >= (m.targetDpi || 300)),
      },
      { label: '格式', value: fmtUpper, pass: fmtUpper === 'JPG' || fmtUpper === 'PNG' },
    ];

    const template = this.data.portrait && PRINT_TEMPLATES.find((item) => (
      item.widthPx === m.widthPx && item.heightPx === m.heightPx
    ));
    const sheet = template && computeSixInchLayout(template.id);
    const printPreview = sheet ? {
      id: template.id,
      label: template.label,
      landscape: sheet.paperWidth > sheet.paperHeight,
      heightPct: 100 * sheet.paperHeight / sheet.paperWidth,
      slots: sheet.placements.map((slot, id) => ({
        id,
        x: 100 * slot.x / sheet.paperWidth,
        y: 100 * slot.y / sheet.paperHeight,
        w: 100 * slot.width / sheet.paperWidth,
        h: 100 * slot.height / sheet.paperHeight,
      })),
    } : null;

    this.setData({
      session,
      checkItems,
      allPassed: checkItems.every((i) => i.pass),
      activeBgKey: m.bgColorKey || 'KEEP',
      activeOutfitId: getFormalStyle(m.outfitId || m.formalWear).id,
      printPreview,
    });
  },

  onCompare(e) {
    this.setData({ showingSource: e.currentTarget.dataset.view === 'source' });
  },

  onToggleZoom() {
    this.setData({ zoomed: !this.data.zoomed });
  },

  onViewTab(e) {
    this.setData({ viewTab: e.currentTarget.dataset.tab === 'print' ? 'print' : 'photo' });
  },

  onToggleBatch() {
    if (!this.data.exporting) this.setData({ showBatch: !this.data.showBatch });
  },

  onBatchKeys(e) {
    if (this.data.exporting) return;
    const batchChecks = {};
    for (const key of e.detail.value) batchChecks[key] = true;
    this.setData({ batchChecks });
  },

  onPreviewZoom() {
    const { session, showingSource } = this.data;
    const { sourcePreviewPath, watermarkPreviewPath } = session;
    wx.previewImage({
      current: showingSource && sourcePreviewPath ? sourcePreviewPath : watermarkPreviewPath,
      urls: sourcePreviewPath ? [sourcePreviewPath, watermarkPreviewPath] : [watermarkPreviewPath],
    });
  },

  onChangeBg(e) {
    const key = e.currentTarget.dataset.key;
    if (key === this.data.activeBgKey && watermarkGuard.peekMetrics(this.data.session.sessionId)) {
      this.setData({ showingSource: false });
      return;
    }
    return this.refreshPortrait(key);
  },

  onChangeOutfit(e) {
    const { id, group } = getFormalStyle(e.currentTarget.dataset.outfit);
    if (group && group !== this.data.outfitGroup) return;
    if (id === this.data.activeOutfitId) return;
    return this.refreshPortrait(this.data.activeBgKey, id);
  },

  async onOutfitGroup(e) {
    const { group } = e.currentTarget.dataset;
    if (!this._photoInput || this.data.changingBgLabel || this.data.exporting || this.data.openingLayout
      || (group !== 'men' && group !== 'women')) return;
    if (getFormalStyle(this.data.activeOutfitId).group && group !== this.data.outfitGroup) {
      await this.refreshPortrait(this.data.activeBgKey, 'original');
      if (this._unloaded || this.data.activeOutfitId !== 'original') return;
    }
    this._photoInput.outfitGroup = group;
    this._photoInput.autoOutfitGroup = false;
    this.setData({ outfitGroup: group, outfitStyles: getFormalStyles(group), autoOutfitGroup: false, outfitTip: '' });
  },

  async refreshPortrait(key, outfitId = this.data.activeOutfitId) {
    if (!this._photoInput || this.data.changingBgLabel || this.data.exporting || this.data.openingLayout) return;
    const previous = this.data.session;
    const bg = getBgColorByKey(key);
    const style = getFormalStyle(outfitId);
    const outfitChanged = style.id !== this.data.activeOutfitId;
    const input = { ...this._photoInput, bgColorKey: bg.key, outfitId: style.id };
    const processingSteps = getPhotoProgress(input);
    this.setData({
      changingBgLabel: outfitChanged ? style.name : bg.label,
      processingTitle: outfitChanged ? `正在应用${style.name}` : `正在生成${bg.label}照片`,
      processingSteps,
      processingStep: -1,
      outfitTip: '',
    });
    try {
      const canvases = await queryPhotoCanvases(this);
      const result = await runPhotoPipeline({
        ...input,
        ...canvases,
        portraitPreview: true,
        canPublish: () => !this._unloaded,
        onProgress: (stage) => {
          if (this._unloaded) return;
          return new Promise((resolve) => this.setData({ processingStep: processingSteps.indexOf(stage) }, resolve));
        },
      });
      if (!result) return;
      result.sourcePreviewPath = previous.sourcePreviewPath;
      result.modeKey = previous.modeKey;
      result.historyKind = previous.historyKind;
      result.specSnapshot = previous.specSnapshot;
      this._photoInput.bgColorKey = bg.key;
      this._photoInput.outfitId = style.id;
      getApp().globalData.dualBufferSession = result;
      this.displaySession(result);
      this.setData({
        showingSource: false,
        unlockedProof: previous.meta.bgColorKey === bg.key && !outfitChanged ? this.data.unlockedProof : null,
      });
    } catch (err) {
      if (!this._unloaded) {
        if (outfitChanged) this.setData({ outfitTip: err.message || '暂时无法贴合这张照片，请重试' });
        else wx.showToast({ title: err.message || '换底失败，请重试', icon: 'none' });
      }
    } finally {
      if (!this._unloaded) this.setData({ changingBgLabel: '', processingStep: -1 });
    }
  },

  onBackToEditor() {
    wx.navigateBack();
  },

  async onRequestExport(e) {
    if (this.data.changingBgLabel || this.data.exporting || this.data.openingLayout) return;
    const channel = e.currentTarget.dataset.channel || 'ALBUM';
    if (channel === 'BATCH' && Object.keys(this.data.batchChecks).length < 2) {
      wx.showToast({ title: '请选择至少两种底色', icon: 'none' });
      return;
    }
    this.setData({ pendingChannel: channel, abortTip: '', exporting: true });
    try {
      const proof = this.data.unlockedProof || await unlockGate.checkDirectPass(getApp());
      if (proof && proof.allowed) {
        this.setData({ unlockedProof: proof });
        await this.executeDelivery(proof, channel);
      } else {
        this.setData({ showUnlockModal: true });
      }
    } catch (err) {
      wx.showToast({ title: err.message || '无法保存，请重试', icon: 'none' });
    } finally {
      if (!this._unloaded) this.setData({ exporting: false });
    }
  },

  async onConfirmWatchAd(e) {
    if (this.data.exporting || this.data.changingBgLabel) return;
    this.setData({ exporting: true });
    try {
      const mockOutcome = (e && e.detail && e.detail.mockOutcome) || '';
      const unlockRes = await unlockGate.unlockByRewardVideo(mockOutcome);
      if (!unlockRes || !unlockRes.allowed) {
        this.setData({ abortTip: (unlockRes && unlockRes.message) || '尚未完成解锁，请完整观看视频后导出' });
        return;
      }

      this.setData({ showUnlockModal: false, abortTip: '', unlockedProof: unlockRes });
      await this.executeDelivery(unlockRes, this.data.pendingChannel);
    } catch (err) {
      if (!this._unloaded) this.setData({ abortTip: err.message || '解锁失败，请重试' });
    } finally {
      if (!this._unloaded) this.setData({ exporting: false });
    }
  },

  onCloseUnlockModal() {
    this.setData({ showUnlockModal: false });
  },

  async executeDelivery(proof, channel) {
    try {
      const { session } = this.data;
      const cleanBuffer = watermarkGuard.releaseCleanBuffer(session.sessionId, proof);
      if (channel === 'BATCH') {
        await this.deliverColorSet(session, cleanBuffer);
        return;
      }
      const ext = session.meta.format === 'png' ? 'png' : 'jpg';
      const outfit = session.meta.formalWear ? `_${getFormalStyle(session.meta.outfitId || session.meta.formalWear).name}` : '';
      const passed = Boolean(session.meta.withinRange) && session.meta.dpiVerified !== false;
      const fileName = `${passed ? '达标图' : '证件照'}${outfit}_${session.meta.widthPx}x${session.meta.heightPx}_${session.meta.actualKB}KB_${session.meta.dpi}DPI.${ext}`;

      const written = exporter.writeCleanTempFile(cleanBuffer, fileName);

      let delivered = false;
      if (channel === 'PC_FILE') {
        const res = await exporter.deliverOriginalFile(written.filePath, fileName);
        delivered = Boolean(res && res.ok);
      } else {
        const res = await exporter.saveToPhotosAlbum(written.filePath);
        delivered = Boolean(res && res.ok);
        if (delivered) {
          wx.showToast({ title: `已保存 (${session.meta.actualKB}KB)`, icon: 'success' });
        }
      }
      // 导出真正成功后才记历史，取消/失败不留假记录。
      if (delivered) {
        historyStore.recordHistory({
          kind: session.historyKind || 'IMAGE_TOOL',
          modeKey: session.modeKey || 'ALL_IN_ONE',
          title: (session.specSnapshot && session.specSnapshot.name) || '自定义规格',
          summary: `${session.meta.widthPx}×${session.meta.heightPx}px · ${session.meta.actualKB}KB · ${session.meta.dpi}DPI`,
          spec: session.specSnapshot || session.meta,
          bgColorKey: session.meta.bgColorKey || 'KEEP',
        });
      }
    } catch (err) {
      wx.showToast({ title: err.message || '导出失败', icon: 'none' });
    }
  },

  async deliverColorSet(session, cleanBuffer) {
    const colors = BG_COLORS.filter((item) => this.data.batchChecks[item.key]);
    const canvases = await queryPhotoCanvases(this);
    const files = [];
    try {
      for (const [index, bg] of colors.entries()) {
        if (this._unloaded) return;
        this.setData({ batchStatus: `正在生成 ${index + 1}/${colors.length} · ${bg.label}` });
        let buffer = cleanBuffer;
        if (bg.key !== session.meta.bgColorKey) {
          const result = await runPhotoPipeline({
            ...this._photoInput,
            ...canvases,
            bgColorKey: bg.key,
            outfitId: this.data.activeOutfitId,
            exportOnly: true,
          });
          if (session.meta.format !== 'png' && !result.meta.withinRange) {
            throw new Error(`${bg.label}超出目标大小，请调整文件大小后重试`);
          }
          buffer = result.buffer;
        }
        files.push({ name: `${bg.key.toLowerCase()}.${session.meta.format}`, buffer });
      }
      if (this._unloaded) return;
      this.setData({ batchStatus: '正在打包照片' });
      const outfit = session.meta.formalWear ? `_${getFormalStyle(session.meta.outfitId || session.meta.formalWear).name}` : '';
      const name = `多底色证件照${outfit}_${session.meta.widthPx}x${session.meta.heightPx}.zip`;
      const file = exporter.writeCleanTempFile(packPhotos(files), name);
      await exporter.deliverOriginalFile(file.filePath, name);
    } finally {
      if (!this._unloaded) this.setData({ batchStatus: '' });
    }
  },

  async onGoSixInchPrint() {
    if (this.data.openingLayout || this.data.changingBgLabel || this.data.exporting) return;
    this.setData({ openingLayout: true });
    try {
      const app = getApp();
      const { session, unlockedProof } = this.data;
      const proof = unlockedProof && unlockedProof.allowed ? unlockedProof : await unlockGate.checkDirectPass(app);
      if (!proof || !proof.allowed) {
        wx.showToast({ title: '请先解锁照片，再用于冲印排版', icon: 'none' });
        return;
      }
      this.setData({ unlockedProof: proof });
      const cleanBuffer = watermarkGuard.releaseCleanBuffer(session.sessionId, proof);
      const ext = session.meta.format === 'png' ? 'png' : 'jpg';
      // 模拟器的 Canvas 无法加载含中文文件名的沙盒图片。
      const printPhotoPath = `${wx.env.USER_DATA_PATH}/print-source.${ext}`;
      wx.getFileSystemManager().writeFileSync(printPhotoPath, cleanBuffer);
      app.globalData.pendingPrintPhotoPath = printPhotoPath;
      app.globalData.pendingPrintTemplateId = this.data.printPreview && this.data.printPreview.id;
      wx.navigateTo({ url: '/subpackages/print-layout/pages/index/index' });
    } catch (err) {
      wx.showToast({ title: err.message || '导入排版失败', icon: 'none' });
    } finally {
      this.setData({ openingLayout: false });
    }
  },

  onMakeAnother() {
    const app = getApp();
    adManager.tryShowTransitionInterstitial(app);
    watermarkGuard.clearVault();
    wx.switchTab({ url: '/pages/home/index' });
  },
});
