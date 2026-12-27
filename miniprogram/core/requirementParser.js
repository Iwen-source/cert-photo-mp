/**
 * 【差异化微创新引擎】报名照片/材料要求文本智能解析器 (100% 本地零网络开销)
 * 输入报名公告原文，例如：
 * "近期免冠白底彩色证件照，JPG格式，像素295*413，分辨率300dpi，文件大小20KB-40KB"
 * 自动提取：{ widthPx, heightPx, minKB, maxKB, dpi, format, bgColorKey, matchedTags }
 */

const SIZE_KEYWORDS = [
  { re: /小一寸/, widthPx: 260, heightPx: 378, label: '小一寸(260×378)' },
  { re: /大一寸/, widthPx: 390, heightPx: 567, label: '大一寸(390×567)' },
  { re: /小二寸/, widthPx: 413, heightPx: 531, label: '小二寸(413×531)' },
  { re: /大二寸/, widthPx: 413, heightPx: 626, label: '大二寸(413×626)' },
  { re: /二寸|2寸/, widthPx: 413, heightPx: 579, label: '二寸(413×579)' },
  { re: /一寸|1寸/, widthPx: 295, heightPx: 413, label: '一寸(295×413)' },
];

function parseRequirementText(rawText) {
  const text = String(rawText || '').trim();
  if (!text) {
    return { ok: false, message: '请粘贴或输入报名图片要求文字' };
  }

  const result = {
    widthPx: 295,
    heightPx: 413,
    minKB: 20,
    maxKB: 50,
    dpi: 300,
    format: 'jpg',
    bgColorKey: 'KEEP',
    mode: 'ALL_IN_ONE',
    matchedTags: [],
  };

  // 1. 提取明确像素宽高 (支持 295*413, 295×413, 295x413, 宽295px高413px)
  const pxPair = text.match(/(\d{2,4})\s*(?:px|像素)?\s*[*×xX✕]\s*(\d{2,4})\s*(?:px|像素)?/);
  const widthHeightNamed = text.match(/宽[^\d]{0,4}(\d{2,4}).{0,8}高[^\d]{0,4}(\d{2,4})/);
  const pxCandidate = pxPair || widthHeightNamed;
  const pxInRange = pxCandidate
    && Number(pxCandidate[1]) >= 50 && Number(pxCandidate[1]) <= 4000
    && Number(pxCandidate[2]) >= 50 && Number(pxCandidate[2]) <= 4000;
  if (pxInRange) {
    result.widthPx = Number(pxCandidate[1]);
    result.heightPx = Number(pxCandidate[2]);
    result.matchedTags.push(`像素 ${result.widthPx}×${result.heightPx}px`);
  } else {
    for (const item of SIZE_KEYWORDS) {
      if (item.re.test(text)) {
        result.widthPx = item.widthPx;
        result.heightPx = item.heightPx;
        result.matchedTags.push(item.label);
        break;
      }
    }
  }

  // 2. 提取 KB 体积区间或单边上限
  const kbRange = text.match(/(\d{1,4})\s*(?:kb|k)?\s*(?:[-~～至到])\s*(\d{1,4})\s*(?:kb|k)\b/i);
  const kbMaxOnly = text.match(/(?:小于|不大于|不超过|低于|以内|<=|≤)\s*(\d{1,4})\s*(?:kb|k)\b/i);
  const kbMinOnly = text.match(/(?:大于|不小于|不低于|不少于|>=|≥)\s*(\d{1,4})\s*(?:kb|k)\b/i);

  if (kbRange) {
    const a = Number(kbRange[1]);
    const b = Number(kbRange[2]);
    result.minKB = Math.min(a, b);
    result.maxKB = Math.max(a, b);
    if (result.maxKB < result.minKB + 2) result.maxKB = result.minKB + 5;
    result.matchedTags.push(`大小 ${result.minKB}~${result.maxKB}KB`);
  } else if (kbMaxOnly && kbMinOnly) {
    result.minKB = Number(kbMinOnly[1]);
    result.maxKB = Number(kbMaxOnly[1]);
    if (result.maxKB < result.minKB + 2) result.maxKB = result.minKB + 5;
    result.matchedTags.push(`大小 ${result.minKB}~${result.maxKB}KB`);
  } else if (kbMaxOnly) {
    // 只有上限：不虚构下限，小于上限即达标（minKB=1 仅防 0 字节）。
    result.minKB = 1;
    result.maxKB = Math.max(3, Number(kbMaxOnly[1]));
    result.matchedTags.push(`大小不超过 ${result.maxKB}KB`);
  } else if (kbMinOnly) {
    // 只有下限：上限按 1.5 倍估算并在标签中明示，不再压到下限以下。
    result.minKB = Number(kbMinOnly[1]);
    result.maxKB = Math.max(result.minKB + 5, Math.ceil(result.minKB * 1.5));
    result.matchedTags.push(`大小不小于 ${result.minKB}KB（上限估算 ${result.maxKB}KB）`);
  }

  // 3. 提取底色要求
  if (/浅蓝底|浅蓝色/.test(text)) {
    result.bgColorKey = 'LIGHT_BLUE';
    result.mode = 'ID_PHOTO';
    result.matchedTags.push('浅蓝底');
  } else if (/蓝底|蓝色背景|蓝色底/.test(text)) {
    result.bgColorKey = 'BLUE';
    result.mode = 'ID_PHOTO';
    result.matchedTags.push('标准蓝底');
  } else if (/白底|白色背景|白色底/.test(text)) {
    result.bgColorKey = 'WHITE';
    result.mode = 'ID_PHOTO';
    result.matchedTags.push('纯白底');
  } else if (/红底|红色背景|红色底/.test(text)) {
    result.bgColorKey = 'RED';
    result.mode = 'ID_PHOTO';
    result.matchedTags.push('证件红底');
  }

  // 4. 提取 DPI 分辨率
  const dpiMatch = text.match(/(\d{2,4})\s*dpi/i);
  if (dpiMatch && Number(dpiMatch[1]) >= 72 && Number(dpiMatch[1]) <= 1200) {
    result.dpi = Number(dpiMatch[1]);
    result.matchedTags.push(`${result.dpi} DPI`);
  }

  // 5. 提取目标图片格式
  if (/png/i.test(text) && !/jpg|jpeg/i.test(text)) {
    result.format = 'png';
    result.matchedTags.push('PNG格式');
  } else if (/jpg|jpeg/i.test(text)) {
    result.format = 'jpg';
    result.matchedTags.push('标准JPG');
  }

  if (result.matchedTags.length === 0) {
    return {
      ok: false,
      message: '未识别到明确的像素、寸照或KB大小参数，请检查粘贴内容',
    };
  }

  return {
    ok: true,
    parsed: result,
  };
}

module.exports = {
  parseRequirementText,
};
