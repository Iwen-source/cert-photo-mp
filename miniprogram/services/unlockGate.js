/**
 * 导出门禁控制器 (Unlock Gate)
 * 负责判断用户点击【保存无水印原图 / 发送到电脑】时是否可直接放行，或必须经过激励视频 / 付费核销
 */

const adConfig = require('../config/adUnits');
const cloudClient = require('./cloudClient');
const adManager = require('./adManager');

async function checkDirectPass(app) {
  // 提审与冷启动 (<500 UV) 护航：尚未配置真实激励广告位且未开本地模拟时，直接免广告放行无水印原图，确保审核员体验 100% 顺畅过审
  if (!adConfig.hasRealRewardAd() && !adConfig.isMockEnabled()) {
    return { allowed: true, unlockType: 'PRE_500UV_FREE_PASS' };
  }

  const { userState, remoteConfig } = (app && app.globalData) || {};
  if (userState && userState.isVip && userState.vipExpireAt > Date.now()) {
    return await cloudClient.verifyAccess({ mode: 'VIP' });
  }
  if (remoteConfig && remoteConfig.adMode === 'WARMUP_FREE') {
    return await cloudClient.verifyAccess({ mode: 'WARMUP_FREE' });
  }
  if (remoteConfig && remoteConfig.adMode === 'FIRST_FREE_B' && userState && !userState.firstFreeUsed) {
    return await cloudClient.verifyAccess({ mode: 'FIRST_FREE_B' });
  }
  return { allowed: false, needUnlockModal: true };
}

async function unlockByRewardVideo(presetMockOutcome = '') {
  const adResult = await adManager.playRewardedVideo(presetMockOutcome);

  if (adResult.status === 'ABORTED') {
    return {
      allowed: false,
      aborted: true,
      message: '视频未播放完毕，尚未解锁无水印原图。完整观看即可免费导出。',
    };
  }

  if (adResult.status === 'ENDED') {
    return await cloudClient.rewardUnlock({ trigger: 'AD_ENDED' });
  }

  if (adResult.status === 'NO_FILL') {
    return await cloudClient.rewardUnlock({ trigger: 'NO_FILL_FALLBACK', errCode: adResult.errCode });
  }

  return { allowed: false, message: '解锁状态异常，请重试' };
}

module.exports = {
  checkDirectPass,
  unlockByRewardVideo,
};
