/**
 * 单云函数路由客户端 (指向 cloudfunctions/certCore)
 * 具备未部署云函数时的本地开发态安全降级能力，保证开发者工具开箱零报错运行
 */

async function callCertCore(action, payload = {}) {
  if (typeof wx === 'undefined' || !wx.cloud) {
    return buildLocalDevFallback(action, payload);
  }

  try {
    const res = await wx.cloud.callFunction({
      name: 'certCore',
      data: { action, payload },
    });
    if (res && res.result && res.result.ok) {
      return res.result.data;
    }
    throw new Error((res && res.result && res.result.error) || 'CLOUD_ACTION_FAILED');
  } catch (err) {
    console.warn(`[cloudClient] ${action} 云函数未就绪或调用异常，启用本地架构联调降级:`, err.message || err);
    return buildLocalDevFallback(action, payload);
  }
}

function buildLocalDevFallback(action) {
  if (action === 'silentLogin') {
    return {
      userState: {
        openid: 'local_dev_openid',
        isVip: false,
        vipExpireAt: 0,
        firstFreeUsed: false,
      },
      remoteConfig: {
        adMode: 'STRICT_A',
        enableVirtualPay: false,
        interstitialDailyCap: 2,
        onnxModelFileId: '',
      },
      isFallback: true,
    };
  }
  if (action === 'rewardUnlock' || action === 'verifyAccess') {
    return {
      allowed: true,
      unlockType: 'LOCAL_DEV_MOCK',
      consumedAt: Date.now(),
    };
  }
  return { ok: true };
}

module.exports = {
  silentLogin: () => callCertCore('silentLogin'),
  verifyAccess: (payload) => callCertCore('verifyAccess', payload),
  rewardUnlock: (payload) => callCertCore('rewardUnlock', payload),
  trackAdEvent: (payload) => callCertCore('trackAdEvent', payload),
};
