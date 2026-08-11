importScripts("pantone-data.js");

const MENU_ID = "eagle-ai-review";
const BATCH_MENU_ID = "eagle-ai-batch";
const VIDEO_MENU_ID = "eagle-ai-video";
const VIDEO_PAGE_MENU_ID = "eagle-ai-video-page";
const TOGGLE_SITE_MENU_ID = "eagle-ai-toggle-site";
const KEYWORD_MENU_ID = "eagle-ai-capture-keyword";
const ASSETS_STORAGE_KEY = "userAssets";
const HISTORY_STORAGE_KEY = "operationHistory";
const HISTORY_MAX = 500;
const LOCAL_ASSETS_KEY = "localAssets";
const LOCAL_SAVE_ROOT = "EagleAI生成";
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
const DEFAULT_VISUAL_PROMPT_SECTIONS = [
  "styleType",
  "composition",
  "lighting",
  "colorRelation",
  "texture",
  "subjectBackground",
  "cameraLanguage",
  "mood",
  "transferableKeywords"
];
const VISUAL_PROMPT_SECTION_LABELS = {
  styleType: "01 风格类型",
  composition: "02 构图方式",
  lighting: "03 光线设计",
  colorRelation: "04 色彩关系",
  texture: "05 成像质感",
  subjectBackground: "06 主体与背景关系",
  cameraLanguage: "07 镜头语言",
  mood: "08 氛围与情绪",
  transferableKeywords: "09 可迁移的视觉关键词"
};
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
// 色卡关键词词表：AI 只能从中选择，保证标签稳定不膨胀
const PALETTE_KEYWORD_VOCAB = [
  "暖色调", "冷色调", "中性调",
  "高饱和", "低饱和", "灰调",
  "莫兰迪", "复古", "赛博朋克", "极简", "自然系", "金属感", "糖果色", "暗黑", "马卡龙", "大地色",
  "高对比", "邻近色", "互补色", "单色系",
  "主色", "辅助色", "点缀色",
  "暖橙", "暖黄", "暖红", "冷蓝", "冷紫", "冷绿", "中性灰", "粉彩", "深色", "浅色", "米色", "棕色"
];
let tagLibraryCache = { at: 0, tags: [] };

chrome.runtime.onInstalled.addListener(createContextMenus);
chrome.runtime.onStartup.addListener(createContextMenus);
// Service Worker 每次唤醒都确保菜单存在（覆盖未变更版本号时的扩展刷新）
createContextMenus();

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
      id: VIDEO_PAGE_MENU_ID,
      title: "保存本页视频到 Eagle（不识别）",
      contexts: ["page"]
    });
    chrome.contextMenus.create({
      id: TOGGLE_SITE_MENU_ID,
      title: "禁用 / 启用此网站的悬浮识别按钮",
      contexts: ["page", "image", "video"]
    });
    chrome.contextMenus.create({
      id: KEYWORD_MENU_ID,
      title: "收藏选中文字到关键词册",
      contexts: ["selection"]
    });
  });
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === KEYWORD_MENU_ID) {
    await captureKeyword(info.selectionText, tab?.url || info.pageUrl || "");
    return;
  }
  if (info.menuItemId === TOGGLE_SITE_MENU_ID) {
    await toggleSiteDisabled(tab?.url || info.pageUrl || "");
    return;
  }
  if (info.menuItemId === VIDEO_MENU_ID) {
    await saveVideoFromContext(info, tab);
    return;
  }
  if (info.menuItemId === VIDEO_PAGE_MENU_ID) {
    await savePageVideoFromContext(info, tab);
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

async function savePageVideoFromContext(info, tab) {
  if (!tab?.id) return;
  const pageUrl = info.pageUrl || tab.url || "";
  const pageTitle = tab.title || "";
  let video = null;
  try {
    await ensureContentUi(tab.id);
    const result = await chrome.tabs.sendMessage(tab.id, { type: "GET_PAGE_VIDEO" });
    if (result?.ok && result.video) video = result.video;
  } catch {}
  if (!video) {
    flashBadge("×", "#be3c2e");
    notifyVideoResult({ ok: false, error: "本页没有找到视频元素。请确认视频已加载出来，并先播放几秒再试。" });
    return;
  }
  const result = await resolveAndSaveVideo({
    src: video.src || "",
    poster: video.poster || "",
    pageUrl,
    pageTitle,
    tabId: tab.id
  });
  flashBadge(result?.ok ? "✓" : "×", result?.ok ? "#3f7a00" : "#be3c2e");
  notifyVideoResult(result);
}

async function saveVideoFromContext(info, tab) {
  const pageUrl = info.pageUrl || tab?.url || "";
  const pageTitle = tab?.title || "";
  let poster = "";
  if (tab?.id) {
    try {
      await ensureContentUi(tab.id);
      const result = await chrome.tabs.sendMessage(tab.id, { type: "RESOLVE_VIDEO_POSTER", src: info.srcUrl });
      if (result?.ok && result.poster) poster = result.poster;
    } catch {}
  }
  const result = await resolveAndSaveVideo({
    src: info.srcUrl || "",
    poster,
    pageUrl,
    pageTitle,
    tabId: tab?.id ?? -1
  });
  flashBadge(result?.ok ? "✓" : "×", result?.ok ? "#3f7a00" : "#be3c2e");
  notifyVideoResult(result);
}

function flashBadge(text, color) {
  try {
    chrome.action.setBadgeBackgroundColor({ color });
    chrome.action.setBadgeText({ text });
    setTimeout(() => chrome.action.setBadgeText({ text: "" }), 2600);
  } catch {}
}

function notifyVideoResult(result) {
  const ok = Boolean(result?.ok);
  const viaText = { video: "视频", hls: "视频（流媒体合并）", poster: "封面图" }[result?.via] || "";
  try {
    chrome.notifications.create({
      type: "basic",
      iconUrl: chrome.runtime.getURL("icon-128.png"),
      title: ok ? "已保存到 Eagle" : "视频保存失败",
      message: ok
        ? `${viaText}已入库，可在 Eagle 中查看。`
        : (result?.error || "未知原因。请确认 Eagle 已打开，并先播放视频几秒再试。"),
      priority: 0
    });
  } catch {}
  console[ok ? "log" : "error"]("[EagleAI] 视频保存:", ok ? `OK via=${result.via}` : result?.error);
}

// ---- 视频地址嗅探（X / ins 等站点的 <video> 是 blob，真实地址只在网络层） ----
const sniffedVideos = new Map(); // tabId -> [{ url, type: "mp4"|"m3u8", at }]

chrome.webRequest.onCompleted.addListener(
  details => {
    if (details.tabId < 0) return;
    const url = details.url || "";
    let type = null;
    if (/\.m3u8(\?|&|$)/i.test(url)) type = "m3u8";
    else if (/\.mp4(\?|&|$)/i.test(url)) type = "mp4";
    else if (/\.(ts|m4s|cmfv)(\?|&|$)/i.test(url)) type = "segment";
    if (!type) return;
    const list = sniffedVideos.get(details.tabId) || [];
    if (!list.some(item => item.url === url)) list.unshift({ url, type, at: Date.now() });
    sniffedVideos.set(details.tabId, list.slice(0, 120));
  },
  { urls: ["http://*/*", "https://*/*"] }
);
chrome.tabs.onRemoved.addListener(tabId => sniffedVideos.delete(tabId));

// X 视频封面和流地址共享同一个视频 ID，用它精确定位流，避免抓到时间线上其他视频
function streamPrefixesFromPoster(poster) {
  try {
    const url = new URL(poster || "");
    if (url.hostname !== "pbs.twimg.com") return [];
    const pairs = [
      ["/ext_tw_video_thumb/", "/ext_tw_video/"],
      ["/amplify_video_thumb/", "/amplify_video/"],
      ["/tweet_video_thumb/", "/tweet_video/"]
    ];
    for (const [thumbPrefix, streamPrefix] of pairs) {
      if (url.pathname.startsWith(thumbPrefix)) {
        const id = url.pathname.slice(thumbPrefix.length).split("/")[0];
        if (id) return [`${streamPrefix}${id}/`];
      }
    }
  } catch {}
  return [];
}
function rankByRecentSegments(candidates, recentEntries) {
  const lastSegment = recentEntries.find(e => e.type === "segment");
  if (!lastSegment) return candidates;
  const lcp = (a, b) => {
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
    return i;
  };
  return [...candidates].sort((a, b) => lcp(b.url, lastSegment.url) - lcp(a.url, lastSegment.url));
}

async function resolveAndSaveVideo({ src = "", poster = "", pageUrl = "", pageTitle = "", tabId = -1, folderId = "" }) {
  const name = normalizeAssetName(pageTitle) || "网页视频";
  const tried = [];
  // 1. video 元素本身是可下载直链
  if (/^https?:\/\//i.test(src) && !/\.(jpg|jpeg|png|webp|gif)(\?|&|$)/i.test(src)) {
    const result = await saveUrlToEagle({ url: src, name, website: pageUrl, folderId, expect: "mp4" });
    if (result.ok) return { ok: true, via: "video" };
    tried.push(result.error);
  }
  // 2. 网络嗅探到的真实地址：先用封面里的视频 ID 精确匹配（X），匹配不到再按"与最近分片同源"排序
  const sniffed = (sniffedVideos.get(tabId) || []).filter(item => Date.now() - item.at < 10 * 60 * 1000);
  const prefixes = streamPrefixesFromPoster(poster);
  const matchPrefix = item => prefixes.some(p => item.url.includes(p));
  const prioritize = list => prefixes.length
    ? [...list.filter(matchPrefix), ...list.filter(item => !matchPrefix(item))]
    : list;
  const mp4Candidates = prioritize(rankByRecentSegments(sniffed.filter(v => v.type === "mp4"), sniffed));
  const m3u8Candidates = prioritize(rankByRecentSegments(sniffed.filter(v => v.type === "m3u8"), sniffed));
  for (const item of mp4Candidates) {
    const result = await saveUrlToEagle({ url: item.url, name, website: pageUrl, folderId, expect: "mp4" });
    if (result.ok) return { ok: true, via: "video" };
    tried.push(result.error);
  }
  for (const item of m3u8Candidates) {
    const result = await saveHlsToEagle({ m3u8Url: item.url, name, website: pageUrl, folderId });
    if (result.ok) return { ok: true, via: "hls" };
    tried.push(result.error);
  }
  // 3. 兜底：保存封面图
  if (/^https?:\/\//i.test(poster)) {
    const result = await saveUrlToEagle({ url: poster, name: `${name} 封面`, website: pageUrl, folderId });
    if (result.ok) return { ok: true, via: "poster" };
    tried.push(result.error);
  }
  return {
    ok: false,
    error: (tried.find(Boolean) || "没有抓到可下载的视频地址，请先播放视频几秒再试").slice(0, 60)
  };
}

async function saveUrlToEagle({ url, name, website, folderId = "", expect = "image" }) {
  // 图片：先让 Eagle 自己下载，失败再本地转 base64
  if (expect !== "mp4") {
    const body = { url, name, website, headers: website ? { referer: website } : {} };
    if (folderId) body.folderId = folderId;
    const direct = await eagleRequest("/api/item/addFromURL", {
      method: "POST",
      body: JSON.stringify(body)
    });
    if (direct.ok) return direct;
  }
  // 视频（或图片直存失败）：本地带 cookie 抓取，校验文件头后转 base64
  try {
    const response = await fetch(url, { credentials: "include", cache: "no-store", referrer: website || undefined });
    if (!response.ok) throw new Error(`视频地址下载失败（${response.status}）`);
    const blob = await response.blob();
    if (blob.size > 180 * 1024 * 1024) throw new Error("视频超过 180MB，超出 base64 入库限制");
    if (expect === "mp4") {
      const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
      // 合法 MP4 第 4-8 字节必须是 "ftyp"
      if (head.length < 12 || head[4] !== 0x66 || head[5] !== 0x74 || head[6] !== 0x79 || head[7] !== 0x70) {
        return { ok: false, error: `抓到的不是 MP4（头: ${bytesToHex(head.slice(0, 8))}）` };
      }
      // X 等站点会先请求 fMP4 初始化段（只有 ftyp+moov，没有 mdat），
      // 它也有合法文件头，必须额外排除：体积小或找不到 mdat 数据块
      if (blob.size < 100 * 1024) {
        return { ok: false, error: `文件过小（${blob.size}B），是 fMP4 初始化段而非完整视频` };
      }
      const scan = new Uint8Array(await blob.slice(0, 1024 * 1024).arrayBuffer());
      if (!containsByteSeq(scan, [0x6d, 0x64, 0x61, 0x74])) { // "mdat"
        return { ok: false, error: "文件里没有 mdat 媒体数据（是初始化段）" };
      }
      console.log(`[EagleAI] MP4 校验通过，${(blob.size / 1048576).toFixed(1)}MB`);
    }
    const dataUrl = await blobToDataUrl(blob.type ? blob : new Blob([blob], { type: expect === "mp4" ? "video/mp4" : "image/jpeg" }));
    const base64Body = { url: dataUrl, name, website };
    if (folderId) base64Body.folderId = folderId;
    return await eagleRequest("/api/item/addFromURL", {
      method: "POST",
      body: JSON.stringify(base64Body)
    });
  } catch (error) {
    return { ok: false, error: error.message || "视频下载失败" };
  }
}

function bytesToHex(bytes) {
  return [...bytes].map(b => b.toString(16).padStart(2, "0")).join(" ");
}

function containsByteSeq(haystack, needle) {
  outer: for (let i = 0; i + needle.length <= haystack.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return true;
  }
  return false;
}

async function fetchMediaAsDataUrl(url, referer) {
  const response = await fetch(url, { credentials: "include", cache: "no-store", referrer: referer || undefined });
  if (!response.ok) throw new Error(`视频地址下载失败（${response.status}）`);
  const blob = await response.blob();
  if (blob.size > 180 * 1024 * 1024) throw new Error("视频超过 180MB，超出 base64 入库限制");
  return blobToDataUrl(blob);
}

async function saveHlsToEagle({ m3u8Url, name, website, folderId = "" }) {
  try {
    const masterText = await (await fetch(m3u8Url, { credentials: "include", referrer: website || undefined })).text();
    let playlistUrl = m3u8Url;
    let playlistText = masterText;
    const variant = pickHighestBandwidthVariant(masterText, m3u8Url);
    if (variant) {
      playlistUrl = variant;
      playlistText = await (await fetch(playlistUrl, { credentials: "include", referrer: website || undefined })).text();
    }
    if (/#EXT-X-KEY:.*METHOD=(?!NONE)/i.test(playlistText)) {
      return { ok: false, error: "加密 HLS 暂不支持" };
    }
    // fMP4（CMAF）流有 EXT-X-MAP 初始化段，必须放在最前面并按 mp4 封装；
    // 否则按 MPEG-TS 处理。容器错了 Eagle/播放器会解不开。
    const lines = playlistText.split("\n").map(line => line.trim());
    let initMapUrl = "";
    for (const line of lines) {
      const mapMatch = /#EXT-X-MAP:.*URI="([^"]+)"/i.exec(line);
      if (mapMatch) {
        try { initMapUrl = new URL(mapMatch[1], playlistUrl).href; } catch {}
        break;
      }
    }
    const segments = lines
      .filter(line => line && !line.startsWith("#"))
      .map(line => new URL(line, playlistUrl).href)
      .slice(0, 800);
    if (!segments.length) return { ok: false, error: "m3u8 中没有视频分片" };
    const isFragmentedMp4 = Boolean(initMapUrl) || /\.(m4s|mp4|cmfv)(\?|&|$)/i.test(segments[0]);
    const fetchList = initMapUrl ? [initMapUrl, ...segments] : segments;
    const chunks = [];
    for (const segmentUrl of fetchList) {
      const response = await fetch(segmentUrl, { credentials: "include", referrer: website || undefined });
      if (!response.ok) throw new Error(`分片下载失败（${response.status}）`);
      chunks.push(await response.arrayBuffer());
    }
    const mime = isFragmentedMp4 ? "video/mp4" : "video/mp2t";
    const merged = new Blob(chunks, { type: mime });
    // 容器校验：mp4 第 4 字节起必须是 ftyp；TS 首字节必须是 0x47 同步字节
    const head = new Uint8Array(await merged.slice(0, 16).arrayBuffer());
    const isValidMp4 = head.length >= 12 && head[4] === 0x66 && head[5] === 0x74 && head[6] === 0x79 && head[7] === 0x70;
    const isValidTs = head.length >= 1 && head[0] === 0x47;
    if ((isFragmentedMp4 && !isValidMp4) || (!isFragmentedMp4 && !isValidTs)) {
      return { ok: false, error: `合并后容器不合法（头: ${bytesToHex(head.slice(0, 8))}），已放弃保存` };
    }
    console.log(`[EagleAI] HLS 合并完成：${fetchList.length} 段，${(merged.size / 1048576).toFixed(1)}MB，${mime}`);
    if (merged.size > 180 * 1024 * 1024) return { ok: false, error: "视频超过 180MB，超出 base64 入库限制" };
    const dataUrl = await blobToDataUrl(merged);
    const body = { url: dataUrl, name, website };
    if (folderId) body.folderId = folderId;
    return await eagleRequest("/api/item/addFromURL", {
      method: "POST",
      body: JSON.stringify(body)
    });
  } catch (error) {
    return { ok: false, error: error.message || "HLS 视频合并失败" };
  }
}

function pickHighestBandwidthVariant(playlistText, baseUrl) {
  const lines = playlistText.split("\n").map(line => line.trim());
  let best = null;
  let bestBandwidth = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].startsWith("#EXT-X-STREAM-INF")) continue;
    const match = /BANDWIDTH=(\d+)/i.exec(lines[i]);
    const bandwidth = match ? Number(match[1]) : 0;
    const uri = lines[i + 1] && !lines[i + 1].startsWith("#") ? lines[i + 1] : "";
    if (uri && bandwidth >= bestBandwidth) {
      bestBandwidth = bandwidth;
      try { best = new URL(uri, baseUrl).href; } catch {}
    }
  }
  return best;
}

async function resolveContextImage(tab, fallbackPayload) {
  if (!tab?.id) return fallbackPayload;
  try {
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
  if (message?.type === "AI_VARIATIONS") {
    generateVariations(message.payload).then(sendResponse);
    return true;
  }
  if (message?.type === "AI_PALETTE") {
    extractPalette(message.payload).then(sendResponse);
    return true;
  }
  if (message?.type === "GEN_IMAGE") {
    generateImage(message.payload).then(sendResponse);
    return true;
  }
  if (message?.type === "IMAGE_TEST") {
    testImageConnection(message.payload).then(sendResponse);
    return true;
  }
  if (message?.type === "SAVE_ASSET") {
    saveAsset(message.payload).then(sendResponse);
    return true;
  }
  if (message?.type === "GET_ASSETS") {
    getAssets(message.payload).then(sendResponse);
    return true;
  }
  if (message?.type === "DELETE_ASSET") {
    deleteAsset(message.payload).then(sendResponse);
    return true;
  }
  if (message?.type === "EXPORT_ASSETS") {
    exportAssets(message.payload).then(sendResponse);
    return true;
  }
  if (message?.type === "GET_HISTORY") {
    getHistory().then(history => sendResponse({ ok: true, history }));
    return true;
  }
  if (message?.type === "CLEAR_HISTORY") {
    clearHistory().then(sendResponse);
    return true;
  }
  if (message?.type === "SAVE_GENERATED_LOCAL") {
    saveGeneratedLocally(message.payload).then(sendResponse);
    return true;
  }
  if (message?.type === "GENERATE_GALLERY") {
    generateGallery().then(sendResponse);
    return true;
  }
  if (message?.type === "GET_LOCAL_ASSETS") {
    getLocalAssets().then(assets => sendResponse({ ok: true, assets }));
    return true;
  }
  if (message?.type === "EAGLE_REQUEST") {
    eagleRequest(message.path, message.options).then(result => {
      if (message.path === "/api/item/addFromURL") {
        tagLibraryCache = { at: 0, tags: [] };
        if (result?.ok) {
          let body = {};
          try { body = JSON.parse(message.options?.body || "{}"); } catch {}
          const tags = (body.tags || []).filter(Boolean);
          addHistory({
            type: "save", status: "success",
            label: body.name ? `保存到 Eagle：${body.name}` : "保存到 Eagle",
            detail: tags.length ? `${tags.length} 个标签` : "无标签"
          });
        } else {
          addHistory({ type: "save", status: "error", label: "保存到 Eagle 失败", detail: (result?.error || "").slice(0, 120) });
        }
      }
      sendResponse(result);
    });
    return true;
  }
  if (message?.type === "SAVE_VIDEO_REQUEST") {
    resolveAndSaveVideo({ ...(message.payload || {}), tabId: _sender?.tab?.id }).then(sendResponse);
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
      customPrompt: "",
      visualPromptSections: DEFAULT_VISUAL_PROMPT_SECTIONS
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
    const visualAnalysisPrompt = buildVisualAnalysisPrompt(settings.visualPromptSections, language, count);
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
      `你是一位专业的数字资产管理员和视觉分析师。请为 Eagle 素材库中的图片生成结构化视觉描述、简短素材名称、一组精确关键词和一段可直接用于生图的提示词，以实现高效搜索、复用和分类。\n` +
      `${visualAnalysisPrompt}\n` +
      `同时生成一个简短素材名称，适合写入 Eagle 文件名。中文控制在 6-14 个字，英文控制在 3-8 个词；不要包含文件扩展名、网址、特殊符号或营销废话。\n` +
      `关键词使用 ${language}，生成 ${count} 个，简短、准确、可迁移，避免同义词重复。\n` +
      `${tagLibraryPrompt}\n` +
      `另外生成 reversePrompt 字段：一段连贯、可直接复制进生图工具（如 Midjourney、Stable Diffusion、即梦）的完整提示词，用 ${language} 撰写，涵盖风格、主体、构图、光线、色彩、质感、氛围等要素，具体、可执行，尽量保留原图气质；不要使用 Markdown 或换行，写成一行纯文本。\n` +
      `只返回合法 JSON，不要 Markdown，不要解释。格式：{"name":"简短素材名","description":"按所选 01-09 维度输出的图片描述","reversePrompt":"一行生图提示词","tags":["关键词1","关键词2"]}`;
    const promptWithPreference = settings.customPrompt
      ? `${settings.customPrompt}\n${visualAnalysisPrompt}\n另外生成一个简短素材名称，适合写入 Eagle 文件名。关键词使用 ${language}，生成 ${count} 个。${tagLibraryPrompt}\n另外生成 reversePrompt 字段：一段连贯、可直接复制进生图工具的完整提示词，用 ${language} 撰写，涵盖风格、主体、构图、光线、色彩、质感、氛围等要素，写成一行纯文本，不使用 Markdown。只返回合法 JSON，不要 Markdown。格式：{"name":"简短素材名","description":"按所选 01-09 维度输出的图片描述","reversePrompt":"一行生图提示词","tags":["关键词1","关键词2"]}`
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
    const name = normalizeAssetName(parsed.name || "");
    await addHistory({
      type: "analyze",
      status: "success",
      label: name || "图片识别",
      detail: `标签 ${tagResult.tags.length} 个 · 反推提示词 ${parsed.reversePrompt ? "已生成" : "无"} · 用时 ${Date.now() - startedAt}ms`
    });
    return {
      ok: true,
      tags: tagResult.tags,
      tagMeta: tagResult.meta,
      tagStats: tagResult.stats,
      description: String(parsed.description || "").trim(),
      reversePrompt: String(parsed.reversePrompt || "").trim(),
      name,
      latency: Date.now() - startedAt,
      timings: {
        prepareMs: prepLatency,
        aiMs: Date.now() - aiStartedAt,
        totalMs: Date.now() - startedAt
      }
    };
  } catch (error) {
    addHistory({ type: "analyze", status: "error", label: "图片识别失败", detail: (error.message || "未知错误").slice(0, 120) });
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

// ---- 资产册（关键词册 / 提示词册 / 色卡册） ----

async function loadAssets() {
  const stored = await chrome.storage.local.get({ [ASSETS_STORAGE_KEY]: {} });
  return stored[ASSETS_STORAGE_KEY] || {};
}

// ---- 操作历史（识别 / 变体 / 色卡 / 生图 / 保存） ----

async function addHistory({ type, status = "success", label = "", detail = "" }) {
  const stored = await chrome.storage.local.get({ [HISTORY_STORAGE_KEY]: [] });
  const history = stored[HISTORY_STORAGE_KEY] || [];
  history.unshift({
    id: `h${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
    type: ["analyze", "variations", "palette", "generate", "save"].includes(type) ? type : "analyze",
    status: ["success", "error"].includes(status) ? status : "success",
    label: String(label || "").slice(0, 60),
    detail: String(detail || "").slice(0, 200),
    at: Date.now()
  });
  const trimmed = history.slice(0, HISTORY_MAX);
  await chrome.storage.local.set({ [HISTORY_STORAGE_KEY]: trimmed });
  return trimmed;
}

async function getHistory() {
  const stored = await chrome.storage.local.get({ [HISTORY_STORAGE_KEY]: [] });
  return stored[HISTORY_STORAGE_KEY] || [];
}

async function clearHistory() {
  await chrome.storage.local.set({ [HISTORY_STORAGE_KEY]: [] });
  return { ok: true };
}

async function captureKeyword(selectionText, pageUrl) {
  const words = String(selectionText || "")
    .split(/[\s,，。、;；:：]+/)
    .map(word => normalizeTag(word))
    .filter(word => word.length >= 2 && word.length <= 24);
  if (!words.length) {
    flashBadge("×", "#be3c2e");
    return { ok: false, error: "选中的文字无法拆分为关键词。" };
  }
  const assets = await loadAssets();
  const keywords = assets.keywords || [];
  const now = Date.now();
  const host = urlToHost(pageUrl);
  let added = 0;
  for (const word of words) {
    const key = word.toLocaleLowerCase();
    if (keywords.some(item => item.text.toLocaleLowerCase() === key)) continue;
    keywords.unshift({ id: `k${now}${added}`, text: word, source: host || "手动收藏", addedAt: now });
    added += 1;
  }
  assets.keywords = keywords.slice(0, 1000);
  await chrome.storage.local.set({ [ASSETS_STORAGE_KEY]: assets });
  flashBadge(`+${added}`, "#3f7a00");
  return { ok: true, added, total: assets.keywords.length };
}

async function saveAsset(payload = {}) {
  const kind = ["keyword", "prompt", "palette"].includes(payload.kind) ? payload.kind : "";
  if (!kind) return { ok: false, error: "无效的资产类型。" };
  const value = String(payload.value || "").trim();
  if (!value) return { ok: false, error: "资产内容为空。" };
  const assets = await loadAssets();
  const list = assets[kind + "s"] || [];
  const now = Date.now();
  const key = kind === "palette" ? value : value.toLocaleLowerCase();
  let existing = false;
  if (list.some(item => (kind === "palette" ? item.hexes : item.text.toLocaleLowerCase()) === key)) {
    existing = true;
  } else {
    const record = kind === "palette"
      ? {
          id: `p${now}${list.length}`, hexes: value, note: String(payload.note || ""),
          keywords: Array.isArray(payload.keywords) ? payload.keywords.slice(0, 20) : [],
          source: String(payload.source || ""), addedAt: now
        }
      : { id: `t${now}${list.length}`, text: value, note: String(payload.note || ""), source: String(payload.source || ""), addedAt: now };
    list.unshift(record);
    assets[kind + "s"] = list.slice(0, 1000);
    await chrome.storage.local.set({ [ASSETS_STORAGE_KEY]: assets });
  }
  return { ok: true, total: list.length, existing };
}

async function getAssets(payload = {}) {
  const assets = await loadAssets();
  const kind = ["keywords", "prompts", "palettes"].includes(payload.kind) ? payload.kind : null;
  return { ok: true, assets: kind ? assets[kind] || [] : assets };
}

async function deleteAsset(payload = {}) {
  const kind = ["keywords", "prompts", "palettes"].includes(payload.kind) ? payload.kind : "";
  if (!kind) return { ok: false, error: "无效的资产类型。" };
  const assets = await loadAssets();
  const list = assets[kind] || [];
  assets[kind] = list.filter(item => item.id !== payload.id);
  await chrome.storage.local.set({ [ASSETS_STORAGE_KEY]: assets });
  return { ok: true, total: assets[kind].length };
}

async function exportAssets(payload = {}) {
  const assets = await loadAssets();
  const dataUrl = "data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(assets, null, 2));
  return { ok: true, dataUrl, name: `eagle-ai-assets-${new Date().toISOString().slice(0, 10)}.json` };
}

// ---- 提示词变体 / 色卡 ----

async function generateVariations({ reversePrompt, description = "", count = 3 }) {
  const startedAt = Date.now();
  try {
    const settings = await chrome.storage.local.get({
      aiEndpoint: "https://api.openai.com/v1/chat/completions",
      aiModel: "gpt-4.1-mini",
      apiKey: "",
      tagLanguage: "zh"
    });
    if (!settings.apiKey) return { ok: false, error: "请先在设置中填写 AI API Key。" };
    const endpoint = normalizeChatEndpoint(settings.aiEndpoint);
    const endpointUrl = new URL(endpoint);
    const keyProblem = validateXiaomiCredential(endpointUrl, settings.apiKey);
    if (keyProblem) return { ok: false, error: keyProblem };
    const isXiaomi = endpointUrl.hostname.endsWith("xiaomimimo.com");
    const language = settings.tagLanguage === "en" ? "English" : "简体中文";
    const n = Math.max(2, Math.min(5, Number(count) || 3));
    const body = {
      model: settings.aiModel,
      messages: [{
        role: "user",
        content: `你是一位专业的生图提示词工程师。基于下面这张图片的反推提示词，生成 ${n} 个变体提示词，用于 Midjourney / Stable Diffusion / 即梦 等生图工具。

原图描述：
${description}

反推提示词：
${reversePrompt}

要求：
- 变体方向：①同风格不同主体 ②同构图不同场景 ③同光影不同故事 ④系列化/延续世界观，自由组合。
- 每个变体保持原图核心气质，但主题要有明显可感知的变化。
- 用 ${language} 输出，每个变体写一行纯文本，不要 Markdown、不要换行。
- 每个变体配一个简短标题（同样用 ${language}）。

只返回合法 JSON，不要 Markdown。格式：{"variations":[{"title":"变体标题","prompt":"一行生图提示词"}]}`
      }],
      response_format: { type: "json_object" },
      temperature: 0.8
    };
    if (isXiaomi) Object.assign(body, {
      max_completion_tokens: 1024, temperature: 1.0, top_p: 0.95, stream: false,
      frequency_penalty: 0, presence_penalty: 0, thinking: { type: "disabled" }
    });
    await incrementUsageStats({ apiCalls: 1 });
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
    if (!response.ok) throw new Error(humanizeAiHttpError(response.status, endpointUrl, data, responseText));
    await incrementUsageStats({
      inputTokens: Number(data?.usage?.prompt_tokens) || 0,
      outputTokens: Number(data?.usage?.completion_tokens) || 0
    });
    const raw = data?.choices?.[0]?.message?.content;
    const parsed = parseJsonContent(raw);
    const variations = (parsed.variations || [])
      .map(v => ({ title: String(v.title || "").trim(), prompt: String(v.prompt || "").trim() }))
      .filter(v => v.prompt);
    if (!variations.length) throw new Error("AI 没有返回变体提示词。");
    await addHistory({ type: "variations", status: "success", label: "生成提示词变体", detail: `${variations.length} 个变体` });
    return { ok: true, variations, latency: Date.now() - startedAt };
  } catch (error) {
    addHistory({ type: "variations", status: "error", label: "生成变体失败", detail: (error.message || "").slice(0, 120) });
    return { ok: false, error: error.message || "生成变体失败。" };
  }
}

// ---- 潘通色号匹配（CIEDE2000） ----

function srgbToLab([r, g, b]) {
  const f = c => {
    const s = c / 255;
    return s > 0.04045 ? Math.pow((s + 0.055) / 1.055, 2.4) : s / 12.92;
  };
  let rr = f(r), gg = f(g), bb = f(b);
  const x = (rr * 0.4124564 + gg * 0.3575761 + bb * 0.1804375) / 0.95047;
  const y = (rr * 0.2126729 + gg * 0.7151522 + bb * 0.072175) / 1.0;
  const z = (rr * 0.0193339 + gg * 0.119192 + bb * 0.9503041) / 1.08883;
  const fx = x > 0.008856 ? Math.cbrt(x) : 7.787 * x + 16 / 116;
  const fy = y > 0.008856 ? Math.cbrt(y) : 7.787 * y + 16 / 116;
  const fz = z > 0.008856 ? Math.cbrt(z) : 7.787 * z + 16 / 116;
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function hexToRgb(hex) {
  const clean = String(hex || "").replace("#", "").trim();
  if (clean.length === 3) {
    return [0, 1, 2].map(i => parseInt(clean[i] + clean[i], 16));
  }
  return [0, 2, 4].map(i => parseInt(clean.slice(i, i + 2), 16)).map(v => (Number.isNaN(v) ? 0 : v));
}

function ciede2000(lab1, lab2) {
  const [L1, a1, b1] = lab1;
  const [L2, a2, b2] = lab2;
  const C1 = Math.sqrt(a1 * a1 + b1 * b1);
  const C2 = Math.sqrt(a2 * a2 + b2 * b2);
  const Cbar = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Math.pow(Cbar, 7) / (Math.pow(Cbar, 7) + Math.pow(25, 7))));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.sqrt(a1p * a1p + b1 * b1);
  const C2p = Math.sqrt(a2p * a2p + b2 * b2);
  const h1p = b1 === 0 && a1p === 0 ? 0 : (Math.atan2(b1, a1p) * 180) / Math.PI;
  const h2p = b2 === 0 && a2p === 0 ? 0 : (Math.atan2(b2, a2p) * 180) / Math.PI;
  let dhp = h2p - h1p;
  if (C1p * C2p === 0) dhp = 0;
  else if (dhp > 180) dhp -= 360;
  else if (dhp < -180) dhp += 360;
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * Math.PI) / 360);
  const Lbarp = (L1 + L2) / 2;
  const Cbarp = (C1p + C2p) / 2;
  const hbarp = C1p * C2p === 0 ? h1p + h2p : (h1p + h2p) / 2 + (Math.abs(h1p - h2p) > 180 ? (h1p + h2p < 360 ? 180 : -180) : 0);
  const T = 1 - 0.17 * Math.cos(((hbarp - 30) * Math.PI) / 180) + 0.24 * Math.cos((2 * hbarp * Math.PI) / 180) + 0.32 * Math.cos(((3 * hbarp + 6) * Math.PI) / 180) - 0.2 * Math.cos(((4 * hbarp - 63) * Math.PI) / 180);
  const SL = 1 + (0.015 * Math.pow(Lbarp - 50, 2)) / Math.sqrt(20 + Math.pow(Lbarp - 50, 2));
  const SC = 1 + 0.045 * Cbarp;
  const SH = 1 + 0.015 * Cbarp * T;
  const RT = -2 * Math.sqrt(Math.pow(Cbarp, 7) / (Math.pow(Cbarp, 7) + Math.pow(25, 7))) * Math.sin((60 * Math.exp(-Math.pow((hbarp - 275) / 25, 2)) * Math.PI) / 180);
  const dL = dLp / SL;
  const dC = dCp / SC;
  const dH = dHp / SH;
  return Math.sqrt(dL * dL + dC * dC + dH * dH + RT * dC * dH);
}

let pantoneCache = null;
function getPantoneCache() {
  if (pantoneCache) return pantoneCache;
  const cache = [];
  for (const [num, hex] of PANTONE_C_COLORS || []) {
    const rgb = hexToRgb(hex);
    cache.push({ num, hex, lab: srgbToLab(rgb) });
  }
  pantoneCache = cache;
  return cache;
}

function matchPantone(hex) {
  if (!hex || !/^#?[0-9A-Fa-f]{3,8}$/.test(hex.replace("#", ""))) return null;
  const target = srgbToLab(hexToRgb(hex));
  let best = null;
  let bestDelta = Infinity;
  for (const entry of getPantoneCache()) {
    const delta = ciede2000(target, entry.lab);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = entry;
    }
  }
  return best;
}

async function extractPalette({ imageUrl }) {
  const startedAt = Date.now();
  try {
    const settings = await chrome.storage.local.get({
      aiEndpoint: "https://api.openai.com/v1/chat/completions",
      aiModel: "gpt-4.1-mini",
      apiKey: ""
    });
    if (!settings.apiKey) return { ok: false, error: "请先在设置中填写 AI API Key。" };
    const endpoint = normalizeChatEndpoint(settings.aiEndpoint);
    const endpointUrl = new URL(endpoint);
    const keyProblem = validateXiaomiCredential(endpointUrl, settings.apiKey);
    if (keyProblem) return { ok: false, error: keyProblem };
    const isXiaomi = endpointUrl.hostname.endsWith("xiaomimimo.com");
    const isOfficialOpenAI = endpointUrl.hostname === "api.openai.com";
    const needsInlineImage = isXiaomi || !isOfficialOpenAI;
    const preparedImageUrl = needsInlineImage ? await prepareImageAsDataUrl(imageUrl) : imageUrl;
    const body = {
      model: settings.aiModel,
      messages: [{
        role: "user",
        content: [
          { type: "text", text: `从这张图片中提取 6 个主色。要求：颜色能代表图片的整体氛围与视觉重点，按占比从高到低排序。每个颜色给出：
- hex：十六进制色值（#RRGGBB）
- ratio：占比（0-1 之间的小数，全部加起来约等于 1）
- role：角色，只能从 [主色, 辅助色, 点缀色] 中选择
- keywords：1-2 个关键词，只能从以下词表中选择：[${PALETTE_KEYWORD_VOCAB.join(", ")}]

另外给出 overall：3-5 个整图配色关键词，也只能从以上词表选择。

只返回合法 JSON，不要 Markdown。格式：{"palette":[{"hex":"#RRGGBB","ratio":0.3,"role":"主色","keywords":["暖橙","暖色调"]}],"overall":["莫兰迪","低饱和"]}` },
          {
            type: "image_url",
            image_url: isXiaomi ? { url: preparedImageUrl } : { url: preparedImageUrl, detail: "low" }
          }
        ]
      }],
      response_format: { type: "json_object" },
      temperature: 0.2
    };
    if (isXiaomi) Object.assign(body, {
      max_completion_tokens: 1024, temperature: 1.0, top_p: 0.95, stream: false,
      frequency_penalty: 0, presence_penalty: 0, thinking: { type: "disabled" }
    });
    await incrementUsageStats({ apiCalls: 1 });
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
    if (!response.ok) throw new Error(humanizeAiHttpError(response.status, endpointUrl, data, responseText));
    await incrementUsageStats({
      inputTokens: Number(data?.usage?.prompt_tokens) || 0,
      outputTokens: Number(data?.usage?.completion_tokens) || 0
    });
    const raw = data?.choices?.[0]?.message?.content;
    const parsed = parseJsonContent(raw);
    const roleSet = new Set(["主色", "辅助色", "点缀色"]);
    const palette = (parsed.palette || [])
      .map(p => {
        const hex = String(p.hex || "").trim().toUpperCase();
        const pantone = matchPantone(hex);
        return {
          hex: hex.startsWith("#") ? hex : `#${hex}`,
          ratio: Number(p.ratio) || 0,
          role: roleSet.has(p.role) ? p.role : "主色",
          keywords: (Array.isArray(p.keywords) ? p.keywords : [])
            .map(k => String(k).trim())
            .filter(k => k && PALETTE_KEYWORD_VOCAB.includes(k))
            .slice(0, 2),
          note: String(p.note || ""),
          pantone: pantone ? `${pantone.num} C` : "",
          pantoneHex: pantone ? pantone.hex : ""
        };
      })
      .filter(p => /^#?[0-9A-Fa-f]{3,8}$/.test(p.hex.replace("#", "")));
    const overall = (Array.isArray(parsed.overall) ? parsed.overall : [])
      .map(k => String(k).trim())
      .filter(k => k && PALETTE_KEYWORD_VOCAB.includes(k))
      .slice(0, 5);
    if (!palette.length) throw new Error("AI 没有返回色卡。");
    await addHistory({
      type: "palette", status: "success",
      label: "提取色卡",
      detail: `${palette.length} 个主色${overall.length ? ` · ${overall.join("/")}` : ""}${palette[0]?.pantone ? ` · ${palette[0].pantone}…` : ""}`
    });
    return { ok: true, palette, overall, latency: Date.now() - startedAt };
  } catch (error) {
    addHistory({ type: "palette", status: "error", label: "提取色卡失败", detail: (error.message || "").slice(0, 120) });
    return { ok: false, error: error.message || "提取色卡失败。" };
  }
}

// ---- 生图（独立于视觉识别的配置） ----

async function getImageSettings() {
  return chrome.storage.local.get({
    imageEndpoint: "",
    imageKey: "",
    imageModel: "gpt-image-2-lite",
    imageSize: "1024x1024",
    imageCount: 1
  });
}

function normalizeImageEndpoint(value) {
  const endpoint = String(value || "").trim().replace(/\/+$/, "");
  if (/\/images\/generations$/i.test(endpoint)) return endpoint;
  if (/\/v1$/i.test(endpoint)) return `${endpoint}/images/generations`;
  if (/^https?:\/\/[^/]+$/i.test(endpoint)) return `${endpoint}/v1/images/generations`;
  return endpoint;
}

async function generateImage({ prompt, size = "1024x1024", count = 1, negativePrompt = "", inputImage = "" }) {
  const startedAt = Date.now();
  try {
    const settings = await getImageSettings();
    if (!settings.imageEndpoint || !settings.imageKey) {
      return { ok: false, error: "生图服务未配置。请到设置里填写独立的生图 API 地址和 Key（视觉识别与生图分开部署）。" };
    }
    const endpoint = normalizeImageEndpoint(settings.imageEndpoint);
    const endpointUrl = new URL(endpoint);
    if (endpointUrl.hostname.endsWith("xiaomimimo.com")) {
      return { ok: false, error: "该地址是小米视觉识别端点，不能用于生图。请在设置里单独配置生图 API。" };
    }
    const body = {
      model: settings.imageModel,
      prompt: String(prompt || "").slice(0, 4000),
      n: Math.max(1, Math.min(4, Number(count) || 1)),
      size: size || settings.imageSize || "1024x1024"
    };
    if (negativePrompt) body.negative_prompt = String(negativePrompt).slice(0, 2000);
    // 图生图：参考图（gpt-image 系列用 input_image）
    if (inputImage) {
      const ref = String(inputImage || "").trim();
      if (ref.startsWith("data:image/") || /^https?:\/\//i.test(ref)) {
        body.input_image = ref;
        body.input_image_detail = "high";
      }
    }
    await incrementUsageStats({ apiCalls: 1 });
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${settings.imageKey}`
      },
      body: JSON.stringify(body)
    });
    const responseText = await response.text();
    let data = {};
    try { data = JSON.parse(responseText); } catch {}
    if (!response.ok) {
      throw new Error(data?.error?.message || `生图失败（${response.status}）：${String(responseText || "").slice(0, 180)}`);
    }
    const items = (data.data || []).filter(item => item.url || item.b64_json).slice(0, 4);
    if (!items.length) throw new Error("生图服务没有返回图片。");
    const images = items.map(item => ({
      url: item.url || "",
      dataUrl: item.b64_json ? `data:image/png;base64,${item.b64_json}` : "",
      revisedPrompt: String(item.revised_prompt || "")
    }));
    await addHistory({ type: "generate", status: "success", label: "AI 生图", detail: `${images.length} 张 · ${settings.imageModel}` });
    return { ok: true, images, latency: Date.now() - startedAt, model: data.model || settings.imageModel };
  } catch (error) {
    addHistory({ type: "generate", status: "error", label: "生图失败", detail: (error.message || "").slice(0, 120) });
    return { ok: false, error: error.message || "生图失败。" };
  }
}

async function testImageConnection(candidate = {}) {
  const startedAt = Date.now();
  try {
    const saved = await getImageSettings();
    const settings = { ...saved, ...candidate };
    if (!settings.imageEndpoint || !settings.imageKey) throw new Error("请先填写生图 API 地址和 Key。");
    const endpoint = normalizeImageEndpoint(settings.imageEndpoint);
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${settings.imageKey}`
      },
      body: JSON.stringify({
        model: settings.imageModel,
        prompt: "a single orange circle on white background",
        n: 1,
        size: "256x256"
      })
    });
    const text = await response.text();
    let data = {};
    try { data = JSON.parse(text); } catch {}
    if (!response.ok) {
      throw new Error(data?.error?.message || `生图连接测试失败（${response.status}）`);
    }
    return { ok: true, latency: Date.now() - startedAt, model: data.model || settings.imageModel };
  } catch (error) {
    return { ok: false, error: error.message || "生图连接测试失败。" };
  }
}

async function saveGeneratedImageToEagle({ url = "", dataUrl = "", name, tags = [], annotation = "", folderId = "" }) {
  const finalUrl = dataUrl || url;
  if (!finalUrl) return { ok: false, error: "没有可保存的图片。" };
  const body = {
    url: finalUrl,
    name: normalizeAssetName(name) || "AI 生成图片",
    tags: Array.isArray(tags) ? tags.slice(0, 30) : [],
    annotation: String(annotation || "").slice(0, 2000),
    headers: {}
  };
  if (folderId) body.folderId = folderId;
  return eagleRequest("/api/item/addFromURL", { method: "POST", body: JSON.stringify(body) });
}

// ---- 本地资产保存（下载到本地 + 元数据 json + 索引） ----

function todayDate() {
  return new Date().toISOString().slice(0, 10);
}

function safeFilename(text, maxLen = 30) {
  return normalizeAssetName(String(text || "AI生成"))
    .slice(0, maxLen)
    .replace(/\s+/g, "-")
    .replace(/[\\/:*?"<>|]/g, "_") || "image";
}

function buildLocalFilename({ name = "", proportion = "", index = 1 }) {
  const date = todayDate().replace(/-/g, "");
  const base = safeFilename(name, 20);
  const ratio = proportion ? `_${proportion.replace(/:/g, "-")}` : "";
  return `${date}${ratio}_${base}_${index}`;
}

async function saveGeneratedLocally({ url = "", dataUrl = "", name, tags = [], annotation = "", proportion = "", prompt = "", negativePrompt = "", paletteHexes = "", model = "", index = 1 }) {
  try {
    const subDir = `${LOCAL_SAVE_ROOT}/${todayDate().slice(0, 7)}`;
    const filename = buildLocalFilename({ name, proportion, index });
    const finalUrl = dataUrl || url;
    if (!finalUrl) return { ok: false, error: "没有可下载的图片地址。" };

    // 下载图片
    const downloadId = await new Promise((resolve, reject) => {
      chrome.downloads.download({
        url: finalUrl,
        filename: `${subDir}/${filename}.png`,
        saveAs: false
      }, id => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve(id);
      });
    });

    // 生成同名的元数据 json 文件（通过 data URL 下载）
    const metadata = {
      savedAt: new Date().toISOString(),
      filename: `${filename}.png`,
      name: normalizeAssetName(name) || "AI 生成图片",
      prompt: String(prompt || "").split("\n").filter(Boolean).join(" "),
      negativePrompt: String(negativePrompt || ""),
      proportion: proportion || "1:1",
      tags: Array.isArray(tags) ? tags.slice(0, 30) : [],
      annotation: String(annotation || ""),
      paletteHexes: String(paletteHexes || ""),
      model: model || ""
    };
    const jsonBlob = new Blob([JSON.stringify(metadata, null, 2)], { type: "application/json" });
    const jsonUrl = URL.createObjectURL(jsonBlob);
    await new Promise(resolve => {
      chrome.downloads.download({
        url: jsonUrl,
        filename: `${subDir}/${filename}.json`,
        saveAs: false
      }, () => resolve());
    });
    setTimeout(() => URL.revokeObjectURL(jsonUrl), 5000);

    // 记录到本地资产索引
    const stored = await chrome.storage.local.get({ [LOCAL_ASSETS_KEY]: [] });
    const assets = stored[LOCAL_ASSETS_KEY] || [];
    assets.unshift({
      id: `la${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
      filename: `${filename}.png`,
      name: metadata.name,
      prompt: metadata.prompt,
      tags: metadata.tags,
      proportion: proportion || "1:1",
      paletteHexes: metadata.paletteHexes,
      model: metadata.model,
      savedAt: metadata.savedAt
    });
    const trimmed = assets.slice(0, 2000);
    await chrome.storage.local.set({ [LOCAL_ASSETS_KEY]: trimmed });
    return { ok: true, filename: metadata.filename, total: trimmed.length };
  } catch (error) {
    return { ok: false, error: error.message || "本地保存失败。" };
  }
}

async function getLocalAssets() {
  const stored = await chrome.storage.local.get({ [LOCAL_ASSETS_KEY]: [] });
  return stored[LOCAL_ASSETS_KEY] || [];
}

// ---- HTML 相册 ----

async function generateGallery() {
  const assets = await getLocalAssets();
  if (!assets.length) return { ok: false, error: "没有本地资产，请先生成并保存到本地。" };

  const assetsJson = JSON.stringify(assets).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  const allTags = [...new Set(assets.flatMap(a => a.tags || []).filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh-CN"));
  const allMonths = [...new Set(assets.map(a => (a.savedAt || "").slice(0, 7)))].sort().reverse();

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>EagleAI 相册</title>
<style>
:root{--ink:#171916;--muted:#6f746b;--line:#e1e5dc;--paper:#f6f7f2;--card:#fff;--acid:#c9ff3d;--danger:#be3c2e;font-family:Inter,"PingFang SC","Microsoft YaHei",system-ui,sans-serif;color:var(--ink)}
*{box-sizing:border-box;margin:0;padding:0}
body{padding:24px;max-width:1480px;margin:0 auto;background:var(--paper)}
h1{font-size:28px;letter-spacing:-.04em;margin:0 0 8px}
.eyebrow{font-size:10px;font-weight:850;letter-spacing:.18em;text-transform:uppercase;color:#7fa800}
.stats{color:var(--muted);font-size:14px;margin-bottom:20px}
.filters{display:flex;gap:10px;flex-wrap:wrap;margin:16px 0}
.filters select{min-height:34px;padding:6px 12px;border:1px solid var(--line);border-radius:999px;background:#fff;font-size:13px;font-weight:700;cursor:pointer}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px}
.card{border:1px solid var(--line);border-radius:16px;overflow:hidden;background:var(--card);display:grid;grid-template-rows:auto 1fr;transition:.14s ease}
.card:hover{border-color:var(--ink);box-shadow:0 12px 30px rgba(0,0,0,.12)}
.card img{width:100%;height:200px;object-fit:cover;display:block;background:#eef1e9}
.card-body{padding:12px;display:grid;gap:8px}
.card-name{font-size:14px;font-weight:800;line-height:1.35}
.card-meta{color:var(--muted);font-size:11px;line-height:1.4;word-break:break-word}
.tag-chips{display:flex;gap:4px;flex-wrap:wrap}
.tag{display:inline-block;padding:2px 7px;border-radius:999px;background:#eef2e8;color:#58614f;font-size:10px;font-weight:700}
.palette-bar{display:flex;gap:2px}.palette-bar span{width:18px;height:18px;border-radius:4px;border:1px solid rgba(0,0,0,.1)}
.empty{text-align:center;padding:60px 20px;color:var(--muted)}
</style>
</head>
<body>
  <div class="eyebrow">EAGLE AI 本地相册</div>
  <h1>我的生成资产</h1>
  <div class="stats" id="stats"></div>
  <div class="filters">
    <select id="filterMonth"><option value="">全部月份</option>${allMonths.map(m => `<option value="${m}">${m}</option>`).join("")}</select>
    <select id="filterTag"><option value="">全部关键词</option>${allTags.map(t => `<option value="${t}">${t}</option>`).join("")}</select>
  </div>
  <div class="grid" id="grid"></div>
  <div class="empty hidden" id="empty">该筛选条件下暂无资产。</div>
</body>
<script>
var ASSETS = ${assetsJson};
function escapeHtml(v){return String(v||"").replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
function dateLabel(d){try{var parts=d.split("T")[0].split("-");return parts[0]+"/"+parts[1]+"/"+parts[2]}catch(e){return d}}
function render(){
  var month=document.getElementById("filterMonth").value;
  var tag=document.getElementById("filterTag").value;
  var filtered=ASSETS.filter(function(a){
    if(month && (a.savedAt||"").slice(0,7)!==month) return false;
    if(tag && (a.tags||[]).indexOf(tag)===-1) return false;
    return true;
  });
  document.getElementById("stats").textContent="共 "+ASSETS.length+" 件资产（当前筛选 "+filtered.length+" 件）";
  document.getElementById("empty").classList.toggle("hidden",filtered.length>0);
  var html="";
  for(var i=0;i<filtered.length;i++){
    var a=filtered[i];
    var imgName=a.filename||"";
    var dir=(a.savedAt||"").slice(0,7);
    var src=(dir?(dir+"/"):"")+imgName;
    html+='<div class="card"><img src="'+src+'" alt="'+escapeHtml(a.name)+'" loading="lazy" onerror="this.style.display=\\"none\\""><div class="card-body"><div class="card-name">'+escapeHtml(a.name)+'</div><div class="card-meta">'+escapeHtml(a.prompt||"").slice(0,150)+'</div><div class="tag-chips">'+(a.tags||[]).map(function(t){return '<span class="tag">'+escapeHtml(t)+'</span>'}).join("")+'</div>'+(a.paletteHexes?'<div class="palette-bar">'+a.paletteHexes.split(",").filter(Boolean).map(function(h){return '<span style="background:'+h+'" title="'+h+'"></span>'}).join("")+'</div>':'')+'<div class="card-meta">'+dateLabel(a.savedAt)+" · "+escapeHtml(a.proportion||"1:1")+'</div></div></div>';
  }
  document.getElementById("grid").innerHTML=html;
}
document.getElementById("filterMonth").addEventListener("change",render);
document.getElementById("filterTag").addEventListener("change",render);
render();
</script>
</html>`;

  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const htmlUrl = URL.createObjectURL(blob);
  await new Promise(resolve => {
    chrome.downloads.download({
      url: htmlUrl,
      filename: `${LOCAL_SAVE_ROOT}/EagleAI相册.html`,
      saveAs: false
    }, () => resolve());
  });
  setTimeout(() => URL.revokeObjectURL(htmlUrl), 5000);
  return { ok: true, count: assets.length };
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

function normalizeVisualPromptSections(value) {
  const selected = Array.isArray(value) ? value : DEFAULT_VISUAL_PROMPT_SECTIONS;
  const allowed = new Set(DEFAULT_VISUAL_PROMPT_SECTIONS);
  const normalized = selected.filter(section => allowed.has(section));
  return normalized.length ? normalized : DEFAULT_VISUAL_PROMPT_SECTIONS;
}

function buildVisualAnalysisPrompt(selectedSections, language, count) {
  const sections = normalizeVisualPromptSections(selectedSections);
  const guidance = {
    styleType: "判断图片的视觉风格、设计流派、媒介类型或参考方向，例如摄影、3D 渲染、产品摄影、极简、复古、赛博朋克、商业广告等。",
    composition: "描述画面布局、主体位置、留白、对称/非对称、中心/边缘构图、层次和视觉动线。",
    lighting: "描述光源方向、强弱、软硬、阴影、高光、逆光、环境光以及光线带来的视觉重点。",
    colorRelation: "描述主色、辅助色、冷暖关系、对比度、饱和度、色彩比例和整体色调。",
    texture: "描述成像媒介和质感，例如胶片感、数字感、颗粒、锐度、景深、渲染质感、材质触感、清晰度等。",
    subjectBackground: "描述核心主体与背景之间的距离、遮挡、虚实、对比、融合、衬托或叙事关系。",
    cameraLanguage: "描述视角、镜头距离、焦段感、特写/中景/远景、俯视/仰视、景深、运动感或拍摄语言。",
    mood: "描述图片传递的氛围与情绪，例如宁静、温暖、克制、神秘、活力、高级、未来感、孤独感等。",
    transferableKeywords: "提炼可迁移到其它素材检索和创作参考中的视觉关键词，避免只描述一次性细节。"
  };
  const sectionLines = sections
    .map(key => `- ${VISUAL_PROMPT_SECTION_LABELS[key]}：${guidance[key]}`)
    .join("\n");
  const outputLines = sections
    .map(key => `${VISUAL_PROMPT_SECTION_LABELS[key]}：...`)
    .join("\\n");

  return `请严格按照用户选择的视觉分析维度和顺序进行识别：\n${sectionLines}\n\n输出要求：\n- description 字段不要写成普通段落，而要按所选编号逐行输出，格式示例：${outputLines}\n- 每个维度用 1 句精炼描述，信息要具体、可检索、可复用。\n- tags 字段从“可迁移的视觉关键词”和其它已选维度中提炼 ${count} 个关键词。\n- 如果用户没有选择某个维度，不要在 description 里输出该维度。\n- 所有描述和关键词使用 ${language}。`;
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
