const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const silentLogin = require('./actions/silentLogin');
const verifyAccess = require('./actions/verifyAccess');
const rewardUnlock = require('./actions/rewardUnlock');
const virtualPay = require('./actions/virtualPay');
const trackAdEvent = require('./actions/trackAdEvent');

const ROUTES = {
  silentLogin,
  verifyAccess,
  rewardUnlock,
  virtualPay,
  trackAdEvent,
};

exports.main = async (event) => {
  const { action, payload = {} } = event || {};
  const handler = ROUTES[action];
  if (!handler) {
    return { ok: false, error: `UNKNOWN_ACTION:${action || 'EMPTY'}` };
  }

  const wxContext = cloud.getWXContext();
  const openid = wxContext.OPENID;
  if (!openid) {
    return { ok: false, error: 'MISSING_OPENID' };
  }

  try {
    const db = cloud.database();
    const data = await handler({ cloud, db, openid, payload });
    return { ok: true, data };
  } catch (err) {
    console.error(`[certCore:${action}]`, err);
    return { ok: false, error: err.message || 'INTERNAL_ERROR' };
  }
};
