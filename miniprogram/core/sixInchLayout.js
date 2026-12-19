const PRINT_TEMPLATES = [
  { id: '1inch_8', label: '一寸 · 8张/版', widthPx: 295, heightPx: 413, paperW: 1800, paperH: 1200, cols: 4, rows: 2 },
  { id: 's1inch_10', label: '小一寸 · 10张/版', widthPx: 260, heightPx: 378, paperW: 1800, paperH: 1200, cols: 5, rows: 2 },
  { id: '2inch_4', label: '二寸 · 4张/版', widthPx: 413, heightPx: 579, paperW: 1200, paperH: 1800, cols: 2, rows: 2 },
  { id: 's2inch_4', label: '小二寸 · 4张/版', widthPx: 413, heightPx: 531, paperW: 1200, paperH: 1800, cols: 2, rows: 2 },
];

function computeSixInchLayout(templateId = '1inch_8') {
  const tpl = PRINT_TEMPLATES.find((t) => t.id === templateId) || PRINT_TEMPLATES[0];
  const gap = 36;
  const gridW = tpl.cols * tpl.widthPx + (tpl.cols - 1) * gap;
  const gridH = tpl.rows * tpl.heightPx + (tpl.rows - 1) * gap;
  const startX = Math.round((tpl.paperW - gridW) * 0.5);
  const startY = Math.round((tpl.paperH - gridH) * 0.5);

  const placements = [];
  for (let r = 0; r < tpl.rows; r++) {
    for (let c = 0; c < tpl.cols; c++) {
      placements.push({
        x: startX + c * (tpl.widthPx + gap),
        y: startY + r * (tpl.heightPx + gap),
        width: tpl.widthPx,
        height: tpl.heightPx,
      });
    }
  }

  return {
    template: tpl,
    paperWidth: tpl.paperW,
    paperHeight: tpl.paperH,
    dpi: 300,
    count: placements.length,
    placements,
  };
}

module.exports = { PRINT_TEMPLATES, computeSixInchLayout };
