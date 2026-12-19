module.exports = async ({ db, openid, payload }) => {
  const now = Date.now();
  const mode = payload.mode || 'VIP';

  if (mode === 'WARMUP_FREE') {
    const cfgRes = await db.collection('app_config').doc('global').get().catch(() => null);
    if (cfgRes && cfgRes.data && cfgRes.data.adMode === 'WARMUP_FREE') {
      return { allowed: true, unlockType: 'WARMUP_FREE' };
    }
    return { allowed: false, reason: 'WARMUP_ENDED' };
  }

  const userRes = await db.collection('users').doc(openid).get().catch(() => null);
  const user = (userRes && userRes.data) || {};

  if (Number(user.vipExpireAt || 0) > now) {
    return { allowed: true, unlockType: 'VIP' };
  }

  if (mode === 'FIRST_FREE_B' && !user.firstFreeUsed) {
    await db.collection('users').doc(openid).update({
      data: { firstFreeUsed: true, updatedAt: now },
    });
    return { allowed: true, unlockType: 'FIRST_FREE_B' };
  }

  return { allowed: false, needUnlockModal: true };
};
