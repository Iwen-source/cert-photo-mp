/**
 * 纯 JS UTF-8 / CRC32 / RFC1951 Inflate / ZIP 编解码工具
 * 零外部依赖，兼容微信小程序真机、开发者工具与 Node.js 单测
 */

function utf8Encode(str) {
  const s = String(str == null ? '' : str);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let code = s.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
      const low = s.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
        i++;
      }
    }
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    }
  }
  return new Uint8Array(out);
}

function utf8Decode(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = '';
  let i = 0;
  const cont = (idx) => idx < u8.length && (u8[idx] & 0xc0) === 0x80;
  while (i < u8.length) {
    const b0 = u8[i];
    if (b0 < 0x80) { out += String.fromCharCode(b0); i++; continue; }
    let cp = -1; let len = 0;
    if (b0 >= 0xc2 && b0 <= 0xdf && cont(i + 1)) { cp = ((b0 & 0x1f) << 6) | (u8[i + 1] & 0x3f); len = 2; }
    else if (b0 >= 0xe0 && b0 <= 0xef && cont(i + 1) && cont(i + 2)) {
      cp = ((b0 & 0x0f) << 12) | ((u8[i + 1] & 0x3f) << 6) | (u8[i + 2] & 0x3f); len = 3;
      if (cp < 0x800 || (cp >= 0xd800 && cp <= 0xdfff)) cp = -1;
    } else if (b0 >= 0xf0 && b0 <= 0xf4 && cont(i + 1) && cont(i + 2) && cont(i + 3)) {
      cp = ((b0 & 0x07) << 18) | ((u8[i + 1] & 0x3f) << 12) | ((u8[i + 2] & 0x3f) << 6) | (u8[i + 3] & 0x3f); len = 4;
      if (cp < 0x10000 || cp > 0x10ffff) cp = -1;
    }
    if (cp < 0) { out += '\uFFFD'; i++; continue; }
    out += String.fromCodePoint(cp);
    i += len;
  }
  return out;
}

// CRC32 查表
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) {
    c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

// ============ RFC 1951 Raw Inflate (用于 ZIP Deflate 与 PDF FlateDecode) ============

const LEN_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
  35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
];
const LEN_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
  3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
  257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
  7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function buildHuffmanTree(lengths) {
  let maxBits = 0;
  for (let i = 0; i < lengths.length; i++) {
    if (lengths[i] > maxBits) maxBits = lengths[i];
  }
  if (maxBits === 0) return { maxBits: 0, map: new Map() };

  const blCount = new Int32Array(maxBits + 1);
  for (let i = 0; i < lengths.length; i++) {
    if (lengths[i] > 0) blCount[lengths[i]]++;
  }

  const nextCode = new Int32Array(maxBits + 1);
  let code = 0;
  for (let bits = 1; bits <= maxBits; bits++) {
    code = (code + blCount[bits - 1]) << 1;
    nextCode[bits] = code;
  }

  // key = (len << 16) | code
  const map = new Map();
  for (let sym = 0; sym < lengths.length; sym++) {
    const len = lengths[sym];
    if (len > 0) {
      map.set((len << 16) | nextCode[len], sym);
      nextCode[len]++;
    }
  }
  return { maxBits, map };
}

const FIXED_LIT_TREE = (() => {
  const lens = new Uint8Array(288);
  for (let i = 0; i <= 143; i++) lens[i] = 8;
  for (let i = 144; i <= 255; i++) lens[i] = 9;
  for (let i = 256; i <= 279; i++) lens[i] = 7;
  for (let i = 280; i <= 287; i++) lens[i] = 8;
  return buildHuffmanTree(lens);
})();

const FIXED_DIST_TREE = (() => {
  const lens = new Uint8Array(32);
  lens.fill(5);
  return buildHuffmanTree(lens);
})();

const MAX_INFLATE_OUTPUT = 64 * 1024 * 1024;

function inflateRaw(input, maxOutput = MAX_INFLATE_OUTPUT) {
  const src = input instanceof Uint8Array ? input : new Uint8Array(input);
  let bitPos = 0;
  const totalBits = src.length * 8;

  const readBits = (n) => {
    let val = 0;
    for (let i = 0; i < n; i++) {
      if (bitPos >= totalBits) throw new Error('INFLATE_EOF');
      const byteIdx = bitPos >> 3;
      const bitIdx = bitPos & 7;
      val |= ((src[byteIdx] >> bitIdx) & 1) << i;
      bitPos++;
    }
    return val;
  };

  const decodeSymbol = (tree) => {
    let code = 0;
    for (let len = 1; len <= tree.maxBits; len++) {
      if (bitPos >= totalBits) throw new Error('INFLATE_EOF');
      const bit = (src[bitPos >> 3] >> (bitPos & 7)) & 1;
      bitPos++;
      code = (code << 1) | bit;
      const sym = tree.map.get((len << 16) | code);
      if (sym !== undefined) return sym;
    }
    throw new Error('INFLATE_BAD_CODE');
  };

  const out = [];
  let bfinal = 0;
  while (!bfinal) {
    bfinal = readBits(1);
    const btype = readBits(2);

    if (btype === 0) {
      // Stored block
      if ((bitPos & 7) !== 0) bitPos += 8 - (bitPos & 7);
      const p = bitPos >> 3;
      if (p + 4 > src.length) throw new Error('INFLATE_BAD_STORED');
      const len = src[p] | (src[p + 1] << 8);
      const nlen = src[p + 2] | (src[p + 3] << 8);
      if ((len ^ nlen) !== 0xffff) throw new Error('INFLATE_BAD_STORED_NLEN');
      const start = p + 4;
      if (start + len > src.length) throw new Error('INFLATE_STORED_OVERFLOW');
      if (out.length + len > maxOutput) throw new Error('INFLATE_OUTPUT_TOO_LARGE');
      for (let i = 0; i < len; i++) out.push(src[start + i]);
      bitPos = (start + len) * 8;
    } else if (btype === 1 || btype === 2) {
      let litTree = FIXED_LIT_TREE;
      let distTree = FIXED_DIST_TREE;

      if (btype === 2) {
        const hlit = readBits(5) + 257;
        const hdist = readBits(5) + 1;
        const hclen = readBits(4) + 4;
        const clLens = new Uint8Array(19);
        for (let i = 0; i < hclen; i++) {
          clLens[CL_ORDER[i]] = readBits(3);
        }
        const clTree = buildHuffmanTree(clLens);
        const total = hlit + hdist;
        const lens = new Uint8Array(total);
        let idx = 0;
        while (idx < total) {
          const sym = decodeSymbol(clTree);
          if (sym < 16) {
            lens[idx++] = sym;
          } else if (sym === 16) {
            const repeat = readBits(2) + 3;
            const prev = idx > 0 ? lens[idx - 1] : 0;
            for (let r = 0; r < repeat && idx < total; r++) lens[idx++] = prev;
          } else if (sym === 17) {
            const repeat = readBits(3) + 3;
            for (let r = 0; r < repeat && idx < total; r++) lens[idx++] = 0;
          } else if (sym === 18) {
            const repeat = readBits(7) + 11;
            for (let r = 0; r < repeat && idx < total; r++) lens[idx++] = 0;
          }
        }
        litTree = buildHuffmanTree(lens.subarray(0, hlit));
        distTree = buildHuffmanTree(lens.subarray(hlit));
      }

      while (true) {
        const sym = decodeSymbol(litTree);
        if (sym < 256) {
          if (out.length >= maxOutput) throw new Error('INFLATE_OUTPUT_TOO_LARGE');
          out.push(sym);
        } else if (sym === 256) {
          break;
        } else {
          const lenIdx = sym - 257;
          if (lenIdx < 0 || lenIdx >= LEN_BASE.length) throw new Error('INFLATE_BAD_LEN');
          const length = LEN_BASE[lenIdx] + (LEN_EXTRA[lenIdx] ? readBits(LEN_EXTRA[lenIdx]) : 0);
          const distSym = decodeSymbol(distTree);
          if (distSym < 0 || distSym >= DIST_BASE.length) throw new Error('INFLATE_BAD_DIST');
          const dist = DIST_BASE[distSym] + (DIST_EXTRA[distSym] ? readBits(DIST_EXTRA[distSym]) : 0);
          if (dist > out.length) throw new Error('INFLATE_BAD_DIST_RANGE');
          if (out.length + length > maxOutput) throw new Error('INFLATE_OUTPUT_TOO_LARGE');
          for (let i = 0; i < length; i++) {
            out.push(out[out.length - dist]);
          }
        }
      }
    } else {
      throw new Error('INFLATE_INVALID_BTYPE');
    }
  }
  return new Uint8Array(out);
}

function inflateZlib(input, maxOutput = MAX_INFLATE_OUTPUT) {
  const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (u8.length < 6) throw new Error('ZLIB_TOO_SHORT');
  const cmf = u8[0];
  const flg = u8[1];
  if ((cmf & 0x0f) !== 8 || ((cmf << 8) | flg) % 31 !== 0) {
    // 若非标准 zlib 头则尝试按 raw deflate 解压
    return inflateRaw(u8, maxOutput);
  }
  let offset = 2;
  if (flg & 0x20) offset += 4; // FDICT
  return inflateRaw(u8.subarray(offset, u8.length - 4), maxOutput);
}

// ============ ZIP 读取与无损打包 ============

function readU16LE(u8, o) {
  return u8[o] | (u8[o + 1] << 8);
}

function readU32LE(u8, o) {
  return (u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16) | (u8[o + 3] << 24)) >>> 0;
}

function writeU16LE(arr, o, v) {
  arr[o] = v & 0xff;
  arr[o + 1] = (v >>> 8) & 0xff;
}

function writeU32LE(arr, o, v) {
  arr[o] = v & 0xff;
  arr[o + 1] = (v >>> 8) & 0xff;
  arr[o + 2] = (v >>> 16) & 0xff;
  arr[o + 3] = (v >>> 24) & 0xff;
}

/**
 * 解析 ZIP Buffer，返回 Map<entryPath, Uint8Array>
 * 支持按需过滤 entryFilter(name) => boolean，节省内存
 */
function parseZip(buffer, entryFilter) {
  const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const files = new Map();

  // 从末尾向前查找 End of Central Directory (0x06054b50)
  let eocdOffset = -1;
  const minPos = Math.max(0, u8.length - 65557);
  for (let i = u8.length - 22; i >= minPos; i--) {
    if (u8[i] === 0x50 && u8[i + 1] === 0x4b && u8[i + 2] === 0x05 && u8[i + 3] === 0x06
      && i + 22 + readU16LE(u8, i + 20) === u8.length) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('INVALID_ZIP: 未找到 ZIP 结束目录标记，文件可能不是有效的 .docx');
  }

  const totalEntries = readU16LE(u8, eocdOffset + 10);
  const cdOffset = readU32LE(u8, eocdOffset + 16);

  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > u8.length || readU32LE(u8, pos) !== 0x02014b50) throw new Error('INVALID_ZIP: 中央目录损坏');
    const flags = readU16LE(u8, pos + 8);
    const method = readU16LE(u8, pos + 10);
    const expectedCrc = readU32LE(u8, pos + 16);
    const compSize = readU32LE(u8, pos + 20);
    const uncompSize = readU32LE(u8, pos + 24);
    if (flags & 0x0001) throw new Error('INVALID_ZIP: 不支持加密条目');
    if (compSize === 0xffffffff || uncompSize === 0xffffffff) throw new Error('INVALID_ZIP: 不支持 ZIP64');
    if (uncompSize > MAX_INFLATE_OUTPUT) throw new Error('INVALID_ZIP: 条目解压体积超限');
    const nameLen = readU16LE(u8, pos + 28);
    const extraLen = readU16LE(u8, pos + 30);
    const commentLen = readU16LE(u8, pos + 32);
    const localOffset = readU32LE(u8, pos + 42);

    const name = utf8Decode(u8.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if (entryFilter && !entryFilter(name)) continue;
    if (localOffset + 30 > u8.length || readU32LE(u8, localOffset) !== 0x04034b50) continue;

    const lNameLen = readU16LE(u8, localOffset + 26);
    const lExtraLen = readU16LE(u8, localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const compData = u8.subarray(dataStart, dataStart + compSize);

    if (files.has(name)) throw new Error(`INVALID_ZIP: 重复条目 ${name}`);
    let data = null;
    if (method === 0) data = compData.slice();
    else if (method === 8) data = inflateRaw(compData, Math.max(uncompSize, 1));
    else continue;
    if (data.length !== uncompSize) throw new Error(`INVALID_ZIP: 条目大小不符 ${name}`);
    if (crc32(data) !== expectedCrc) throw new Error(`INVALID_ZIP: CRC 校验失败 ${name}`);
    files.set(name, data);
  }
  return files;
}

/**
 * 构建标准 Store (method=0) ZIP ArrayBuffer
 * @param {Array<{ name: string, content: string | Uint8Array }>} entries
 * @returns {ArrayBuffer}
 */
function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = utf8Encode(entry.name);
    const dataBytes =
      entry.content instanceof Uint8Array ? entry.content : utf8Encode(entry.content);
    const checksum = crc32(dataBytes);
    const size = dataBytes.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    writeU32LE(localHeader, 0, 0x04034b50);
    writeU16LE(localHeader, 4, 20); // version needed
    writeU16LE(localHeader, 6, 0x0800); // UTF-8 flag
    writeU16LE(localHeader, 8, 0); // method = store
    writeU32LE(localHeader, 14, checksum);
    writeU32LE(localHeader, 18, size);
    writeU32LE(localHeader, 22, size);
    writeU16LE(localHeader, 26, nameBytes.length);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    writeU32LE(centralHeader, 0, 0x02014b50);
    writeU16LE(centralHeader, 4, 20);
    writeU16LE(centralHeader, 6, 20);
    writeU16LE(centralHeader, 8, 0x0800);
    writeU16LE(centralHeader, 10, 0);
    writeU32LE(centralHeader, 16, checksum);
    writeU32LE(centralHeader, 20, size);
    writeU32LE(centralHeader, 24, size);
    writeU16LE(centralHeader, 28, nameBytes.length);
    writeU32LE(centralHeader, 42, offset);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    offset += localHeader.length + size;
  }

  let cdSize = 0;
  for (const p of centralParts) cdSize += p.length;

  const eocd = new Uint8Array(22);
  writeU32LE(eocd, 0, 0x06054b50);
  writeU16LE(eocd, 8, entries.length);
  writeU16LE(eocd, 10, entries.length);
  writeU32LE(eocd, 12, cdSize);
  writeU32LE(eocd, 16, offset);

  const totalLen = offset + cdSize + 22;
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const p of localParts) {
    out.set(p, cursor);
    cursor += p.length;
  }
  for (const p of centralParts) {
    out.set(p, cursor);
    cursor += p.length;
  }
  out.set(eocd, cursor);
  return out.buffer;
}

module.exports = {
  utf8Encode,
  utf8Decode,
  crc32,
  inflateRaw,
  inflateZlib,
  parseZip,
  buildZip,
};
