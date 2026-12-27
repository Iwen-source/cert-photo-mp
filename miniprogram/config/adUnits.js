/**
 * 流量主广告位与环境安全隔离配置
 * 黄金防拒审机制：
 * - isMockEnabled() 会自动检测微信运行环境 (envVersion)：
 *   在提审版 (trial) 与线上正式版 (release) 下强制返回 false，绝不向微信审核员或真实用户暴露任何“模拟广告/测试字样”！
 * - 当正式版尚未填入 rewardPrimary（即上线初期 <500 UV 攒访客阶段），系统自动免弹窗无水印直出，保证 100% 顺畅过审并拉满初期留存；
 * - 满 500 UV 开通流量主后，只需将真实 adunit-xxxx 填入下方 slots 并上传版本，线上即刻自动开启真实广告变现！
 */

const adConfig = {
  // 仅在微信开发者工具 develop 环境下生效的本地广告预览开关（设为 false 则本地也隐藏模拟框）
  useMockInDev: false,

  slots: {
    rewardPrimary: '',   // 主激励视频广告位 ID (如 'adunit-xxxxxxxxxxxx')
    rewardBackup: '',    // 备用激励视频广告位 ID (主单元 1004 无填充时自动切换)
    interstitial: '',    // 插屏广告位 ID (返回首页过渡时弹出，每日 <= 2 次)
    bannerHome: '',      // 首页与寸照页原生模板 / Banner 广告位 ID
    bannerPreview: '',   // 预览页与我的页底部 Banner 广告位 ID
  },

  hasRealRewardAd() {
    return Boolean(this.slots.rewardPrimary || this.slots.rewardBackup);
  },

  envVersion() {
    try {
      if (typeof wx !== 'undefined' && typeof wx.getAccountInfoSync === 'function') {
        const info = wx.getAccountInfoSync();
        return (info && info.miniProgram && info.miniProgram.envVersion) || '';
      }
    } catch (_) {}
    return '';
  },

  // 仅开发者工具 develop 环境允许模拟广告/本地降级；未知环境按正式版从严处理。
  isDevelopEnv() {
    return this.envVersion() === 'develop';
  },

  isMockEnabled() {
    return Boolean(this.useMockInDev) && this.isDevelopEnv();
  },
};

module.exports = adConfig;
