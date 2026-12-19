const DEFAULT_REMOTE_CONFIG = {
  adMode: 'STRICT_A', // 上线初期 <500UV 可在云数据库 app_config/global 改为 WARMUP_FREE
  enableVirtualPay: false,
  interstitialDailyCap: 2,
  onnxModelFileId: '',
};

module.exports = async ({ db, openid }) => {
  const now = Date.now();
  let remoteConfig = Object.assign({}, DEFAULT_REMOTE_CONFIG);

  try {
    const cfgRes = await db.collection('app_config').doc('global').get();
    if (cfgRes && cfgRes.data) {
      remoteConfig = Object.assign(remoteConfig, cfgRes.data);
      delete remoteConfig._id;
    }
  } catch (_) {
    // 首次未建表时使用默认安全配置
  }

  let userDoc = null;
  try {
    const userRes = await db.collection('users').doc(openid).get();
    userDoc = userRes.data;
  } catch (_) {
    userDoc = {
      createdAt: now,
      firstFreeUsed: false,
      vipExpireAt: 0,
      dailyFallbackDate: '',
      dailyFallbackCount: 0,
    };
    try {
      await db.collection('users').doc(openid).set({ data: userDoc });
    } catch (__) {
      // 集合尚未创建时降级返回内存态
    }
  }

  const vipExpireAt = Number(userDoc.vipExpireAt || 0);
  return {
    userState: {
      openid,
      isVip: vipExpireAt > now,
      vipExpireAt,
      firstFreeUsed: Boolean(userDoc.firstFreeUsed),
    },
    remoteConfig,
  };
};
