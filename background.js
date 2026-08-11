const MENU_ID = "eagle-ai-review";
const BATCH_MENU_ID = "eagle-ai-batch";
const VIDEO_MENU_ID = "eagle-ai-video";
const TOGGLE_SITE_MENU_ID = "eagle-ai-toggle-site";
const TAG_LIBRARY_CACHE_MS = 5 * 60 * 1000;
const DEFAULT_DISABLED_SITES = [
  "youtube.com",
  "youtu.be",
  "bilibili.com",
  "iqiyi.com",
  "youku.com",
  "v.qq.com",
  "tencentvideo.com",
  "douyin.com",
  "kuaishou.com",
  "netflix.com",
  "disneyplus.com",
  "hulu.com",
  "primevideo.com"
];
const TAG_BLACKLIST = new Set([
  "图片", "素材", "设计", "高清", "无水印", "参考", "灵感", "好看", "漂亮", "图像", "照片",
  "image", "images", "asset", "assets", "design", "hd", "high quality", "reference", "inspiration"
]);
const TAG_SYNONYMS = new Map([
  ["poster", "海报"],
  ["宣传图", "海报"],
  ["平面海报", "海报"],
  ["ui", "UI界面"],
  ["ui界面", "UI界面"],
  ["用户界面", "UI界面"],
  ["网页界面", "网页设计"],
  ["web design", "网页设计"],
  ["website", "网站"],
  ["logo", "LOGO"],
  ["标志", "LOGO"],
  ["3d", "3D渲染"],
  ["3d渲染", "3D渲染"],
  ["render", "3D渲染"],
  ["photography", "摄影"],
  ["photo", "摄影"],
  ["illustration", "插画"],
  ["插图", "插画"],
  ["cyberpunk", "赛博朋克"],
  ["赛博风", "赛博朋克"],
  ["minimal", "极简"],
  ["minimalism", "极简"],
  ["复古风", "复古"],
  ["vintage", "复古"],
  ["warm tone", "暖色调"],
  ["cool tone", "冷色调"],
  ["blue", "蓝色"],
  ["red", "红色"],
  ["green", "绿色"],
  ["black", "黑色"],
  ["white", "白色"]
]);
let tagLibraryCache = { at: 0, tags: [] };

chrome.runtime.onInstalled.addListener(createContextMenus);
chrome.runtime.onStartup.addListener(createContextMenus);

function createContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: "AI 识别并保存到 Eagle",
      contexts: ["image"]
    });
    chrome.contextMenus.create({
      id: BATCH_MENU_ID,
      title: "批量整理本页图片到 Eagle",
      contexts: ["page"]
    });
    chrome.contextMenus.create({
      id: VIDEO_MENU_ID,
      title: "保存视频到 Eagle（不识别）",
      contexts: ["video"]
    });
    chrome.contextMenus.create({
      id: TOGGLE_SITE_MENU_ID,
      title: "禁用 / 启用此网站的悬浮识别按钮",
      contexts: ["page", "image", "video"]
    });
  });
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === TOGGLE_SITE_MENU_ID) {
    await toggleSiteDisabled(tab?.url || info.pageUrl || "");
    return;
  }
  if (info.menuItemId === VIDEO_MENU_ID) {
    await saveVideoFromContext(info, tab);
    return;
  }
  if (info.menuItemId === BATCH_MENU_ID) {
    if (!tab?.id) return;
    if (await isUrlDisabled(info.pageUrl || tab?.url || "")) return;
    try {
      await ensureContentUi(tab.id);
      await chrome.tabs.sendMessage(tab.id, { type: "SHOW_EAGLE_AI_BATCH" });
    } catch {}
    return;
  }
  if (info.menuItemId !== MENU_ID || !info.srcUrl) return;
  const fallbackPayload = {
    src: info.srcUrl,
    pageUrl: info.pageUrl || tab?.url || "",
    pageTitle: tab?.title || "",
    capturedAt: Date.now()
  };
  const resolvedPayload = await resolveContextImage(tab, fallbackPayload);
  // 右键属于用户主动触发：即使本站禁用了悬浮按钮也照常打开识别面板
  await openImagePanel(tab, resolvedPayload || fallbackPayload, { fallbackToReviewPage: false, force: true });
});

chrome.commands.onCommand.addListener(async command => {
  if (command !== "open-eagle-ai-panel") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https?:\/\//i.test(tab.url || "")) return;
  if (await isUrlDisabled(tab.url || "")) return;
  try {
    await ensureContentUi(tab.id);
    const result = await chrome.tabs.sendMessage(tab.id, { type: "GET_EAGLE_AI_TARGET_IMAGE" });
    if (!result?.ok || !result.payload?.src) {
      const fallback = await getLargestPageImage(tab);
      if (fallback?.src) {
        await openImagePanel(tab, fallback);
      }
      return;
    }
    await openImagePanel(tab, {
      ...result.payload,
      pageUrl: result.payload.pageUrl || tab.url || "",
      pageTitle: result.payload.pageTitle || tab.title || "",
      capturedAt: Date.now()
    });
  } catch {
    const fallback = await getLargestPageImage(tab);
    if (fallback?.src) await openImagePanel(tab, fallback);
  }
});

async function openImagePanel(tab, payload, options = {}) {
  if (!options.force && await isUrlDisabled(payload?.pageUrl || tab?.url || "")) return;
  await chrome.storage.session.set({ pendingImage: payload });
  try {
    await ensureContentUi(tab.id);
    await chrome.tabs.sendMessage(tab.id, { type: "SHOW_EAGLE_AI_PANEL", payload, force: Boolean(options.force) });
  } catch {
    if (options.fallbackToReviewPage !== false) {
      await chrome.tabs.create({ url: chrome.runtime.getURL("review.html") });
    }
  }
}

async function toggleSiteDisabled(url) {
  const host = urlToHost(url);
  if (!host) return;
  const stored = await chrome.storage.local.get({ disabledSites: [] });
  const sites = normalizeDisabledSites(stored.disabledSites || []);
  const wasDisabled = isHostDisabled(host, sites);
  const next = wasDisabled
    ? sites.filter(rule => !(host === rule || host.endsWith(`.${rule}`)))
    : normalizeDisabledSites([...sites, host]);
  await chrome.storage.local.set({ disabledSites: next });
  // content-ui 监听 storage.onChanged 会自动刷新本站状态
  flashBadge(wasDisabled ? "✓" : "禁", wasDisabled ? "#3f7a00" : "#be3c2e");
}

async function saveVideoFromContext(info, tab) {
  const pageUrl = info.pageUrl || tab?.url || "";
  const pageTitle = tab?.title || "";
  let targetUrl = info.srcUrl || "";
  if (/^blob:/i.test(targetUrl)) {
    // 流媒体（blob/m3u8）给不了 Eagle 可下载的地址，退而求其次保存封面
    targetUrl = "";
    if (tab?.id) {
      try {
        await ensureContentUi(tab.id);
        const result = await chrome.tabs.sendMessage(tab.id, { type: "RESOLVE_VIDEO_POSTER", src: info.srcUrl });
        if (result?.ok && result.poster) targetUrl = result.poster;
      } catch {}
    }
  }
  if (!/^https?:\/\//i.test(targetUrl)) {
    flashBadge("×", "#be3c2e");
    return;
  }
  const name = normalizeAssetName(pageTitle) || videoNameFromUrl(targetUrl) || "网页视频";
  const result = await eagleRequest("/api/item/addFromURL", {
    method: "POST",
    body: JSON.stringify({
      url: targetUrl,
      name,
      website: pageUrl,
      headers: pageUrl ? { referer: pageUrl } : {}
    })
  });
  flashBadge(result?.ok ? "✓" : "×", result?.ok ? "#3f7a00" : "#be3c2e");
}

function videoNameFromUrl(url) {
  try {
    const part = new URL(url).pathname.split("/").filter(Boolean).pop() || "";
    return normalizeAssetName(decodeURIComponent(part));
  } catch { return ""; }
}

function flashBadge(text, color) {
  try {
    chrome.action.setBadgeBackgroundColor({ color });
    chrome.action.setBadgeText({ text });
    setTimeout(() => chrome.action.setBadgeText({ text: "" }), 2600);
  } catch {}
}

async function resolveContextImage(tab, fallbackPayload) {
  if (!tab?.id) return fallbackPayload;  try {
    await ensureContentUi(tab.id);
    const result = await chrome.tabs.sendMessage(tab.id, {
      type: "RESOLVE_EAGLE_AI_IMAGE",
      src: fallbackPayload.src
    });
    if (!result?.ok || !result.payload?.src) return fallbackPayload;
    return {
      ...fallbackPayload,
      ...result.payload,
      src: result.payload.src || fallbackPayload.src,
      pageUrl: result.payload.pageUrl || fallbackPayload.pageUrl,
      pageTitle: result.payload.pageTitle || fallbackPayload.pageTitle,
      capturedAt: Date.now()
    };
  } catch {
    return fallbackPayload;
  }
}

async function ensureContentUi(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content-ui.js"]
  });
}

async function getLargestPageImage(tab) {
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"]
    });
    const image = result?.images?.[0];
    if (!image?.src) return null;
    return {
      src: image.src,
      pageUrl: result.pageUrl || tab.url || "",
      pageTitle: result.pageTitle || tab.title || "",
      alt: image.alt || "",
      capturedAt: Date.now()
    };
  } catch {
    return null;
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "AI_ANALYZE") {
    analyzeImage(message.payload).then(sendResponse);
    return true;
  }
  if (message?.type === "AI_TEST") {
    testAiConnection(message.payload).then(sendResponse);
    return true;
  }
  if (message?.type === "EAGLE_REQUEST") {
    eagleRequest(message.path, message.options).then(result => {
      if (result?.ok && message.path === "/api/item/addFromURL") {
        tagLibraryCache = { at: 0, tags: [] };
      }
      sendResponse(result);
    });
    return true;
  }
  if (message?.type === "GET_DISABLED_SITE_STATE") {
    getDisabledSiteState(message.url).then(sendResponse);
    return true;
  }
  if (message?.type === "SET_DISABLED_SITES") {
    const disabledSites = normalizeDisabledSites(message.sites || []);
    chrome.storage.local.set({ disabledSites }).then(() => sendResponse({ ok: true, disabledSites }));
    return true;
  }
});

async function getDisabledSiteState(url) {
  const stored = await chrome.storage.local.get({ disabledSites: DEFAULT_DISABLED_SITES });
  const disabledSites = normalizeDisabledSites(stored.disabledSites);
  return {
    ok: true,
    disabled: isHostDisabled(urlToHost(url), disabledSites),
    host: urlToHost(url),
    disabledSites
  };
}

async function isUrlDisabled(url) {
  return (await getDisabledSiteState(url)).disabled;
}

function normalizeDisabledSites(sites = []) {
  return [...new Set(
    (Array.isArray(sites) ? sites : String(sites).split(/[\n,，\s]+/))
      .map(normalizeSiteRule)
      .filter(Boolean)
  )].sort((a, b) => a.localeCompare(b));
}

function normalizeSiteRule(value) {
  let rule = String(value || "").trim().toLowerCase();
  if (!rule || rule.startsWith("#")) return "";
  rule = rule.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
  rule = rule.replace(/^\*\./, "").replace(/:\d+$/, "");
  return rule;
}

function urlToHost(url) {
  try {
    return new URL(url || "").hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function isHostDisabled(host, disabledSites) {
  const cleanHost = normalizeSiteRule(host);
  if (!cleanHost) return false;
  return normalizeDisabledSites(disabledSites).some(rule => cleanHost === rule || cleanHost.endsWith(`.${rule}`));
}

async function testAiConnection(candidate = {}) {
  const startedAt = Date.now();
  try {
    const saved = await chrome.storage.local.get({
      aiEndpoint: "https://api.openai.com/v1/chat/completions",
      aiModel: "gpt-4.1-mini",
      apiKey: ""
    });
    const settings = { ...saved, ...candidate };
    if (!settings.apiKey) throw new Error("请先填写 API Key。");
    const endpoint = normalizeChatEndpoint(settings.aiEndpoint);
    const endpointUrl = new URL(endpoint);
    const keyProblem = validateXiaomiCredential(endpointUrl, settings.apiKey);
    if (keyProblem) throw new Error(keyProblem);
    const isXiaomi = endpointUrl.hostname.endsWith("xiaomimimo.com");
    const testBody = {
      model: settings.aiModel,
      messages: [{ role: "user", content: "只回复 OK" }],
      stream: false,
      ...(isXiaomi ? {
        max_completion_tokens: 1024,
        temperature: 1.0,
        top_p: 0.95,
        frequency_penalty: 0,
        presence_penalty: 0,
        thinking: { type: "disabled" }
      } : {
        max_completion_tokens: 16
      })
    };
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${settings.apiKey}`,
        ...(isXiaomi ? { "api-key": settings.apiKey } : {})
      },
      body: JSON.stringify(testBody)
    });
    const text = await response.text();
    let data = {};
    try { data = JSON.parse(text); } catch {}
    if (!response.ok) {
      throw new Error(humanizeAiHttpError(response.status, endpointUrl, data, text));
    }
    return { ok: true, latency: Date.now() - startedAt, model: data.model || settings.aiModel };
  } catch (error) {
    return { ok: false, error: error.message || "连接测试失败。" };
  }
}

async function analyzeImage({ imageUrl, pageTitle = "" }) {
  const startedAt = Date.now();
  try {
    const settings = await chrome.storage.local.get({
      aiEndpoint: "https://api.openai.com/v1/chat/completions",
      aiModel: "gpt-4.1-mini",
      apiKey: "",
      tagLanguage: "zh",
      tagCount: 12,
      customPrompt: ""
    });
    if (!settings.apiKey) {
      return { ok: false, error: "请先在设置中填写 AI API Key。" };
    }

    const endpoint = normalizeChatEndpoint(settings.aiEndpoint);
    const endpointUrl = new URL(endpoint);
    const keyProblem = validateXiaomiCredential(endpointUrl, settings.apiKey);
    if (keyProblem) {
      return { ok: false, error: keyProblem };
    }
    const isXiaomi = endpointUrl.hostname.endsWith("xiaomimimo.com");
    // 官方 OpenAI 能自行抓取图片 URL；中转站/自定义网关通常无法访问外网图片，
    // 会和小米一样改为本地 fetch + base64 内联。
    const isOfficialOpenAI = endpointUrl.hostname === "api.openai.com";
    const needsInlineImage = isXiaomi || !isOfficialOpenAI;
    const language = settings.tagLanguage === "en" ? "English" : "简体中文";
    const count = Math.max(10, Math.min(15, Number(settings.tagCount) || 12));
    const prepStartedAt = Date.now();
    const [existingTags, tagPreferences, preparedImageUrl] = await Promise.all([
      loadExistingTagLibrary(),
      loadTagPreferences(),
      needsInlineImage ? prepareImageAsDataUrl(imageUrl) : Promise.resolve(imageUrl)
    ]);
    const prepLatency = Date.now() - prepStartedAt;
    const preferenceHint = buildPreferenceHint(tagPreferences);
    const tagLibraryPrompt = existingTags.length
      ? `\n\n【Eagle 现有标签库】\n${existingTags.slice(0, 120).join(", ")}\n\n标签规则：\n- 优先复用上方现有标签，保持完全相同的写法。\n- 如果现有标签能表达含义，不要创造同义新标签。\n- 只有图片出现现有标签库无法覆盖的重要主体、风格或用途时，才新增少量标签。\n- 最终仍输出 ${count} 个标签，建议至少 70% 来自现有标签库。`
      : `\n\n标签规则：当前没有读取到 Eagle 现有标签库，请生成克制、通用、可长期复用的标签，避免过细、一次性或同义重复标签。`;
    const defaultPrompt =
      `你是一位专业的数字资产管理员。请为 Eagle 素材库中的图片生成一段生动描述和一组精确关键词，以实现高效搜索和分类。\n` +
      `描述使用 2-3 句话，必须涵盖画面核心主体、整体风格、构图方式、色调与光影，以及传递出的氛围或情感。\n` +
      `同时生成一个简短素材名称，适合写入 Eagle 文件名。中文控制在 6-14 个字，英文控制在 3-8 个词；不要包含文件扩展名、网址、特殊符号或营销废话。\n` +
      `生成 ${count} 个关键词，涵盖：核心对象或场景、风格流派、构图或视角、颜色色调、氛围情感、用途或概念。\n` +
      `关键词使用${language}，简短、准确、避免同义词重复。\n` +
      `${tagLibraryPrompt}\n` +
      `只返回合法 JSON，不要 Markdown，不要解释。格式：{"name":"简短素材名","description":"图片描述","tags":["关键词1","关键词2"]}`;
    const promptWithPreference = settings.customPrompt
      ? `${settings.customPrompt}\n另外生成一个简短素材名称，适合写入 Eagle 文件名。${tagLibraryPrompt}\n只返回合法 JSON，不要 Markdown。格式：{"name":"简短素材名","description":"图片描述","tags":["关键词1","关键词2"]}`
      : defaultPrompt;
    const body = {
      model: settings.aiModel,
      messages: [{
        role: "user",
        content: [
          { type: "text", text: `${promptWithPreference + preferenceHint}\n页面标题：${pageTitle}` },
          {
            type: "image_url",
            image_url: isXiaomi ? { url: preparedImageUrl } : { url: preparedImageUrl, detail: "low" }
          }
        ]
      }],
      response_format: { type: "json_object" },
      temperature: 0.2
    };
    if (isXiaomi) {
      Object.assign(body, {
        max_completion_tokens: 1024,
        temperature: 1.0,
        top_p: 0.95,
        stream: false,
        frequency_penalty: 0,
        presence_penalty: 0,
        thinking: { type: "disabled" }
      });
    }

    await incrementUsageStats({ apiCalls: 1 });
    const aiStartedAt = Date.now();
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${settings.apiKey}`,
        ...(isXiaomi ? { "api-key": settings.apiKey } : {})
      },
      body: JSON.stringify(body)
    });
    const responseText = await response.text();
    let data = {};
    try { data = JSON.parse(responseText); } catch {}
    if (!response.ok) {
      throw new Error(humanizeAiHttpError(response.status, endpointUrl, data, responseText));
    }
    await incrementUsageStats({
      inputTokens: Number(data?.usage?.prompt_tokens) || 0,
      outputTokens: Number(data?.usage?.completion_tokens) || 0
    });
    const raw = data?.choices?.[0]?.message?.content;
    const parsed = parseJsonContent(raw);
    const tagResult = normalizeGeneratedTags(parsed.tags || [], existingTags);
    if (!tagResult.tags.length) throw new Error("AI 没有返回可用关键词。");
    await incrementUsageStats({ processedImages: 1 });
    return {
      ok: true,
      tags: tagResult.tags,
      tagMeta: tagResult.meta,
      tagStats: tagResult.stats,
      description: String(parsed.description || "").trim(),
      name: normalizeAssetName(parsed.name || ""),
      latency: Date.now() - startedAt,
      timings: {
        prepareMs: prepLatency,
        aiMs: Date.now() - aiStartedAt,
        totalMs: Date.now() - startedAt
      }
    };
  } catch (error) {
    return { ok: false, error: error.message || "AI 识别失败。" };
  }
}

async function incrementUsageStats(delta) {
  const defaults = {
    usageStats: {
      inputTokens: 0,
      outputTokens: 0,
      processedImages: 0,
      apiCalls: 0
    }
  };
  const stored = await chrome.storage.local.get(defaults);
  const next = { ...defaults.usageStats, ...(stored.usageStats || {}) };
  for (const [key, value] of Object.entries(delta)) {
    next[key] = Math.max(0, Number(next[key] || 0) + Number(value || 0));
  }
  await chrome.storage.local.set({ usageStats: next });
}

async function loadExistingTagLibrary() {
  const now = Date.now();
  if (tagLibraryCache.tags.length && now - tagLibraryCache.at < TAG_LIBRARY_CACHE_MS) {
    return tagLibraryCache.tags;
  }
  const scores = new Map();
  const addTag = (tag, weight = 1) => {
    const clean = normalizeTag(tag);
    if (!clean) return;
    scores.set(clean, (scores.get(clean) || 0) + weight);
  };
  try {
    const [libraryResponse, itemsResponse] = await Promise.all([
      fetch("http://localhost:41595/api/library/info").then(res => res.json()).catch(() => null),
      fetch("http://localhost:41595/api/item/list?limit=800&orderBy=-CREATEDATE").then(res => res.json()).catch(() => null)
    ]);
    const library = libraryResponse?.data || libraryResponse;
    for (const group of library?.tagsGroups || []) {
      for (const tag of group.tags || []) addTag(tag, 6);
    }
    collectFolderTagsForLibrary(library?.folders || [], addTag);

    const items = Array.isArray(itemsResponse?.data) ? itemsResponse.data : [];
    for (const [index, item] of items.entries()) {
      const recencyBoost = index < 100 ? 3 : index < 300 ? 2 : 1;
      for (const tag of item.tags || []) addTag(tag, recencyBoost);
    }
  } catch {
    // Eagle may be closed; fall through with an empty tag library.
  }
  const tags = [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-CN"))
    .map(([tag]) => tag)
    .slice(0, 200);
  tagLibraryCache = { at: now, tags };
  return tags;
}

function collectFolderTagsForLibrary(folders, addTag) {
  for (const folder of folders || []) {
    for (const tag of folder.tags || []) addTag(tag, 4);
    collectFolderTagsForLibrary(folder.children || [], addTag);
  }
}

function normalizeGeneratedTags(tags, existingTags) {
  const existingMap = new Map();
  for (const tag of existingTags) {
    existingMap.set(normalizeTagKey(tag), tag);
  }
  const result = [];
  const meta = [];
  const seen = new Set();
  for (const rawTag of tags) {
    const clean = normalizeTag(rawTag);
    if (!clean) continue;
    if (TAG_BLACKLIST.has(normalizeTagKey(clean))) continue;
    const canonical = TAG_SYNONYMS.get(normalizeTagKey(clean)) || clean;
    if (TAG_BLACKLIST.has(normalizeTagKey(canonical))) continue;
    const reused = existingMap.get(normalizeTagKey(canonical)) || canonical;
    const key = normalizeTagKey(reused);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(reused);
    const source = existingMap.has(normalizeTagKey(canonical)) ? "reused" : "new";
    meta.push({ tag: reused, source });
  }
  const reusedCount = meta.filter(item => item.source === "reused").length;
  const newCount = meta.filter(item => item.source === "new").length;
  return { tags: result, meta, stats: { reused: reusedCount, new: newCount } };
}

function normalizeTag(value) {
  return String(value || "")
    .replace(/[，、]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s#._-]+|[\s#._-]+$/g, "")
    .slice(0, 32)
    .trim();
}

function normalizeTagKey(value) {
  return normalizeTag(value).toLocaleLowerCase();
}

function normalizeChatEndpoint(value) {
  const endpoint = String(value || "").trim().replace(/\/+$/, "");
  if (/\/chat\/completions$/i.test(endpoint)) return endpoint;
  if (/\/v1$/i.test(endpoint)) return `${endpoint}/chat/completions`;
  // 只填了裸域名（如 https://api2-cn.65535.space）时自动补全标准路径
  if (/^https?:\/\/[^/]+$/i.test(endpoint)) return `${endpoint}/v1/chat/completions`;
  return endpoint;
}

async function prepareImageAsDataUrl(imageUrl) {
  const source = String(imageUrl || "").trim();
  if (!source) throw new Error("图片地址为空，无法识别。");
  if (/^data:image\//i.test(source)) return source;
  if (/^blob:/i.test(source)) {
    throw new Error("这张图片是浏览器临时 blob 地址，AI 服务无法直接读取。请尝试右键原始图片，或打开图片原始地址后再识别。");
  }
  if (!/^https?:\/\//i.test(source)) return source;

  let response;
  try {
    response = await fetch(source, {
      method: "GET",
      credentials: "include",
      cache: "no-store"
    });
  } catch {
    throw new Error("浏览器本机也无法读取这张图片，可能是登录态、防盗链或临时链接导致。请换一张可直接打开的图片，或先保存到本地后再处理。");
  }
  if (!response.ok) {
    throw new Error(`浏览器读取图片失败（${response.status}）。这通常是图片防盗链、需要登录或链接已过期导致的。`);
  }

  const blob = await response.blob();
  if (!blob.type.startsWith("image/")) {
    throw new Error(`当前链接返回的不是图片内容（${blob.type || "未知类型"}），无法交给 AI 图像识别。`);
  }

  const preparedBlob = blob.size > 7 * 1024 * 1024
    ? await compressImageBlob(blob)
    : blob;
  if (preparedBlob.size > 10 * 1024 * 1024) {
    throw new Error("图片体积过大，压缩后仍超过 10MB。请换用更小的图片或先压缩后再识别。");
  }
  return blobToDataUrl(preparedBlob);
}

async function compressImageBlob(blob) {
  if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas !== "function") {
    throw new Error("图片体积过大，当前浏览器环境无法自动压缩。请先压缩图片后再识别。");
  }
  const bitmap = await createImageBitmap(blob);
  const maxSide = 1600;
  const ratio = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * ratio));
  const height = Math.max(1, Math.round(bitmap.height * ratio));
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  return canvas.convertToBlob({ type: "image/jpeg", quality: 0.86 });
}

async function blobToDataUrl(blob) {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return `data:${blob.type || "image/jpeg"};base64,${btoa(binary)}`;
}

function validateXiaomiCredential(endpointUrl, apiKey) {
  const host = endpointUrl.hostname;
  if (host === "api.xiaomimimo.com" && apiKey.startsWith("tp-")) {
    return "这是 Token Plan 的 tp- Key，不能用于小米按量付费地址。请选择「小米 MiMo Token Plan」，或换成 sk- Key。";
  }
  if (host === "api.xiaomimimo.com" && !apiKey.startsWith("sk-")) {
    return "小米按量付费 API 需要 sk- 开头的 Key。";
  }
  if (host === "token-plan-cn.xiaomimimo.com" && apiKey.startsWith("sk-")) {
    return "这是按量付费的 sk- Key，不能用于 Token Plan 地址。请选择「小米 MiMo 按量付费」，或换成 tp- Key。";
  }
  if (host === "token-plan-cn.xiaomimimo.com" && !apiKey.startsWith("tp-")) {
    return "小米 Token Plan API 需要 tp- 开头的 Key。";
  }
  return "";
}

function humanizeAiHttpError(status, endpointUrl, data = {}, rawText = "") {
  const serverMessage = data?.error?.message || data?.message || String(rawText || "").slice(0, 180);
  const host = endpointUrl.hostname;
  if (status === 404 && host === "api.xiaomimimo.com") {
    return `请求地址不存在：${endpointUrl.href}。小米按量付费应使用 https://api.xiaomimimo.com/v1/chat/completions，并搭配 sk- Key。${serverMessage ? `服务返回：${serverMessage}` : ""}`;
  }
  if (status === 404 && host === "token-plan-cn.xiaomimimo.com") {
    return `请求地址不存在：${endpointUrl.href}。小米 Token Plan 应使用 https://token-plan-cn.xiaomimimo.com/v1/chat/completions，并搭配 tp- Key。${serverMessage ? `服务返回：${serverMessage}` : ""}`;
  }
  if (/invalid api key/i.test(serverMessage || "")) {
    return `API Key 无效或与当前小米方案不匹配。按量付费使用 sk- Key + api.xiaomimimo.com；Token Plan 使用 tp- Key + token-plan-cn.xiaomimimo.com。服务返回：${serverMessage}`;
  }
  if (/param incorrect/i.test(serverMessage || "")) {
    return `请求参数不被当前服务接受。请确认所选模型支持图像输入；插件已尝试把网页图片转为 base64，如果仍失败，通常是模型/套餐不支持当前图像输入或图片格式异常。服务返回：${serverMessage}`;
  }
  if (/downloading file/i.test(serverMessage || "")) {
    return `AI 服务无法下载这张图片的链接。中转站/自建网关通常访问不到外网图片，请在设置中确认插件版本已支持 base64 内联图片，或换用可直接公网访问的图片。服务返回：${serverMessage}`;
  }
  return serverMessage || `AI 请求失败（${status}）`;
}

function parseJsonContent(content) {
  if (typeof content === "object" && content) return content;
  const cleaned = String(content || "").replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(cleaned);
}

function normalizeAssetName(value) {
  return String(value || "")
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .replace(/[\\/:*?"<>|#%{}~&]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s._-]+|[\s._-]+$/g, "")
    .slice(0, 48)
    .trim();
}

async function loadTagPreferences() {
  const defaults = { liked: {}, disliked: {}, added: {} };
  const stored = await chrome.storage.local.get({ tagPreferences: defaults });
  return stored.tagPreferences || defaults;
}

function buildPreferenceHint(prefs) {
  const liked = Object.entries(prefs.liked || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([tag]) => tag);
  const disliked = Object.entries(prefs.disliked || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([tag]) => tag);

  if (!liked.length && !disliked.length) return "";

  let hint = "\n\n【用户偏好】";
  if (liked.length) hint += `\n用户常选用的标签：${liked.join("、")}`;
  if (disliked.length) hint += `\n用户较少选用的标签：${disliked.join("、")}`;
  hint += "\n请优先生成用户偏好的标签风格。";
  return hint;
}

async function eagleRequest(path, options = {}) {
  try {
    const response = await fetch(`http://localhost:41595${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {})
      }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.status === "error") {
      throw new Error(data.message || `Eagle 请求失败（${response.status}）`);
    }
    return { ok: true, data: data.data ?? data };
  } catch (error) {
    return {
      ok: false,
      error: error.message?.includes("Failed to fetch")
        ? "无法连接 Eagle。请确认 Eagle 已启动并打开了一个素材库。"
        : (error.message || "Eagle 请求失败。")
    };
  }
}
