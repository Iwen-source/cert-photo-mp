const adConfig = require('../../config/adUnits');

Component({
  properties: {
    slotKey: { type: String, value: 'bannerHome' },
    hiddenForVip: { type: Boolean, value: false },
  },
  data: {
    unitId: '',
    showDevMock: false,
    slotLabel: 'Banner / 原生模板广告位',
  },
  lifetimes: {
    attached() {
      const unitId = (adConfig.slots && adConfig.slots[this.data.slotKey]) || '';
      const labelMap = {
        bannerHome: '首页流量主原生模板广告位',
        bannerPreview: '结果页/个人中心流量主 Banner 广告位',
      };
      this.setData({
        unitId,
        showDevMock: Boolean(adConfig.isMockEnabled() && !unitId),
        slotLabel: labelMap[this.data.slotKey] || '流量主被动曝光广告位',
      });
    },
  },
});
