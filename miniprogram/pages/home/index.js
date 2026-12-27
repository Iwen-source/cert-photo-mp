const { PHOTO_SPECS } = require('../../config/photoSpecs');
const { getToolMode } = require('../../config/toolModes');
const { parseRequirementText } = require('../../core/requirementParser');
const { openDocumentTool } = require('../../config/documentTools');

Page({
  data: {
    quickSpecs: PHOTO_SPECS.slice(0, 6),
    reqText: '',
    parsedReq: null,
    showParserBox: false,
    isVip: false,
  },

  onShow() {
    const app = getApp();
    const isVip = Boolean(app && app.globalData && app.globalData.userState && app.globalData.userState.isVip);
    this.setData({ isVip });
  },

  onToggleParser() {
    this.setData({ showParserBox: !this.data.showParserBox });
  },

  onReqInput(e) {
    const val = e.detail.value || '';
    const check = val.trim() ? parseRequirementText(val) : null;
    this.setData({
      reqText: val,
      parsedReq: check && check.ok ? check.parsed : null,
    });
  },

  onFillSampleReq() {
    const sample = '近期免冠白底彩色证件照，JPG格式，像素295*413，分辨率300dpi，文件大小20KB-40KB';
    const check = parseRequirementText(sample);
    this.setData({
      showParserBox: true,
      reqText: sample,
      parsedReq: check.ok ? check.parsed : null,
    });
  },

  onPasteFromClipboard() {
    wx.getClipboardData({
      success: (res) => {
        const text = (res && res.data) || '';
        const check = parseRequirementText(text);
        this.setData({
          showParserBox: true,
          reqText: text,
          parsedReq: check.ok ? check.parsed : null,
        });
        if (!check.ok) {
          wx.showToast({ title: check.message, icon: 'none' });
        }
      },
      fail: () => wx.showToast({ title: '读取剪贴板失败，请手动粘贴', icon: 'none' }),
    });
  },

  onLaunchWithParsedReq() {
    const p = this.data.parsedReq;
    if (!p) {
      wx.showToast({ title: '请先输入或粘贴有效的报名要求', icon: 'none' });
      return;
    }
    const spec = {
      id: 'smart_parsed',
      name: `智能识别 (${p.widthPx}×${p.heightPx}px)`,
      subtitle: p.matchedTags.join(' · '),
      widthPx: p.widthPx,
      heightPx: p.heightPx,
      widthMm: Math.round((p.widthPx / p.dpi) * 25.4),
      heightMm: Math.round((p.heightPx / p.dpi) * 25.4),
      dpi: p.dpi,
      format: p.format,
      minKB: p.minKB,
      maxKB: p.maxKB,
    };
    this.chooseImageAndOpenWorkbench(p.mode, spec, p.bgColorKey);
  },

  onOpenToolMode(e) {
    const modeKey = e.currentTarget.dataset.mode || 'ALL_IN_ONE';
    const defaultSpec = Object.assign({}, PHOTO_SPECS[0], {
      name: getToolMode(modeKey).title,
      format: 'jpg',
    });
    this.chooseImageAndOpenWorkbench(modeKey, defaultSpec, 'KEEP');
  },

  onGoDocuments() {
    wx.switchTab({ url: '/pages/documents/index' });
  },

  onOpenDocumentTool(e) {
    openDocumentTool(e.currentTarget.dataset.type);
  },

  onOpenDpiLayoutMenu() {
    wx.showActionSheet({
      itemList: ['修改图片 300 / 600 DPI 分辨率文件头', '六寸冲印排版 / 证件正反面 A4 防盗水印（二期分包）'],
      success: (res) => {
        if (res.tapIndex === 0) {
          const spec = Object.assign({}, PHOTO_SPECS[0], { name: '无损修改 300 DPI 分辨率', dpi: 300, format: 'jpg' });
          this.chooseImageAndOpenWorkbench('FORMAT_DPI', spec, 'KEEP');
        } else {
          wx.navigateTo({ url: '/subpackages/print-layout/pages/index/index' });
        }
      },
    });
  },

  onTapQuickSpec(e) {
    const id = e.currentTarget.dataset.id;
    const spec = PHOTO_SPECS.find((s) => s.id === id) || PHOTO_SPECS[0];
    wx.navigateTo({ url: `/pages/editor/index?specId=${spec.id}` });
  },

  onGoIdPhotoTab() {
    wx.switchTab({ url: '/pages/idphoto/index' });
  },

  chooseImageAndOpenWorkbench(modeKey, spec, bgColorKey = 'KEEP') {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['original'],
      success: (res) => {
        const tempFilePath = res.tempFiles && res.tempFiles[0] && res.tempFiles[0].tempFilePath;
        if (!tempFilePath) return;
        const app = getApp();
        app.globalData.activeDraft = {
          modeKey,
          sourceImagePath: tempFilePath,
          spec,
          bgColorKey,
        };
        wx.navigateTo({ url: '/pages/editor/index' });
      },
    });
  },
});
