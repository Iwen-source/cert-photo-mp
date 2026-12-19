const { DOCUMENT_TOOLS, openDocumentTool, openDocumentTasks } = require('../../config/documentTools');

const TASK_STORAGE_KEY = 'cert_photo_doc_tasks_v1';

Page({
  data: {
    featuredTool: DOCUMENT_TOOLS.find((t) => t.id === 'images-to-pdf'),
    convertTools: DOCUMENT_TOOLS.filter((t) => t.group === 'file' && !t.local),
    paperTools: DOCUMENT_TOOLS.filter((t) => t.group === 'paper'),
    recentTasks: [],
    taskCount: 0,
  },

  onShow() {
    this.loadRecentTasks();
  },

  loadRecentTasks() {
    let list = [];
    try {
      const stored = wx.getStorageSync(TASK_STORAGE_KEY);
      if (Array.isArray(stored)) list = stored;
    } catch (_) {
      list = [];
    }
    this.setData({
      recentTasks: list.slice(0, 2),
      taskCount: list.length,
    });
  },

  onOpenTool(e) {
    openDocumentTool(e.currentTarget.dataset.type);
  },

  onOpenTasks() {
    openDocumentTasks();
  },

  onOpenTaskResult(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({ url: `/subpackages/document-tools/pages/result/index?taskId=${encodeURIComponent(id)}` });
  },
});
