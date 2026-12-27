const SLOT_TYPES = new Set(['REWARD', 'INTERSTITIAL', 'BANNER']);
const EVENTS = new Set(['TRIGGER', 'ENDED', 'ABORT', 'NO_FILL', 'SHOW', 'CLICK', 'ERROR']);

module.exports = async ({ db, openid, payload }) => {
  const { slotType = 'REWARD', event = 'TRIGGER' } = payload || {};
  if (!SLOT_TYPES.has(slotType) || !EVENTS.has(event)) {
    return { logged: false, reason: 'INVALID_EVENT' };
  }
  await db.collection('ad_events').add({
    data: { openid, slotType, event, ts: Date.now() },
  }).catch(() => {});
  return { logged: true };
};
