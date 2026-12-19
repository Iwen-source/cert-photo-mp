/**
 * 纯 JS 文本型 PDF 内容提取引擎
 * - 支持未压缩与 /FlateDecode 压缩流（复用 zipUtil.inflateZlib）
 * - 支持 ToUnicode CMap (beginbfchar / beginbfrange) 解码中文/Unicode 文本
 * - 支持 UTF-16BE / Latin / WinAnsi 字符串解析，自动识别加密 PDF 与纯图片扫描件
 */

const { inflateZlib, utf8Decode } = require('./zipUtil');

function bytesToLatin1(u8, start = 0, end = u8.length) {
  let out = '';
  const chunk = 8192;
  for (let i = start; i < end; i += chunk) {
    const slice = u8.subarray(i, Math.min(i + chunk, end));
    out += String.fromCharCode.apply(null, slice);
  }
  return out;
}

function decodeUtf16BEHex(hex) {
  const clean = hex.replace(/\s+/g, '');
  let out = '';
  for (let i = 0; i + 3 < clean.length; i += 4) {
    out += String.fromCharCode(parseInt(clean.slice(i, i + 4), 16));
  }
  return out;
}

function parseToUnicodeCMap(streamText, cmap) {
  if (!/begincmap|beginbfchar|beginbfrange/.test(streamText)) return;

  // beginbfchar ... endbfchar
  const charBlockRe = /beginbfchar([\s\S]*?)endbfchar/g;
  let m;
  while ((m = charBlockRe.exec(streamText)) !== null) {
    const pairRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
    let p;
    while ((p = pairRe.exec(m[1])) !== null) {
      const srcHex = p[1].toUpperCase();
      const dst = decodeUtf16BEHex(p[2]);
      if (dst) cmap.set(srcHex, dst);
    }
  }

  // beginbfrange ... endbfrange
  const rangeBlockRe = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = rangeBlockRe.exec(streamText)) !== null) {
    const lineRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]+)\])/g;
    let r;
    while ((r = lineRe.exec(m[1])) !== null) {
      const start = parseInt(r[1], 16);
      const end = parseInt(r[2], 16);
      const hexLen = r[1].length;
      if (end - start > 4096) continue;
      if (r[3]) {
        let dstCode = parseInt(r[3], 16);
        for (let c = start; c <= end; c++) {
          const key = c.toString(16).toUpperCase().padStart(hexLen, '0');
          cmap.set(key, String.fromCodePoint(dstCode++));
        }
      } else if (r[4]) {
        const arr = r[4].match(/<([0-9a-fA-F]+)>/g) || [];
        for (let i = 0; i < arr.length && start + i <= end; i++) {
          const key = (start + i).toString(16).toUpperCase().padStart(hexLen, '0');
          cmap.set(key, decodeUtf16BEHex(arr[i].slice(1, -1)));
        }
      }
    }
  }
}

function unescapePdfLiteral(str) {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = str[++i];
    if (next === undefined) break;
    if (next === 'n') out += '\n';
    else if (next === 'r') out += '\r';
    else if (next === 't') out += '\t';
    else if (next === 'b') out += '\b';
    else if (next === 'f') out += '\f';
    else if (next === '\r' || next === '\n') {
      if (next === '\r' && str[i + 1] === '\n') i++;
    } else if (next >= '0' && next <= '7') {
      let oct = next;
      if (str[i + 1] >= '0' && str[i + 1] <= '7') oct += str[++i];
      if (str[i + 1] >= '0' && str[i + 1] <= '7') oct += str[++i];
      out += String.fromCharCode(parseInt(oct, 8) & 0xff);
    } else {
      out += next;
    }
  }
  return out;
}

function decodeHexString(hexRaw, cmap) {
  const hex = hexRaw.replace(/\s+/g, '').toUpperCase();
  if (!hex) return '';

  // UTF-16BE BOM
  if (hex.startsWith('FEFF') && hex.length >= 8) {
    return decodeUtf16BEHex(hex.slice(4));
  }

  // 优先使用 ToUnicode CMap（4位优先，其次2位）
  if (cmap && cmap.size > 0) {
    let mapped = '';
    let hit = 0;
    let total = 0;
    const step = hex.length % 4 === 0 ? 4 : 2;
    for (let i = 0; i + step <= hex.length; i += step) {
      total++;
      const token = hex.slice(i, i + step);
      if (cmap.has(token)) {
        mapped += cmap.get(token);
        hit++;
      } else if (step === 4 && cmap.has(token.slice(0, 2)) && cmap.has(token.slice(2, 4))) {
        mapped += cmap.get(token.slice(0, 2)) + cmap.get(token.slice(2, 4));
        hit++;
      }
    }
    if (total > 0 && hit / total >= 0.4) return mapped;
  }

  // 尝试按 UTF-8 / ASCII 字节解码
  const bytes = new Uint8Array(Math.floor(hex.length / 2));
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  const text = utf8Decode(bytes);
  return text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

function decodeLiteralString(raw, cmap) {
  const unescaped = unescapePdfLiteral(raw);
  if (unescaped.length >= 2 && unescaped.charCodeAt(0) === 0xfe && unescaped.charCodeAt(1) === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < unescaped.length; i += 2) {
      out += String.fromCharCode((unescaped.charCodeAt(i) << 8) | unescaped.charCodeAt(i + 1));
    }
    return out;
  }

  // 若存在 CMap 且字节非纯 ASCII，尝试按双字节/单字节查 CMap
  if (cmap && cmap.size > 0 && /[^\x20-\x7E]/.test(unescaped)) {
    let hex = '';
    for (let i = 0; i < unescaped.length; i++) {
      hex += (unescaped.charCodeAt(i) & 0xff).toString(16).toUpperCase().padStart(2, '0');
    }
    const viaMap = decodeHexString(hex, cmap);
    if (viaMap) return viaMap;
  }
  return unescaped;
}

function extractTextFromContentStream(streamText, cmap) {
  const lines = [];
  const btRe = /BT([\s\S]*?)ET/g;
  let blockMatch;

  while ((blockMatch = btRe.exec(streamText)) !== null) {
    const block = blockMatch[1];
    let currentLine = '';

    // 按顺序扫描文本操作符与换行操作符
    const tokenRe =
      /(\((?:\\.|[^\\)])*\)|<[0-9a-fA-F\s]+>|\[(?:\\.|[^\]])*\])\s*(Tj|TJ|'|"|\b)|(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(Td|TD)|T\*/g;
    let t;
    while ((t = tokenRe.exec(block)) !== null) {
      if (t[0] === 'T*') {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = '';
        continue;
      }
      if (t[5] === 'Td' || t[5] === 'TD') {
        const dy = parseFloat(t[4]);
        if (Math.abs(dy) >= 4 && currentLine.trim()) {
          lines.push(currentLine.trim());
          currentLine = '';
        }
        continue;
      }
      const operand = t[1];
      const op = t[2];
      if (!operand || !op) continue;

      if (op === "'" || op === '"') {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = '';
      }

      if (operand.startsWith('(')) {
        currentLine += decodeLiteralString(operand.slice(1, -1), cmap);
      } else if (operand.startsWith('<')) {
        currentLine += decodeHexString(operand.slice(1, -1), cmap);
      } else if (operand.startsWith('[')) {
        const itemRe = /\((?:\\.|[^\\)])*\)|<[0-9a-fA-F\s]+>|-?\d+(?:\.\d+)?/g;
        let item;
        while ((item = itemRe.exec(operand.slice(1, -1))) !== null) {
          const v = item[0];
          if (v.startsWith('(')) {
            currentLine += decodeLiteralString(v.slice(1, -1), cmap);
          } else if (v.startsWith('<')) {
            currentLine += decodeHexString(v.slice(1, -1), cmap);
          } else {
            const kern = parseFloat(v);
            if (kern < -180 && currentLine && !currentLine.endsWith(' ')) {
              currentLine += ' ';
            }
          }
        }
      }
    }

    if (currentLine.trim()) lines.push(currentLine.trim());
  }
  return lines;
}

/**
 * 解析 PDF ArrayBuffer 并提取段落文本
 * @param {ArrayBuffer|Uint8Array} buffer
 * @returns {{ pageCount: number, isScanned: boolean, paragraphs: Array<{ text: string, isHeading: boolean, level: number }>, charCount: number }}
 */
function extractPdfText(buffer) {
  const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const header = bytesToLatin1(u8, 0, Math.min(16, u8.length));
  if (!header.includes('%PDF-')) {
    throw new Error('INVALID_PDF: 所选文件不是有效的 PDF 文档');
  }

  const rawLatin = bytesToLatin1(u8);
  if (/\/Encrypt\s+\d+\s+\d+\s+R|\/Encrypt\s*<</.test(rawLatin)) {
    throw new Error('ENCRYPTED_PDF: 该 PDF 已加密保护，请先解除密码后再转换');
  }

  const pageMatches = rawLatin.match(/\/Type\s*\/Page\b(?!s)/g);
  const pageCount = pageMatches ? pageMatches.length : 1;

  // 收集所有 stream 对象
  const streams = [];
  const streamRe = /(<<[\s\S]{0,1200}?>>)\s*stream\r?\n/g;
  let m;
  while ((m = streamRe.exec(rawLatin)) !== null) {
    const dict = m[1];
    const startIdx = m.index + m[0].length;
    const endIdx = rawLatin.indexOf('endstream', startIdx);
    if (endIdx === -1) break;

    // 跳过图片 XObject，只处理文本内容流与 CMap
    if (/\/Subtype\s*\/Image\b/.test(dict)) {
      streamRe.lastIndex = endIdx + 9;
      continue;
    }

    let dataEnd = endIdx;
    while (dataEnd > startIdx && (u8[dataEnd - 1] === 0x0a || u8[dataEnd - 1] === 0x0d)) {
      dataEnd--;
    }

    const slice = u8.subarray(startIdx, dataEnd);
    let decodedBytes = slice;
    if (/\/FlateDecode\b/.test(dict)) {
      try {
        decodedBytes = inflateZlib(slice);
      } catch (_) {
        streamRe.lastIndex = endIdx + 9;
        continue;
      }
    }

    streams.push(bytesToLatin1(decodedBytes));
    streamRe.lastIndex = endIdx + 9;
  }

  // 第一遍：构建全局 ToUnicode CMap
  const cmap = new Map();
  for (const s of streams) {
    parseToUnicodeCMap(s, cmap);
  }

  // 第二遍：提取内容流文本
  const rawLines = [];
  for (const s of streams) {
    if (!s.includes('BT')) continue;
    const extracted = extractTextFromContentStream(s, cmap);
    for (const line of extracted) {
      const cleaned = line.replace(/\s+/g, ' ').trim();
      if (cleaned) rawLines.push(cleaned);
    }
  }

  // 合并短断行并识别标题
  const paragraphs = [];
  for (const line of rawLines) {
    const isHeading =
      line.length <= 34 &&
      /^(第[一二三四五六七八九十\d]+[章节部分]|[一二三四五六七八九十]+、|\d+(\.\d+)*\s+\S+|摘要|引言|结论|参考文献|Abstract|Introduction)/i.test(
        line
      );
    paragraphs.push({ text: line, isHeading, level: isHeading ? 2 : 0 });
  }

  const charCount = paragraphs.reduce((sum, p) => sum + p.text.replace(/\s+/g, '').length, 0);
  const isScanned = charCount < 8;

  return {
    pageCount,
    isScanned,
    paragraphs,
    charCount,
  };
}

module.exports = {
  extractPdfText,
};
