/**
 * 流量主广告生命周期与频控管理器
 * - 激励视频：主广告位失败自动无缝切换备用广告位 (rewardPrimary -> rewardBackup) + 严卡 isEnded === true
 * - 插屏广告：仅在过渡节点触发，按天限频 <= interstitialDailyCap
 * - 开发态模拟：未开通流量主前可通过 ActionSheet 完整演练「完播 / 中途关闭 / 1004无填充」三条分支
 */

const adConfig = require('../config/adUnits');
const cloudClient = require('./cloudClient');

function getTodayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function playSingleUnit(adUnitId) {
  return new Promise((resolve, reject) => {
    if (!adUnitId || typeof wx.createRewardedVideoAd !== 'function') {
      reject({ errCode: 1004, errMsg: 'UNIT_NOT_READY' });
      return;
    }
    const videoAd = wx.createRewardedVideoAd({ adUnitId });
    const onClose = (res) => {
      if (typeof videoAd.offClose === 'function') videoAd.offClose(onClose);
      resolve({ isEnded: Boolean(res && res.isEnded) });
    };
    videoAd.onClose(onClose);
    videoAd
      .show()
      .catch(() =>
        videoAd.load().then(() => videoAd.show())
      )
      .catch((err) => {
        if (typeof videoAd.offClose === 'function') videoAd.offClose(onClose);
        reject(err || { errCode: 1004 });
      });
  });
}

async function playRewardedVideo(presetMockOutcome = '') {
  cloudClient.trackAdEvent({ slotType: 'REWARD', event: 'TRIGGER' });

  // 预设模拟结果仅 develop 模拟模式可信；正式版忽略，防止伪造完播。
  if (presetMockOutcome && adConfig.isMockEnabled()) {
    if (presetMockOutcome === 'ENDED') {
      cloudClient.trackAdEvent({ slotType: 'REWARD', event: 'ENDED' });
      return { status: 'ENDED' };
    }
    if (presetMockOutcome === 'NO_FILL') {
      cloudClient.trackAdEvent({ slotType: 'REWARD', event: 'NO_FILL' });
      return { status: 'NO_FILL', errCode: 1004 };
    }
    cloudClient.trackAdEvent({ slotType: 'REWARD', event: 'ABORT' });
    return { status: 'ABORTED' };
  }

  if (!adConfig.hasRealRewardAd() && !adConfig.isMockEnabled()) {
    // 正式版未配置广告位时不暴露模拟入口，按无填充走云端每日兜底额度。
    cloudClient.trackAdEvent({ slotType: 'REWARD', event: 'NO_FILL' });
    return { status: 'NO_FILL', errCode: 1004 };
  }
  if (adConfig.isMockEnabled()) {
    return new Promise((resolve) => {
      // 注意：微信 showActionSheet 单项严格保持短文案，防止部分平台因超长走 fail 静默拦截
      wx.showActionSheet({
        itemList: ['模拟看完广告', '模拟中途关闭', '模拟无广告兜底'],
        success(res) {
          if (res.tapIndex === 0) {
            cloudClient.trackAdEvent({ slotType: 'REWARD', event: 'ENDED' });
            resolve({ status: 'ENDED' });
          } else if (res.tapIndex === 1) {
            cloudClient.trackAdEvent({ slotType: 'REWARD', event: 'ABORT' });
            resolve({ status: 'ABORTED' });
          } else {
            cloudClient.trackAdEvent({ slotType: 'REWARD', event: 'NO_FILL' });
            resolve({ status: 'NO_FILL', errCode: 1004 });
          }
        },
        fail() {
          resolve({ status: 'ABORTED' });
        },
      });
    });
  }

  // 先播主激励单元，若无填充或加载异常自动降级重试备用激励单元
  const candidates = [adConfig.slots.rewardPrimary, adConfig.slots.rewardBackup].filter(Boolean);
  let lastErr = null;
  for (const unitId of candidates) {
    try {
      const res = await playSingleUnit(unitId);
      if (res.isEnded) {
        cloudClient.trackAdEvent({ slotType: 'REWARD', event: 'ENDED' });
        return { status: 'ENDED' };
      }
      cloudClient.trackAdEvent({ slotType: 'REWARD', event: 'ABORT' });
      return { status: 'ABORTED' };
    } catch (err) {
      lastErr = err;
    }
  }

  cloudClient.trackAdEvent({ slotType: 'REWARD', event: 'NO_FILL' });
  return { status: 'NO_FILL', errCode: (lastErr && lastErr.errCode) || 1004 };
}

function tryShowTransitionInterstitial(app) {
  const userState = (app && app.globalData && app.globalData.userState) || {};
  const remoteConfig = (app && app.globalData && app.globalData.remoteConfig) || {};
  if (userState.isVip || remoteConfig.adMode === 'WARMUP_FREE') return;

  const storageKey = `interstitial_${getTodayKey()}`;
  const shownCount = Number(wx.getStorageSync(storageKey) || 0);
  const cap = Number(remoteConfig.interstitialDailyCap || 2);
  if (shownCount >= cap) return;

  if (adConfig.isMockEnabled() && !adConfig.slots.interstitial) {
    wx.setStorageSync(storageKey, shownCount + 1);
    wx.showToast({
      title: `插屏广告位触发(${shownCount + 1}/${cap})`,
      icon: 'none',
      duration: 1800,
    });
    return;
  }
  if (!adConfig.slots.interstitial) return;

  if (typeof wx.createInterstitialAd === 'function') {
    const interstitialAd = wx.createInterstitialAd({ adUnitId: adConfig.slots.interstitial });
    interstitialAd
      .show()
      .then(() => {
        wx.setStorageSync(storageKey, shownCount + 1);
        cloudClient.trackAdEvent({ slotType: 'INTERSTITIAL', event: 'ENDED' });
      })
      .catch(() => {});
  }
}

module.exports = {
  playRewardedVideo,
  tryShowTransitionInterstitial,
};
