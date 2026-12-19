const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const MP_ROOT = path.join(ROOT, 'miniprogram');

function walk(dir) {
  let results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results = results.concat(walk(full));
    else results.push(full);
  }
  return results;
}

// 1. 全量 JS 语法与 JSON 解析校验
const allFiles = [...walk(MP_ROOT), ...walk(path.join(ROOT, 'cloudfunctions'))];
let jsCount = 0;
let jsonCount = 0;
for (const file of allFiles) {
  if (file.endsWith('.js')) {
    const code = fs.readFileSync(file, 'utf8');
    new vm.Script(code, { filename: file });
    jsCount++;
  } else if (file.endsWith('.json')) {
    JSON.parse(fs.readFileSync(file, 'utf8'));
    jsonCount++;
  }
}

// 2. app.json 全页面路由 (.js/.json/.wxml/.wxss) + tabBar 图标二进制头校验
const appJson = JSON.parse(fs.readFileSync(path.join(MP_ROOT, 'app.json'), 'utf8'));
const allRoutes = [...appJson.pages];
for (const sub of appJson.subpackages || []) {
  for (const p of sub.pages) allRoutes.push(`${sub.root}/${p}`);
}
for (const route of allRoutes) {
  for (const ext of ['.js', '.json', '.wxml', '.wxss']) {
    const target = path.join(MP_ROOT, `${route}${ext}`);
    assert.ok(fs.existsSync(target), `Missing route file: ${target}`);
  }
  const pageCfg = JSON.parse(fs.readFileSync(path.join(MP_ROOT, `${route}.json`), 'utf8'));
  for (const compPath of Object.values(pageCfg.usingComponents || {})) {
    const rel = compPath.startsWith('/') ? compPath.slice(1) : compPath;
    for (const ext of ['.js', '.json', '.wxml', '.wxss']) {
      const compFile = path.join(MP_ROOT, `${rel}${ext}`);
      assert.ok(fs.existsSync(compFile), `Missing component file: ${compFile}`);
    }
  }
}

assert.deepStrictEqual(appJson.tabBar.list.map(({ pagePath, text }) => [pagePath, text]), [
  ['pages/home/index', '首页'],
  ['pages/idphoto/index', '寸照'],
  ['pages/documents/index', '文档'],
  ['pages/profile/index', '我的'],
]);
for (const tab of appJson.tabBar.list) {
  assert.ok(appJson.pages.includes(tab.pagePath), `Tab page not registered: ${tab.pagePath}`);
  for (const iconRel of [tab.iconPath, tab.selectedIconPath]) {
    const iconFull = path.join(MP_ROOT, iconRel);
    const buf = fs.readFileSync(iconFull);
    assert.strictEqual(buf.slice(0, 4).toString('hex'), '89504e47', `Invalid PNG signature: ${iconFull}`);
  }
}

// 3. 备案合规词库脱敏校验
const { PHOTO_SPECS, validateCustomSpec } = require(path.join(MP_ROOT, 'config/photoSpecs'));
const FORBIDDEN_RE = /国考|公考|公务员|教资|教师资格|四六级|政务|官方|神器|大师|第一/;
for (const spec of PHOTO_SPECS) {
  assert.ok(!FORBIDDEN_RE.test(`${spec.name} ${spec.subtitle}`), `Forbidden word in spec: ${spec.id}`);
}
assert.strictEqual(validateCustomSpec({ widthPx: 295, heightPx: 413, minKB: 30, maxKB: 30 }).ok, false);
assert.strictEqual(validateCustomSpec({ widthPx: 295, heightPx: 413, minKB: 20, maxKB: 40 }).ok, true);

// 4. 【创新引擎单测】报名公告文本智能解析校验
const { parseRequirementText } = require(path.join(MP_ROOT, 'core/requirementParser'));
const p1 = parseRequirementText('近期免冠白底彩色证件照，JPG格式，像素295*413，分辨率300dpi，文件大小20KB-40KB');
assert.strictEqual(p1.ok, true);
assert.strictEqual(p1.parsed.widthPx, 295);
assert.strictEqual(p1.parsed.heightPx, 413);
assert.strictEqual(p1.parsed.minKB, 20);
assert.strictEqual(p1.parsed.maxKB, 40);
assert.strictEqual(p1.parsed.bgColorKey, 'WHITE');
assert.strictEqual(p1.parsed.dpi, 300);

const p2 = parseRequirementText('上传二寸蓝底电子照，不超过60K，600dpi');
assert.strictEqual(p2.ok, true);
assert.strictEqual(p2.parsed.widthPx, 413);
assert.strictEqual(p2.parsed.heightPx, 579);
assert.strictEqual(p2.parsed.maxKB, 60);
assert.strictEqual(p2.parsed.bgColorKey, 'BLUE');
assert.strictEqual(p2.parsed.dpi, 600);

const p3 = parseRequirementText('今天天气真好没有任何参数');
assert.strictEqual(p3.ok, false);

// 5. 多模态配置与双缓冲防绕过校验
const { TOOL_MODES } = require(path.join(MP_ROOT, 'config/toolModes'));
assert.strictEqual(Object.keys(TOOL_MODES).length, 5);

const watermarkGuard = require(path.join(MP_ROOT, 'core/watermarkGuard'));

(() => {
  watermarkGuard.storeCleanBuffer({
    sessionId: 'arch_check_1',
    arrayBuffer: new ArrayBuffer(16),
    meta: { widthPx: 295, heightPx: 413 },
  });
  assert.throws(() => watermarkGuard.releaseCleanBuffer('arch_check_1', { allowed: false }), /未通过解锁校验/);
  const buf = watermarkGuard.releaseCleanBuffer('arch_check_1', { allowed: true, unlockType: 'REWARD_AD_CONSUMED' });
  assert.strictEqual(buf.byteLength, 16);

  // 6. 全量 WXML 静态资源存在性 + 全量按钮/手势事件处理器绑定完整性审计（防止悬空死按钮）
  const wxmlFiles = walk(MP_ROOT).filter((f) => f.endsWith('.wxml'));
  let assetRefs = 0;
  let boundHandlers = 0;
  const EVENT_ATTR_RE = /(?:bind|catch):?(?:tap|input|change|load|touchstart|touchmove|touchend|watchad|close)="([^"{}]+)"/g;

  for (const wf of wxmlFiles) {
    const content = fs.readFileSync(wf, 'utf8');
    const matches = content.matchAll(/src="\/([^"{}]+)"/g);
    for (const m of matches) {
      const assetPath = path.join(MP_ROOT, m[1]);
      assert.ok(fs.existsSync(assetPath), `Missing WXML asset: ${assetPath} in ${wf}`);
      assetRefs++;
    }

    const companionJsPath = wf.replace(/\.wxml$/, '.js');
    const jsSource = fs.readFileSync(companionJsPath, 'utf8');
    for (const em of content.matchAll(EVENT_ATTR_RE)) {
      const fnName = em[1].trim();
      if (!fnName) continue;
      const fnDefined = new RegExp(`\\b${fnName}\\s*\\(`).test(jsSource);
      assert.ok(fnDefined, `Unbound WXML event handler "${fnName}" in ${wf} (missing in ${companionJsPath})`);
      boundHandlers++;
    }
  }

  // 7. 离线款式模型单独计量，原有页面、素材、分包仍按原预算校验。
  const allMpFiles = walk(MP_ROOT);
  const mainFiles = allMpFiles.filter((f) => !f.includes(path.join('miniprogram', 'subpackages')));
  const subFiles = allMpFiles.filter((f) => f.includes(path.join('miniprogram', 'subpackages')));
  const mainBytes = mainFiles.reduce((sum, f) => sum + fs.statSync(f).size, 0);
  const subBytes = subFiles.reduce((sum, f) => sum + fs.statSync(f).size, 0);
  const mainKB = (mainBytes / 1024).toFixed(1);
  const subKB = (subBytes / 1024).toFixed(1);
  const modelBytes = fs.statSync(path.join(MP_ROOT, 'assets/portrait/style-recommendation.onnx')).size;
  assert.ok(mainBytes - modelBytes < 440 * 1024, 'Main package excluding the offline model exceeded 440KB');
  assert.ok(mainBytes + subBytes - modelBytes < 500 * 1024, 'Packages excluding the offline model exceeded 500KB');
  assert.ok(mainBytes < 2 * 1024 * 1024, 'Main package exceeded 2MB');

  console.log(`VERIFY_ALL_OK | JS:${jsCount} | JSON:${jsonCount} | Routes:${allRoutes.length} | Events:${boundHandlers} | Assets:${assetRefs} | MainPkg:${mainKB}KB | SubPkgs:${subKB}KB`);
})();
