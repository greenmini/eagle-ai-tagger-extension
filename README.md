# Eagle AI 图片助手

一个无需后端的 Chrome Manifest V3 扩展：

- 扫描当前网页中的大图，点击挑选
- 在图片上右键，直接在当前网页展开浮动识别面板
- 调用兼容 Chat Completions 的视觉 AI 生成候选关键词
- 生成 2-3 句话的图片描述，并同步到 Eagle 注释
- 在本机累计输入/输出 Token、已处理图片和 API 调用次数
- 点击勾选/取消 AI 关键词，也可手动添加
- 显示复用 / 新增 / 手动补充标签数量，新增过多时保存前二次确认
- 支持禁用指定网站，默认避开常见视频网站，减少误触和页面干扰
- 并行读取 Eagle 标签库与图片准备流程，降低首次 AI 识别等待时间
- 选择 Eagle 文件夹，将图片、来源页和最终标签一次写入 Eagle

## 安装

1. 启动 Eagle，并打开任意素材库。
2. Chrome 打开 `chrome://extensions`。
3. 开启右上角「开发者模式」。
4. 点击「加载已解压的扩展程序」，选择本目录。
5. 打开扩展的「选项」，填写视觉 AI 的 API Key、接口地址和模型名。

默认配置使用 OpenAI 兼容接口：

- API 地址：`https://api.openai.com/v1/chat/completions`
- 模型：`gpt-4.1-mini`

也可以替换为支持图像输入、Chat Completions 请求格式与 JSON 输出的兼容服务。

小米 MiMo 有两种互不通用的方案，可直接在「服务预设」中选择：

- 「小米 MiMo 按量付费」：API 地址 `https://api.xiaomimimo.com/v1/chat/completions`，Key 使用 `sk-` 开头。
- 「小米 MiMo Token Plan」：API 地址 `https://token-plan-cn.xiaomimimo.com/v1/chat/completions`，Key 使用 `tp-` 开头。
- 两种方案的视觉模型都建议使用 `mimo-v2.5`。

如果只填写以 `/v1` 结尾的基础地址，扩展会自动补全 `/chat/completions`。
如果 Key 和地址不匹配，设置页会直接提示，避免出现 `Invalid API Key` 或 `Param Incorrect` 时不好判断。

## 使用

方式一：打开一个网页，点击扩展图标，从图片墙选择一张。

方式二：在网页图片上点右键，选择「用 AI 打标签并保存到 Eagle」。

方式三：按快捷键 `Alt + Shift + E`，插件会优先识别鼠标最近悬停或点过的图片；如果没有，
会自动选择当前视口里最大的一张图片并呼出浮动面板。快捷键可在 Chrome 的
`chrome://extensions/shortcuts` 中修改。

在网页右侧的浮动面板确认关键词、文件夹和素材名称，点击「保存并同步标签」。
面板支持拖动、最小化和关闭，不会离开当前网页。极少数 Chrome 内部页面无法注入面板时，
会自动回退到独立识别页。

把鼠标悬停在较大的网页图片上，会出现快捷工具条，可选择「AI 入库」或「直接保存」。
也可以按 `Alt + Click` 直接呼出识别面板。AI 设置已内置到悬浮面板的齿轮按钮中。

如果某些网站不适合使用这个插件，可以在浮动面板齿轮设置里点击「禁用当前网站」，
或在扩展选项页的「禁用网站」列表中每行填写一个域名。列表会匹配子域名，
例如填写 `bilibili.com` 后，`www.bilibili.com` 和其它子域名都会保持安静。

## 隐私与权限

- API Key 保存在 `chrome.storage.local`，不会发送给 Eagle。
- 图片 URL 和页面标题只会发送给你配置的 AI 服务。
- 图片 URL、来源网址和你确认的标签会发送到本机 Eagle API（端口 `41595`）。
- 扩展只固定申请 Eagle 本地接口与默认 AI 接口权限；使用自定义 AI 地址时，Chrome 会单独询问该域名的访问权限。

## 已知限制

- 某些登录态网站、临时 `blob:` 图片或严格防盗链图片，AI 服务或 Eagle 可能无法直接访问原图。
- 当前版本每次处理一张图片，适合先确认标签再入库的工作流。
