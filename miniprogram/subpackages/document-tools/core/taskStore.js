/**
 * 文档任务本地持久化存储
 * 支持保存任务记录、按 ID 读取结果、删除与清空
 */

const STORAGE_KEY = 'cert_photo_doc_tasks_v1';
const MAX_TASKS = 30;

let memoryFallback = [];

function readRaw() {
  if (typeof wx !== 'undefined' && wx.getStorageSync) {
    try {
      const val = wx.getStorageSync(STORAGE_KEY);
      return Array.isArray(val) ? val : [];
    } catch (_) {
      return [];
    }
  }
  return memoryFallback.slice();
}

// 返回 { truncated }：超限裁减必须显式标记，禁止静默丢数据仍显示“已完成”。
function writeRaw(list) {
  const trimmed = list.slice(0, MAX_TASKS);
  if (typeof wx !== 'undefined' && wx.setStorageSync) {
    try {
      wx.setStorageSync(STORAGE_KEY, trimmed);
      return { truncated: list.length > MAX_TASKS };
    } catch (_) {
      const compact = trimmed.slice(0, 10).map((item) => {
        const copy = Object.assign({}, item, { storageTruncated: true });
        if (copy.result && copy.result.paragraphs && copy.result.paragraphs.length > 20) {
          copy.result = Object.assign({}, copy.result, {
            paragraphs: copy.result.paragraphs.slice(0, 20),
            paragraphsTruncated: true,
          });
        }
        return copy;
      });
      try {
        wx.setStorageSync(STORAGE_KEY, compact);
      } catch (__) {
        return { truncated: true, failed: true };
      }
      return { truncated: true };
    }
  }
  memoryFallback = trimmed;
  return { truncated: list.length > MAX_TASKS };
}

function formatTime(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function listTasks() {
  return readRaw();
}

function getTaskById(id) {
  return readRaw().find((t) => t.id === id) || null;
}

function saveTask(task) {
  const now = Date.now();
  const record = Object.assign(
    {
      id: `task_${now}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: now,
      timeText: formatTime(now),
      status: '已完成',
      tone: 'done',
    },
    task
  );
  const list = readRaw().filter((t) => t.id !== record.id);
  list.unshift(record);
  const outcome = writeRaw(list);
  if (outcome.truncated) record.storageTruncated = true;
  return record;
}

function removeTask(id) {
  const list = readRaw().filter((t) => t.id !== id);
  writeRaw(list);
  return list;
}

function clearTasks() {
  if (typeof wx !== 'undefined' && wx.removeStorageSync) {
    try { wx.removeStorageSync(STORAGE_KEY); } catch (_) { writeRaw([]); }
  } else {
    writeRaw([]);
  }
}

module.exports = {
  listTasks,
  getTaskById,
  saveTask,
  removeTask,
  clearTasks,
};
