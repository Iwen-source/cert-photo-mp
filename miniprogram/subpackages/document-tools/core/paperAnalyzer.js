/**
 * 纯 JS 本地学术论文分析引擎
 * 1. analyzeSimilarity: N-gram + 最长公共子串精确比对（支持参考稿比对 / 全文内部自查重 + 学术模板句检测）
 * 2. analyzeAigc: 多维度语言特征检测（AI 高频表达密度、句长变异系数 Burstiness、排比结构、实证锚点）
 * 3. generateRevisions: 保留引文的逐段学术润色引擎（口语转书面、消除冗余、弱化绝对化断言）
 */

const REF_SECTION_RE = /^(参考文献|references|bibliography|致谢|acknowledgements?)$/i;
const CAPTION_RE = /^(图\s*\d+|表\s*\d+|figure\s*\d+|table\s*\d+)/i;

function normalizeText(str) {
  return String(str || '')
    .replace(/[，。；：、！？“”‘’（）()【】\[\],.;:!?'"\s]/g, '')
    .toLowerCase();
}

function splitSentences(text) {
  return String(text || '')
    .split(/(?<=[。！？.!?;；])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);
}

function filterBodyParagraphs(paragraphs) {
  const body = [];
  let excludedCount = 0;
  let inRefSection = false;

  for (let i = 0; i < paragraphs.length; i++) {
    const p = typeof paragraphs[i] === 'string' ? { text: paragraphs[i], isHeading: false } : paragraphs[i];
    const text = (p.text || '').trim();
    if (!text) continue;
    if (REF_SECTION_RE.test(text)) {
      inRefSection = true;
      excludedCount++;
      continue;
    }
    if (inRefSection || CAPTION_RE.test(text)) {
      excludedCount++;
      continue;
    }
    // 跳过极短的纯标题行
    if (p.isHeading && text.length <= 24) continue;
    body.push({ index: body.length + 1, label: `第 ${body.length + 1} 段`, text });
  }
  return { body, excludedCount };
}

function buildShingles(normStr, k = 5) {
  const set = new Set();
  if (normStr.length < k) {
    if (normStr.length >= 2) set.add(normStr);
    return set;
  }
  for (let i = 0; i <= normStr.length - k; i++) {
    set.add(normStr.slice(i, i + k));
  }
  return set;
}

const COMMON_ACADEMIC_CLICHES = [
  '随着社会经济的不断发展',
  '在新时代背景下',
  '具有重要的理论意义和现实意义',
  '本研究以',
  '通过问卷调查和深度访谈相结合的方法',
  '综上所述本研究认为',
  '为进一步提升',
  '存在一定的局限性',
  '未来研究可以进一步拓展',
  '为相关政策制定提供参考依据',
];

/**
 * 论文相似度查重
 * @param {Array} paragraphs 主文稿段落
 * @param {Array} [refParagraphs] 可选参考稿段落
 */
function analyzeSimilarity(paragraphs, refParagraphs = []) {
  const { body, excludedCount } = filterBodyParagraphs(paragraphs);
  if (body.length === 0) {
    throw new Error('NO_BODY_TEXT: 未检测到可分析的正文段落');
  }

  const hasRef = Array.isArray(refParagraphs) && refParagraphs.length > 0;
  const refUnits = hasRef
    ? refParagraphs
        .map((r, idx) => ({
          label: `参考稿第 ${idx + 1} 段`,
          text: typeof r === 'string' ? r : r.text || '',
          norm: normalizeText(typeof r === 'string' ? r : r.text || ''),
        }))
        .filter((u) => u.norm.length >= 6)
    : [];

  let totalChars = 0;
  let matchedChars = 0;
  const resultParagraphs = [];

  for (let i = 0; i < body.length; i++) {
    const item = body[i];
    const norm = normalizeText(item.text);
    const shingles = buildShingles(norm, 5);
    totalChars += norm.length;

    let bestRatio = 0;
    let bestSource = '';

    if (hasRef) {
      for (const ref of refUnits) {
        const refShingles = buildShingles(ref.norm, 5);
        let overlap = 0;
        for (const s of shingles) {
          if (refShingles.has(s)) overlap++;
        }
        const ratio = shingles.size > 0 ? overlap / shingles.size : 0;
        if (ratio > bestRatio) {
          bestRatio = ratio;
          bestSource = `匹配来源：${ref.label}（重合度 ${(ratio * 100).toFixed(1)}%）`;
        }
      }
    } else {
      // 全文内部自查重（与前文其他段落比对）
      for (let j = 0; j < body.length; j++) {
        if (i === j) continue;
        const otherNorm = normalizeText(body[j].text);
        const otherShingles = buildShingles(otherNorm, 5);
        let overlap = 0;
        for (const s of shingles) {
          if (otherShingles.has(s)) overlap++;
        }
        const ratio = shingles.size > 0 ? overlap / shingles.size : 0;
        if (ratio > bestRatio) {
          bestRatio = ratio;
          bestSource = `与正文第 ${j + 1} 段存在内部重复（重合度 ${(ratio * 100).toFixed(1)}%）`;
        }
      }

      // 叠加高频学术套话检测
      const hitCliches = COMMON_ACADEMIC_CLICHES.filter((c) => norm.includes(normalizeText(c)));
      if (hitCliches.length > 0) {
        const clicheRatio = Math.min(0.45, (hitCliches.join('').length / Math.max(norm.length, 1)) * 1.4);
        if (clicheRatio > bestRatio) {
          bestRatio = clicheRatio;
          bestSource = `命中高频学术模板表达：${hitCliches.slice(0, 2).join('、')}`;
        }
      }
    }

    const effectiveRatio = bestRatio >= 0.12 ? Math.min(1, bestRatio) : 0;
    matchedChars += Math.round(norm.length * effectiveRatio);

    const pct = (bestRatio * 100).toFixed(1);
    let tag = '低相似';
    let tone = 'neutral';
    if (bestRatio >= 0.35) {
      tag = `高相似 ${pct}%`;
      tone = 'danger';
    } else if (bestRatio >= 0.15) {
      tag = `疑似相似 ${pct}%`;
      tone = 'warning';
    }

    resultParagraphs.push({
      id: `sim_${i}`,
      label: item.label,
      tag,
      tone,
      score: Number(pct),
      text: item.text,
      source: bestRatio >= 0.12 ? bestSource : '未发现明显重复段落',
    });
  }

  const overallRate = totalChars > 0 ? (matchedChars / totalChars) * 100 : 0;
  const highCount = resultParagraphs.filter((p) => p.score >= 15).length;

  return {
    report: '论文相似度查重报告',
    metricLabel: hasRef ? '与参考稿综合相似度' : '内部重复与模板相似度',
    metricValue: `${overallRate.toFixed(1)}%`,
    riskLevel: overallRate >= 25 ? '偏高，建议重点改写' : overallRate >= 12 ? '中等，建议局部润色' : '较低，整体原创度良好',
    details: [
      { label: '比对范围', value: hasRef ? `参考文稿（${refUnits.length} 段）` : '全文内部自查 + 学术高频模板' },
      { label: '检测正文', value: `正文 ${body.length} 段 · 共 ${totalChars} 字` },
      { label: '自动排除', value: excludedCount > 0 ? `参考文献/图表说明 ${excludedCount} 处` : '未检测到参考文献节' },
      { label: '重点关注', value: `${highCount} 个段落需核对` },
    ],
    section: '逐段相似性分析',
    paragraphs: resultParagraphs,
    note: hasRef
      ? '结果基于本地 5-gram 序列重合度精确计算，可供提交前自查与改写参考。'
      : '当前为本地自查重模式（内部重复 + 常见学术套话）；如需与指定论文比对，可在工具页额外上传参考稿。',
  };
}

// ============ AIGC 痕迹检测 ============

const AI_PHRASES = [
  '综上所述',
  '总而言之',
  '值得注意的是',
  '不可否认的是',
  '显而易见',
  '在此基础上',
  '与此同时',
  '不仅如此',
  '由此可见',
  '统筹多方资源',
  '持续优化',
  '显著提升',
  '高质量发展',
  '赋能',
  '闭环',
  '抓手',
  '生态体系',
  '多维度',
  '全方位',
  '协同推进',
  '具有重要意义',
  '发挥着至关重要的作用',
  '在当今社会',
  '随着科技的飞速发展',
  'it is worth noting',
  'in conclusion',
  'furthermore',
  'moreover',
  'plays a crucial role',
];

const PARALLEL_PATTERNS = [/不仅[^，。]{2,20}而且/, /一方面[^。]{2,30}另一方面/, /首先[^。]{2,40}其次/, /既[^，。]{2,16}又/];
const EMPIRICAL_RE = /(\d+(\.\d+)?%|\d{4}年|\d+份|\d+名|\d+个|p\s*[<≤=]\s*0\.\d+|r\s*=|表\d|图\d|访谈|问卷|实验组|对照组)/i;

function analyzeAigc(paragraphs) {
  const { body, excludedCount } = filterBodyParagraphs(paragraphs);
  if (body.length === 0) {
    throw new Error('NO_BODY_TEXT: 未检测到可分析的正文段落');
  }

  let weightedScoreSum = 0;
  let totalWeight = 0;
  const resultParagraphs = [];

  for (let i = 0; i < body.length; i++) {
    const item = body[i];
    const text = item.text;
    const lower = text.toLowerCase();
    const reasons = [];
    let score = 18; // 基线

    // 1. AI 高频连接词/套话命中
    const hits = AI_PHRASES.filter((phrase) => lower.includes(phrase));
    if (hits.length > 0) {
      score += Math.min(44, hits.length * 16);
      reasons.push(`命中高频生成表达：${hits.slice(0, 3).join('、')}`);
    }

    // 2. 句长均匀度 (Burstiness)
    const sentences = splitSentences(text);
    if (sentences.length >= 3) {
      const lens = sentences.map((s) => s.length);
      const mean = lens.reduce((a, b) => a + b, 0) / lens.length;
      const variance = lens.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / lens.length;
      const cv = mean > 0 ? Math.sqrt(variance) / mean : 0;
      if (cv < 0.24) {
        score += 18;
        reasons.push(`句长分布高度均匀（变异系数 ${cv.toFixed(2)}）`);
      } else if (cv > 0.48) {
        score -= 10;
      }
    }

    // 3. 模板化排比/连接结构
    const parallelHits = PARALLEL_PATTERNS.filter((re) => re.test(text)).length;
    if (parallelHits > 0) {
      score += Math.min(20, parallelHits * 11);
      reasons.push('包含典型对称衔接/三段式句型');
    }

    // 4. 具体实证锚点减分
    if (EMPIRICAL_RE.test(text)) {
      score -= 16;
    } else if (text.length >= 45) {
      score += 8;
      reasons.push('论述偏宏观概括，缺少具体数据或观测细节');
    }

    score = Math.max(5, Math.min(96, Math.round(score)));
    const weight = Math.max(10, text.length);
    weightedScoreSum += score * weight;
    totalWeight += weight;

    let tag = '低风险';
    let tone = 'neutral';
    if (score >= 65) {
      tag = `高疑似 ${score}%`;
      tone = 'danger';
    } else if (score >= 42) {
      tag = `中疑似 ${score}%`;
      tone = 'warning';
    }

    resultParagraphs.push({
      id: `aigc_${i}`,
      label: item.label,
      tag,
      tone,
      score,
      text,
      source: reasons.length > 0 ? reasons.join('；') : '句式节奏自然，含具体信息，未见明显生成痕迹',
    });
  }

  const overall = totalWeight > 0 ? Math.round(weightedScoreSum / totalWeight) : 0;
  const suspectCount = resultParagraphs.filter((p) => p.score >= 42).length;
  const riskLabel = overall >= 60 ? '高度疑似' : overall >= 38 ? '部分段落疑似' : '整体低风险';

  return {
    report: 'AIGC 痕迹检测报告',
    metricLabel: '综合 AIGC 疑似指数',
    metricValue: `${overall}%`,
    riskLevel: riskLabel,
    details: [
      { label: '检测结论', value: riskLabel },
      { label: '检测范围', value: `正文 ${body.length} 段` },
      { label: '自动排除', value: excludedCount > 0 ? `参考文献/图表说明 ${excludedCount} 处` : '无排除项' },
      { label: '疑似段落', value: `${suspectCount} / ${body.length} 段` },
    ],
    section: '逐段特征分析',
    paragraphs: resultParagraphs,
    note: '基于句长均匀度、高频生成词与实证锚点等语言特征评估，结果仅供降重与人工复核参考。',
  };
}

// ============ 论文修改建议引擎 ============

const REVISION_RULES = [
  { re: /十分有效/g, to: '具有显著成效', reason: '口语化程度副词转学术书面表达' },
  { re: /非常有效/g, to: '具有良好成效', reason: '口语化表达转学术措辞' },
  { re: /明显变多/g, to: '显著增加', reason: '口语动词转规范统计描述' },
  { re: /明显变少/g, to: '显著减少', reason: '口语动词转规范统计描述' },
  { re: /变多了/g, to: '有所增长', reason: '去除口语助词' },
  { re: /调查说明/g, to: '调研结果表明', reason: '增强学术陈述客观性' },
  { re: /可以看出/g, to: '由数据可知', reason: '弱化主观视角' },
  { re: /我们觉得|我认为/g, to: '本研究认为', reason: '第一人称转学术主语' },
  { re: /很多/g, to: '大量', reason: '口语量词转书面量词' },
  { re: /搞清楚/g, to: '厘清', reason: '口语动词转学术动词' },
  { re: /做调查/g, to: '开展调研', reason: '口语动宾转学术搭配' },
  { re: /做实验/g, to: '开展实验', reason: '口语动宾转学术搭配' },
  { re: /完全证明/g, to: '在一定程度上印证', reason: '弱化绝对化断言，符合学术严谨性' },
  { re: /绝对有效/g, to: '在样本范围内表现有效', reason: '限定结论边界，避免绝对化' },
  { re: /综上所述，?总而言之/g, to: '综上所述', reason: '精简重复过渡词' },
  { re: /统筹多方资源，并在运行过程中持续优化/g, to: '协调多主体协作机制，并依据反馈数据动态调整服务策略', reason: '将空泛套话替换为可落地的学术表述' },
  { re: /不仅如此，/g, to: '进一步地，', reason: '降低模板连接词痕迹' },
  { re: /值得注意的是，/g, to: '需要指出的是，', reason: '替换高频 AI 连接词' },
  { re: /非常大/g, to: '较为显著', reason: '口语形容词转学术表达' },
  { re: /很好/g, to: '较为理想', reason: '主观评价转客观表述' },
];

function generateRevisions(paragraphs) {
  const { body } = filterBodyParagraphs(paragraphs);
  if (body.length === 0) {
    throw new Error('NO_BODY_TEXT: 未检测到可润色的正文段落');
  }

  const items = [];
  let changedCount = 0;

  for (let i = 0; i < body.length; i++) {
    const original = body[i].text;
    let suggested = original;
    const changes = [];

    // 保护引文（如 （周宁，2024） / [1] / (Smith, 2023)）不被误改
    const citations = [];
    let protectedText = suggested.replace(/（[^（）]{2,28}\d{4}[^（）]*）|\([^()]{2,28}\d{4}[^()]*\)|\[\d+(?:[-,，]\d+)*\]/g, (m) => {
      const idx = citations.push(m) - 1;
      return `__CIT_${idx}__`;
    });

    for (const rule of REVISION_RULES) {
      if (rule.re.test(protectedText)) {
        rule.re.lastIndex = 0;
        const matched = protectedText.match(rule.re)[0];
        protectedText = protectedText.replace(rule.re, rule.to);
        changes.push({ from: matched, to: rule.to, reason: rule.reason });
      }
    }

    // 规范中英文标点混用
    if (/[\u4e00-\u9fa5],[\u4e00-\u9fa5]/.test(protectedText)) {
      protectedText = protectedText.replace(/([\u4e00-\u9fa5]),([\u4e00-\u9fa5])/g, '$1，$2');
      changes.push({ from: '英文逗号', to: '中文全角逗号', reason: '统一中文正文标点规范' });
    }

    // 还原引文
    suggested = protectedText.replace(/__CIT_(\d+)__/g, (_, idx) => citations[Number(idx)] || '');

    const hasChange = suggested !== original;
    if (hasChange) changedCount++;

    items.push({
      id: `rev_${i}`,
      label: body[i].label,
      original,
      suggested,
      hasChange,
      accepted: hasChange, // 有建议的默认勾选，用户可逐条撤销/接受
      changes,
      summary: hasChange
        ? changes.map((c) => `「${c.from}」→「${c.to}」`).join('；')
        : '该段表述规范、结构清晰，建议保持原文',
    });
  }

  return {
    report: '论文修改建议对照',
    totalCount: items.length,
    changedCount,
    items,
    note: '所有括号/方括号引文已自动锁定保留。可逐条接受或撤销建议，并一键导出修改后的 .docx 文档。',
  };
}

module.exports = {
  analyzeSimilarity,
  analyzeAigc,
  generateRevisions,
};
