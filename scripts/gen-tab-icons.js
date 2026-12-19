/**
 * 生成 81x81 PNG 底栏图标，支持灰、蓝双态。
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT_DIR = path.resolve(__dirname, '../miniprogram/assets/tabs');
fs.mkdirSync(OUT_DIR, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function makePng(size, drawFn) {
  const raw = Buffer.alloc(size * (1 + size * 4), 0);
  const setPx = (x, y, r, g, b, a = 255) => {
    if (x < 0 || x >= size || y < 0 || y >= size) return;
    const idx = y * (1 + size * 4) + 1 + x * 4;
    raw[idx] = r;
    raw[idx + 1] = g;
    raw[idx + 2] = b;
    raw[idx + 3] = a;
  };
  drawFn(setPx, size);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function drawThickRect(setPx, x0, y0, x1, y1, t, rgb) {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (x - x0 < t || x1 - x < t || y - y0 < t || y1 - y < t) {
        setPx(x, y, rgb[0], rgb[1], rgb[2], 255);
      }
    }
  }
}

function drawCircleRing(setPx, cx, cy, r, t, rgb, halfTopOnly = false) {
  for (let y = Math.floor(cy - r - t); y <= Math.ceil(cy + r + t); y++) {
    if (halfTopOnly && y > cy) continue;
    for (let x = Math.floor(cx - r - t); x <= Math.ceil(cx + r + t); x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (Math.abs(d - r) <= t / 2) {
        setPx(x, y, rgb[0], rgb[1], rgb[2], 255);
      }
    }
  }
}

function drawLine(setPx, x0, y0, x1, y1, t, rgb) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2;
  for (let i = 0; i <= steps; i++) {
    const x = Math.round(x0 + ((x1 - x0) * i) / steps);
    const y = Math.round(y0 + ((y1 - y0) * i) / steps);
    for (let dy = -Math.floor(t / 2); dy <= Math.floor(t / 2); dy++) {
      for (let dx = -Math.floor(t / 2); dx <= Math.floor(t / 2); dx++) {
        setPx(x + dx, y + dy, rgb[0], rgb[1], rgb[2], 255);
      }
    }
  }
}

const GRAY = [148, 163, 184];
const BLUE = [37, 99, 235];

// 1. Home Icon (House + Grid)
function renderHome(rgb) {
  return makePng(81, (setPx) => {
    drawLine(setPx, 40, 14, 13, 38, 5, rgb);
    drawLine(setPx, 40, 14, 67, 38, 5, rgb);
    drawThickRect(setPx, 20, 36, 60, 66, 5, rgb);
    drawThickRect(setPx, 35, 48, 45, 66, 4, rgb);
  });
}

// 2. ID Photo Icon (4 Viewfinder Corners + Portrait Head & Shoulders)
function renderIdPhoto(rgb) {
  return makePng(81, (setPx) => {
    // 4 viewfinder brackets
    drawLine(setPx, 14, 14, 27, 14, 5, rgb);
    drawLine(setPx, 14, 14, 14, 27, 5, rgb);
    drawLine(setPx, 66, 14, 53, 14, 5, rgb);
    drawLine(setPx, 66, 14, 66, 27, 5, rgb);
    drawLine(setPx, 14, 66, 27, 66, 5, rgb);
    drawLine(setPx, 14, 66, 14, 53, 5, rgb);
    drawLine(setPx, 66, 66, 53, 66, 5, rgb);
    drawLine(setPx, 66, 66, 66, 53, 5, rgb);
    // portrait head & shoulder arc
    drawCircleRing(setPx, 40, 33, 9, 4.5, rgb, false);
    drawCircleRing(setPx, 40, 61, 16, 4.5, rgb, true);
  });
}

function renderDocuments(rgb) {
  return makePng(81, (setPx) => {
    drawLine(setPx, 22, 14, 47, 14, 5, rgb);
    drawLine(setPx, 47, 14, 61, 28, 5, rgb);
    drawLine(setPx, 61, 28, 61, 67, 5, rgb);
    drawLine(setPx, 61, 67, 22, 67, 5, rgb);
    drawLine(setPx, 22, 67, 22, 14, 5, rgb);
    drawLine(setPx, 47, 14, 47, 28, 5, rgb);
    drawLine(setPx, 47, 28, 61, 28, 5, rgb);
    drawLine(setPx, 32, 41, 51, 41, 4, rgb);
    drawLine(setPx, 32, 52, 46, 52, 4, rgb);
  });
}

// 个人头像
function renderProfile(rgb) {
  return makePng(81, (setPx) => {
    drawCircleRing(setPx, 40, 28, 12, 5, rgb, false);
    drawCircleRing(setPx, 40, 68, 22, 5, rgb, true);
  });
}

const files = {
  'home.png': renderHome(GRAY),
  'home-active.png': renderHome(BLUE),
  'idphoto.png': renderIdPhoto(GRAY),
  'idphoto-active.png': renderIdPhoto(BLUE),
  'documents.png': renderDocuments(GRAY),
  'documents-active.png': renderDocuments(BLUE),
  'profile.png': renderProfile(GRAY),
  'profile-active.png': renderProfile(BLUE),
};

for (const [name, buf] of Object.entries(files)) {
  fs.writeFileSync(path.join(OUT_DIR, name), buf);
}
console.log('Generated tab icons:', Object.keys(files).join(', '));
