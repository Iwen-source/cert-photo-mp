/**
 * 多模态图片处理工具定义（前台 5 大场景入口 -> 底层共享同一套 imagePipeline）
 */

const TOOL_MODES = {
  ALL_IN_ONE: {
    key: 'ALL_IN_ONE',
    title: '图片一键全能达标',
    badge: '组合处理',
    desc: '同时改像素宽高、锁 KB 大小区间、写 300DPI、转标准 JPG',
    historyKind: 'IMAGE_TOOL',
    showCropGuide: false,
    showBgSwitch: true,
    showPixelInputs: true,
    showKbInputs: true,
    showFormatDpi: true,
  },
  COMPRESS_KB: {
    key: 'COMPRESS_KB',
    title: '图片精确压缩大小',
    badge: '双向锁KB',
    desc: '保持原图画面比例不裁切，精准压入指定最小~最大 KB 区间',
    historyKind: 'IMAGE_TOOL',
    showCropGuide: false,
    showBgSwitch: false,
    showPixelInputs: false,
    showKbInputs: true,
    showFormatDpi: false,
  },
  RESIZE_PX: {
    key: 'RESIZE_PX',
    title: '图片修改像素尺寸',
    badge: '改宽高裁剪',
    desc: '自定义目标像素宽×高或常用比例裁剪，适配各类材料传图',
    historyKind: 'IMAGE_TOOL',
    showCropGuide: false,
    showBgSwitch: false,
    showPixelInputs: true,
    showKbInputs: true,
    showFormatDpi: false,
  },
  FORMAT_DPI: {
    key: 'FORMAT_DPI',
    title: '转格式与改分辨率 DPI',
    badge: '300DPI / JPG',
    desc: 'PNG/HEIC 转报名标准 JPG 格式，无损改写 300/600 DPI 文件头',
    historyKind: 'IMAGE_TOOL',
    showCropGuide: false,
    showBgSwitch: false,
    showPixelInputs: false,
    showKbInputs: false,
    showFormatDpi: true,
  },
  ID_PHOTO: {
    key: 'ID_PHOTO',
    title: '专业寸照裁剪与换底',
    badge: '人像引导框',
    desc: '标准头肩比参考线对齐 + 本地纯色换底 + 报名像素/KB/300DPI 一步到位',
    historyKind: 'ID_PHOTO',
    showCropGuide: true,
    showBgSwitch: true,
    showPixelInputs: true,
    showKbInputs: true,
    showFormatDpi: true,
  },
};

function getToolMode(modeKey) {
  return TOOL_MODES[modeKey] || TOOL_MODES.ALL_IN_ONE;
}

module.exports = {
  TOOL_MODES,
  getToolMode,
};
