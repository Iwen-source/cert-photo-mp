const { BG_COLORS, getBgColorByKey } = require('../../config/bgColors');
const { TOOL_MODES, getToolMode } = require('../../config/toolModes');
const { PHOTO_SPECS } = require('../../config/photoSpecs');
const { getPhotoProgress, queryPhotoCanvases, runPhotoPipeline } = require('../../core/imagePipeline');
const { recommendOutfitGroup } = require('../../core/outfitRecommendation');

const MODE_TABS = [
  TOOL_MODES.ALL_IN_ONE,
  TOOL_MODES.ID_PHOTO,
  TOOL_MODES.COMPRESS_KB,
  TOOL_MODES.RESIZE_PX,
  TOOL_MODES.FORMAT_DPI,
];

Page({
  data: {
    modeTabs: MODE_TABS,
    modeKey: 'ALL_IN_ONE',
    modeConfig: TOOL_MODES.ALL_IN_ONE,
    imageSrc: '',
    spec: null,
    bgColors: BG_COLORS,
    activeBgKey: 'KEEP',
    activeBgHex: 'transparent',
    bgTolerance: 34,
    guidedPortrait: false,
    showAdvanced: false,
    processing: false,
    processingSteps: [],
    processingStep: -1,
  },

  onLoad(options = {}) {
    const app = getApp();
    const preset = options.specId === 'custom_px'
      ? Object.assign({}, PHOTO_SPECS[0], { id: 'custom_px', name: '自定义证件照' })
      : PHOTO_SPECS.find((item) => item.id === options.specId);
    const draft = preset
      ? { modeKey: 'ID_PHOTO', spec: preset, bgColorKey: options.bg }
      : (app && app.globalData && app.globalData.activeDraft) || {};
    if (!draft.spec || (!preset && !draft.sourceImagePath)) {
      wx.switchTab({ url: '/pages/home/index' });
      return;
    }
    const modeConfig = getToolMode(draft.modeKey || 'ALL_IN_ONE');
    const bgItem = getBgColorByKey(draft.bgColorKey || 'KEEP');
    const spec = Object.assign({ dpi: 300, format: 'jpg' }, draft.spec);
    const guidedPortrait = modeConfig.key === 'ID_PHOTO';
    if (guidedPortrait && draft.sourceImagePath) {
      this._outfitRecommendation = recommendOutfitGroup(draft.sourceImagePath);
    }

    wx.setNavigationBarTitle({ title: guidedPortrait ? '制作证件照' : modeConfig.title });
    this.setData({
      modeKey: modeConfig.key,
      modeConfig,
      imageSrc: draft.sourceImagePath || '',
      spec,
      guidedPortrait,
      showAdvanced: spec.id === 'custom_px',
      activeBgKey: bgItem.key,
      activeBgHex: bgItem.hex,
    });
  },

  onChoosePortrait(e) {
    if (this._choosingPortrait || this.data.processing) return;
    const source = e.currentTarget.dataset.source;
    this._choosingPortrait = true;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: [source],
      sizeType: ['original'],
      success: (res) => {
        const imageSrc = res.tempFiles && res.tempFiles[0] && res.tempFiles[0].tempFilePath;
        if (imageSrc && !this._unloaded) {
          this._previewInput = null;
          this._outfitRecommendation = recommendOutfitGroup(imageSrc);
          this.setData({ imageSrc });
        }
      },
      fail: (err) => {
        if (/cancel|取消/i.test((err && err.errMsg) || '')) return;
        wx.showToast({ title: source === 'camera' ? '无法拍照，请从相册选择' : '无法打开相册，请重试', icon: 'none' });
      },
      complete: () => { this._choosingPortrait = false; },
    });
  },

  onShow() {
    const input = this._previewInput;
    if (!input || input.sourceImagePath !== this.data.imageSrc || input.bgColorKey === this.data.activeBgKey) return;
    const bg = getBgColorByKey(input.bgColorKey);
    this.setData({ activeBgKey: bg.key, activeBgHex: bg.hex });
  },

  onUnload() {
    this._unloaded = true;
    if (this.data.processing && !this.data.guidedPortrait) wx.hideLoading();
  },

  onToggleAdvanced() {
    this.setData({ showAdvanced: !this.data.showAdvanced });
  },

  onSwitchMode(e) {
    const key = e.currentTarget.dataset.key;
    const modeConfig = getToolMode(key);
    wx.setNavigationBarTitle({ title: modeConfig.title });
    this.setData({ modeKey: key, modeConfig });
  },

  onPickBg(e) {
    const key = e.currentTarget.dataset.key;
    const item = getBgColorByKey(key);
    this.setData({
      activeBgKey: item.key,
      activeBgHex: item.hex,
    });
  },

  onToleranceChange(e) {
    this.setData({ bgTolerance: Number(e.detail.value || 34) });
  },

  onNumFieldInput(e) {
    const field = e.currentTarget.dataset.field;
    const val = Number(e.detail.value);
    if (!Number.isNaN(val)) {
      this.setData({ [`spec.${field}`]: val });
    }
  },

  onPickFormat(e) {
    const fmt = e.currentTarget.dataset.fmt;
    this.setData({ 'spec.format': fmt });
  },

  onPickDpi(e) {
    const dpi = Number(e.currentTarget.dataset.dpi);
    this.setData({ 'spec.dpi': dpi });
  },

  async onGeneratePreview() {
    if (this.data.processing || !this.data.imageSrc) return;
    const { spec, imageSrc, activeBgKey, bgTolerance, modeConfig, guidedPortrait } = this.data;

    if (modeConfig.showPixelInputs) {
      if (!spec.widthPx || spec.widthPx < 50 || spec.widthPx > 2400 || !spec.heightPx || spec.heightPx < 50 || spec.heightPx > 2400) {
        wx.showToast({ title: '像素宽高需在 50 ~ 2400 px 之间', icon: 'none' });
        return;
      }
    }
    if (modeConfig.showKbInputs && spec.maxKB < spec.minKB + 2) {
      wx.showToast({ title: '最大KB至少需比最小KB大 2KB', icon: 'none' });
      return;
    }

    const previous = guidedPortrait && this._previewInput && this._previewInput.sourceImagePath === imageSrc
      ? this._previewInput : null;
    const input = {
      modeKey: modeConfig.key,
      sourceImagePath: imageSrc,
      spec: Object.assign({}, spec),
      bgColorKey: modeConfig.showBgSwitch ? activeBgKey : 'KEEP',
      bgTolerance,
      outfitId: previous ? previous.outfitId : 'original',
    };
    const processingSteps = getPhotoProgress(input);
    this.setData({ processing: true, processingSteps, processingStep: -1 });
    if (!guidedPortrait) wx.showLoading({ title: '正在生成预览…', mask: true });

    try {
      if (guidedPortrait) {
        input.outfitGroup = previous ? previous.outfitGroup : ((await this._outfitRecommendation) || '');
        input.autoOutfitGroup = previous ? previous.autoOutfitGroup : Boolean(input.outfitGroup);
        if (this._unloaded) return;
      }
      const canvases = await queryPhotoCanvases(this);
      const cropperComp = this.selectComponent('#photoCropper');
      input.cropRect = cropperComp ? cropperComp.getCropRect() : null;
      const result = await runPhotoPipeline({
        ...input,
        ...canvases,
        includeSourcePreview: guidedPortrait,
        canPublish: () => !this._unloaded,
        onProgress: (stage) => {
          if (!guidedPortrait || this._unloaded) return;
          return new Promise((resolve) => this.setData({ processingStep: processingSteps.indexOf(stage) }, resolve));
        },
      });
      if (!result) return;

      result.modeKey = modeConfig.key;
      result.historyKind = modeConfig.historyKind;
      result.specSnapshot = Object.assign({}, spec);

      const app = getApp();
      app.globalData.dualBufferSession = result;
      this._previewInput = guidedPortrait ? input : null;
      app.globalData.photoPreviewInput = this._previewInput;
      if (!guidedPortrait) wx.hideLoading();
      wx.navigateTo({ url: '/pages/preview/index' });
    } catch (err) {
      if (!guidedPortrait) wx.hideLoading();
      if (!this._unloaded) wx.showToast({ title: err.message || '处理异常', icon: 'none' });
    } finally {
      if (!this._unloaded) this.setData({ processing: false, processingStep: -1 });
    }
  },
});
