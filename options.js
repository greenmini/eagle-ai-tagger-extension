const defaults = {
  aiEndpoint: "https://api.openai.com/v1/chat/completions",
  aiModel: "gpt-4.1-mini",
  apiKey: "",
  tagLanguage: "zh",
  tagCount: 12,
  customPrompt: "",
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

const form = document.querySelector("#settingsForm");
const statusEl = document.querySelector("#formStatus");
const providerPreset = document.querySelector("#providerPreset");
const emptyStats = { inputTokens: 0, outputTokens: 0, processedImages: 0, apiCalls: 0 };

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
