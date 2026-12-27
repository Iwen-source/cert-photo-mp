const EXAMPLES = {
  'word-to-pdf': {
    file: '报名材料示例.docx', output: '报名材料示例.pdf', meta: 'PDF · 共 3 页',
    preview: '页面预览', pageTitle: '报名材料清单',
    pageLines: ['一、个人信息与联系方式', '二、经历及相关证明材料', '三、提交前核对文件顺序与页码'],
    note: '正式转换时，特殊字体和复杂表格的排版可能变化。',
  },
  'pdf-to-word': {
    file: '调研提纲示例.pdf', output: '调研提纲示例.docx', meta: 'DOCX · 可编辑文本',
    preview: '文档预览', pageTitle: '社区阅读调研提纲',
    pageLines: ['一、调研对象与范围', '记录阅读频率、借阅渠道和活动参与情况。', '二、访谈提纲', '围绕社区图书服务收集使用反馈。'],
    note: '首期规划支持文本型 PDF。扫描件和复杂排版可能需要额外识别和校对。',
  },
  similarity: {
    report: '相似度示例报告', file: '社区阅读研究示例.docx',
    metricLabel: '示例相似度', metricValue: '18.4%',
    details: [
      { label: '比对范围', value: '示例文献库' },
      { label: '统计口径', value: '示例中排除已标注引用和参考文献' },
    ],
    section: '相似段落',
    paragraphs: [
      { id: 'intro', label: '引言', tag: '相似段', text: '社区图书角通过延长开放时间，为居民提供更灵活的阅读空间。', source: '虚构出处《社区阅读空间调研》' },
      { id: 'discussion', label: '讨论', tag: '相似段', text: '访问频率和活动参与度能够反映阅读服务的使用情况。', source: '虚构出处《公共阅读服务观察》' },
    ],
    note: '相似率取决于比对库和计算口径。报告中的文稿和出处均为示例。',
  },
  aigc: {
    report: 'AIGC 示例报告', file: '社区阅读研究示例.docx',
    metricLabel: '示例风险提示', metricValue: '部分段落疑似',
    details: [
      { label: '检测范围', value: '正文 2 段' },
      { label: '未检测', value: '参考文献和图表说明' },
    ],
    section: '段落标记',
    paragraphs: [
      { id: 'conclusion', label: '结论段', tag: '疑似', text: '阅读服务需要统筹多方资源，并在运行过程中持续优化。' },
      { id: 'survey', label: '调研段', tag: '未标为疑似', text: '本次走访覆盖三个社区，访谈安排在每周三和周六。' },
    ],
    note: '疑似标记是检测结果提示，需结合原文和写作过程人工复核。',
  },
  revision: {
    file: '社区阅读研究示例.docx',
    original: '调查说明阅读活动十分有效，参与者的阅读次数明显变多（周宁，2024）。',
    suggested: '调查记录显示，参与者加入阅读活动后的阅读频次有所增加（周宁，2024）。',
    note: '示例引文已保留。接受建议前，请核对原始数据与真实出处。',
  },
};

const SAMPLE_TASKS = [
  { id: 'converted', name: EXAMPLES['word-to-pdf'].file, tool: 'Word 转 PDF', status: '已完成', tone: 'done', type: 'word-to-pdf' },
  { id: 'reviewing', name: EXAMPLES.aigc.file, tool: 'AIGC 痕迹检测', status: '处理中', tone: 'running' },
  { id: 'failed', name: EXAMPLES['pdf-to-word'].file, tool: 'PDF 转 Word', status: '失败', tone: 'failed', detail: '示例原因：文件已加密' },
];

module.exports = { EXAMPLES, SAMPLE_TASKS };
