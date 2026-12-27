const STYLES = [
  { id: 'original', name: '原服装' },
  { id: 'navy', group: 'men', name: '经典深蓝', neckTop: 0.157, neckTip: 0.289 },
  { id: 'charcoal', group: 'men', name: '炭灰酒红', neckTop: 0.035, neckTip: 0.213 },
  { id: 'slate', group: 'men', name: '灰蓝开领', neckTop: 0.025, neckTip: 0.431 },
  { id: 'black', group: 'women', name: '炭灰西装 · 象牙白内搭', neckTop: 0.019, neckTip: 0.262 },
  { id: 'cream', group: 'women', name: '暖灰西装 · 雾蓝内搭', neckTop: 0.018, neckTip: 0.406 },
  { id: 'vest', group: 'men', name: '深蓝马甲', neckTop: 0.027, neckTip: 0.170 },
].map((style) => {
  if (style.id === 'original') return style;
  const stem = `/assets/portrait/${style.id}-suit`;
  return Object.assign(style, { thumbnail: `${stem}-color.jpg`, color: `${stem}-color.jpg`, mask: `${stem}-mask.png` });
});

function getFormalStyle(id) {
  return STYLES.find((style) => style.id === (id === true ? 'navy' : id)) || STYLES[0];
}

function getFormalStyles(group) {
  return STYLES.filter((style) => !style.group || style.group === group);
}

module.exports = { STYLES, getFormalStyle, getFormalStyles };
