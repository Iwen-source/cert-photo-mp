/**
 * 寸照标准规格字典（参考 HivisionIDPhotos 常用物理与像素映射表提取）
 * 合规说明：已做 ICP 备案与微信个人主体审核脱敏，不含任何考试机构/政务特许专名。
 */

const SPEC_CATEGORIES = [
  { key: 'all', label: '全部常用' },
  { key: 'standard', label: '标准寸照' },
  { key: 'signup', label: '报名严卡KB' },
  { key: 'travel', label: '证照/签证' },
];

const PHOTO_SPECS = [
  {
    id: 'std_1inch',
    name: '一寸标准照',
    subtitle: '日常简历 · 报名最通用尺寸',
    category: 'standard',
    widthPx: 295,
    heightPx: 413,
    widthMm: 25,
    heightMm: 35,
    dpi: 300,
    minKB: 20,
    maxKB: 80,
    hot: true,
  },
  {
    id: 'signup_1inch_strict',
    name: '报名寸照 · 20~40KB 档',
    subtitle: '适配限制 295×413px 且严卡 20-40KB 报名系统',
    category: 'signup',
    widthPx: 295,
    heightPx: 413,
    widthMm: 25,
    heightMm: 35,
    dpi: 300,
    minKB: 20,
    maxKB: 40,
    hot: true,
  },
  {
    id: 'std_small_1inch',
    name: '小一寸标准照',
    subtitle: '驾驶证 · 常见资格证相片尺寸',
    category: 'standard',
    widthPx: 260,
    heightPx: 378,
    widthMm: 22,
    heightMm: 32,
    dpi: 300,
    minKB: 15,
    maxKB: 50,
    hot: true,
  },
  {
    id: 'std_large_1inch',
    name: '大一寸标准照',
    subtitle: '33×48mm 通行证与常见证件规格',
    category: 'travel',
    widthPx: 390,
    heightPx: 567,
    widthMm: 33,
    heightMm: 48,
    dpi: 300,
    minKB: 25,
    maxKB: 90,
    hot: false,
  },
  {
    id: 'std_2inch',
    name: '二寸标准照',
    subtitle: '35×49mm 档案 · 毕业登记常用',
    category: 'standard',
    widthPx: 413,
    heightPx: 579,
    widthMm: 35,
    heightMm: 49,
    dpi: 300,
    minKB: 30,
    maxKB: 100,
    hot: true,
  },
  {
    id: 'std_small_2inch',
    name: '小二寸通用照',
    subtitle: '35×45mm 护照与多数签证通用比例',
    category: 'travel',
    widthPx: 413,
    heightPx: 531,
    widthMm: 35,
    heightMm: 45,
    dpi: 300,
    minKB: 30,
    maxKB: 80,
    hot: false,
  },
  {
    id: 'std_large_2inch',
    name: '大二寸标准照',
    subtitle: '35×53mm 高像素报名存档通用',
    category: 'standard',
    widthPx: 413,
    heightPx: 626,
    widthMm: 35,
    heightMm: 53,
    dpi: 300,
    minKB: 30,
    maxKB: 100,
    hot: false,
  },
  {
    id: 'signup_compact_15_30',
    name: '报名小图 · 15~30KB 档',
    subtitle: '240×320px 极小体积网上上传专用',
    category: 'signup',
    widthPx: 240,
    heightPx: 320,
    widthMm: 20,
    heightMm: 27,
    dpi: 300,
    minKB: 15,
    maxKB: 30,
    hot: true,
  },
  {
    id: 'cert_social_358_441',
    name: '358×441 证照通用规格',
    subtitle: '26×32mm 社保卡 · 居住证电子照标准像素',
    category: 'travel',
    widthPx: 358,
    heightPx: 441,
    widthMm: 26,
    heightMm: 32,
    dpi: 300,
    minKB: 15,
    maxKB: 45,
    hot: true,
  },
  {
    id: 'signup_mid_300_400',
    name: '报名 3:4 比例 · 300×400px',
    subtitle: '在线评测与院校系统高频 3:4 规格',
    category: 'signup',
    widthPx: 300,
    heightPx: 400,
    widthMm: 25,
    heightMm: 34,
    dpi: 300,
    minKB: 20,
    maxKB: 50,
    hot: false,
  },
  {
    id: 'signup_hd_480_640',
    name: '报名高清 3:4 · 480×640px',
    subtitle: '学籍采集与高清电子档案规格',
    category: 'signup',
    widthPx: 480,
    heightPx: 640,
    widthMm: 41,
    heightMm: 54,
    dpi: 300,
    minKB: 40,
    maxKB: 120,
    hot: false,
  },
  {
    id: 'travel_square_600',
    name: '正方形签证照 · 600×600px',
    subtitle: '51×51mm 正方形电子签证相片',
    category: 'travel',
    widthPx: 600,
    heightPx: 600,
    widthMm: 51,
    heightMm: 51,
    dpi: 300,
    minKB: 40,
    maxKB: 200,
    hot: false,
  },
];

function validateCustomSpec(raw) {
  const widthPx = Number(raw && raw.widthPx);
  const heightPx = Number(raw && raw.heightPx);
  const minKB = Number(raw && raw.minKB);
  const maxKB = Number(raw && raw.maxKB);

  if (!Number.isInteger(widthPx) || widthPx < 80 || widthPx > 2400) {
    return { ok: false, message: '像素宽度需为 80 ~ 2400 之间的整数' };
  }
  if (!Number.isInteger(heightPx) || heightPx < 80 || heightPx > 2400) {
    return { ok: false, message: '像素高度需为 80 ~ 2400 之间的整数' };
  }
  if (Number.isNaN(minKB) || minKB < 5 || minKB > 2000) {
    return { ok: false, message: '最小体积需在 5 ~ 2000 KB 之间' };
  }
  if (Number.isNaN(maxKB) || maxKB < minKB + 2 || maxKB > 5000) {
    return { ok: false, message: '最大体积至少需比最小体积大 2 KB' };
  }

  return {
    ok: true,
    spec: {
      id: 'custom_px',
      name: `自定义 (${widthPx}×${heightPx}px)`,
      subtitle: `目标大小 ${minKB}~${maxKB}KB · 300DPI`,
      category: 'custom',
      widthPx,
      heightPx,
      widthMm: Math.round((widthPx / 300) * 25.4),
      heightMm: Math.round((heightPx / 300) * 25.4),
      dpi: 300,
      minKB,
      maxKB,
    },
  };
}

module.exports = {
  SPEC_CATEGORIES,
  PHOTO_SPECS,
  validateCustomSpec,
};
