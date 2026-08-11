const defaults = {
  aiEndpoint: "https://api.openai.com/v1/chat/completions",
  aiModel: "gpt-4.1-mini",
  apiKey: "",
  tagLanguage: "zh",
  tagCount: 12,
  customPrompt: "",
  imageEndpoint: "",
  imageKey: "",
  imageModel: "gpt-image-2-lite",
  imageSize: "1024x1024",
  visualPromptSections: [
    "styleType",
    "composition",
    "lighting",
    "colorRelation",
    "texture",
    "subjectBackground",
    "cameraLanguage",
    "mood",
    "transferableKeywords"
  ],
  disabledSites: [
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
  ]
};
const visualPromptSectionLabels = {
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

const form = document.querySelector("#settingsForm");
const statusEl = document.querySelector("#formStatus");
const providerPreset = document.querySelector("#providerPreset");
const emptyStats = { inputTokens: 0, outputTokens: 0, processedImages: 0, apiCalls: 0 };

renderVisualPromptOptions(defaults.visualPromptSections);

providerPreset.addEventListener("change", () => {
  const presets = {
    xiaomi_paygo: {
      endpoint: "https://api.xiaomimimo.com/v1/chat/completions",
      model: "mimo-v2.5",
      hint: "按量付费请使用 sk- 开头的 Key"
    },
    xiaomi_token_plan: {
      endpoint: "https://token-plan-cn.xiaomimimo.com/v1/chat/completions",
      model: "mimo-v2.5",
      hint: "Token Plan 请使用 tp- 开头的 Key"
    },
    openai: {
      endpoint: "https://api.openai.com/v1/chat/completions",
      model: "gpt-4.1-mini",
      hint: "密钥只保存在本机 Chrome"
    },
    relay_65535: {
      endpoint: "https://api2-cn.65535.space/v1/chat/completions",
      model: "gpt-5.4-mini",
      hint: "中转站无法抓取网页图片链接，插件会自动转为 base64 上传；推荐 gpt-5.4-mini"
    }
  };
  const preset = presets[providerPreset.value];
  if (!preset) return;
  document.querySelector("#aiEndpoint").value = preset.endpoint;
  document.querySelector("#aiModel").value = preset.model;
  document.querySelector("#keyHint").textContent = preset.hint;
});

(async () => {
  const settings = await chrome.storage.local.get({ ...defaults, usageStats: emptyStats });
  for (const [key, value] of Object.entries(settings)) {
    const input = document.querySelector(`#${key}`);
    if (input) input.value = Array.isArray(value) ? value.join("\n") : value;
  }
  providerPreset.value = presetFromEndpoint(settings.aiEndpoint);
  document.querySelector("#keyHint").textContent = keyHintFromEndpoint(settings.aiEndpoint);
  renderVisualPromptOptions(settings.visualPromptSections);
  renderStats(settings.usageStats);
})();

document.querySelector("#resetStats").addEventListener("click", async () => {
  await chrome.storage.local.set({ usageStats: emptyStats });
  renderStats(emptyStats);
  statusEl.textContent = "使用统计已清零";
  statusEl.className = "save-status success";
});

function renderStats(stats = emptyStats) {
  const values = {
    statInput: stats.inputTokens,
    statOutput: stats.outputTokens,
    statImages: stats.processedImages,
    statCalls: stats.apiCalls
  };
  for (const [id, value] of Object.entries(values)) {
    document.querySelector(`#${id}`).textContent = new Intl.NumberFormat("zh-CN").format(Number(value) || 0);
  }
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  const settings = {
    aiEndpoint: document.querySelector("#aiEndpoint").value.trim(),
    apiKey: document.querySelector("#apiKey").value.trim(),
    aiModel: document.querySelector("#aiModel").value.trim(),
    tagLanguage: document.querySelector("#tagLanguage").value,
    tagCount: Number(document.querySelector("#tagCount").value),
    customPrompt: document.querySelector("#customPrompt").value.trim(),
    visualPromptSections: getSelectedVisualPromptSections(),
    disabledSites: normalizeDisabledSites(document.querySelector("#disabledSites").value)
  };
  try {
    let endpointValue = normalizeChatEndpoint(settings.aiEndpoint);
    settings.aiEndpoint = endpointValue;
    const endpoint = new URL(endpointValue);
    const keyProblem = validateEndpointAndKey(endpoint, settings.apiKey);
    if (keyProblem) {
      statusEl.textContent = keyProblem;
      statusEl.className = "save-status error";
      return;
    }
    const originPattern = `${endpoint.protocol}//${endpoint.host}/*`;
    const builtInOrigins = ["https://api.openai.com/*"];
    if (!builtInOrigins.includes(originPattern)) {
      const granted = await chrome.permissions.request({ origins: [originPattern] });
      if (!granted) {
        statusEl.textContent = "需要允许访问该 API 地址，才能调用自定义 AI 服务。";
        statusEl.className = "save-status error";
        return;
      }
    }
  } catch {
    statusEl.textContent = "API 地址格式不正确。";
    statusEl.className = "save-status error";
    return;
  }
  await chrome.storage.local.set(settings);
  document.querySelector("#disabledSites").value = settings.disabledSites.join("\n");
  statusEl.textContent = "设置已保存";
  statusEl.className = "save-status success";
  setTimeout(() => { statusEl.textContent = ""; }, 1800);
});

// ---- 生图配置（独立） ----
const imageFormStatus = document.querySelector("#imageFormStatus");

document.querySelector("#testImageConnection").addEventListener("click", async () => {
  const button = document.querySelector("#testImageConnection");
  button.disabled = true;
  const original = button.textContent;
  button.textContent = "正在测试…";
  imageFormStatus.textContent = "正在测试生图服务…";
  imageFormStatus.className = "save-status";
  try {
    const result = await chrome.runtime.sendMessage({
      type: "IMAGE_TEST",
      payload: {
        imageEndpoint: document.querySelector("#imageEndpoint").value.trim(),
        imageKey: document.querySelector("#imageKey").value.trim(),
        imageModel: document.querySelector("#imageModel").value.trim()
      }
    });
    if (result?.ok) {
      imageFormStatus.textContent = `生图连接成功 · ${result.model} · ${result.latency}ms`;
      imageFormStatus.className = "save-status success";
    } else {
      imageFormStatus.textContent = result?.error || "生图连接失败。";
      imageFormStatus.className = "save-status error";
    }
  } catch (error) {
    imageFormStatus.textContent = error?.message || "生图连接测试失败。";
    imageFormStatus.className = "save-status error";
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
});

function saveImageSettingsToStorage() {
  const imageSettings = {
    imageEndpoint: document.querySelector("#imageEndpoint").value.trim(),
    imageKey: document.querySelector("#imageKey").value.trim(),
    imageModel: document.querySelector("#imageModel").value.trim() || "gpt-image-2-lite",
    imageSize: document.querySelector("#imageSize").value
  };
  chrome.storage.local.set(imageSettings);
  return imageSettings;
}

["imageEndpoint", "imageKey", "imageModel", "imageSize"].forEach(id => {
  const input = document.querySelector(`#${id}`);
  if (input) input.addEventListener("change", () => {
    const settings = saveImageSettingsToStorage();
    const endpoint = settings.imageEndpoint || "";
    imageFormStatus.textContent = endpoint
      ? "生图配置已保存（独立于视觉识别配置）。"
      : "生图配置已保存。填好地址和 Key 后可点「测试生图连接」。";
    imageFormStatus.className = "save-status success";
    setTimeout(() => { imageFormStatus.textContent = ""; }, 1800);
  });
});

function renderVisualPromptOptions(selected = defaults.visualPromptSections) {
  const container = document.querySelector("#visualPromptSections");
  if (!container) return;
  const selectedSet = new Set(normalizeVisualPromptSections(selected));
  container.innerHTML = defaults.visualPromptSections.map(key => `
    <label class="check-pill">
      <input type="checkbox" value="${key}" ${selectedSet.has(key) ? "checked" : ""}>
      <span>${visualPromptSectionLabels[key]}</span>
    </label>
  `).join("");
}

function getSelectedVisualPromptSections() {
  const selected = [...document.querySelectorAll("#visualPromptSections input:checked")]
    .map(input => input.value);
  return normalizeVisualPromptSections(selected);
}

function normalizeVisualPromptSections(value) {
  const allowed = new Set(defaults.visualPromptSections);
  const selected = Array.isArray(value) ? value.filter(key => allowed.has(key)) : [];
  return selected.length ? selected : defaults.visualPromptSections;
}

function normalizeChatEndpoint(value) {
  const endpoint = String(value || "").trim().replace(/\/+$/, "");
  if (/\/chat\/completions$/i.test(endpoint)) return endpoint;
  if (/\/v1$/i.test(endpoint)) return `${endpoint}/chat/completions`;
  // 只填了裸域名（如 https://api2-cn.65535.space）时自动补全标准路径
  if (/^https?:\/\/[^/]+$/i.test(endpoint)) return `${endpoint}/v1/chat/completions`;
  return endpoint;
}

function presetFromEndpoint(value) {
  try {
    const host = new URL(normalizeChatEndpoint(value)).hostname;
    if (host === "api.xiaomimimo.com") return "xiaomi_paygo";
    if (host === "token-plan-cn.xiaomimimo.com") return "xiaomi_token_plan";
    if (host === "api.openai.com") return "openai";
    if (host === "api2-cn.65535.space") return "relay_65535";
  } catch {}
  return "custom";
}

function keyHintFromEndpoint(value) {
  const preset = presetFromEndpoint(value);
  if (preset === "xiaomi_paygo") return "按量付费请使用 sk- 开头的 Key";
  if (preset === "xiaomi_token_plan") return "Token Plan 请使用 tp- 开头的 Key";
  if (preset === "relay_65535") return "中转站无法抓取网页图片链接，插件会自动转为 base64 上传";
  return "密钥只保存在本机 Chrome";
}

function validateEndpointAndKey(endpoint, apiKey) {
  const host = endpoint.hostname;
  if (host === "api.xiaomimimo.com" && apiKey.startsWith("tp-")) {
    return "这是 Token Plan 的 tp- Key，不能用于小米按量付费地址。请选择「小米 MiMo Token Plan」，或换成 sk- Key。";
  }
  if (host === "api.xiaomimimo.com" && !apiKey.startsWith("sk-")) {
    return "小米按量付费 API Key 应以 sk- 开头，请检查是否复制完整。";
  }
  if (host === "token-plan-cn.xiaomimimo.com" && apiKey.startsWith("sk-")) {
    return "这是按量付费的 sk- Key，不能用于 Token Plan 地址。请选择「小米 MiMo 按量付费」，或换成 tp- Key。";
  }
  if (host === "token-plan-cn.xiaomimimo.com" && !apiKey.startsWith("tp-")) {
    return "小米 Token Plan API Key 应以 tp- 开头，请检查是否复制完整。";
  }
  return "";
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

// ---- 资产册（关键词册 / 提示词册 / 色卡册） ----

let activeAssetKind = "keywords";
let assetCache = { keywords: [], prompts: [], palettes: [] };

document.querySelectorAll(".asset-tab").forEach(tab => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".asset-tab").forEach(t => t.classList.remove("active"));
    tab.classList.add("active");
    activeAssetKind = tab.dataset.kind;
    renderAssets();
  });
});
document.querySelector("#exportAssetsButton").addEventListener("click", async () => {
  const result = await chrome.runtime.sendMessage({ type: "EXPORT_ASSETS" });
  if (!result?.ok) return;
  const a = document.createElement("a");
  a.href = result.dataUrl;
  a.download = result.name;
  document.body.append(a);
  a.click();
  a.remove();
});

(async () => {
  await refreshAssets();
})();

async function refreshAssets() {
  const result = await chrome.runtime.sendMessage({ type: "GET_ASSETS" });
  if (result?.ok && result.assets) assetCache = result.assets;
  renderAssets();
}

async function renderAssets() {
  const list = assetCache[activeAssetKind] || [];
  document.querySelector("#countKeywords").textContent = (assetCache.keywords || []).length;
  document.querySelector("#countPrompts").textContent = (assetCache.prompts || []).length;
  document.querySelector("#countPalettes").textContent = (assetCache.palettes || []).length;
  document.querySelector("#assetEmpty").classList.toggle("hidden", list.length > 0);
  const container = document.querySelector("#assetList");
  container.innerHTML = list.map(item => {
    const isPalette = activeAssetKind === "palettes";
    const swatches = isPalette && item.hexes
      ? item.hexes.split(",").filter(Boolean).map(hex => `<span class="asset-swatch" style="background:${hex}" title="${hex}"></span>`).join("")
      : "";
    const kwChips = isPalette && item.keywords && item.keywords.length
      ? `<div class="asset-kws">${item.keywords.slice(0, 10).map(kw => `<span class="asset-kw">${escapeHtml(kw)}</span>`).join("")}</div>`
      : "";
    const text = isPalette ? (item.hexes || "") : (item.text || "");
    return `
      <div class="asset-row">
        ${isPalette ? `<div class="asset-swatches">${swatches}</div>` : `<div class="asset-text">${escapeHtml(text)}</div>`}
        ${kwChips}
        ${item.note ? `<div class="asset-meta">${escapeHtml(item.note)}</div>` : ""}
        <div class="asset-meta">${item.source ? `来源：${escapeHtml(item.source)}` : ""}${item.addedAt ? ` · ${new Date(item.addedAt).toLocaleString("zh-CN")}` : ""}</div>
        <div class="asset-actions">
          <button type="button" class="button secondary small-button" data-copy>复制</button>
          <button type="button" class="button secondary small-button" data-del>删除</button>
        </div>
      </div>`;
  }).join("");
  container.querySelectorAll("[data-copy]").forEach((btn, index) => {
    btn.addEventListener("click", () => copyAsset(list[index]));
  });
  container.querySelectorAll("[data-del]").forEach((btn, index) => {
    btn.addEventListener("click", async () => {
      await chrome.runtime.sendMessage({
        type: "DELETE_ASSET",
        payload: { kind: activeAssetKind, id: list[index].id }
      });
      await refreshAssets();
    });
  });
}

async function copyAsset(item) {
  const value = activeAssetKind === "palettes" ? (item.hexes || "") : (item.text || "");
  try {
    await navigator.clipboard.writeText(value);
  } catch {}
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

// ---- 操作历史 ----

const TYPE_LABELS = { analyze: "识别", variations: "变体", palette: "色卡", generate: "生图", save: "保存" };

(async () => {
  await refreshHistory();
})();

document.querySelector("#historyType").addEventListener("change", renderHistoryList);
document.querySelector("#historyStatus").addEventListener("change", renderHistoryList);
document.querySelector("#clearHistoryButton").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "CLEAR_HISTORY" });
  await refreshHistory();
});

let historyCache = [];

async function refreshHistory() {
  const result = await chrome.runtime.sendMessage({ type: "GET_HISTORY" });
  if (result?.ok && Array.isArray(result.history)) historyCache = result.history;
  renderHistoryList();
}

function renderHistoryList() {
  const typeFilter = document.querySelector("#historyType").value;
  const statusFilter = document.querySelector("#historyStatus").value;
  const list = historyCache.filter(item => {
    if (typeFilter && item.type !== typeFilter) return false;
    if (statusFilter && item.status !== statusFilter) return false;
    return true;
  });
  document.querySelector("#historyEmpty").classList.toggle("hidden", list.length > 0);
  const container = document.querySelector("#historyList");
  if (!list.length) { container.innerHTML = ""; return; }
  container.innerHTML = list.map(item => `
    <div class="history-row ${item.status === "error" ? "is-error" : ""}">
      <div class="history-main">
        <span class="history-type ${item.status}">${TYPE_LABELS[item.type] || item.type}</span>
        <span class="history-label">${escapeHtml(item.label)}</span>
      </div>
      ${item.detail ? `<div class="history-detail">${escapeHtml(item.detail)}</div>` : ""}
      <div class="history-meta">${new Date(item.at).toLocaleString("zh-CN")}</div>
    </div>`).join("");
}

// ---- 本地资产 ----

(async () => {
  await refreshLocalAssets();
})();

async function refreshLocalAssets() {
  const result = await chrome.runtime.sendMessage({ type: "GET_LOCAL_ASSETS" });
  const assets = result?.ok ? (result.assets || []) : [];
  document.querySelector("#localAssetCount").textContent = assets.length;
  const tags = new Set(assets.flatMap(a => a.tags || []).filter(Boolean));
  document.querySelector("#localAssetTags").textContent = tags.size;
}

document.querySelector("#openGalleryButton").addEventListener("click", async () => {
  const status = document.querySelector("#localAssetStatus");
  const result = await chrome.runtime.sendMessage({ type: "GENERATE_GALLERY" });
  if (!result?.ok) {
    status.textContent = result?.error || "生成相册失败。";
    status.className = "save-status error";
    return;
  }
  // 尝试打开下载目录中的相册
  // Chrome 无法直接打开本地文件，提示用户手动打开
  status.innerHTML = `相册已生成：<b>下载/EagleAI生成/EagleAI相册.html</b>（${result.count} 件资产）。请在文件管理器中双击打开，或右键用浏览器打开。`;
  status.className = "save-status success";
});

document.querySelector("#refreshGalleryButton").addEventListener("click", async () => {
  const status = document.querySelector("#localAssetStatus");
  status.textContent = "正在刷新相册…";
  status.className = "save-status";
  const result = await chrome.runtime.sendMessage({ type: "GENERATE_GALLERY" });
  if (result?.ok) {
    status.textContent = `相册已刷新 · ${result.count} 件资产`;
    status.className = "save-status success";
  } else {
    status.textContent = result?.error || "刷新失败。";
    status.className = "save-status error";
  }
  await refreshLocalAssets();
});

// ---- 知识库（词云 + 双向链接） ----

let kwCloudData = null;

(async () => {
  await refreshKwCloud();
})();

async function refreshKwCloud() {
  const r = await chrome.runtime.sendMessage({ type: "GET_ASSETS" });
  if (!r?.ok || !r.assets) return;
  const keywords = (r.assets.keywords || []).map(k => k.text.toLowerCase());
  const prompts = (r.assets.prompts || []);
  // build freq map from keyword collection
  const freq = new Map();
  for (const kw of keywords) freq.set(kw, (freq.get(kw) || 0) + 1);
  // boost: prompt text words that match known keywords
  for (const p of prompts) {
    const words = (p.text || "").toLowerCase().split(/[\s,，、]+/);
    for (const w of words) {
      if (keywords.includes(w)) freq.set(w, (freq.get(w) || 0) + 1);
    }
  }
  const entries = [...freq.entries()].sort((a, b) => b[1] - a[1]);
  kwCloudData = { entries, keywords, prompts };
  renderKwCloud();
}

document.querySelector("#kwTabCloud").addEventListener("click", () => {
  document.querySelector("#kwTabCloud").classList.add("active");
  document.querySelector("#kwTabLinks").classList.remove("active");
  document.querySelector("#kwCloudView").classList.remove("hidden");
  document.querySelector("#kwLinkView").classList.add("hidden");
});
document.querySelector("#kwTabLinks").addEventListener("click", () => {
  document.querySelector("#kwTabLinks").classList.add("active");
  document.querySelector("#kwTabCloud").classList.remove("active");
  document.querySelector("#kwLinkView").classList.remove("hidden");
  document.querySelector("#kwCloudView").classList.add("hidden");
});
document.querySelector("#kwLinkSearch").addEventListener("input", renderKwLinks);

function renderKwCloud() {
  if (!kwCloudData || !kwCloudData.entries.length) {
    document.querySelector("#kwCloud").innerHTML = "";
    document.querySelector("#kwCloudEmpty").classList.remove("hidden");
    return;
  }
  document.querySelector("#kwCloudEmpty").classList.add("hidden");
  const max = Math.max(...kwCloudData.entries.map(e => e[1]));
  const minSize = 11, maxSize = 36;
  document.querySelector("#kwCloud").innerHTML = kwCloudData.entries.map(([word, count]) => {
    const size = (max > 1 ? minSize + ((count - 1) / (max - 1)) * (maxSize - minSize) : minSize);
    return `<span class="kw-cloud-word" data-word="${escapeHtml(word)}" style="font-size:${size.toFixed(0)}px;opacity:${0.5 + 0.5 * count / max}" title="${count} 次">${escapeHtml(word)}</span>`;
  }).join("");
  document.querySelectorAll(".kw-cloud-word").forEach(el => {
    el.addEventListener("click", () => {
      document.querySelector("#kwLinkSearch").value = el.dataset.word;
      document.querySelector("#kwTabLinks").click();
      renderKwLinks();
    });
  });
}

function renderKwLinks() {
  if (!kwCloudData) return;
  const query = (document.querySelector("#kwLinkSearch").value || "").trim().toLowerCase();
  if (!query) {
    document.querySelector("#kwLinkResults").innerHTML = '<div class="asset-empty">输入关键词搜索，查看关联的提示词。</div>';
    return;
  }
  const { prompts, keywords } = kwCloudData;
  // find matching prompts
  const matchedPrompts = prompts.filter(p => (p.text || "").toLowerCase().includes(query));
  // find related keywords (prompts that contain query also contain these other keywords)
  const relatedKws = new Set();
  for (const p of matchedPrompts) {
    const words = (p.text || "").toLowerCase().split(/[\s,，、]+/);
    for (const w of words) {
      if (keywords.includes(w) && w !== query) relatedKws.add(w);
    }
  }
  let html = "";
  if (matchedPrompts.length) {
    html += `<div class="kw-link-section"><h3>🔗 包含「${escapeHtml(query)}」的提示词（${matchedPrompts.length}）</h3>`;
    html += matchedPrompts.map(p => `<div class="kw-link-item"><div class="kw-link-text">${escapeHtml(p.text)}</div>${p.note ? `<div class="kw-link-note">${escapeHtml(p.note)}</div>` : ""}</div>`).join("");
    html += "</div>";
  }
  if (relatedKws.size) {
    html += `<div class="kw-link-section"><h3>📎 关联关键词</h3><div class="kw-link-kws">${[...relatedKws].slice(0, 20).map(k => `<span class="kw-link-kw" data-word="${escapeHtml(k)}">${escapeHtml(k)}</span>`).join("")}</div></div>`;
  }
  if (!html) {
    html = `<div class="asset-empty">未找到与「${escapeHtml(query)}」关联的提示词或关键词。</div>`;
  }
  document.querySelector("#kwLinkResults").innerHTML = html;
  document.querySelectorAll(".kw-link-kw").forEach(el => {
    el.addEventListener("click", () => {
      document.querySelector("#kwLinkSearch").value = el.dataset.word;
      renderKwLinks();
    });
  });
}
