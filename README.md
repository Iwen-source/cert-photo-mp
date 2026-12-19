<div align="center">

# cert-photo-mp

**纯端侧「证件照制作 + 离线文档工作台」微信小程序**

*On-Device ID Photo Studio & Offline Document Workbench for WeChat Mini Program*

<p>
  <img src="https://img.shields.io/badge/WeChat-Mini%20Program-07C160?style=flat-square&logo=wechat&logoColor=white" alt="WeChat Mini Program" />
  <img src="https://img.shields.io/badge/Processing-100%25%20On--Device-2F81F7?style=flat-square" alt="100% On-Device" />
  <img src="https://img.shields.io/badge/Privacy-Zero%20File%20Upload-10B981?style=flat-square" alt="Zero Upload" />
  <img src="https://img.shields.io/badge/Engine-Canvas%202D%20%7C%20ONNX%20%7C%20OOXML%2FPDF1.4-6366F1?style=flat-square" alt="Engine" />
</p>

</div>

---

## 项目定位

`cert-photo-mp` 是一套面向日常报名、求职与学术办公场景的**原生微信小程序双引擎工作台**，将**寸照精细化处理**与**离线文档转换/论文自查润色**整合于同一轻量架构中。

- **绝对隐私隔离（文件不出手机）**：所有图像裁剪、抠图换底、二分法压 KB、300 DPI 头注入、正装合成、Word/PDF 双向编解码及论文分析均在端侧内存与本地沙盒完成，**照片与文档 0 上传、0 GPU/文档转换服务器成本**。
- **零重型第三方依赖**：不引入 Vant / TDesign / `jspdf` 等臃肿依赖库，纯手写轻量 JPEG 编码、ZIP 编解码、OOXML (`.docx`) 读写、PDF 1.4 `DCTDecode` 封装与中文 `ToUnicode CMap` 文本提取。
- **双缓冲交付隔离**：预览态在 Canvas 像素层直接烤入防截屏水印；无水印原文件仅以 `ArrayBuffer` 驻留内存，通过云开发极简门禁核销后才落盘交付。

---

## 核心功能矩阵

### 一、证件照与图像处理工作台（ID Photo Workbench）

| 能力模块 | 核心特性与实现细节 |
| --- | --- |
| **报名要求智能解析** | 支持直接粘贴自然语言要求（如 `白底 JPG 295*413 300dpi 20KB-40KB`），由 `requirementParser.js` 自动提取尺寸、DPI、格式、底色与体积区间并一键进入工作台 |
| **寸照规格库 & 自定义** | 内置一寸 / 小一寸 / 二寸 / 签证护照等高频参数化预设，支持按分类检索与任意像素/KB 上下限自定义 |
| **手势裁剪与端侧换底** | 基于 Canvas 2D / OffscreenCanvas 实现标准头肩比引导裁剪，内置 FloodFill 抠图换底与背景替换 |
| **精准 KB 闭区间压缩** | 二分法迭代控制输出体积严格落入 `[minKB, maxKB]` 区间，解决各类网报系统严苛的文件大小校验 |
| **无损 300 DPI 头注入** | 纯 `ArrayBuffer -> ArrayBuffer` 改写 JPEG `JFIF APP0` 与 PNG `pHYs` (+ CRC32) 物理分辨率字节，不二次损毁画质 |
| **端侧正装推荐与换装** | 集成轻量化 ONNX 推理模型（`style-recommendation.onnx`）与 6 套正装模板/遮罩，支持本地贴合换装 |
| **六寸相纸自动排版** | 独立分包 `print-layout` 自动计算 `1800×1200px @ 300DPI` 六寸相纸的行列间距、排布数量与裁切参考线 |

### 二、离线文档工作台（Document Workbench · 6 大工具 + 任务中心）

面向求职材料整理与课程/毕业论文初稿处理，支持直接选择 `.docx` / `.pdf` / `.txt` 文件或粘贴正文，全流程离线运行：

| 分类 | 工具 | 核心能力 | 输出形式 |
| --- | --- | --- | --- |
| **文件转换** | **多图转 PDF** (`images-to-pdf`) | 多图自由排序，自研纯 JS PDF 1.4 `DCTDecode` 封装器直接嵌入 JPEG 二进制流，零 `jspdf` 依赖本地无损合成 A4 PDF | `.pdf` |
| **文件转换** | **Word 转 PDF** (`word-to-pdf`) | 纯端侧 ZIP + OOXML 解析 `.docx` 段落结构，提供「紧凑 / 标准 / 舒展」三档排版预设，自动分页渲染标准多页 PDF | `.pdf` |
| **文件转换** | **PDF 转 Word** (`pdf-to-word`) | 自研 `pdfTextExtractor.js` 解析文本型 PDF 及中文 `ToUnicode CMap` 映射，还原段落并打包生成可编辑标准 Word 文档 | `.docx` |
| **论文自查** | **论文相似度查重** (`similarity`) | 支持上传参考稿进行精准比对，或对全文进行内部重复自查，输出重复率统计与段落级高亮标红 | 诊断报告 |
| **论文自查** | **AIGC 痕迹检测** (`aigc`) | 结合句长分布特征、高频生成套话与学术表达密度，本地定位疑似 AI 生成段落并给出特征诊断 | 诊断报告 |
| **学术润色** | **论文修改建议** (`revision`) | 智能识别并**保护既有引文格式**（如 `[1]`、`(作者, 年份)`），生成逐条润色建议，支持逐条采纳/忽略并导出修订稿 | 修订版 `.docx` |

> 所有文档处理任务均自动写入本地任务中心（`taskStore.js`），支持随时回看历史结果预览、二次导出与转发微信文件传输助手。

---

## 系统架构

### 1. 端云物理隔离与分包引擎架构

```mermaid
flowchart TB
    classDef page fill:#1E3A8A,stroke:#60A5FA,color:#FFFFFF,stroke-width:1.5px
    classDef core fill:#0F766E,stroke:#5EEAD4,color:#FFFFFF,stroke-width:1.5px
    classDef sub fill:#4C1D95,stroke:#A78BFA,color:#FFFFFF,stroke-width:1.5px
    classDef cloud fill:#7C2D12,stroke:#FDBA74,color:#FFFFFF,stroke-width:1.5px

    subgraph MP["微信小程序端（100% 本地计算 · 照片与文档零上传）"]
        subgraph Pages["主包视图与组件层"]
            P1["pages/: home / idphoto / documents / editor / preview / profile"]:::page
            C1["components/: photo-cropper / photo-processing / ad-slot"]:::page
        end

        subgraph Core["端侧图像核心引擎 (miniprogram/core/)"]
            E1["imagePipeline · mattingFloodFill · formalWear (ONNX 推荐)"]:::core
            E2["dpiInjector (JFIF 300DPI) · kbCompressor (二分压 KB) · watermarkGuard"]:::core
        end

        subgraph Sub["三大业务分包 (miniprogram/subpackages/)"]
            S1["print-layout<br/>六寸相纸自动排版引擎"]:::sub
            S2["doc-merge<br/>纯 JS PDF 1.4 DCTDecode 封装"]:::sub
            S3["document-tools<br/>ZIP/OOXML · PDF CMap · 查重/AIGC/润色 · taskStore"]:::sub
        end
    end

    subgraph Cloud["微信云开发极简门禁（仅鉴权与埋点 · 零文件落云）"]
        CF["cloudfunctions/certCore<br/>silentLogin · rewardUnlock · verifyAccess · virtualPay · trackAdEvent"]:::cloud
        DB[("CloudDB<br/>app_config · users · unlock_tokens · orders · ad_events")]:::cloud
    end

    P1 --> C1
    P1 --> E1 & E2
    P1 --> S1 & S2 & S3
    P1 -. "仅传递解锁凭证校验 (ArrayBuffer 原图驻留端侧内存)" .-> CF
    CF --> DB
```

### 2. 预览态与交付态物理双缓冲防白嫖时序

```mermaid
sequenceDiagram
    autonumber
    participant User as 用户 (Canvas 交互)
    participant Pipe as 端侧管线 (imagePipeline + watermarkGuard)
    participant Gate as 解锁门禁 (unlockGate + adManager)
    participant CF as 云函数 (certCore)

    User->>Pipe: 选择照片 / 调整底色、正装与规格 (本地 0 请求)
    Pipe-->>User: Canvas 像素层直接烤入满屏斜纹水印预览图
    Note over Pipe: 无水印高清成品仅以 ArrayBuffer 驻留内存，绝不落盘预览
    User->>Gate: 点击「保存无水印高清照」
    Gate->>CF: 校验 VIP / 激励广告完成后签发并原子核销 unlock_token
    CF-->>Gate: { allowed: true }
    Gate->>Pipe: 释放内存 ArrayBuffer → 注入 300 DPI + 二分压 KB
    Pipe-->>User: 写入本地相册 / 导出文件
```

---

## 目录结构

```text
cert-photo-mp/
├── miniprogram/
│   ├── pages/                       # 主包页面：home / idphoto / documents / editor / preview / profile
│   ├── components/                  # 自研手势裁剪组件 (photo-cropper) 与广告槽位组件
│   ├── core/                        # 端侧图像核心：DPI 注入、KB 压缩、抠图、需求解析、水印守卫、JPEG 编码
│   ├── services/                    # 云函数客户端、广告多槽位降级管理、解锁门禁、导出与历史记录
│   ├── config/                      # 寸照规格库、工具模式、文档工具目录、广告位占位配置
│   ├── assets/                      # 图标、Tab 素材、6 套正装贴图/遮罩与端侧 ONNX 模型
│   └── subpackages/
│       ├── print-layout/            # 六寸相纸自动排版分包
│       ├── doc-merge/               # 多图无损合 PDF 分包
│       └── document-tools/          # 离线文档工作台分包（DOCX/PDF 互转、论文查重/AIGC/润色、任务中心）
├── cloudfunctions/certCore/         # 云函数：silentLogin / rewardUnlock / verifyAccess / virtualPay / trackAdEvent
├── scripts/                         # Node.js 无头自动化测试与架构校验脚本
└── docs/                            # 技术架构设计 (ARCHITECTURE.md) 与模型溯源说明
```

---

## 工程质量与自动化验证

项目内置纯 Node.js 无头自动化测试套件，无需启动微信开发者工具即可对二进制编解码、端侧引擎与业务全链路进行回归验证：

```bash
# 1. 文档工作台全页面无头 E2E 测试（5 项核心工具 + 预览/导出 + 任务中心 + DOCX/PDF 二进制往返校验）
node scripts/test-document-tools.js

# 2. 证件照与核心链路全套功能测试（9 大测试套件）
node scripts/test-e2e-functional.js
```

已覆盖核心验证项：
- `Suite1_DPI_Binary` / `Suite2_KB_ClosedRange`：300 DPI 二进制头写入与闭区间 KB 压缩校验
- `Suite3_Matting_FloodFill` / `Suite4_5_NLP_LayoutGeometry`：抠图换底、自然语言需求解析与六寸排版几何
- `Suite6_PDF14_XrefExact` / `Suite7_E2E_FullChain`：PDF 1.4 交叉引用表精确偏移、证件照全链路与 ZIP/打印校验
- `Suite8_BackupAdFallback` / `Suite9_AuditReleaseGuard`：广告主备槽位容灾降级与发版合规守卫
- `test-document-tools.js`：Word 转 PDF、PDF 转 Word、论文相似度查重、AIGC 痕迹检测、学术润色修订导出及任务记录闭环验证

---

## 本地开发与配置

1. **导入工程**：使用 **微信开发者工具**（推荐基础库 `3.18.2`，向下兼容 `2.30.0+`）打开项目根目录。
2. **AppID 配置**：仓库默认 `project.config.json` 使用 `touristappid`，开发联调时按需替换为自己的测试/正式 AppID（个人私有配置 `project.private.config.json` 已加入 `.gitignore`）。
3. **云开发与流量主（可选）**：
   - 如需启用云端解锁门禁，部署 `cloudfunctions/certCore` 并配置对应云环境；
   - 如需开启流量主变现，在 `miniprogram/config/adUnits.js` 中填入真实广告位 ID。

---

## 参考与开源致谢

核心算法思路与模型溯源详见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 与 [docs/正装款式推荐模型.md](docs/正装款式推荐模型.md)，感谢 `HivisionIDPhotos`、`changeDPI`、`image-cropper`、`dlib-models` 等开源社区项目。
