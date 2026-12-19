const DOCUMENT_TOOLS = [
  {
    id: 'images-to-pdf',
    title: '多图转 PDF',
    shortTitle: '多图合 PDF',
    description: '多张图片排序后在本地无损合成 A4 PDF',
    badge: '本地无损',
    icon: '图',
    accent: 'emerald',
    group: 'file',
    local: true,
    format: '.jpg / .png',
  },
  {
    id: 'word-to-pdf',
    title: 'Word 转 PDF',
    shortTitle: 'Word 转 PDF',
    description: '解析 .docx 段落排版，生成标准多页 PDF',
    badge: '可导出 PDF',
    icon: 'PDF',
    accent: 'blue',
    group: 'file',
    input: 'Word 文档 (.docx) 或粘贴文本',
    format: '.docx',
    extensions: ['docx', 'txt'],
  },
  {
    id: 'pdf-to-word',
    title: 'PDF 转 Word',
    shortTitle: 'PDF 转 Word',
    description: '提取文本型 PDF 内容并生成可编辑 .docx',
    badge: '可导出 DOCX',
    icon: 'W',
    accent: 'indigo',
    group: 'file',
    input: '文本型 PDF 文档 (.pdf)',
    format: '.pdf',
    extensions: ['pdf'],
  },
  {
    id: 'similarity',
    title: '论文相似度查重',
    shortTitle: '相似度查重',
    description: '支持上传参考稿精准比对或全文内部自查',
    badge: '段落标红',
    icon: '重',
    accent: 'violet',
    group: 'paper',
    input: '论文文稿 (.docx / .txt) 或粘贴正文',
    format: '.docx',
    extensions: ['docx', 'txt'],
  },
  {
    id: 'aigc',
    title: 'AIGC 痕迹检测',
    shortTitle: 'AIGC 检测',
    description: '按句长分布与高频生成特征定位疑似段落',
    badge: '特征诊断',
    icon: 'AI',
    accent: 'purple',
    group: 'paper',
    input: '论文文稿 (.docx / .txt) 或粘贴正文',
    format: '.docx',
    extensions: ['docx', 'txt'],
  },
  {
    id: 'revision',
    title: '论文修改建议',
    shortTitle: '学术润色',
    description: '保留引文自动润色，逐条接受并导出文档',
    badge: '导出修订稿',
    icon: '改',
    accent: 'fuchsia',
    group: 'paper',
    input: '论文文稿 (.docx / .txt) 或粘贴正文',
    format: '.docx',
    extensions: ['docx', 'txt'],
  },
];

function getDocumentTool(id) {
  return DOCUMENT_TOOLS.find((tool) => tool.id === id);
}

function openDocumentTool(id) {
  const tool = getDocumentTool(id);
  if (!tool) return;
  const url = tool.local
    ? '/subpackages/doc-merge/pages/index/index'
    : `/subpackages/document-tools/pages/tool/index?type=${tool.id}`;
  wx.navigateTo({ url });
}

function openDocumentTasks() {
  wx.navigateTo({ url: '/subpackages/document-tools/pages/tasks/index' });
}

module.exports = { DOCUMENT_TOOLS, getDocumentTool, openDocumentTool, openDocumentTasks };
