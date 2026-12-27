const { crc32 } = require('./dpiInjector');

// JPG、PNG 已压缩，直接打包以保留各照片原始字节。
function utf8NameBytes(name) {
  const bytes = [];
  for (const char of String(name)) {
    const cp = char.codePointAt(0);
    if (cp < 0x80) bytes.push(cp);
    else if (cp < 0x800) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return new Uint8Array(bytes);
}

function packPhotos(files) {
  if (!Array.isArray(files) || files.length === 0 || files.length > 65535) {
    throw new RangeError('packPhotos 文件数量无效');
  }
  const usedNames = new Set();
  const entries = files.map(({ name, buffer }) => {
    let unique = String(name);
    if (usedNames.has(unique)) {
      const dot = unique.lastIndexOf('.');
      const stem = dot > 0 ? unique.slice(0, dot) : unique;
      const ext = dot > 0 ? unique.slice(dot) : '';
      let n = 2;
      while (usedNames.has(`${stem}-${n}${ext}`)) n++;
      unique = `${stem}-${n}${ext}`;
    }
    usedNames.add(unique);
    return { name: utf8NameBytes(unique), data: new Uint8Array(buffer) };
  });
  const fileSize = entries.reduce((sum, entry) => sum + 30 + entry.name.length + entry.data.length, 0);
  const directorySize = entries.reduce((sum, entry) => sum + 46 + entry.name.length, 0);
  const bytes = new Uint8Array(fileSize + directorySize + 22);
  const view = new DataView(bytes.buffer);
  const u16 = (offset, value) => view.setUint16(offset, value, true);
  const u32 = (offset, value) => view.setUint32(offset, value, true);
  let local = 0;
  let central = fileSize;

  for (const { name, data } of entries) {
    const crc = crc32(data, 0, data.length);
    u32(local, 0x04034b50);
    u16(local + 4, 20);
    u16(local + 6, 0x800); // UTF-8 文件名标志
    u16(local + 12, 33); // ZIP 日期下限 1980-01-01
    u32(local + 14, crc);
    u32(local + 18, data.length);
    u32(local + 22, data.length);
    u16(local + 26, name.length);
    bytes.set(name, local + 30);
    bytes.set(data, local + 30 + name.length);

    u32(central, 0x02014b50);
    u16(central + 4, 20);
    u16(central + 6, 20);
    u16(central + 8, 0x800);
    u16(central + 14, 33);
    u32(central + 16, crc);
    u32(central + 20, data.length);
    u32(central + 24, data.length);
    u16(central + 28, name.length);
    u32(central + 42, local);
    bytes.set(name, central + 46);
    local += 30 + name.length + data.length;
    central += 46 + name.length;
  }

  u32(central, 0x06054b50);
  u16(central + 8, entries.length);
  u16(central + 10, entries.length);
  u32(central + 12, directorySize);
  u32(central + 16, fileSize);
  return bytes.buffer;
}

module.exports = { packPhotos };
