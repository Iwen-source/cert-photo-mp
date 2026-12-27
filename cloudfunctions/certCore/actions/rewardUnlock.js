function getTodayStr() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

module.exports = async ({ db, openid, payload }) => {
  const now = Date.now();
  const trigger = payload.trigger || 'AD_ENDED';

  if (trigger === 'NO_FILL_FALLBACK') {
    const today = getTodayStr();
    const userRes = await db.collection('users').doc(openid).get().catch(() => null);
    const user = (userRes && userRes.data) || {};
    const usedToday = user.dailyFallbackDate === today ? Number(user.dailyFallbackCount || 0) : 0;

    if (usedToday >= 1) {
      return {
        allowed: false,
        message: '今日广告异常免看额度已达上限（1次/日），请切换网络后重试',
      };
    }

    await db.collection('users').doc(openid).update({
      data: {
        dailyFallbackDate: today,
        dailyFallbackCount: usedToday + 1,
        updatedAt: now,
      },
    }).catch(() => {});

    return {
      allowed: true,
      unlockType: 'NO_FILL_DAILY_PASS',
      consumedAt: now,
    };
  }

  if (trigger === 'AD_ENDED') {
    return {
      allowed: true,
      unlockType: 'REWARD_AD_CONSUMED',
      consumedAt: now,
    };
  }

  return { allowed: false, message: '未知解锁来源' };
};
