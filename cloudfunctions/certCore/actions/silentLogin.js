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
      // 白名单透传：配置表中的其他字段（如内部备注/密钥）绝不下发客户端。
      for (const key of Object.keys(DEFAULT_REMOTE_CONFIG)) {
        if (cfgRes.data[key] !== undefined) remoteConfig[key] = cfgRes.data[key];
      }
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
