# 《寸照改尺寸大小工具》核心技术架构与开源复用设计方案

> **工程路径**：`<project-root>`（微信开发者工具直接打开根目录）
> **AppID**：`<your-appid>` ｜ **基础库基准**：`3.18.2`（向下兼容至 `2.30.0+`）
> **架构定位**：纯端侧本地图像处理 + 云开发极简门禁鉴权（图片 0 上传、0 GPU 服务器成本、主包含端侧 ONNX 模型约 868KB（不含模型约 361KB））

---

## 一、 顶层设计约束与合规红线对齐

在写第一行代码前，所有模块必须锁死以下 4 条底线：

1. **审核与备案红线（对应 `工具 -> 图片/音频/视频` + `办公` 类目）**
   - **零社交/零公开图库**：严禁出现任何“他人作品展示、公开模板广场、评论分享社区”。全链路仅限「本地选图 -> 本地处理 -> 自己保存/发文件传输助手」。
   - **零强制登录弹窗**：启动静默调用云函数获取 `openid`，不弹任何授权框；无强绑定头像昵称。
   - **预设词库脱敏**：规格库中严禁出现“国考、公考、教资、四六级、政务、官方”等特许/机构词，统一使用客观参数命名（如 `一寸常规 (295×413px)`、`报名常用小一寸 (295×413px · 20-50KB)`、`签证/护照大寸照 (354×472px)`）。
2. **隐私与成本红线（图片不出手机）**
   - 照片像素裁剪、换底色、二分法压 KB、300 DPI 注入、水印合成、二期 A4 拼版与 PDF 生成 **100% 在手机本地内存/沙盒完成**，绝不上传云存储或云函数。
   - 云开发仅承载：静默登录拉取配置、激励视频/付费解锁凭证（`unlock_token`）签发与核销、虚拟支付订单与漏斗埋点。
3. **商业变现防绕过红线（先看烤死水印预览 + 真实达标参数，后解锁交付原文件）**
   - 预览态与交付态**物理双缓冲隔离**：UI 预览图必须在 Canvas 像素层直接烤入满屏半透明斜纹水印（杜绝 CSS 遮罩截屏白嫖）；无水印原图仅以 `ArrayBuffer` 驻留内存，必须凭解锁校验通过（VIP/广告完播/兜底额度；当前实现无持久化一次性 unlock_token，同会话内解锁凭证可复用导出）才写入临时文件触发保存或转发。
4. **包体积与性能红线**
   - 不引入 Vant / TDesign 等动辄 500KB+ 的重型 UI 库；主包（不含 ONNX 模型）由 `scripts/verify-architecture.js` 预算门禁控制在 440KB 内，主包+分包（不含模型）500KB 内。
   - AI 模型绝不打入代码包，采用云存储 CDN 按需懒加载至 `wx.env.USER_DATA_PATH` 本地持久化缓存。

---

## 二、 GitHub 开源社区调研与“拿来主义”选型评估

围绕核心需求对 GitHub 主流仓库进行了代码质量、协议、包体积与小程序新基础库兼容性筛查，确定**「借核心算法与数据，弃旧壳与重后端」**策略：

### 2.1 确定引入 / 移植改造的高价值开源资产

| 应用模块 | 参考开源项目 | 开源协议 | 复用内容与本土化改造方案 |
|---|---|---|---|
| **寸照规格字典 & 六寸排版几何计算** | [`Zeyi-Lin/HivisionIDPhotos`](https://github.com/Zeyi-Lin/HivisionIDPhotos) | `Apache-2.0` | **拿什么**：提取 `size_list_CN.csv` 常用像素宽高/物理毫米映射表，以及六寸相纸（`1800×1200px @ 300DPI`）自动计算行列间距的排版几何公式。<br>**改什么**：**不引入其 Python 后端**；清洗剔除敏感考试机构专名，浓缩为 12 个高频预设 + 顶部自由像素/KB 输入框。 |
| **无损 300 DPI 文件头改写** | [`shutterstock/changeDPI`](https://github.com/shutterstock/changeDPI) | `MIT` | **拿什么**：核心 `src/index.js`（约 100 行）直接修改 JPEG `JFIF APP0` 段密度字节与 PNG `pHYs` 物理像素块 + CRC32 校验算法，不重编码图像像素。<br>**改什么**：原库依赖浏览器 `Blob` / `atob`，改造为纯小程序 **`ArrayBuffer -> ArrayBuffer`** 零依赖函数（仅 `~2.5KB`）。 |
| **手势裁剪矩阵与边界回弹** | [`1977474741/image-cropper`](https://github.com/1977474741/image-cropper) | `MIT` | **拿什么**：复用其成熟的双指缩放中心点锁定、拖拽边界吸附回弹、90° 旋转坐标映射数学逻辑。<br>**改什么**：剔除其旧版 `wx.createCanvasContext` 导出代码，重写为 **JS 触摸手势 + <canvas type="2d"> / OffscreenCanvas**（当前实现无 WXS），并在取景框内叠加**证件照标准头肩比虚线引导蒙层**。 |
| **端侧离线人像分割模型（L2 增强档）** | MediaPipe `selfie_segmentation.onnx` / 端侧 ONNX 范式 (`weixin-mini-ai`) | `Apache-2.0` | **拿什么**：采用 `~450KB` 极轻量 `selfie_segmentation.onnx` 作为首期生活照端侧抠图模型，配合微信原生 `wx.createInferenceSession`（基础库 `2.30.0+` 支持）在手机 NPU/CPU 离线推理出 Alpha Mask。<br>**改什么**：放入云存储 CDN，仅当用户点击「生活照智能抠图」时首次下载并缓存至 `USER_DATA_PATH`，页面销毁强制 `session.destroy()` 防 OOM。 |

### 2.2 明确不直接套用（避坑淘汰）的开源方案

1. **`we-plugin/we-cropper`**：已长期停更，底层绑定微信废弃的旧版 `canvas-id` 非同层渲染接口，在真机全面屏上存在层级穿透和导出模糊问题 -> **淘汰，改用 `Canvas 2D` + `OffscreenCanvas`**。
2. **`We2one/ID-Photo-miniapp-wechart` / `BobGod/wxapp` / `wmlcjj/AI-IDPhoto` 整仓套壳**：
   - 均强依赖自建 Python GPU 服务器或付费第三方百度 AI 接口（违背本地零成本原则）；
   - 均缺失报名场景最痛的**「二分法卡精确 KB 上下限 + 300 DPI 头注入 + 原文件直发文件传输助手」**三大硬核能力；
   - 仅借鉴其首页规格卡片分类检索与拍照引导交互。
3. **`jspdf`（二期多图转 PDF）**：压缩后仍达 `~350KB`，严重挤占小程序包体积 -> **淘汰，二期自研 `~150 行 (4KB)` 纯 JS PDF 1.4 `DCTDecode` 封装器**（直接将压缩好的 JPEG 二进制流无损嵌入 PDF XObject，秒生成且 0 第三方库）。

---

## 三、 核心系统分层架构与数据流

### 3.1 总体分层架构图

```mermaid
flowchart TB
    subgraph UI["视图交互层 (Native WXML + CSS Vars + JS 触摸手势)"]
        P1["首页：规格检索 / 自定义 px & KB / 隐私本地处理标识"]
        P2["编辑工作台：人像头肩框裁剪 + 纯色换底 + 目标 KB/DPI 设定"]
        P3["预览与交付台：真实达标参数看板 + 满屏斜纹水印预览 + 解锁门禁弹窗"]
        SUB1["二期分包 A：六寸晶格拼版 & 证件 A4 防盗水印"]
        SUB2["二期分包 B：多图压缩合并导出 PDF"]
    end

    subgraph ENGINE["端侧本地图像引擎层 (miniprogram/core/ · 纯本地 0 上传)"]
        E1["cropperEngine: OffscreenCanvas 2D 精确像素宽高重采样"]
        E2["bgMattingEngine: L1 边缘漫水容差换底 (内置 0KB) + L2 ONNX 端侧推理 (懒加载)"]
        E3["kbCompressor: 二分法质量搜索 + 阶梯微调 + JPEG COM 下限补齐 [minKB, maxKB]"]
        E4["dpiInjector: JFIF APP0 / PNG pHYs 二进制原地改写 300 DPI"]
        E5["dualBufferGuard: 内存锁定无水印 cleanBuffer ｜ 独立渲染烤死斜纹水印预览图"]
    end

    subgraph MONETIZE["商业化与交付网关层 (miniprogram/services/)"]
        M1["adManager: 主备激励视频 fallback + 插屏频控(≤2次/日) + Banner"]
        M2["unlockGate: 校验 VIP / 云端策略开关 / 广告解锁"]
        M3["exporter: 写入沙盒命名文件 -> 存手机相册 + wx.shareFileMessage 直发电脑"]
    end

    subgraph CLOUD["微信云开发极简后端 (单路由云函数 certCore + 5 张轻量集合)"]
        C1["certCore 云函数：silentLogin / issueRewardToken / consumeUnlock / virtualPay / logAd"]
        DB[("CloudDB: app_config | users | unlock_tokens | orders | ad_events")]
        CDN["云存储 CDN: 仅存放只读 selfie_segmentation.onnx (~450KB)"]
    end

    UI --> ENGINE
    ENGINE --> MONETIZE
    MONETIZE <--> C1
    C1 <--> DB
    E2 -. "首次按需下载缓存" .-> CDN
```

### 3.2 “先看水印效果 -> 激励视频/付费门禁 -> 交付无水印成片”防绕过时序

```mermaid
sequenceDiagram
    participant U as 用户手机端
    participant Core as 本地图像引擎 (内存)
    participant Ad as 微信激励视频 / 虚拟支付
    participant CF as 云函数 certCore

    U->>CF: 1. 小程序启动静默登录 (auth.silentLogin)
    CF-->>U: 返回 openid、VIP到期时间、云端广告策略开关(如 <500UV 免广期 / A档0免费 / B档首单免)
    U->>Core: 2. 选图 -> 裁剪 -> 换底 -> 设目标像素(295×413) & 体积(20~50KB) & 300DPI
    Core->>Core: 3. 生成内存 cleanBuffer (算出真实体积 34.2KB)，绝不暴露无水印路径给 UI
    Core-->>U: 4. 独立输出烤死斜纹水印图 watermarkTempPath + 展示绿标「295×413px | 34.2KB | 300DPI 已达标」
    U->>U: 5. 点击【去水印保存原图 / 发送原文件到电脑】
    alt VIP 有效 或 处于 <500UV 冷启动免广开关期
        U->>CF: gate.directPass 校验通过
        Core-->>U: 释放 cleanBuffer -> 写临时文件 -> 存相册 / 发文件传输助手
    else 普通用户触发商业门禁弹窗
        U->>Ad: 选择「看视频免费解锁」或「单次/7天会员免广支付」
        Ad-->>U: 激励视频 onClose(res.isEnded === true) 完播（中途关闭严禁放行并弹会员挽留）
        U->>CF: ad.issueAndConsumeToken (带时间戳与日频防刷签名)
        CF-->>U: 校验 VIP/兜底额度（事务原子占用）-> { allowed: true }
        Core-->>U: 释放 cleanBuffer -> 存相册 + 一键转发无损原文件至微信传输助手
    end
```

---

## 四、 四大核心技术难点与工程解法（差异化护城河）

### 4.1 二分法精准卡 `[minKB, maxKB]` 闭区间算法（含上下越界兜底）
普通压缩工具只能做到 `≤ maxKB`，但大量报名系统硬性要求闭区间（例如 **`20KB ~ 40KB`**）：一张 `295×413` 纯白底寸照在 `quality = 0.95` 时往往只有 `14KB`，同样会被报名系统拒收！
- **三级逼近管线（`core/kbCompressor.js`）**：
  1. **常规二分搜索（最多 7 次迭代，耗时 `< 180ms`）**：在 `quality ∈ [0.05, 0.98]` 区间对 `OffscreenCanvas` 导出的 JPEG `ArrayBuffer.byteLength` 做二分逼近，命中 `[minBytes, maxBytes]` 即刻短路返回。
  2. **超上限兜底（`quality = 0.05` 仍 `> maxBytes`，常见于大尺寸复杂纹理图）**：在不改变目标输出像素宽高（保证报名系统校验 `width × height` 不变）的前提下，先在中间离屏画布做 `0.85x` 低通平滑降高频噪点再放大回目标像素，可额外削减 30%~45% JPEG 熵体积。
  3. **破下限黑科技（`quality = 0.98` 仍 `< minBytes`，常见于纯色底小寸照）**：绝不拉花画质，直接在最终 JPEG 二进制流的 `EOI (0xFFD9)` 之前合法插入标准 **JPEG `COM` 注释段（Marker `0xFFFE` + 2字节长度 + 安全填充字节）**，将文件大小字节级精准垫高至 `minBytes + 2048` 字节，任何图像解码器与报名后台 100% 合法识别且画质无损！

### 4.2 双引擎本地换底（兼顾“零等待稳定性”与“生活照抠图”）
- **L1 极速纯色换底引擎（`core/mattingFloodFill.js`，默认首选，0 下载）**：
  - 针对已有证件照（蓝底换白底、白底换红底等占实际需求 70%+ 场景）：取图像四角采样区估算背景主色均值与方差 -> 在 Lab/HSV 色彩空间从图像左、上、右三边做队列漫水填充（保护人像内部白衬衫不被误穿）-> 对前景交界 2px 边缘按色差距离计算线性 Alpha 羽化混合新底色，杜绝锯齿白边。PC 模拟器与百元低端机 100% 稳定秒出。
- **L2 端侧 AI 人像分割引擎（`core/mattingOnnx.js`，白墙/生活照模式）**：
  - 检测 `wx.createInferenceSession` 可用性 -> 检查本地 `USER_DATA_PATH/models/selfie_seg_v1.onnx` 是否存在（不存在则从云存储下载，仅 `~450KB`，Wi-Fi/5G 半秒下完）-> 输入 `256×256` 归一化 RGB `Float32Array` -> 输出人像概率图 -> 双线性插值放大回原图尺寸并做边缘导向平滑 -> 合成目标纯色底。`onUnload` 必调 `session.destroy()`。

### 4.3 破解“微信发图二次压缩毁掉像素和 KB”痛点
很多用户在手机存完相册后，通过微信聊天发给电脑时忘记勾选“原图”，导致腾讯聊天图片压缩把 `295×413px / 300DPI / 32KB` 篡改成 `72DPI / 11KB` 报名失败。
- **双通道交付设计（`services/exporter.js`）**：
  1. **保存到手机相册**（手机直接网页报名用）；
  2. **一键无损发电脑（强烈推荐按钮）**：将 `cleanBuffer` 写入 `${wx.env.USER_DATA_PATH}/寸照_295x413_34KB.jpg`，直接拉起微信原生 **`wx.shareFileMessage`** 以「文档附件」形式发送至“文件传输助手”——100% 绕过微信聊天图片压缩，文件名自带规格参数，电脑端拖进报名网一次必过！

### 4.4 单云函数聚合路由 `certCore`（压榨云开发最低成本）
- 不拆成 4~5 个独立云函数，只部署 **1 个云函数 `cloudfunctions/certCore`**，内部通过 `event.action` 分发到子模块：
  - **省配额与冷启动**：共享同一个常驻热容器与 `wx-server-sdk` 连接池；
  - **全周期仅 2 次请求**：进小程序调 1 次 `auth.silentLogin`；本地反复调参预览 0 请求；最后点保存看完广告调 1 次 `gate.issueAndConsume`（合并“完播签发 + 本次导出核销”为单次原子事务，比先签发再核销再省一半云函数调用次数！单次付费购买则走 `unlock_tokens` 持久化直至消费）。
  - **无广告填充安全兜底**：当主、备两个激励视频单元均返回错误（如 `1004` 无合适广告），前端携带错误码请求 `gate.fallbackPass`，云端按 `openid + YYYYMMDD` 原子计数：**每人每天最多放行 1 次**并写入 `ad_events` 告警，兼顾用户体验与防抓包屏蔽广告域名白嫖。

---

## 五、 工程目录与文件清单规划（直接在 `cert-photo-mp` 落地）

```text
cert-photo-mp/
├── docs/
│   └── ARCHITECTURE.md                 # 本架构设计文档（不在 miniprogramRoot 内，不占小程序包体积）
├── project.config.json                 # 小程序工程配置（开启 ES6 转 ES5、增强编译、分包预下载）
├── cloudfunctions/
│   └── certCore/                       # 【唯一核心云函数】按 action 路由，极致省云开发配额与冷启动
│       ├── index.js                    # 路由入口与统一异常/防刷频控中间件
│       ├── package.json
│       └── actions/
│           ├── silentLogin.js          # 静默拿 openid + 创建/读取用户 + 下发 app_config 广告策略热开关
│           ├── rewardUnlock.js         # 激励视频完播签发并原子核销 / 无填充每日 1 次兜底校验
│           ├── verifyAccess.js         # 校验 VIP 状态或未消费的单次付费 unlock_token
│           ├── virtualPay.js           # 个人主体虚拟支付预下单签名 & 发货回调（预留标准接口）
│           └── trackAdEvent.js         # 广告漏斗事件批量上报（算触发率、完播率、ARPDAU）
└── miniprogram/
    ├── app.js                          # 全局启动：云开发初始化 + 静默登录缓存策略与会员态
    ├── app.json                        # 页面路由 + subpackages 二期分包预留声明
    ├── app.wxss                        # 极简工具风 CSS Variables 设计令牌（主色、间距、安全区适配）
    ├── config/
    │   ├── photoSpecs.js               # 【脱敏版】12 个高频寸照规格字典（源自 HivisionIDPhotos 清洗）
    │   ├── bgColors.js                 # 标准证件底色库（白/标准蓝/浅蓝/中国红/渐变灰 RGB 值）
    │   └── adUnits.js                  # 流量主广告单元 ID 配置（主/备激励视频、插屏、Banner 占位开关）
    ├── core/                           # 【纯端侧图像核心引擎】零 UI 耦合，方便独立单测验收
    │   ├── imagePipeline.js            # 统一编排管线：裁剪 -> 换底 -> 压 KB -> 改 300DPI -> 双缓冲输出
    │   ├── kbCompressor.js             # 二分法质量搜索 + 降噪重采样 + JPEG COM 字节下限补齐
    │   ├── dpiInjector.js              # 移植自 shutterstock/changeDPI 的纯 ArrayBuffer 300DPI 改写器
    │   ├── mattingFloodFill.js         # L1 引擎：四角采样 + 边缘漫水填充 + Lab 容差抗锯齿羽化换底
    │   ├── mattingOnnx.js              # L2 引擎：wx.createInferenceSession 端侧 ONNX 懒加载人像分割
    │   └── watermarkGuard.js           # 烤死满屏半透明斜纹水印画布渲染器 + 内存 cleanBuffer 托管器
    ├── services/                       # 【业务服务与商业化层】
    │   ├── cloudClient.js              # certCore 云函数统一封装（超时重试 + 离线降级保护）
    │   ├── adManager.js                # 激励视频单例管理（主备切换、完播校验）、插屏每日≤2次冷却控制
    │   ├── unlockGate.js               # 导出门禁控制器（串联 VIP 判断、免广期判断、弹窗拉起与核销）
    │   └── exporter.js                 # 保存系统相册（含权限拒绝引导重开）+ shareFileMessage 发电脑
    ├── components/                     # 【轻量自研组件，0 第三方 UI 库依赖】
    │   ├── photo-cropper/              # 基于 Canvas 2D + JS 手势矩阵 + 头肩虚线辅助框的裁剪组件
    │   ├── unlock-modal/               # 核心转化拦截弹窗（看视频免费存 / 单次解锁 / 7天免广会员）
    │   └── ad-banner-slot/             # 自适应安全间距合规 Banner 容器（VIP 或免广开关关闭时自动隐藏）
    ├── pages/
    │   ├── home/                       # 首页：快捷入口（改尺寸压KB / 纯色换底）+ 热门规格搜索卡片 + 底部“我的权益”入口
    │   ├── editor/                     # 编辑工作台：裁剪框 + 底色切换 + 像素宽高/目标KB区间/300DPI 面板
    │   ├── preview/                    # 预览交付页：达标参数绿标卡片 + 烤死水印大图 + 保存相册/发电脑双按钮
    │   └── profile/                    # 个人权益页：VIP 状态、订单恢复、本地处理隐私说明、联系客服
    └── subpackages/                    # 【二期矩阵分包预留（一期仅建空壳或按需迭代，不占主包体积）】
        ├── print-layout/               # 分包1：六寸相纸排版 & 证件正反面 A4 排版加防盗水印
        └── doc-merge/                  # 分包2：多张证明图片压缩合并直出 PDF（4KB 纯 JS DCTDecode 引擎）
```

---

## 六、 云数据库 Schema 设计（5 个集合，零用户隐私图片）

| 集合名 | 核心字段 | 索引与设计要点 |
|---|---|---|
| `app_config` | `_id: "global"`, `adMode: "WARMUP_FREE" \| "STRICT_A" \| "FIRST_FREE_B"`, `enableVirtualPay: false`, `interstitialDailyCap: 2`, `onnxModelFileId: "cloud://..."` | **云端热更新开关**：上线 `<500 UV` 设为 `WARMUP_FREE` 免广冲留存；开通流量主后后台一键切 `STRICT_A` 或 `FIRST_FREE_B` 做 AB 测试，**无需重新发版提审**！ |
| `users` | `_id` (直接用 `openid` 做主键免二次索引查询), `createdAt`, `firstFreeUsed: boolean`, `vipExpireAt: timestamp`, `dailyFallbackDate: "YYYY-MM-DD"`, `dailyFallbackCount: number` | 以 `openid` 为 `_id`，`db.collection('users').doc(openid).get()` 单次主键读取最快、最省云开发读配额。 |
| `unlock_tokens` | `_id`, `openid`, `source: "REWARD_AD" \| "SINGLE_PAY"`, `status: "UNUSED" \| "CONSUMED"`, `createdAt`, `expireAt` | 单次付费或异常中断未及时保存的解锁凭证持久化，消费时原子更新 `status: "CONSUMED"`。 |
| `orders` | `orderNo`, `openid`, `skuId` (`single_19` / `vip_7d` / `vip_30d` / `vip_365d`), `amountFen`, `status`, `createdAt`, `paidAt` | 虚拟支付对账与发货幂等校验。 |
| `ad_events` | `openid`, `slotType` (`REWARD` / `INTERSTITIAL` / `BANNER`), `event` (`TRIGGER` / `ENDED` / `ABORT` / `NO_FILL`), `ts` | 仅记录行为枚举与时间戳，用于统计完播率与 ARPDAU。 |

---

## 七、 分阶段开发实施路线图（薄切片可验证交付）

1. **阶段 1（基建骨架与规格库）**：清理 `cert-photo-mp` 默认 QuickStart 模板冗余页，搭建上述目录骨架、`app_config` 云端策略协议、`certCore` 静默登录云函数，以及脱敏后的 `photoSpecs.js` 与首页选规格/自定义参数流。
2. **阶段 2（核心图像引擎与单测）**：落地 `dpiInjector.js`（300 DPI）、`kbCompressor.js`（二分法 + `COM` 段下限填充精确卡 `[minKB, maxKB]`）、`watermarkGuard.js`（双缓冲水印隔离），编写 Node 端字节级校验脚本验证输出的 JPEG 头 DPI=300、像素尺寸与字节数 100% 落在设定区间。
3. **阶段 3（手势裁剪与本地换底工作台）**：落地 `photo-cropper`（Canvas 2D + JS 手势 + 头肩引导框）与 L1 边缘漫水容差纯色换底（+ L2 `createInferenceSession` ONNX 插件化接口）。
4. **阶段 4（商业化门禁与双通道无损导出）**：接通预览页烤死水印展示、`unlock-modal` 激励视频完播核销闭环（含开发态模拟广告开关与 `1004` 每日 1 次兜底）、保存相册 + `wx.shareFileMessage` 原文件直发电脑。
5. **阶段 5（二期分包扩展）**：在 `subpackages/` 下扩展六寸晶格拼版、证件 A4 水印拼图与 4KB 纯 JS 多图合 PDF。

---

## 八、 v2.0 架构升级：竞品优势吸收与五大差异化创新（3-Tab 多工具矩阵）

吸收成熟工具小程序的高转化信息架构，将单向裁剪升级为**「1 套底层图像管线 + 5 种前台工具模态 + 3-Tab 商业流量矩阵」**：

### 8.1 3-Tab 立体信息架构与流量主黄金卡位
- **Tab 1 `首页（全能图片工具台）`**：
  - 浅蓝品牌头部 + **【创新】报名要求文本智能解析舱** + 绿底主推大卡「图片一键全能处理」；
  - **2×2 柔和渐变四大金刚独立入口**：`图片压缩大小（双向闭区间锁 KB）`、`图片修改尺寸（像素/比例裁剪）`、`图片转换格式（转报名标准 JPG/PNG & 合 PDF）`、`图片改分辨率（300/600 DPI 注入 & A4 拼版）`；
  - 底部双列热门寸照卡片（带 `[排版]` `[电子照]` 标签与一键查看更多跳 Tab 2）+ 底部合规广告位。
- **Tab 2 `寸照制作（掌上专业寸照中心）`**：
  - 深蓝照相馆质感头部 + **2+3 快捷矩阵**（`常用寸照`、`六寸拼版/A4水印` + `一键换底色`、`自定义像素`、`多图转PDF`）；
  - **腰部黄金原生广告槽位**（夹在快捷矩阵与规格搜索区之间，曝光率 100% 且零误触风险）；
  - 胶囊搜索框 + 脱敏分类标签 + 「冲印毫米 `25×35mm` ｜ 像素 `295×413px`」双标规格列表。
- **Tab 3 `我的（权益与本地配方中心）`**：
  - 静默匿名编号头像（零授权弹窗防拒审）+ **黑金尊享免广会员横卡**；
  - **本地双历史卡片**（`图片处理本地记录` / `寸照制作本地记录`，纯手机 `Storage` 存储，支持**一键复刻上次报名参数**处理下一张材料）；
  - 分享好友、本地隐私承诺、报名防压缩指南、原生客服入口 + 底部广告位。

### 8.2 五大差异化创新护城河（竞品不具备的核心卖点）
1. **报名公告一键粘贴智能填参（`core/requirementParser.js`）**：复制报名网站要求（如 `"白底免冠JPG，295*413像素，20-40KB，300dpi"`），本地毫秒级正则解析并自动配好全部参数。
2. **多模态共享单引擎（`config/toolModes.js` -> `core/imagePipeline.js`）**：不仅能裁寸照，还能**不裁切纯压毕业证/证明图 KB**、**单改 300DPI**、**HEIC/PNG 转报名标准 Baseline JPG**。
3. **双向闭区间锁 KB（高了二分法降熵，低了合法 `COM` 注释段无损垫字节）**：彻底解决纯白底小图低于 `20KB` 报名网拒收的行业盲区。
4. **报名上传 4 项模拟体检单（`pages/preview`）**：交付前直观展示「像素 / KB闭区间 / 300DPI / 标准JPG头」四项绿勾体检，拉满确定性与看激励视频解锁意愿。
5. **`wx.shareFileMessage` 原文件直发电脑**：绕过微信聊天发图忘记勾“原图”导致的二次压缩失效。

