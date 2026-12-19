# cert-photo-mp（寸照改尺寸与文档工具小程序）

基于**原生微信小程序 + 微信云开发**构建的纯端侧图像处理与轻量文档工具箱。所有照片裁剪、换底、KB 体积精确控制、300 DPI 注入、正装换装、六寸排版及文档合成均在手机本地完成，**图片 0 上传、0 GPU 服务器成本**。

## 核心特性

- **纯端侧证件照处理**：
  - 支持常见一寸/二寸/小一寸/签证护照等高频寸照规格，以及自定义像素宽高与目标 KB 上下限（二分法精确压缩）。
  - 纯 `ArrayBuffer` 无损写入 `300 DPI` 文件头（JPEG `JFIF APP0` / PNG `pHYs`），不二次损毁画质。
  - Canvas 2D / OffscreenCanvas 手势裁剪、人像换底与正装款式推荐/换装（端侧 ONNX 推理）。
- **六寸相纸排版与文档工具分包**：
  - `subpackages/print-layout`：六寸相纸（`1800×1200px @ 300DPI`）自动计算行列与裁切线排版。
  - `subpackages/doc-merge`：纯 JS 轻量 PDF 1.4 `DCTDecode` 封装，零重型第三方库实现多图合并 PDF。
  - `subpackages/document-tools`：端侧 DOCX/PDF 解析、论文/文档辅助工具与任务记录。
- **极简云开发门禁**：
  - `cloudfunctions/certCore` 仅承担静默登录、激励视频/解锁凭证签发与核销、广告事件埋点，不存储用户照片。

## 目录结构

```text
cert-photo-mp/
├── miniprogram/
│   ├── pages/                 # 首页、寸照规格、编辑器、预览导出、我的
│   ├── core/                  # 本地图像处理、DPI 注入、JPEG 编码与裁剪核心
│   ├── services/              # 云函数封装、广告位管理、解锁门禁、导出与历史
│   ├── config/                # 规格预设与广告位占位配置
│   └── subpackages/           # 分包：print-layout / doc-merge / document-tools
├── cloudfunctions/certCore/   # 云开发鉴权与解锁核销云函数
├── scripts/                   # 架构校验、文档工具单测与 E2E 功能测试脚本
└── docs/                      # 技术架构说明（ARCHITECTURE.md）与模型来源说明
```

## 本地开发与测试

1. 使用**微信开发者工具**打开项目根目录（默认 `project.config.json` 中 `appid` 为 `touristappid`，按需替换为自己的测试/正式 AppID）。
2. 如需启用云开发与流量主，请在 `miniprogram/config/adUnits.js` 填入广告位 ID 并部署 `cloudfunctions/certCore`。
3. 运行本地自动化校验脚本（Node.js）：
   ```bash
   node scripts/verify-architecture.js
   node scripts/test-document-tools.js
   node scripts/test-e2e-functional.js
   ```
