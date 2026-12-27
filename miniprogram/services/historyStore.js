/**
 * 本地处理配方与记录存储（100% 存储在手机本地 Storage，不上云）
 * 支撑「我的」页双卡片：【图片处理记录】与【寸照制作记录】一键复刻规格
 */

const STORAGE_KEY = 'cert_photo_local_history_v1';
const MAX_ITEMS = 20;

function listHistory(kind) {
  try {
    const raw = wx.getStorageSync(STORAGE_KEY);
    const all = Array.isArray(raw) ? raw : [];
    if (!kind) return all;
    return all.filter((item) => item.kind === kind);
  } catch (_) {
    return [];
  }
}

function recordHistory(entry) {
  try {
    const raw = wx.getStorageSync(STORAGE_KEY);
    const all = Array.isArray(raw) ? raw : [];
    const next = [
      Object.assign(
        {
          id: `rec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          createdAt: Date.now(),
        },
        entry
      ),
      ...all,
    ].slice(0, MAX_ITEMS);
    wx.setStorageSync(STORAGE_KEY, next);
    return next;
  } catch (_) {
    return [];
  }
}

function getSummaryCounts() {
  const all = listHistory();
  const toolCount = all.filter((i) => i.kind === 'IMAGE_TOOL').length;
  const idPhotoCount = all.filter((i) => i.kind === 'ID_PHOTO').length;
  return { toolCount, idPhotoCount, latest: all.slice(0, 5) };
}

module.exports = {
  listHistory,
  recordHistory,
  getSummaryCounts,
};
