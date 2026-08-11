# Eagle AI 图片助手

Eagle AI 图片助手是一个 Chrome Manifest V3 扩展，用来把网页图片快速整理进 [Eagle](https://eagle.cool/) 素材库。它会在当前网页中选择图片，调用兼容 Chat Completions 的视觉 AI 生成图片描述、素材名称和候选标签，并在你确认后同步到 Eagle。

这个项目适合设计师、插画师、产品经理、灵感收集者，以及任何需要长期维护图片素材库的人。

## 核心能力

- 从网页图片墙、右键菜单、快捷键或悬停工具条选择图片。
- 在当前网页内打开浮动整理面板，不需要跳转到单独页面。
- 调用视觉 AI 生成：
  - 2-3 句图片描述
  - 10-15 个候选标签
  - 自动缩写的素材名称
- 优先复用 Eagle 现有标签，减少标签无限增长。
- 显示「复用 / 新增 / 手动补充」标签数量。
- 新增标签过多时，保存前二次确认。
- 支持 Eagle 文件夹选择、来源页记录、描述写入注释。
- 记录本机用量统计：输入 Token、输出 Token、已处理图片、API 调用次数。
- 支持禁用指定网站，默认避开常见视频网站，减少误触和页面干扰。
- 针对小米 MiMo 做了双方案兼容：按量付费和 Token Plan。

## 当前版本

最新版本：`v0.1.17`

下载地址：  
[GitHub Releases](https://github.com/greenmini/eagle-ai-tagger-extension/releases)

## 安装方式

1. 下载最新 Release 中的 `eagle-ai-tagger-extension.zip`。
2. 解压到本地文件夹。
3. 启动 Eagle，并打开任意素材库。
4. Chrome 打开 `chrome://extensions`。
5. 开启右上角「开发者模式」。
6. 点击「加载已解压的扩展程序」。
7. 选择解压后的扩展文件夹。
8. 打开扩展的「选项」，填写 AI API 地址、模型名和 API Key。

## AI 服务配置

扩展使用 OpenAI 兼容的 Chat Completions 请求格式，默认配置为：

| 项目 | 默认值 |
|---|---|
| API 地址 | `https://api.openai.com/v1/chat/completions` |
| 模型 | `gpt-4.1-mini` |
| 输出格式 | JSON |

也可以替换成其它兼容视觉输入的服务。

### 小米 MiMo 配置

小米 MiMo 有两种互不通用的方案，插件已经内置预设：

| 方案 | API 地址 | Key 前缀 | 推荐模型 |
|---|---|---|---|
| 小米 MiMo 按量付费 | `https://api.xiaomimimo.com/v1/chat/completions` | `sk-` | `mimo-v2.5` |
| 小米 MiMo Token Plan | `https://token-plan-cn.xiaomimimo.com/v1/chat/completions` | `tp-` | `mimo-v2.5` |

如果只填写以 `/v1` 结尾的基础地址，插件会自动补全 `/chat/completions`。

如果 Key 和地址不匹配，设置页会直接提示，避免出现 `Invalid API Key`、`404` 或 `Param Incorrect` 时不好判断。

## 使用方式

### 方式一：扩展弹窗选择图片

打开一个网页，点击 Chrome 工具栏里的扩展图标，从图片墙中选择一张图片进入整理流程。

### 方式二：右键保存图片

在网页图片上点右键，选择「用 AI 打标签并保存到 Eagle」。

### 方式三：快捷键呼出

按 `Alt + Shift + E`，插件会优先识别最近悬停或点击过的图片。

如果没有明确目标，插件会尝试选择当前视口里最大的一张图片。

快捷键可以在 Chrome 的 `chrome://extensions/shortcuts` 中修改。

### 方式四：悬停快捷工具条

把鼠标悬停在较大的网页图片上，会出现快捷工具条：

- `AI 入库`：调用 AI 识别并进入整理面板。
- `直接保存`：跳过 AI，直接保存到 Eagle。
- `Alt + Click`：直接呼出识别面板。

## 标签治理

很多图片整理工具最大的问题不是「不能打标签」，而是标签越来越乱。这个扩展专门加入了标签治理逻辑：

- 读取 Eagle 现有标签库。
- 提示 AI 优先复用已有标签。
- 过滤低价值标签，例如「图片」「素材」「高清」「参考」。
- 合并部分同义标签，例如 `poster` → `海报`。
- 区分复用标签、新增标签、手动补充标签。
- 新增标签超过阈值时要求二次确认。

这样可以降低后期素材库维护成本。

## 禁用网站

有些页面，尤其是视频网站，不适合显示图片悬停工具条。插件支持禁用指定网站。

默认禁用的常见网站包括：

- `youtube.com`
- `youtu.be`
- `bilibili.com`
- `iqiyi.com`
- `youku.com`
- `v.qq.com`
- `tencentvideo.com`
- `douyin.com`
- `kuaishou.com`
- `netflix.com`
- `disneyplus.com`
- `hulu.com`
- `primevideo.com`

你可以在两个地方管理禁用名单：

- 浮动面板右上角齿轮设置 → 「禁用当前网站」
- 扩展选项页 → 「禁用网站」

每行填写一个域名，插件会自动匹配子域名。例如填写 `bilibili.com` 后，`www.bilibili.com` 和其它子域名都会保持安静。

## 隐私与权限

扩展不需要自建后端，所有配置都保存在本机 Chrome 扩展存储中。

| 数据 | 去向 |
|---|---|
| API Key | 仅保存在 `chrome.storage.local` |
| 图片 URL / 页面标题 | 发送给你配置的 AI 服务 |
| 图片 URL / 来源页 / 标签 / 描述 | 发送到本机 Eagle API |
| 用量统计 | 仅保存在本机 |

扩展会访问：

- Eagle 本地接口：`http://localhost:41595`
- 你配置的 AI API 地址
- 当前网页中的图片 URL

使用自定义 AI 地址时，Chrome 可能会单独询问该域名的访问权限。

## 常见问题

### 为什么小米 MiMo 提示 `Param Incorrect`？

常见原因：

- 模型不是 `mimo-v2.5`。
- 图片 URL 无法被公网访问。
- 图片来自登录态、临时链接、`blob:` 地址或严格防盗链网站。
- 按量付费地址和 Token Plan Key 混用了。

插件已经尽量把小米请求中的网页图片转为 Base64，以减少 URL 无法访问导致的问题。

### 为什么 AI 识别变慢？

可能原因：

- 小米视觉识别需要处理图片输入，本身比纯文本请求慢。
- 大图需要下载、压缩、转 Base64。
- 登录态或防盗链图片会增加读取失败和重试成本。
- 首次识别会读取 Eagle 标签库，以便复用现有标签。

`v0.1.17` 优化了右键图片入口：在网页图片上选择「AI 识别并保存到 Eagle」后，会直接在当前页面打开整理浮窗并自动识别。`v0.1.16` 已将 Eagle 标签读取、标签偏好读取、小米图片准备流程并行化，并在识别完成后显示本次耗时。

### 为什么某些网站没有悬停工具条？

可能是该网站在「禁用网站」列表里。可以到扩展选项页删除对应域名。

### 为什么 Eagle 保存失败？

请确认：

- Eagle 已启动。
- Eagle 正在打开一个素材库。
- 本机接口 `http://localhost:41595` 可访问。
- 图片 URL 能被 Eagle 读取。

## 项目结构

```text
eagle-ai-tagger-extension/
├── manifest.json          # Chrome MV3 扩展声明
├── background.js          # 后台逻辑：菜单、快捷键、AI 请求、Eagle 请求
├── content-ui.js          # 网页内浮动面板和悬停工具条
├── content.js             # 页面图片扫描
├── popup.html / popup.js  # 扩展弹窗图片选择器
├── options.html / options.js  # 设置页
├── review.html / review.js    # 回退识别页
├── styles.css             # 弹窗、设置页、回退页样式
└── ARCHITECTURE.md        # 架构说明
```

## 开发与调试

### 本地加载

1. 修改代码。
2. 打开 `chrome://extensions`。
3. 找到 Eagle AI 图片助手。
4. 点击「重新加载」。
5. 刷新正在测试的网页。

### 语法检查

```bash
node --check background.js
node --check content-ui.js
node --check options.js
node --check popup.js
node --check review.js
```

### 打包

```powershell
Compress-Archive -Path .\* -DestinationPath ..\eagle-ai-tagger-extension.zip -Force
```

## 路线图

- 快速模式：AI 识别后自动保存。
- 标签审计页：查看最近新增、疑似重复、低价值标签。
- 更细的性能统计：区分图片准备、AI 响应、Eagle 保存耗时。
- 批量处理网页图片。
- 更完善的标签同义词管理。

## 贡献

欢迎通过 Issue 或 Pull Request 提交建议和改进。

如果你要提交 PR，建议先说明：

- 解决的问题是什么
- 涉及哪些交互或权限变化
- 是否影响 Eagle API 或 AI API 请求格式

## License

当前仓库尚未指定开源许可证。使用、分发或二次开发前，请先联系项目维护者确认授权方式。
