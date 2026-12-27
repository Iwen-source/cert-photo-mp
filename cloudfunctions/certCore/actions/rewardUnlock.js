function getTodayStr() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

// 原子占用当日 NO_FILL 兜底额度：优先事务；无事务时顺序读写且写失败拒绝放行。
async function claimDailyFallback(db, openid, today, now) {
  const apply = async (collection) => {
    const userRes = await collection.doc(openid).get().catch(() => null);
    const user = (userRes && userRes.data) || {};
    const usedToday = user.dailyFallbackDate === today ? Number(user.dailyFallbackCount || 0) : 0;
    if (usedToday >= 1) return false;
    await collection.doc(openid).update({
      data: { dailyFallbackDate: today, dailyFallbackCount: usedToday + 1, updatedAt: now },
    });
    return true;
  };
  if (typeof db.runTransaction === 'function') {
    return db.runTransaction((transaction) => apply(transaction.collection('users')));
  }
  return apply(db.collection('users'));
}

module.exports = async ({ db, openid, payload }) => {
  const now = Date.now();
  const trigger = (payload && payload.trigger) || 'AD_ENDED';

  if (trigger === 'NO_FILL_FALLBACK') {
    let claimed = false;
    try {
      claimed = await claimDailyFallback(db, openid, getTodayStr(), now);
    } catch (_) {
      claimed = false;
    }
    if (!claimed) {
      return {
        allowed: false,
        message: '今日广告异常免看额度已达上限（1次/日），请切换网络后重试',
      };
    }
    return { allowed: true, unlockType: 'NO_FILL_DAILY_PASS', consumedAt: now };
  }

  if (trigger === 'AD_ENDED') {
    // 微信激励视频无服务端完播回调，服务端无法独立核验完播（平台限制，见报告未解决项）。
    return { allowed: true, unlockType: 'REWARD_AD_CONSUMED', consumedAt: now };
  }

  return { allowed: false, message: '未知解锁来源' };
};
