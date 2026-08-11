# Eagle AI 图片助手 — 项目架构

## 概览

Chrome Manifest V3 扩展，用于从任意网页挑选图片 → 调用视觉 AI 生成关键词和描述 → 确认后保存到本机 Eagle 素材库。

## 技术栈

- Chrome Extension Manifest V3（Service Worker + Content Script）
- 原生 JS（无构建工具、无框架）
- Eagle 本地 API（`localhost:41595`）
- OpenAI 兼容 Chat Completions API（支持小米 MiMo 双端点）

## 文件结构

```
eagle-ai-tagger-extension/
├── manifest.json          # MV3 扩展清单
├── background.js          # Service Worker（核心逻辑）
├── content.js             # 内容脚本：扫描页面图片列表
├── content-ui.js          # 内容脚本：注入网页的浮动面板 + 快捷工具栏
├── popup.html / popup.js  # 扩展弹窗：图片墙选择器
├── options.html / options.js  # 选项页：API 设置 + 用量统计
├── review.html / review.js    # 回退识别页（无法注入面板时使用）
└── styles.css             # 弹窗/识别页/选项页的样式
```

## 模块职责

### 1. `manifest.json`
声明扩展元数据、权限和脚本注入规则。

| 字段 | 说明 |
|------|------|
| `permissions` | `activeTab`, `contextMenus`, `storage`, `scripting`, `webRequest`, `notifications`, `downloads` |
| `host_permissions` | Eagle API (`41595`)、OpenAI API、`https://*/*` |
| `background.service_worker` | `background.js` |
| `content_scripts` | 注入 `content-ui.js` 到所有 HTTP(S) 页面 |
| `commands` | `Alt+Shift+E` 快捷键打开识别面板 |
| `options_page` | `options.html` |

### 2. `background.js` — Service Worker

**职责：** 消息中枢，处理所有需要跨域或特权的请求。

**消息路由：**

```
AI_ANALYZE   → analyzeImage()        调用视觉 AI 生成标签
AI_TEST      → testAiConnection()    测试 API 连接
EAGLE_REQUEST→ eagleRequest()        代理 Eagle 本地 API
AI_VARIATIONS→ generateVariations()  基于反推提示词生成变体
AI_PALETTE   → extractPalette()      提取主色色卡
SAVE_ASSET   → saveAsset()           收藏关键词/提示词/色卡
GET_ASSETS   → getAssets()           读取资产册
DELETE_ASSET → deleteAsset()         删除资产
EXPORT_ASSETS→ exportAssets()        导出资产 JSON
```

**核心函数：**

| 函数 | 作用 |
|------|------|
| `analyzeImage()` | 构建 prompt、调用 AI API、解析返回 JSON、归一化标签 |
| `loadExistingTagLibrary()` | 从 Eagle 拉取现有标签库（5 分钟缓存） |
| `normalizeGeneratedTags()` | 去重、同义词合并、黑名单过滤、标记 reused/new |
| `generateVariations()` | 基于反推提示词生成 3 个生图变体 |
| `extractPalette()` | 提取图片主色数组（hex/占比/说明） |
| `saveAsset()` / `getAssets()` / `deleteAsset()` | 资产册（关键词/提示词/色卡）增删查 |
| `captureKeyword()` | 右键划词收藏，拆分去重后入关键词册 |
| `testAiConnection()` | 用简单 prompt 测试端点连通性 |
| `eagleRequest()` | 代理所有 Eagle API 调用 |
| `prepareImageForXiaomi()` | 小米服务需要 base64，自动 fetch + 压缩 |
| `compressImageBlob()` | 大图压缩到 1600px 宽、JPEG 0.86 |
| `incrementUsageStats()` | 累计 Token/调用/图片数统计 |

**AI Prompt 策略：**
- 生成 2-3 句描述 + N 个标签（默认 12） + 简短素材名 + 可复制的生图提示词（`reversePrompt`）
- 标签语言可选中文/英文，反推提示词与变体跟随同一语言设置
- 优先复用 Eagle 现有标签库（70%+ 复用率）
- 支持自定义 prompt 覆盖默认行为

**小米 MiMo 特殊处理：**
- 按量付费 (`api.xiaomimimo.com`): `sk-` Key
- Token Plan (`token-plan-cn.xiaomimimo.com`): `tp-` Key
- 需要 `api-key` header、`thinking: { type: "disabled" }`、不同 `max_completion_tokens`
- 图片必须 base64 编码（`prepareImageForXiaomi`）

### 3. `content.js` — 页面图片扫描

**职责：** 注入页面，收集所有 `≥160×120` 的图片，按面积降序返回前 80 张。

**返回格式：**
```js
{
  images: [{ id, src, alt, width, height }],
  pageUrl: location.href,
  pageTitle: document.title
}
```

### 4. `content-ui.js` — 网页浮动面板

**职责：** 在用户网页中注入两层 UI，所有样式通过 Shadow DOM 隔离。

#### 快捷工具栏（Quick Toolbar）
- 鼠标悬停图片时显示
- 两个按钮：「AI 入库」和「直接保存」
- 指针离开后延迟 260ms 隐藏

#### 浮动识别面板（Main Panel）
- 两列布局：左侧预览 + 右侧 AI 建议 / 入库设置
- 支持拖拽移动、最小化、关闭
- 标签管理：AI 生成 + 手动添加 + Eagle 联想 datalist
- 重复检测：本地指纹 + Eagle API 查询
- 新标签确认：>3 个新标签时二次确认
- 网站禁用：禁用站点不显示悬停工具栏，也不响应快捷键 / 右键打开面板

**消息监听：**
```
SHOW_EAGLE_AI_PANEL  → 展开面板
GET_EAGLE_AI_TARGET_IMAGE → 返回最近悬停/最大图片
GET_DISABLED_SITE_STATE → 查询当前站点是否禁用
```

**事件监听：**
- `pointerover` → 显示快捷工具栏
- `click` (Alt) → 打开面板
- `dragstart` → 记录拖拽图片

### 5. `popup.js` — 扩展弹窗

**职责：** 点击扩展图标时显示图片墙，用户选择一张后注入 `content-ui.js` 并打开面板。

### 6. `options.js` — 选项页

**职责：** API 配置表单 + 使用统计展示。

支持的服务预设：
| 预设 | 端点 | 模型 | Key 格式 |
|------|------|------|----------|
| OpenAI | `api.openai.com/v1/...` | `gpt-4.1-mini` | `sk-` |
| 小米按量付费 | `api.xiaomimimo.com/v1/...` | `mimo-v2.5` | `sk-` |
| 小米 Token Plan | `token-plan-cn.xiaomimimo.com/v1/...` | `mimo-v2.5` | `tp-` |

### 7. `review.html/js` — 回退识别页

**职责：** 当 Chrome 内部页面（`chrome://`, `edge://` 等）无法注入 content script 时，作为独立标签页打开。功能是 `content-ui.js` 面板的简化版本。

## 数据流

```
用户选择图片
    │
    ▼
┌─────────────────────────────────────────────────────┐
│  入口（三选一）                                       │
│  ① popup.js → 图片墙 → 点击                          │
│  ② 右键菜单 → contextMenus.onClicked                 │
│  ③ 快捷键 Alt+Shift+E → commands.onCommand           │
└───────────────┬─────────────────────────────────────┘
                │
                ▼
┌─────────────────────────────────────────────────────┐
│  background.js                                       │
│  openImagePanel() → 存 pendingImage → 注入面板        │
└───────────────┬─────────────────────────────────────┘
                │
                ▼
┌─────────────────────────────────────────────────────┐
│  content-ui.js                                       │
│  showPanel() → 加载预览 → analyze() → 显示标签        │
│       │                                              │
│       ▼                                              │
│  chrome.runtime.sendMessage(AI_ANALYZE)               │
│       │                                              │
│       ▼                                              │
│  background.js → analyzeImage() → AI API             │
│       │                                              │
│       ▼                                              │
│  返回 { tags, description, name }                    │
│       │                                              │
│       ▼                                              │
│  用户确认标签 → saveToEagle()                         │
│       │                                              │
│       ▼                                              │
│  chrome.runtime.sendMessage(EAGLE_REQUEST)            │
│       │                                              │
│       ▼                                              │
│  background.js → eagleRequest() → Eagle API:41595    │
└─────────────────────────────────────────────────────┘
```

## 存储结构

所有数据存储在 `chrome.storage.local`：

| Key | 类型 | 说明 |
|-----|------|------|
| `aiEndpoint` | string | AI API 端点 |
| `apiKey` | string | API 密钥 |
| `aiModel` | string | 模型名 |
| `tagLanguage` | `"zh"` \| `"en"` | 标签语言，同时决定反推提示词 / 变体语言 |
| `tagCount` | number | 标签数量（10-15） |
| `customPrompt` | string | 自定义 prompt |
| `disabledSites` | string[] | 禁用网站域名列表，支持子域名匹配 |
| `usageStats` | object | `{ inputTokens, outputTokens, processedImages, apiCalls }` |
| `savedFingerprints` | object | 已保存图片的哈希指纹（去重用） |
| `userAssets` | object | 用户资产册：`{ keywords: [], prompts: [], palettes: [] }`，划词收藏 / 提示词收藏 / 色卡收藏 |
| `localAssets` | object[] | 本地保存资产索引：文件名、提示词、标签、比例、色卡、时间 |

Session 存储：`chrome.storage.session.pendingImage` 临时保存待处理图片。

## 标签归一化流程

```
AI 返回原始标签列表
    │
    ▼
normalizeTag()           去标点、去首尾空白、截断 32 字符
    │
    ▼
TAG_BLACKLIST 过滤       去除 "图片"、"素材" 等无意义标签
    │
    ▼
TAG_SYNONYMS 映射        同义词合并（如 "poster" → "海报"）
    │
    ▼
existingMap 复用         与 Eagle 现有标签匹配，保留原始写法
    │
    ▼
去重                     同一标签只保留一次
    │
    ▼
标记 reused / new        区分复用和新增
```

## 权限与安全

- API Key 仅存 `chrome.storage.local`，不发送给 Eagle
- 图片 URL + 页面标题仅发送给用户配置的 AI 服务
- 图片 URL + 来源网址 + 标签发送到本机 `localhost:41595`
- 自定义 AI 端点需用户额外授权域名权限
- 所有 Shadow DOM 内的 UI 与网页完全隔离

## 已知限制

- `blob:` 图片无法直接发送给小米服务（需 base64 转换）
- 登录态 / 防盗链图片可能无法被 AI 服务直接访问
- 每次处理一张图片，不支持批量
