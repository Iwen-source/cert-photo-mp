async function claimFirstFree(db, openid, now) {
  const apply = async (collection) => {
    const userRes = await collection.doc(openid).get().catch(() => null);
    const user = (userRes && userRes.data) || {};
    if (user.firstFreeUsed) return false;
    await collection.doc(openid).update({ data: { firstFreeUsed: true, updatedAt: now } });
    return true;
  };
  if (typeof db.runTransaction === 'function') {
    return db.runTransaction((transaction) => apply(transaction.collection('users')));
  }
  return apply(db.collection('users'));
}

module.exports = async ({ db, openid, payload }) => {
  const now = Date.now();
  const mode = (payload && payload.mode) || 'VIP';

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

  if (mode === 'FIRST_FREE_B') {
    let claimed = false;
    try {
      claimed = await claimFirstFree(db, openid, now);
    } catch (_) {
      claimed = false;
    }
    if (claimed) return { allowed: true, unlockType: 'FIRST_FREE_B' };
  }

  return { allowed: false, needUnlockModal: true };
};
