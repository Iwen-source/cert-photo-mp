/**
 * 纯 JS .docx 编解码引擎
 * - parseDocx(arrayBuffer): 兼容 Word / WPS 真实 .docx（支持嵌套段落、outlineLvl 标题识别、实体解码）
 * - buildDocx({ title, subtitle, paragraphs, metaLines }): 生成标准 OpenXML .docx
 */

const { parseZip, buildZip, utf8Decode } = require('./zipUtil');

function safeCodePoint(cp) {
  return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)
    ? String.fromCodePoint(cp) : '\uFFFD';
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => safeCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

function escapeXml(str) {
  // XML 1.0 禁止的控制字符直接剔除，避免生成 Word 无法打开的非法 XML。
  return String(str == null ? '' : str)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function extractParagraphBlocks(xml) {
  // 去掉文本框嵌套内容避免截断外层 <w:p>
  const cleaned = xml.replace(/<w:txbxContent[\s\S]*?<\/w:txbxContent>/g, '');
  const blocks = [];
  const pRegex = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
  let match;
  while ((match = pRegex.exec(cleaned)) !== null) {
    blocks.push(match[1]);
  }
  return blocks;
}

/**
 * 解析 .docx 文件 ArrayBuffer
 * @param {ArrayBuffer|Uint8Array} buffer
 * @returns {{ title: string, paragraphs: Array<{ text: string, isHeading: boolean, level: number }>, charCount: number }}
 */
function parseDocx(buffer) {
  const files = parseZip(buffer, (name) => name === 'word/document.xml');
  const docBytes = files.get('word/document.xml');
  if (!docBytes) {
    throw new Error('INVALID_DOCX: 文件中缺少 word/document.xml，请确认是标准 .docx 文档');
  }

  const xml = utf8Decode(docBytes);
  const blocks = extractParagraphBlocks(xml);
  const paragraphs = [];

  for (const pContent of blocks) {
    const styleMatch = pContent.match(/<w:pStyle\s+w:val="([^"]+)"/);
    const styleVal = styleMatch ? styleMatch[1] : '';
    const outlineMatch = pContent.match(/<w:outlineLvl\s+w:val="(\d+)"/);

    let level = 0;
    if (/^(Heading|标题|Title|\d+$)/i.test(styleVal)) {
      const numMatch = styleVal.match(/(\d+)/);
      level = numMatch ? Math.min(3, Math.max(1, Number(numMatch[1]))) : 1;
    } else if (outlineMatch) {
      level = Math.min(3, Number(outlineMatch[1]) + 1);
    }

    const normalized = pContent
      .replace(/<w:tab\s*\/>/g, '  ')
      .replace(/<w:br(?:\s[^>]*)?\/>/g, '\n');

    const textParts = [];
    const tRegex = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g;
    let tMatch;
    while ((tMatch = tRegex.exec(normalized)) !== null) {
      textParts.push(decodeXmlEntities(tMatch[1]));
    }

    const text = textParts.join('').replace(/\r/g, '').trim();
    if (!text) continue;

    const heuristicHeading =
      level > 0 ||
      (text.length <= 36 &&
        /^(第[一二三四五六七八九十\d]+[章节部分]|[一二三四五六七八九十]+、|\d+(\.\d+)*\s+\S+|摘要|引言|绪论|结论|参考文献|Abstract|Introduction|Conclusion)/i.test(
          text
        ));

    paragraphs.push({
      text,
      isHeading: heuristicHeading,
      level: level || (heuristicHeading ? 2 : 0),
    });
  }

  if (paragraphs.length === 0) {
    throw new Error('EMPTY_DOCX: 未在文档中解析到有效文本内容');
  }

  const title = paragraphs[0].text.length <= 48 ? paragraphs[0].text : '未命名文档';
  const charCount = paragraphs.reduce((sum, p) => sum + p.text.replace(/\s+/g, '').length, 0);
  return { title, paragraphs, charCount };
}

function parsePlainTextToParagraphs(rawText) {
  const lines = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  return lines.map((text, idx) => {
    const isHeading =
      (idx === 0 && text.length <= 36) ||
      (text.length <= 32 &&
        /^(第[一二三四五六七八九十\d]+[章节部分]|[一二三四五六七八九十]+、|\d+(\.\d+)*\s+\S+|摘要|引言|结论|参考文献)/.test(
          text
        ));
    return { text, isHeading, level: isHeading ? (idx === 0 ? 1 : 2) : 0 };
  });
}

function buildDocx(doc) {
  const title = doc.title || '';
  const subtitle = doc.subtitle || '';
  const metaLines = Array.isArray(doc.metaLines) ? doc.metaLines : [];
  const paragraphs = Array.isArray(doc.paragraphs) ? doc.paragraphs : [];

  const bodyBlocks = [];

  if (title) {
    bodyBlocks.push(
      `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="160"/></w:pPr>` +
        `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="微软雅黑" w:hAnsi="Calibri"/><w:b/><w:sz w:val="34"/><w:color w:val="0F172A"/></w:rPr>` +
        `<w:t xml:space="preserve">${escapeXml(title)}</w:t></w:r></w:p>`
    );
  }

  if (subtitle) {
    bodyBlocks.push(
      `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="200"/></w:pPr>` +
        `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="微软雅黑" w:hAnsi="Calibri"/><w:sz w:val="20"/><w:color w:val="64748B"/></w:rPr>` +
        `<w:t xml:space="preserve">${escapeXml(subtitle)}</w:t></w:r></w:p>`
    );
  }

  for (const meta of metaLines) {
    bodyBlocks.push(
      `<w:p><w:pPr><w:spacing w:after="80"/></w:pPr>` +
        `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="微软雅黑" w:hAnsi="Calibri"/><w:sz w:val="20"/><w:color w:val="475569"/></w:rPr>` +
        `<w:t xml:space="preserve">${escapeXml(meta)}</w:t></w:r></w:p>`
    );
  }

  for (const item of paragraphs) {
    const p = typeof item === 'string' ? { text: item, isHeading: false } : item;
    if (!p || !p.text) continue;
    const isH = Boolean(p.isHeading);
    const sz = isH ? (p.level === 1 ? '28' : '24') : '21';
    const boldTag = isH ? '<w:b/>' : '';
    const color = isH ? '1E3A8A' : '1E293B';
    const spacing = isH
      ? '<w:spacing w:before="220" w:after="100" w:line="320" w:lineRule="auto"/>'
      : '<w:spacing w:after="120" w:line="360" w:lineRule="auto"/>';

    const lines = String(p.text).split('\n');
    const runs = lines
      .map((line, i) => {
        const br = i > 0 ? '<w:br/>' : '';
        return (
          `${br}<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="宋体" w:hAnsi="Calibri"/>` +
          `${boldTag}<w:sz w:val="${sz}"/><w:color w:val="${color}"/></w:rPr>` +
          `<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`
        );
      })
      .join('');

    bodyBlocks.push(`<w:p><w:pPr>${spacing}</w:pPr>${runs}</w:p>`);
  }

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:body>' +
    bodyBlocks.join('') +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>' +
    '</w:body></w:document>';

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>';

  const relsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

  const docRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';

  return buildZip([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: relsXml },
    { name: 'word/_rels/document.xml.rels', content: docRelsXml },
    { name: 'word/document.xml', content: documentXml },
  ]);
}

module.exports = {
  parseDocx,
  parsePlainTextToParagraphs,
  buildDocx,
};
