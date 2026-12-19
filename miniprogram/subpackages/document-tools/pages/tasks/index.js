const taskStore = require('../../core/taskStore');

const FILE_TYPES = new Set(['word-to-pdf', 'pdf-to-word', 'images-to-pdf']);

Page({
  data: {
    tasks: [],
    filteredTasks: [],
    activeTab: 'all',
  },

  onShow() {
    this.refreshTasks();
  },

  refreshTasks(tab) {
    const activeTab = tab || this.data.activeTab;
    const tasks = taskStore.listTasks();
    const filteredTasks = tasks.filter((t) => {
      if (activeTab === 'file') return FILE_TYPES.has(t.type);
      if (activeTab === 'paper') return !FILE_TYPES.has(t.type);
      return true;
    });
    this.setData({ tasks, filteredTasks, activeTab });
  },

  onSwitchTab(e) {
    const tab = e.currentTarget.dataset.tab || 'all';
    this.refreshTasks(tab);
  },

  onOpenTask(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({ url: `../result/index?taskId=${encodeURIComponent(id)}` });
  },

  onDeleteTask(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    taskStore.removeTask(id);
    this.refreshTasks();
  },

  onClearAll() {
    wx.showModal({
      title: '清空任务记录',
      content: '确定删除所有本地文档处理记录吗？',
      success: (res) => {
        if (!res.confirm) return;
        taskStore.clearTasks();
        this.refreshTasks('all');
      },
    });
  },

  onGoDocuments() {
    wx.switchTab({ url: '/pages/documents/index' });
  },
});
