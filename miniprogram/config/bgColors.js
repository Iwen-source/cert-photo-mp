const BG_COLORS = [
  { key: 'KEEP', label: '保持原底', hex: 'transparent', rgb: null },
  { key: 'WHITE', label: '纯白底', hex: '#FFFFFF', rgb: [255, 255, 255] },
  { key: 'BLUE', label: '标准蓝', hex: '#438EDB', rgb: [67, 142, 219] },
  { key: 'LIGHT_BLUE', label: '浅蓝底', hex: '#8EC5FC', rgb: [142, 197, 252] },
  { key: 'RED', label: '证件红', hex: '#D9001B', rgb: [217, 0, 27] },
  { key: 'GRAY', label: '浅灰底', hex: '#E5E7EB', rgb: [229, 231, 235] },
];

function getBgColorByKey(key) {
  return BG_COLORS.find((item) => item.key === key) || BG_COLORS[0];
}

module.exports = {
  BG_COLORS,
  getBgColorByKey,
};
