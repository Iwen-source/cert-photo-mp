module.exports = async ({ db, openid, payload }) => {
  const { slotType = 'REWARD', event = 'TRIGGER' } = payload || {};
  await db.collection('ad_events').add({
    data: {
      openid,
      slotType,
      event,
      ts: Date.now(),
    },
  }).catch(() => {});
  return { logged: true };
};
