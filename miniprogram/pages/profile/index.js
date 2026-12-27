const historyStore = require('../../services/historyStore');

function hashToNumericUid(seedStr) {
  const str = String(seedStr || 'cert_photo_guest');
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const num = (Math.abs(h) % 90000000) + 10000000;
  return String(num);
}

Page({
  data: {
    shortId: '268491',
    fullUid: '26849173',
    isVip: false,
    toolCount: 0,
    idPhotoCount: 0,
    activeFilterKind: '',
    historyList: [],
  },

  onShow() {
    this.refreshProfileState();
  },

  onOpenDocumentTasks() {
    wx.navigateTo({ url: '/subpackages/document-tools/pages/tasks/index' });
  },

  refreshProfileState() {
    const app = getApp();
    const userState = (app && app.globalData && app.globalData.userState) || {};
    const uid = hashToNumericUid(userState.openid || 'guest_device');
    const counts = historyStore.getSummaryCounts();

    this.setData({
      shortId: uid.slice(0, 6),
      fullUid: uid,
      isVip: Boolean(userState.isVip),
      toolCount: counts.toolCount,
      idPhotoCount: counts.idPhotoCount,
      historyList: this.data.activeFilterKind
        ? historyStore.listHistory(this.data.activeFilterKind).slice(0, 8)
        : counts.latest,
    });
  },

  onTapRecordCard(e) {
    const kind = e.currentTarget.dataset.kind;
    const count = kind === 'ID_PHOTO' ? this.data.idPhotoCount : this.data.toolCount;
    if (count === 0) {
      wx.switchTab({
        url: kind === 'ID_PHOTO' ? '/pages/idphoto/index' : '/pages/home/index',
      });
      return;
    }
    const nextKind = this.data.activeFilterKind === kind ? '' : kind;
    this.setData({
      activeFilterKind: nextKind,
      historyList: historyStore.listHistory(nextKind).slice(0, 8),
    });
  },

  onReplayRecipe(e) {
    const id = e.currentTarget.dataset.id;
    const rec = this.data.historyList.find((i) => i.id === id);
    if (!rec || !rec.spec) return;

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
          modeKey: rec.modeKey || 'ALL_IN_ONE',
          sourceImagePath: tempFilePath,
          spec: Object.assign({}, rec.spec),
          bgColorKey: rec.bgColorKey || 'KEEP',
        };
        wx.navigateTo({ url: '/pages/editor/index' });
      },
    });
  },

  onTapVipCard() {
    wx.showModal({
      title: '尊享免广告无水印权益',
      content: '当前所有图片改尺寸、双向锁KB与寸照换底均支持观看短激励视频免费导出无水印原图。单次免广告直通与 7天/30天会员将在虚拟支付开通后上线。',
      confirmText: '知道了',
      showCancel: false,
    });
  },

  onShowTransferGuide() {
    wx.showModal({
      title: '报名传图防微信压缩指南',
      content: '电脑端可在预览页点击「另存为无水印图片」保存原文件。手机端可点击「通过微信发送原文件」，并选择文件传输助手，避免按聊天图片发送时被压缩。',
      confirmText: '学会了',
      showCancel: false,
    });
  },

  onShowPrivacy() {
    wx.showModal({
      title: '本地处理与隐私安全承诺',
      content: '1. 所有照片裁剪、换底色、KB压缩与DPI注入 100% 在您手机本地内存中完成，绝不上传任何照片到服务器或云存储。\n2. 历史配方仅保存在您手机本地缓存中，随时可一键清除。',
      confirmText: '放心使用',
      showCancel: false,
    });
  },

  onClearLocalCache() {
    wx.showModal({
      title: '清理本地记录与临时文件',
      content: '将清空本机保存的历史规格配方与导出的沙盒临时缓存（不影响已保存到手机系统相册的照片），确认清理吗？',
      confirmColor: '#DC2626',
      success: (res) => {
        if (!res.confirm) return;
        try {
          wx.removeStorageSync('cert_photo_local_history_v1');
          wx.removeStorageSync('cert_photo_doc_tasks_v1');
          const fs = wx.getFileSystemManager();
          for (const name of fs.readdirSync(wx.env.USER_DATA_PATH)) {
            if (/^(达标图|证件照|多底色|print-source|sample_|preview_)/.test(name)) {
              try { fs.unlinkSync(`${wx.env.USER_DATA_PATH}/${name}`); } catch (_) {}
            }
          }
        } catch (_) {}
        this.setData({ activeFilterKind: '' }, () => this.refreshProfileState());
        wx.showToast({ title: '本地缓存已清理', icon: 'success' });
      },
    });
  },

  onShareAppMessage() {
    return {
      title: '实用寸照改尺寸与精准锁KB小工具，手机本地处理不传云端',
      path: '/pages/home/index',
    };
  },
});
