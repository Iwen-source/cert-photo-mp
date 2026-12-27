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

function writeRaw(list) {
  const trimmed = list.slice(0, MAX_TASKS);
  if (typeof wx !== 'undefined' && wx.setStorageSync) {
    try {
      wx.setStorageSync(STORAGE_KEY, trimmed);
      return;
    } catch (_) {
      // 存储超限时自动裁减旧任务负载
      const compact = trimmed.slice(0, 10).map((item) => {
        const copy = Object.assign({}, item);
        if (copy.result && copy.result.paragraphs && copy.result.paragraphs.length > 20) {
          copy.result = Object.assign({}, copy.result, {
            paragraphs: copy.result.paragraphs.slice(0, 20),
          });
        }
        return copy;
      });
      try {
        wx.setStorageSync(STORAGE_KEY, compact);
      } catch (__) {
        // ignore
      }
    }
  } else {
    memoryFallback = trimmed;
  }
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
  writeRaw(list);
  return record;
}

function removeTask(id) {
  const list = readRaw().filter((t) => t.id !== id);
  writeRaw(list);
  return list;
}

function clearTasks() {
  writeRaw([]);
}

module.exports = {
  listTasks,
  getTaskById,
  saveTask,
  removeTask,
  clearTasks,
};
