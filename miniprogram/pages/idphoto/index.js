const { SPEC_CATEGORIES, PHOTO_SPECS } = require('../../config/photoSpecs');

function buildCategoriesWithCount() {
  return SPEC_CATEGORIES.map((cat) => {
    const count =
      cat.key === 'all'
        ? PHOTO_SPECS.length
        : PHOTO_SPECS.filter((s) => s.category === cat.key).length;
    return Object.assign({}, cat, { count });
  });
}

Page({
  data: {
    categories: buildCategoriesWithCount(),
    activeCategory: 'all',
    keyword: '',
    filteredSpecs: PHOTO_SPECS,
    isVip: false,
  },

  onShow() {
    const app = getApp();
    const isVip = Boolean(app && app.globalData && app.globalData.userState && app.globalData.userState.isVip);
    this.setData({ isVip });
  },

  onCategoryTap(e) {
    const key = e.currentTarget.dataset.key;
    this.setData({ activeCategory: key }, () => this.applyFilter());
  },

  onKeywordInput(e) {
    this.setData({ keyword: e.detail.value || '' }, () => this.applyFilter());
  },

  onClearKeyword() {
    this.setData({ keyword: '' }, () => this.applyFilter());
  },

  applyFilter() {
    const { activeCategory, keyword } = this.data;
    const kw = keyword.trim().toLowerCase();
    const list = PHOTO_SPECS.filter((item) => {
      const catOk = activeCategory === 'all' || item.category === activeCategory;
      if (!catOk) return false;
      if (!kw) return true;
      const hay = `${item.name} ${item.subtitle} ${item.widthPx}x${item.heightPx} ${item.widthMm}x${item.heightMm}`.toLowerCase();
      return hay.includes(kw);
    });
    this.setData({ filteredSpecs: list });
  },

  onQuickIdPhoto() {
    this.startIdPhotoWithSpec(PHOTO_SPECS[0], 'KEEP');
  },

  onQuickChangeBg() {
    this.startIdPhotoWithSpec(PHOTO_SPECS[0], 'BLUE');
  },

  onQuickCustomPx() {
    this.startIdPhotoWithSpec({ id: 'custom_px' });
  },

  onGoPrintLayout() {
    wx.navigateTo({ url: '/subpackages/print-layout/pages/index/index' });
  },

  onGoDocMerge() {
    wx.navigateTo({ url: '/subpackages/doc-merge/pages/index/index' });
  },

  onSelectSpec(e) {
    const id = e.currentTarget.dataset.id;
    const spec = PHOTO_SPECS.find((s) => s.id === id) || PHOTO_SPECS[0];
    this.startIdPhotoWithSpec(spec, 'KEEP');
  },

  startIdPhotoWithSpec(spec, bgColorKey = 'KEEP') {
    wx.navigateTo({ url: `/pages/editor/index?specId=${spec.id}&bg=${bgColorKey}` });
  },
});
