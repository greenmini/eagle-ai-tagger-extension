(() => {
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

  if (globalThis.__eagleAiPanelInstalled) {
    globalThis.__eagleAiPanelReady = true;
    return;
  }
  globalThis.__eagleAiPanelInstalled = true;
  globalThis.__eagleAiPanelReady = true;

  let host = null;
  let quickHost = null;
  let quickShadow = null;
  let quickTarget = null;
  let quickHideTimer = null;
  let imageData = null;
  let tagList = [];
  let elements = {};
  let duplicateConfirmed = false;
  let duplicateMatch = null;
  let lastPointedImage = null;
  let autoNameValue = "";
  let itemNameTouched = false;
  let autoCloseTimer = null;
  let newTagsConfirmed = false;
  let batchItems = [];
  let batchRunning = false;
  let autoScrollState = null;
  let siteDisabled = isHostDisabled(location.hostname, DEFAULT_DISABLED_SITES);
  let disabledSites = [...DEFAULT_DISABLED_SITES];

  refreshDisabledSiteState();
  chrome.storage.onChanged.addListener(changes => {
    if (changes.disabledSites) refreshDisabledSiteState();
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "SHOW_EAGLE_AI_PANEL") {
      if (siteDisabled && !message.force) {
        sendResponse?.({ ok: false, error: "当前网站已禁用 Eagle AI 图片助手。" });
        return;
      }
      showPanel(message.payload);
      return;
    }
    if (message?.type === "GET_EAGLE_AI_TARGET_IMAGE") {
      sendResponse({
        ok: !siteDisabled,
        disabled: siteDisabled,
        payload: lastPointedImage || getBestPageImage()
      });
      return;
    }
    if (message?.type === "RESOLVE_EAGLE_AI_IMAGE") {
      sendResponse({
        ok: !siteDisabled,
        disabled: siteDisabled,
        payload: findImagePayloadBySrc(message.src) || lastPointedImage || getBestPageImage()
      });
      return;
    }
    if (message?.type === "SHOW_EAGLE_AI_BATCH") {
      if (siteDisabled) {
        sendResponse?.({ ok: false, error: "当前网站已禁用 Eagle AI 图片助手。" });
        return;
      }
      openBatchPanel();
      sendResponse?.({ ok: true });
      return;
    }
    if (message?.type === "RESOLVE_VIDEO_POSTER") {
      const target = String(message.src || "");
      let poster = "";
      for (const video of document.querySelectorAll("video")) {
        if (video.currentSrc === target || video.src === target) {
          poster = video.poster || "";
          break;
        }
      }
      sendResponse({ ok: true, poster: poster ? upgradeImageSrcForPage(poster) : "" });
      return;
    }
  });
  document.addEventListener("pointerover", event => {
    if (siteDisabled) return;
    if (isFromExtensionUi(event)) return;
    const img = event.target?.closest?.("img");
    const payload = imagePayloadFromElement(img);
    if (payload) {
      lastPointedImage = payload;
      showQuickToolbar(img, payload);
    }
  }, true);
  document.addEventListener("click", event => {
    if (siteDisabled) return;
    if (isFromExtensionUi(event)) return;
    const img = event.target?.closest?.("img");
    const payload = imagePayloadFromElement(img);
    if (!payload) return;
    lastPointedImage = payload;
    if (event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      showPanel(payload, true);
    }
  }, true);
  document.addEventListener("pointerout", event => {
    if (siteDisabled) return;
    if (isFromExtensionUi(event)) return;
    const img = event.target?.closest?.("img");
    if (img && img === quickTarget) hideQuickToolbarSoon(260);
  }, true);
  document.addEventListener("scroll", () => {
    if (!siteDisabled) updateQuickToolbarPosition();
  }, true);
  window.addEventListener("resize", () => {
    if (!siteDisabled) updateQuickToolbarPosition();
  });
  document.addEventListener("dragstart", event => {
    if (siteDisabled) return;
    if (isFromExtensionUi(event)) return;
    const img = event.target?.closest?.("img");
    const payload = imagePayloadFromElement(img);
    if (payload) lastPointedImage = payload;
  }, true);

  async function refreshDisabledSiteState() {
    const result = await safeRuntimeMessage({
      type: "GET_DISABLED_SITE_STATE",
      url: location.href
    });
    if (!result?.ok) return;
    disabledSites = normalizeDisabledSites(result.disabledSites || DEFAULT_DISABLED_SITES);
    siteDisabled = Boolean(result.disabled);
    if (siteDisabled) hideQuickToolbar();
  }

  function showPanel(payload, autoAnalyze = true) {
    imageData = payload;
    tagList = [];
    duplicateConfirmed = false;
    duplicateMatch = null;
    itemNameTouched = false;
    newTagsConfirmed = false;
    clearAutoCloseTimer();
    if (!host) createPanel();
    host.style.display = "block";
    host.classList.remove("eai-minimized");
    elements.mainView.classList.remove("hidden");
    elements.settingsView.classList.add("hidden");
    elements.preview.src = payload.src;
    elements.source.textContent = safeHost(payload.pageUrl);
    autoNameValue = buildShortName(payload);
    elements.itemName.value = autoNameValue;
    elements.description.value = "";
    elements.tags.innerHTML = "";
    updateTagCount();
    elements.analysisStatus.textContent = "正在准备 AI 建议…";
    elements.analysisStatus.className = "eai-status";
    elements.saveStatus.textContent = "";
    elements.saveButton.disabled = true;
    elements.saveButton.innerHTML = '<span>保存并同步标签</span><span aria-hidden="true">→</span>';
    loadFolders();
    checkDuplicate(false);
    if (autoAnalyze) analyze();
    else {
      elements.analysisStatus.textContent = "已跳过 AI，可直接入库";
      elements.analysisStatus.className = "eai-status";
    }
  }

  function imagePayloadFromElement(img) {
    if (!img?.currentSrc && !img?.src) return null;
    const src = img.currentSrc || img.src;
    const width = img.naturalWidth || img.width || 0;
    const height = img.naturalHeight || img.height || 0;
    if (width < 80 || height < 80) return null;
    return {
      src,
      pageUrl: location.href,
      pageTitle: document.title,
      alt: img.alt || img.getAttribute("aria-label") || "",
      width,
      height,
      capturedAt: Date.now()
    };
  }

  function getBestPageImage() {
    const candidates = [...document.images]
      .map(img => {
        const payload = imagePayloadFromElement(img);
        if (!payload) return null;
        const rect = img.getBoundingClientRect();
        const visibleWidth = Math.max(0, Math.min(rect.right, innerWidth) - Math.max(rect.left, 0));
        const visibleHeight = Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0));
        const visibleArea = visibleWidth * visibleHeight;
        const imageArea = payload.width * payload.height;
        return {
          payload,
          visibleArea,
          imageArea,
          isVisible: visibleArea > 12000 && rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth
        };
      })
      .filter(Boolean);
    if (!candidates.length) return null;
    candidates.sort((a, b) => {
      if (a.isVisible !== b.isVisible) return a.isVisible ? -1 : 1;
      return (b.visibleArea || b.imageArea) - (a.visibleArea || a.imageArea);
    });
    return candidates[0].payload;
  }

  function findImagePayloadBySrc(src) {
    const target = normalizeImageSrcForCompare(src);
    if (!target) return null;
    for (const img of document.images) {
      const payload = imagePayloadFromElement(img);
      if (!payload) continue;
      const candidates = [
        img.currentSrc,
        img.src,
        img.getAttribute("src"),
        payload.src
      ].map(normalizeImageSrcForCompare).filter(Boolean);
      if (candidates.includes(target)) return payload;
    }
    return null;
  }

  function normalizeImageSrcForCompare(src) {
    const value = String(src || "").trim();
    if (!value) return "";
    try {
      return new URL(value, location.href).href;
    } catch {
      return value;
    }
  }

  function showQuickToolbar(img, payload) {
    const rect = img.getBoundingClientRect();
    if (!isEligibleQuickImage(rect, payload)) {
      hideQuickToolbarSoon(120);
      return;
    }
    if (!quickHost) createQuickToolbar();
    quickTarget = img;
    lastPointedImage = payload;
    quickHost.style.display = "block";
    quickHost.classList.add("visible");
    updateQuickToolbarPosition();
    clearTimeout(quickHideTimer);
  }

  function isFromExtensionUi(event) {
    const path = event.composedPath?.() || [];
    return path.includes(host) || path.includes(quickHost);
  }

  function isExtensionContextInvalidated(error) {
    return /Extension context invalidated|context invalidated|receiving end does not exist/i
      .test(String(error?.message || error || ""));
  }

  function extensionInvalidatedResult() {
    return {
      ok: false,
      error: "扩展刚刚更新，当前网页里的旧脚本已失效。请刷新这个网页后再使用。"
    };
  }

  function showExtensionInvalidatedHint(error) {
    if (!isExtensionContextInvalidated(error)) return false;
    const message = extensionInvalidatedResult().error;
    if (elements.analysisStatus) {
      elements.analysisStatus.textContent = message;
      elements.analysisStatus.className = "eai-status error";
    }
    if (elements.saveStatus) {
      elements.saveStatus.textContent = message;
      elements.saveStatus.className = "save-status error";
    }
    if (elements.settingsStatus) {
      elements.settingsStatus.textContent = message;
      elements.settingsStatus.className = "save-status error";
    }
    return true;
  }

  async function safeRuntimeMessage(message) {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch (error) {
      if (showExtensionInvalidatedHint(error)) return extensionInvalidatedResult();
      throw error;
    }
  }

  async function safeStorageGet(defaults) {
    try {
      return await chrome.storage.local.get(defaults);
    } catch (error) {
      if (showExtensionInvalidatedHint(error)) return defaults || {};
      throw error;
    }
  }

  async function safeStorageSet(values) {
    try {
      return await chrome.storage.local.set(values);
    } catch (error) {
      if (showExtensionInvalidatedHint(error)) return;
      throw error;
    }
  }

  function createQuickToolbar() {
    quickHost = document.createElement("div");
    quickHost.id = "eagle-ai-quick-host";
    quickHost.style.cssText = [
      "all:initial", "position:fixed", "z-index:2147483646", "display:none",
      "top:0", "left:0", "font-family:Inter,'PingFang SC','Microsoft YaHei',system-ui,sans-serif"
    ].join(";");
    quickShadow = quickHost.attachShadow({ mode: "open" });
    quickShadow.innerHTML = `<style>${quickStyles()}</style>
      <div class="quick" role="toolbar" aria-label="Eagle 图片快捷操作">
        <button id="quickAi" class="primary" type="button" aria-label="用 AI 生成标签并入库">${icon("spark")}<span>AI 入库</span></button>
        <button id="quickDirect" type="button" aria-label="不识别，直接保存到 Eagle">${icon("download")}<span>直接保存</span></button>
        <span class="hint">Alt+Click</span>
      </div>`;
    document.documentElement.append(quickHost);
    quickHost.addEventListener("pointerenter", () => clearTimeout(quickHideTimer));
    quickHost.addEventListener("pointerleave", () => hideQuickToolbarSoon(220));
    quickShadow.querySelector("#quickAi").addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      if (lastPointedImage) showPanel(lastPointedImage, true);
      hideQuickToolbar();
    });
    quickShadow.querySelector("#quickDirect").addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      if (lastPointedImage) showPanel(lastPointedImage, false);
      hideQuickToolbar();
    });
  }

  function updateQuickToolbarPosition() {
    if (!quickHost || !quickTarget || quickHost.style.display === "none") return;
    const rect = quickTarget.getBoundingClientRect();
    if (!isEligibleQuickImage(rect, lastPointedImage)) {
      hideQuickToolbar();
      return;
    }
    const width = 232;
    const top = Math.max(8, rect.top + 10);
    const left = Math.min(window.innerWidth - width - 8, Math.max(8, rect.right - width - 10));
    quickHost.style.transform = `translate3d(${Math.round(left)}px,${Math.round(top)}px,0)`;
  }

  function isEligibleQuickImage(rect, payload) {
    if (!payload?.src || !rect) return false;
    if (rect.width < 180 || rect.height < 140) return false;
    if (rect.bottom < 0 || rect.right < 0 || rect.top > innerHeight || rect.left > innerWidth) return false;
    return true;
  }

  function hideQuickToolbarSoon(delay = 260) {
    clearTimeout(quickHideTimer);
    quickHideTimer = setTimeout(() => hideQuickToolbar(), delay);
  }

  function hideQuickToolbar() {
    clearTimeout(quickHideTimer);
    if (!quickHost) return;
    quickHost.classList.remove("visible");
    quickHost.style.display = "none";
    quickTarget = null;
  }

  function createPanel() {
    host = document.createElement("div");
    host.id = "eagle-ai-floating-host";
    host.style.cssText = [
      "all:initial", "position:fixed", "z-index:2147483647", "top:18px", "right:18px",
      "width:min(640px,calc(100vw - 24px))", "height:min(560px,calc(100vh - 24px))", "display:none"
    ].join(";");
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>${styles()}</style>
      <aside class="panel">
        <header class="header" id="dragHandle">
          <div><div class="eyebrow">EAGLE IMAGE ASSISTANT</div><h1>整理这张图</h1></div>
          <div class="window-actions">
            <button id="batchMode" title="批量整理本页图片" aria-label="批量整理本页图片">${icon("grid")}</button>
            <button id="settings" title="AI 设置" aria-label="打开 AI 设置">${icon("settings")}</button>
            <button id="minimize" title="最小化" aria-label="最小化面板">${icon("minimize")}</button>
            <button id="close" title="关闭" aria-label="关闭面板">${icon("close")}</button>
          </div>
        </header>
        <div class="body" id="mainView">
          <div class="preview-wrap"><img id="preview" alt="待保存图片预览"><span id="source"></span></div>
          <section>
            <div class="section-head"><h2><b>01</b> AI 建议</h2><div class="head-actions"><span id="tagCount" class="count-pill">0 已选</span><button id="analyze" class="small">重新识别</button></div></div>
            <div id="tagGovernance" class="reuse-note">优先复用 Eagle 现有标签，必要时才新增</div>
            <div id="analysisStatus" class="eai-status" aria-live="polite">正在准备 AI 建议…</div>
            <div id="tagReview" class="tag-review" aria-live="polite">
              <div class="review-chip review-reused"><span>复用现有</span><b id="reviewReused">0</b></div>
              <div class="review-chip review-new"><span>准备新增</span><b id="reviewNew">0</b></div>
              <div class="review-chip review-custom"><span>手动补充</span><b id="reviewCustom">0</b></div>
              <div id="reviewRisk" class="review-risk hidden"></div>
            </div>
            <div id="tags" class="tags"></div>
            <label class="field"><span>补充标签 <small>Enter 添加，支持 Eagle 标签联想</small></span><input id="customTag" list="eagleTagSuggestions" placeholder="海报、蓝色、极简"><datalist id="eagleTagSuggestions"></datalist></label>
            <label class="field"><span>描述 <small>会写入 Eagle 注释</small></span><textarea id="description" rows="3" placeholder="AI 会在这里生成 2-3 句描述"></textarea></label>
          </section>
          <section>
            <div class="section-head"><h2><b>02</b> 入库设置</h2><span id="eagleState" class="connection">检测中</span></div>
            <label class="field"><span>目标文件夹</span><select id="folder"><option value="">未分类</option></select></label>
            <label class="field"><span>素材名称 <small>会自动缩写，也可以手动改</small></span><div class="name-row"><input id="itemName" placeholder="给这张图起个容易搜索的名字"><button id="autoName" type="button" class="mini-button">自动</button></div></label>
            <div id="duplicateWarning" class="duplicate-warning hidden"></div>
            <button id="save" class="save" disabled><span>保存并同步标签</span><span aria-hidden="true">→</span></button>
            <div id="saveStatus" class="save-status" aria-live="polite"></div>
          </section>
        </div>
        <div class="body hidden" id="settingsView">
          <div class="view-title"><button id="backFromSettings" aria-label="返回主面板">${icon("back")}</button><div><div class="eyebrow">SETTINGS</div><h2>AI 与统计</h2></div></div>
          <section class="stats-section">
            <div class="section-head"><h2><b>00</b> 使用统计</h2><button id="resetStats" class="small">清零</button></div>
            <div class="stats-grid">
              <div><strong id="statInput">0</strong><span>累计输入 Token</span></div>
              <div><strong id="statOutput">0</strong><span>累计输出 Token</span></div>
              <div><strong id="statImages">0</strong><span>已处理图片</span></div>
              <div><strong id="statCalls">0</strong><span>API 调用次数</span></div>
            </div>
          </section>
          <label class="field"><span>服务预设</span><select id="settingPreset"><option value="custom">自定义 / 保留当前配置</option><option value="xiaomi_paygo">小米 MiMo 按量付费</option><option value="xiaomi_token_plan">小米 MiMo Token Plan</option><option value="openai">OpenAI</option><option value="relay_65535">中转站 65535.space</option></select></label>
          <label class="field"><span>API 地址 <small>填 /v1 也会自动补全</small></span><input id="settingEndpoint"></label>
          <label class="field"><span>API Key <small id="settingKeyHint">密钥只保存在本机 Chrome</small></span><input id="settingKey" type="password" placeholder="sk-… / tp-…"></label>
          <label class="field"><span>视觉模型</span><input id="settingModel"></label>
          <div class="settings-row">
            <label class="field"><span>标签语言</span><select id="settingLanguage"><option value="zh">简体中文</option><option value="en">English</option></select></label>
            <label class="field"><span>标签数</span><input id="settingCount" type="number" min="10" max="15"></label>
          </div>
          <label class="field"><span>禁用网站 <small>每行一个域名；匹配子域名，适合视频站</small></span><textarea id="settingDisabledSites" rows="3" placeholder="youtube.com&#10;bilibili.com"></textarea></label>
          <button id="toggleCurrentSite" class="outline compact" type="button">禁用当前网站</button>
          <button id="saveSettings" class="save"><span>保存设置</span><span aria-hidden="true">✓</span></button>
          <button id="testConnection" class="outline">测试 API 连接</button>
          <div id="settingsStatus" class="save-status"></div>
        </div>
        <div class="body hidden" id="batchView">
          <div class="view-title"><button id="backFromBatch" aria-label="返回主面板">${icon("back")}</button><div><div class="eyebrow">BATCH</div><h2>批量整理本页图片</h2></div></div>
          <div class="batch-toolbar">
            <button id="batchRescan" class="small" type="button">重新扫描</button>
            <button id="batchAutoScroll" class="small" type="button">自动滚动加载</button>
            <button id="batchSelectAll" class="small" type="button">全选</button>
            <button id="batchSelectNone" class="small" type="button">全不选</button>
            <span id="batchCount" class="count-pill">已选 0 / 0</span>
          </div>
          <div class="batch-mode-row">
            <label class="batch-mode"><input type="radio" name="batchSaveMode" value="ai" checked> AI 识别 + 保存（多任务）</label>
            <label class="batch-mode"><input type="radio" name="batchSaveMode" value="direct"> 仅保存不识别</label>
          </div>
          <div id="batchGrid" class="batch-grid"></div>
          <button id="batchStart" class="save" type="button"><span>开始批量入库</span><span aria-hidden="true">→</span></button>
          <div id="batchStatus" class="save-status" aria-live="polite"></div>
        </div>
      </aside>`;
    document.documentElement.append(host);

    const $ = selector => shadow.querySelector(selector);
    elements = {
      preview: $("#preview"), source: $("#source"), tags: $("#tags"),
      analysisStatus: $("#analysisStatus"), analyzeButton: $("#analyze"),
      customTag: $("#customTag"), folder: $("#folder"), itemName: $("#itemName"),
      description: $("#description"),
      eagleState: $("#eagleState"), saveButton: $("#save"), saveStatus: $("#saveStatus"),
      mainView: $("#mainView"), settingsView: $("#settingsView"),
      settingsStatus: $("#settingsStatus"), duplicateWarning: $("#duplicateWarning"),
      tagSuggestions: $("#eagleTagSuggestions"), tagCount: $("#tagCount"),
      tagGovernance: $("#tagGovernance"),
      reviewReused: $("#reviewReused"), reviewNew: $("#reviewNew"),
      reviewCustom: $("#reviewCustom"), reviewRisk: $("#reviewRisk"),
      disabledSites: $("#settingDisabledSites"), toggleCurrentSite: $("#toggleCurrentSite"),
      batchView: $("#batchView"), batchGrid: $("#batchGrid"), batchCount: $("#batchCount"),
      batchStatus: $("#batchStatus"), batchStart: $("#batchStart"), batchAutoScroll: $("#batchAutoScroll")
    };
    $("#close").addEventListener("click", () => closePanel());
    $("#minimize").addEventListener("click", () => host.classList.toggle("eai-minimized"));
    $("#settings").addEventListener("click", openSettings);
    $("#batchMode").addEventListener("click", openBatchPanel);
    $("#backFromBatch").addEventListener("click", () => {
      stopAutoScroll();
      elements.batchView.classList.add("hidden");
      elements.mainView.classList.remove("hidden");
    });
    $("#batchRescan").addEventListener("click", () => startBatchScan(true));
    $("#batchAutoScroll").addEventListener("click", toggleAutoScroll);
    $("#batchSelectAll").addEventListener("click", () => setAllBatchSelected(true));
    $("#batchSelectNone").addEventListener("click", () => setAllBatchSelected(false));
    $("#batchStart").addEventListener("click", startBatchSave);
    $("#backFromSettings").addEventListener("click", () => {
      elements.settingsView.classList.add("hidden");
      elements.mainView.classList.remove("hidden");
    });
    $("#settingPreset").addEventListener("change", event => {
      const presets = {
        xiaomi_paygo: ["https://api.xiaomimimo.com/v1/chat/completions", "mimo-v2.5", "按量付费请使用 sk- 开头的 Key"],
        xiaomi_token_plan: ["https://token-plan-cn.xiaomimimo.com/v1/chat/completions", "mimo-v2.5", "Token Plan 请使用 tp- 开头的 Key"],
        openai: ["https://api.openai.com/v1/chat/completions", "gpt-4.1-mini"],
        relay_65535: ["https://api2-cn.65535.space/v1/chat/completions", "gpt-5.4-mini", "中转站无法抓取网页图片链接，插件会自动转为 base64 上传"]
      };
      const preset = presets[event.target.value];
      if (!preset) return;
      $("#settingEndpoint").value = preset[0];
      $("#settingModel").value = preset[1];
      $("#settingKeyHint").textContent = preset[2] || "密钥只保存在本机 Chrome";
    });
    $("#saveSettings").addEventListener("click", saveSettings);
    $("#testConnection").addEventListener("click", testConnection);
    $("#resetStats").addEventListener("click", resetStats);
    $("#toggleCurrentSite").addEventListener("click", toggleCurrentSiteInSettings);
    $("#autoName").addEventListener("click", () => {
      const generated = suggestNameFromCurrentState();
      applyAutoName(generated, true);
      checkDuplicate(false);
    });
    elements.analyzeButton.addEventListener("click", analyze);
    elements.saveButton.addEventListener("click", saveToEagle);
    elements.itemName.addEventListener("input", () => {
      itemNameTouched = normalizeAssetName(elements.itemName.value) !== normalizeAssetName(autoNameValue);
    });
    elements.itemName.addEventListener("change", () => checkDuplicate(false));
    elements.customTag.addEventListener("keydown", event => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      elements.customTag.value.split(/[,，]/).map(v => v.trim()).filter(Boolean)
        .forEach(value => addTag(value, true));
      elements.customTag.value = "";
    });
    makeDraggable($("#dragHandle"));
  }

  async function openSettings() {
    elements.mainView.classList.add("hidden");
    elements.settingsView.classList.remove("hidden");
    const settings = await safeStorageGet({
      aiEndpoint: "https://api.openai.com/v1/chat/completions",
      aiModel: "gpt-4.1-mini", apiKey: "", tagLanguage: "zh", tagCount: 12,
      usageStats: { inputTokens: 0, outputTokens: 0, processedImages: 0, apiCalls: 0 },
      disabledSites: DEFAULT_DISABLED_SITES
    });
    const shadow = host.shadowRoot;
    shadow.querySelector("#settingEndpoint").value = settings.aiEndpoint;
    shadow.querySelector("#settingModel").value = settings.aiModel;
    shadow.querySelector("#settingKey").value = settings.apiKey;
    shadow.querySelector("#settingLanguage").value = settings.tagLanguage;
    shadow.querySelector("#settingCount").value = settings.tagCount;
    shadow.querySelector("#settingPreset").value = presetFromEndpoint(settings.aiEndpoint);
    shadow.querySelector("#settingKeyHint").textContent = keyHintFromEndpoint(settings.aiEndpoint);
    elements.disabledSites.value = normalizeDisabledSites(settings.disabledSites || DEFAULT_DISABLED_SITES).join("\n");
    updateCurrentSiteToggle();
    renderStats(settings.usageStats);
    elements.settingsStatus.textContent = "";
  }

  function renderStats(stats = {}) {
    const shadow = host.shadowRoot;
    shadow.querySelector("#statInput").textContent = formatNumber(stats.inputTokens);
    shadow.querySelector("#statOutput").textContent = formatNumber(stats.outputTokens);
    shadow.querySelector("#statImages").textContent = formatNumber(stats.processedImages);
    shadow.querySelector("#statCalls").textContent = formatNumber(stats.apiCalls);
  }

  async function resetStats() {
    const usageStats = { inputTokens: 0, outputTokens: 0, processedImages: 0, apiCalls: 0 };
    await safeStorageSet({ usageStats });
    renderStats(usageStats);
    elements.settingsStatus.textContent = "使用统计已清零";
    elements.settingsStatus.className = "save-status success";
  }

  function formatNumber(value) {
    return new Intl.NumberFormat("zh-CN").format(Number(value) || 0);
  }

  async function saveSettings() {
    const shadow = host.shadowRoot;
    let aiEndpoint = normalizeChatEndpoint(shadow.querySelector("#settingEndpoint")?.value || "");
    const apiKey = shadow.querySelector("#settingKey")?.value?.trim() || "";
    const aiModel = shadow.querySelector("#settingModel")?.value?.trim() || "";
    if (!aiEndpoint || !apiKey || !aiModel) {
      elements.settingsStatus.textContent = "请完整填写 API 地址、Key 和模型。";
      elements.settingsStatus.className = "save-status error";
      return;
    }
    let endpointUrl;
    try { endpointUrl = new URL(aiEndpoint); } catch {
      elements.settingsStatus.textContent = "API 地址格式不正确。";
      elements.settingsStatus.className = "save-status error";
      return;
    }
    const keyProblem = validateEndpointAndKey(endpointUrl, apiKey);
    if (keyProblem) {
      elements.settingsStatus.textContent = keyProblem;
      elements.settingsStatus.className = "save-status error";
      return;
    }
    await safeStorageSet({
      aiEndpoint, apiKey,
      aiModel,
      tagLanguage: shadow.querySelector("#settingLanguage")?.value || "zh",
      tagCount: Number(shadow.querySelector("#settingCount")?.value || 12),
      disabledSites: normalizeDisabledSites(elements.disabledSites?.value || "")
    });
    await refreshDisabledSiteState();
    updateCurrentSiteToggle();
    elements.settingsStatus.textContent = "设置已保存";
    elements.settingsStatus.className = "save-status success";
  }

  async function toggleCurrentSiteInSettings() {
    const host = normalizeSiteRule(location.hostname);
    if (!host || !elements.disabledSites) return;
    const sites = normalizeDisabledSites(elements.disabledSites.value || "");
    const next = isHostDisabled(host, sites)
      ? sites.filter(site => !(host === site || host.endsWith(`.${site}`)))
      : [...sites, host];
    elements.disabledSites.value = normalizeDisabledSites(next).join("\n");
    await safeStorageSet({ disabledSites: normalizeDisabledSites(next) });
    await refreshDisabledSiteState();
    updateCurrentSiteToggle();
    elements.settingsStatus.textContent = siteDisabled ? "当前网站已禁用，刷新后将保持安静。" : "当前网站已启用。";
    elements.settingsStatus.className = "save-status success";
  }

  function updateCurrentSiteToggle() {
    if (!elements.toggleCurrentSite) return;
    const host = normalizeSiteRule(location.hostname);
    const sites = normalizeDisabledSites(elements.disabledSites?.value || disabledSites);
    const disabled = isHostDisabled(host, sites);
    elements.toggleCurrentSite.textContent = disabled ? `启用当前网站（${host}）` : `禁用当前网站（${host}）`;
  }

  async function testConnection() {
    const shadow = host.shadowRoot;
    const button = shadow.querySelector("#testConnection");
    button.disabled = true;
    button.textContent = "正在测试…";
    elements.settingsStatus.textContent = "正在验证地址、密钥和模型…";
    elements.settingsStatus.className = "save-status";
    try {
      const aiEndpoint = shadow.querySelector("#settingEndpoint")?.value?.trim() || "";
      const apiKey = shadow.querySelector("#settingKey")?.value?.trim() || "";
      const aiModel = shadow.querySelector("#settingModel")?.value?.trim() || "";
      if (!aiEndpoint || !apiKey || !aiModel) {
        elements.settingsStatus.textContent = "请先完整填写 API 地址、Key 和模型。";
        elements.settingsStatus.className = "save-status error";
        return;
      }
      const result = await safeRuntimeMessage({
        type: "AI_TEST",
        payload: { aiEndpoint, apiKey, aiModel }
      });
      if (result?.ok) {
        elements.settingsStatus.textContent = `连接成功 · ${result.model} · ${result.latency}ms`;
        elements.settingsStatus.className = "save-status success";
      } else {
        elements.settingsStatus.textContent = result?.error || "连接失败。";
        elements.settingsStatus.className = "save-status error";
      }
    } catch (error) {
      elements.settingsStatus.textContent = error?.message || "连接测试失败。";
      elements.settingsStatus.className = "save-status error";
    } finally {
      button.disabled = false;
      button.textContent = "测试 API 连接";
    }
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

  function validateEndpointAndKey(endpointUrl, apiKey) {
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

  async function analyze() {
    if (!imageData) return;
    elements.analyzeButton.disabled = true;
    elements.analysisStatus.textContent = "AI 正在读图并生成标签…";
    elements.analysisStatus.className = "eai-status loading";
    elements.tags.innerHTML = "";
    tagList = [];
    updateTagCount();
    const result = await safeRuntimeMessage({
      type: "AI_ANALYZE",
      payload: { imageUrl: imageData.src, pageTitle: imageData.pageTitle }
    });
    elements.analyzeButton.disabled = false;
    if (!result?.ok) {
      elements.analysisStatus.textContent = result?.error || "识别失败。";
      elements.analysisStatus.className = "eai-status error";
      return;
    }
    const metaByTag = new Map((result.tagMeta || []).map(item => [item.tag, item.source]));
    result.tags.forEach(tag => addTag(tag, true, metaByTag.get(tag) || "new"));
    renderTagGovernance(result.tagStats);
    elements.description.value = result.description || "";
    applyAutoName(result.name || suggestNameFromCurrentState(), false);
    checkDuplicate(false);
    elements.analysisStatus.textContent = result.timings?.totalMs
      ? `点选要同步到 Eagle 的标签 · 用时 ${formatMs(result.timings.totalMs)}`
      : "点选要同步到 Eagle 的标签";
    elements.analysisStatus.className = "eai-status";
  }

  function addTag(text, selected, source = "custom") {
    if (tagList.some(item => item.text === text)) return;
    const item = { text, selected, source };
    tagList.push(item);
    const button = document.createElement("button");
    button.className = `tag tag-${source} ${selected ? "selected" : ""}`;
    button.textContent = text;
    button.type = "button";
    button.setAttribute("aria-pressed", selected ? "true" : "false");
    button.setAttribute("aria-label", `${tagSourceLabel(source)}标签：${text}`);
    button.title = tagSourceLabel(source);
    button.addEventListener("click", () => {
      item.selected = !item.selected;
      button.classList.toggle("selected", item.selected);
      button.setAttribute("aria-pressed", item.selected ? "true" : "false");
      newTagsConfirmed = false;
      updateTagCount();
    });
    elements.tags.append(button);
    updateTagCount();
  }

  function renderTagGovernance(stats = {}) {
    if (!elements.tagGovernance) return;
    const selectedTags = tagList.filter(item => item.selected);
    const reused = Number(stats.reused) || tagList.filter(item => item.source === "reused").length;
    const created = Number(stats.new) || tagList.filter(item => item.source !== "reused").length;
    const selectedReused = selectedTags.filter(item => item.source === "reused").length;
    const selectedNew = selectedTags.filter(item => item.source === "new").length;
    const selectedCustom = selectedTags.filter(item => item.source === "custom").length;
    elements.tagGovernance.innerHTML =
      `复用 <b>${reused}</b> 个现有标签 · 新增 <b>${created}</b> 个标签`;
    elements.tagGovernance.classList.toggle("has-new-tags", created > 3);
    if (elements.reviewReused) elements.reviewReused.textContent = selectedReused;
    if (elements.reviewNew) elements.reviewNew.textContent = selectedNew;
    if (elements.reviewCustom) elements.reviewCustom.textContent = selectedCustom;
    if (elements.reviewRisk) {
      const selectedNewTags = selectedTags.filter(item => item.source !== "reused").map(item => item.text);
      const hasRisk = selectedNewTags.length > 3;
      elements.reviewRisk.classList.toggle("hidden", !hasRisk);
      elements.reviewRisk.textContent = hasRisk
        ? `新增偏多：${selectedNewTags.slice(0, 5).join("、")}${selectedNewTags.length > 5 ? "…" : ""}。保存前需要二次确认。`
        : "";
    }
  }

  function tagSourceLabel(source) {
    if (source === "reused") return "复用现有";
    if (source === "new") return "准备新增";
    if (source === "custom") return "手动补充";
    return "候选";
  }

  function updateTagCount() {
    if (!elements.tagCount) return;
    const selected = tagList.filter(item => item.selected).length;
    elements.tagCount.textContent = `${selected} 已选`;
    renderTagGovernance();
  }

  async function loadFolders() {
    elements.folder.innerHTML = '<option value="">未分类</option>';
    elements.eagleState.textContent = "检测中";
    elements.eagleState.className = "connection";
    const result = await safeRuntimeMessage({ type: "EAGLE_REQUEST", path: "/api/folder/list" });
    if (!result?.ok) {
      elements.eagleState.textContent = "未连接";
      elements.eagleState.className = "connection offline";
      elements.saveStatus.textContent = result?.error || "";
      return;
    }
    elements.eagleState.textContent = "已连接";
    elements.eagleState.className = "connection online";
    appendFolders(result.data || [], 0);
    elements.saveButton.disabled = false;
    loadEagleTags();
  }

  async function loadEagleTags() {
    const [library, items] = await Promise.all([
      safeRuntimeMessage({ type: "EAGLE_REQUEST", path: "/api/library/info" }),
      safeRuntimeMessage({ type: "EAGLE_REQUEST", path: "/api/item/list?limit=500&orderBy=-CREATEDATE" })
    ]);
    const tags = new Set();
    if (library?.ok) {
      for (const group of library.data?.tagsGroups || []) {
        for (const tag of group.tags || []) tags.add(tag);
      }
      collectFolderTags(library.data?.folders || [], tags);
    }
    if (items?.ok) {
      for (const item of items.data || []) {
        for (const tag of item.tags || []) tags.add(tag);
      }
    }
    elements.tagSuggestions.innerHTML = "";
    [...tags].sort((a, b) => a.localeCompare(b, "zh-CN")).forEach(tag => {
      const option = document.createElement("option");
      option.value = tag;
      elements.tagSuggestions.append(option);
    });
  }

  function collectFolderTags(folders, tags) {
    for (const folder of folders) {
      for (const tag of folder.tags || []) tags.add(tag);
      collectFolderTags(folder.children || [], tags);
    }
  }

  function appendFolders(folders, depth) {
    for (const folder of folders) {
      const option = document.createElement("option");
      option.value = folder.id;
      option.textContent = `${"　".repeat(depth)}${depth ? "↳ " : ""}${folder.name}`;
      elements.folder.append(option);
      appendFolders(folder.children || [], depth + 1);
    }
  }

  async function saveToEagle() {
    if (duplicateMatch && !duplicateConfirmed) {
      duplicateConfirmed = true;
      elements.duplicateWarning.textContent = `${duplicateMatch}。如确定仍要添加，请再次点击保存。`;
      elements.duplicateWarning.classList.remove("hidden");
      elements.saveButton.innerHTML = "<span>仍然保存</span><span>→</span>";
      elements.saveButton.disabled = false;
      return;
    }
    const selectedNewTags = tagList.filter(item =>
      item.selected && item.source !== "reused"
    ).map(item => item.text);
    if (selectedNewTags.length > 3 && !newTagsConfirmed) {
      newTagsConfirmed = true;
      elements.duplicateWarning.textContent =
        `本次将新增 ${selectedNewTags.length} 个标签：${selectedNewTags.slice(0, 6).join("、")}。如确认扩展标签库，请再次点击保存。`;
      elements.duplicateWarning.classList.remove("hidden");
      elements.saveButton.innerHTML = "<span>确认新增并保存</span><span>→</span>";
      elements.saveButton.disabled = false;
      return;
    }
    elements.saveButton.disabled = true;
    elements.saveStatus.textContent = "正在保存到 Eagle…";
    elements.saveStatus.className = "save-status";
    const payload = {
      url: imageData.src,
      name: normalizeAssetName(elements.itemName.value) || buildShortName(imageData),
      website: imageData.pageUrl,
      tags: tagList.filter(item => item.selected).map(item => item.text),
      annotation: elements.description.value.trim(),
      headers: imageData.pageUrl ? { referer: imageData.pageUrl } : {}
    };
    if (elements.folder.value) payload.folderId = elements.folder.value;
    const result = await safeRuntimeMessage({
      type: "EAGLE_REQUEST",
      path: "/api/item/addFromURL",
      options: { method: "POST", body: JSON.stringify(payload) }
    });
    if (result?.ok) {
      await rememberSavedImage(imageData.src, payload.name, imageData.pageUrl);
      elements.saveStatus.textContent = `已保存 · 同步 ${payload.tags.length} 个标签`;
      elements.saveStatus.className = "save-status success";
      elements.saveButton.innerHTML = "<span>已保存</span><span>✓</span>";
      autoCloseTimer = setTimeout(() => closePanel(), 900);
    } else {
      elements.saveStatus.textContent = result?.error || "保存失败。";
      elements.saveStatus.className = "save-status error";
      elements.saveButton.disabled = false;
    }
  }

  async function openBatchPanel() {
    if (!host) createPanel();
    host.style.display = "block";
    host.classList.remove("eai-minimized");
    elements.mainView.classList.add("hidden");
    elements.settingsView.classList.add("hidden");
    elements.batchView.classList.remove("hidden");
    loadFolders();
    startBatchScan();
  }

  function startBatchScan(manual = false) {
    const added = addBatchItems(collectPageMedia());
    if (manual || added === 0) {
      setBatchStatus(added > 0 ? `新发现 ${added} 张图片/视频` : "没有发现新的图片或视频，可以试试「自动滚动加载」");
    }
  }

  function collectPageMedia() {
    return [...collectPageImages(), ...collectPageVideos()];
  }

  function collectPageImages() {
    const found = [];
    for (const img of document.images) {
      const payload = imagePayloadFromElement(img);
      if (!payload) continue;
      if (payload.width < 120 || payload.height < 120) continue;
      payload.src = upgradeImageSrcForPage(payload.src);
      found.push(payload);
    }
    return found;
  }

  function collectPageVideos() {
    const found = [];
    for (const video of document.querySelectorAll("video")) {
      const src = video.currentSrc || video.src || "";
      const poster = video.poster ? upgradeImageSrcForPage(video.poster) : "";
      if (!src && !poster) continue;
      if (src && !/^(https?|blob):/i.test(src)) continue;
      found.push({
        kind: "video",
        src,
        thumb: poster,
        alt: video.getAttribute("aria-label") || "",
        pageUrl: location.href,
        pageTitle: document.title
      });
    }
    return found;
  }

  function addBatchItems(payloads) {
    let added = 0;
    for (const payload of payloads) {
      const key = payload.kind === "video"
        ? `video:${payload.thumb || payload.src}`
        : batchDedupeKey(payload.src);
      if (!key || batchItems.some(item => item.key === key)) continue;
      const item = {
        key,
        kind: payload.kind || "image",
        src: payload.src,
        thumb: payload.thumb || "",
        alt: payload.alt || "",
        pageUrl: payload.pageUrl || location.href,
        pageTitle: payload.pageTitle || document.title,
        selected: true,
        state: "pending",
        el: null
      };
      batchItems.push(item);
      renderBatchCard(item);
      added += 1;
    }
    updateBatchCount();
    return added;
  }

  function renderBatchCard(item) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "batch-card selected";
    card.setAttribute("aria-pressed", "true");
    const thumbUrl = item.kind === "video" ? item.thumb : item.src;
    if (thumbUrl) {
      const img = document.createElement("img");
      img.src = thumbUrl;
      img.alt = item.alt || (item.kind === "video" ? "网页视频" : "网页图片");
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      card.append(img);
    } else {
      const ph = document.createElement("span");
      ph.className = "batch-video-ph";
      ph.textContent = "▶ 视频";
      card.append(ph);
    }
    if (item.kind === "video") {
      const badge = document.createElement("span");
      badge.className = "batch-video-badge";
      badge.textContent = "▶";
      card.append(badge);
    }
    const check = document.createElement("span");
    check.className = "batch-check";
    check.textContent = "✓";
    const state = document.createElement("span");
    state.className = "batch-state";
    state.textContent = "等待";
    card.append(check, state);
    card.addEventListener("click", () => {
      if (batchRunning) return;
      item.selected = !item.selected;
      card.classList.toggle("selected", item.selected);
      card.setAttribute("aria-pressed", item.selected ? "true" : "false");
      updateBatchCount();
    });
    item.el = card;
    item.stateEl = state;
    elements.batchGrid.append(card);
  }

  function setAllBatchSelected(on) {
    for (const item of batchItems) {
      item.selected = on;
      item.el?.classList.toggle("selected", on);
      item.el?.setAttribute("aria-pressed", on ? "true" : "false");
    }
    updateBatchCount();
  }

  function updateBatchCount() {
    const selected = batchItems.filter(item => item.selected).length;
    elements.batchCount.textContent = `已选 ${selected} / ${batchItems.length}`;
  }

  function setBatchStatus(text, className = "") {
    elements.batchStatus.textContent = text;
    elements.batchStatus.className = `save-status ${className}`.trim();
  }

  function setBatchItemState(item, state, text) {
    item.state = state;
    if (!item.el) return;
    item.el.classList.toggle("is-busy", state === "analyzing" || state === "saving");
    item.el.classList.toggle("is-done", state === "done");
    item.el.classList.toggle("is-error", state === "error");
    if (item.stateEl) item.stateEl.textContent = text;
  }

  async function startBatchSave() {
    if (batchRunning) return;
    const queue = batchItems.filter(item => item.selected && item.state !== "done");
    if (!queue.length) {
      setBatchStatus("没有待处理的图片，请先勾选。", "error");
      return;
    }
    const useAi = host.shadowRoot.querySelector('input[name="batchSaveMode"]:checked')?.value !== "direct";
    batchRunning = true;
    stopAutoScroll();
    elements.batchStart.disabled = true;
    let done = 0;
    let failed = 0;
    const total = queue.length;
    setBatchStatus(`开始处理 ${total} 张图片${useAi ? "（AI 识别 + 保存）" : "（仅保存）"}…`);
    const workers = Array.from({ length: Math.min(2, queue.length) }, async () => {
      while (queue.length) {
        const item = queue.shift();
        await processBatchItem(item, useAi);
        if (item.state === "done") done += 1;
        else failed += 1;
        setBatchStatus(`进行中：完成 ${done} · 失败 ${failed} · 剩余 ${queue.length}`);
      }
    });
    await Promise.all(workers);
    batchRunning = false;
    elements.batchStart.disabled = false;
    setBatchStatus(`批量入库结束：成功 ${done} 张，失败 ${failed} 张${failed ? "。失败卡片上会显示原因，可再次点击开始重试" : "。"}`, failed ? "error" : "success");
  }

  async function processBatchItem(item, useAi) {
    if (item.kind === "video") {
      await processBatchVideo(item);
      return;
    }
    let tags = [];
    let description = "";
    let name = buildShortName({ alt: item.alt, pageTitle: item.pageTitle, src: item.src });
    if (useAi) {
      setBatchItemState(item, "analyzing", "识别中");
      const result = await safeRuntimeMessage({
        type: "AI_ANALYZE",
        payload: { imageUrl: item.src, pageTitle: item.pageTitle }
      });
      if (!result?.ok) {
        setBatchItemState(item, "error", (result?.error || "识别失败").slice(0, 24));
        return;
      }
      tags = (result.tags || []).slice(0, 15);
      description = result.description || "";
      name = normalizeAssetName(result.name) || name;
    }
    setBatchItemState(item, "saving", "保存中");
    const payload = {
      url: item.src,
      name,
      website: item.pageUrl,
      tags,
      annotation: description,
      headers: item.pageUrl ? { referer: item.pageUrl } : {}
    };
    if (elements.folder?.value) payload.folderId = elements.folder.value;
    const result = await safeRuntimeMessage({
      type: "EAGLE_REQUEST",
      path: "/api/item/addFromURL",
      options: { method: "POST", body: JSON.stringify(payload) }
    });
    if (result?.ok) {
      await rememberSavedImage(item.src, name, item.pageUrl);
      setBatchItemState(item, "done", `完成${tags.length ? ` · ${tags.length} 标签` : ""}`);
    } else {
      setBatchItemState(item, "error", (result?.error || "保存失败").slice(0, 24));
    }
  }

  async function processBatchVideo(item) {
    // 视频一律跳过 AI 识别；流媒体（blob）给不了可下载地址时改为保存封面
    let targetUrl = /^https?:\/\//i.test(item.src) ? item.src : "";
    let savedAsPoster = false;
    if (!targetUrl && item.thumb) {
      targetUrl = item.thumb;
      savedAsPoster = true;
    }
    if (!targetUrl) {
      setBatchItemState(item, "error", "流媒体无封面");
      return;
    }
    setBatchItemState(item, "saving", "保存中");
    const name = `${buildShortName({ alt: item.alt, pageTitle: item.pageTitle, src: targetUrl })}${savedAsPoster ? " 封面" : ""}`;
    const payload = {
      url: targetUrl,
      name,
      website: item.pageUrl,
      tags: [],
      annotation: "",
      headers: item.pageUrl ? { referer: item.pageUrl } : {}
    };
    if (elements.folder?.value) payload.folderId = elements.folder.value;
    const result = await safeRuntimeMessage({
      type: "EAGLE_REQUEST",
      path: "/api/item/addFromURL",
      options: { method: "POST", body: JSON.stringify(payload) }
    });
    if (result?.ok) {
      await rememberSavedImage(targetUrl, name, item.pageUrl);
      setBatchItemState(item, "done", savedAsPoster ? "已存封面" : "已存视频");
    } else {
      setBatchItemState(item, "error", (result?.error || "保存失败").slice(0, 24));
    }
  }

  function toggleAutoScroll() {
    if (autoScrollState) {
      stopAutoScroll("已停止自动滚动。");
      return;
    }
    autoScrollState = { rounds: 0, idle: 0, timer: null, busy: false };
    elements.batchAutoScroll.classList.add("active");
    elements.batchAutoScroll.textContent = "停止滚动";
    setBatchStatus("自动滚动加载中…新图片会自动加入列表，可随时停止");
    autoScrollState.timer = setInterval(async () => {
      if (!autoScrollState || autoScrollState.busy) return;
      autoScrollState.busy = true;
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
      await new Promise(resolve => setTimeout(resolve, 1200));
      if (!autoScrollState) return;
      const added = addBatchItems(collectPageMedia());
      autoScrollState.rounds += 1;
      autoScrollState.idle = added > 0 ? 0 : autoScrollState.idle + 1;
      setBatchStatus(`自动滚动中：已收集 ${batchItems.length} 张（本轮 +${added}）`);
      if (autoScrollState.idle >= 5 || autoScrollState.rounds >= 80) {
        stopAutoScroll(`自动滚动结束，共收集 ${batchItems.length} 张图片。`);
      }
      autoScrollState.busy = false;
    }, 1800);
  }

  function stopAutoScroll(message) {
    if (autoScrollState?.timer) clearInterval(autoScrollState.timer);
    autoScrollState = null;
    if (elements.batchAutoScroll) {
      elements.batchAutoScroll.classList.remove("active");
      elements.batchAutoScroll.textContent = "自动滚动加载";
    }
    if (message) setBatchStatus(message);
  }

  function isXPlatform() {
    return /(^|\.)(x|twitter)\.com$/i.test(location.hostname);
  }

  function upgradeImageSrcForPage(src) {
    if (!isXPlatform()) return src;
    try {
      const url = new URL(src);
      if (url.hostname === "pbs.twimg.com" && url.searchParams.has("name")) {
        url.searchParams.set("name", "large");
        return url.href;
      }
    } catch {}
    return src;
  }

  function batchDedupeKey(src) {
    try {
      const url = new URL(src);
      if (url.hostname === "pbs.twimg.com") return url.origin + url.pathname;
      url.hash = "";
      return url.href;
    } catch { return String(src || ""); }
  }

  function closePanel() {
    clearAutoCloseTimer();
    stopAutoScroll();
    if (host) host.style.display = "none";
  }

  function clearAutoCloseTimer() {
    if (!autoCloseTimer) return;
    clearTimeout(autoCloseTimer);
    autoCloseTimer = null;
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

  function isHostDisabled(host, sites) {
    const cleanHost = normalizeSiteRule(host);
    if (!cleanHost) return false;
    return normalizeDisabledSites(sites).some(rule => cleanHost === rule || cleanHost.endsWith(`.${rule}`));
  }

  function formatMs(ms) {
    const value = Number(ms) || 0;
    return value >= 1000 ? `${(value / 1000).toFixed(1)}s` : `${Math.round(value)}ms`;
  }

  async function checkDuplicate(showCleanState = true) {
    if (!imageData?.src) return;
    duplicateMatch = null;
    duplicateConfirmed = false;
    elements.duplicateWarning.classList.add("hidden");
    const fingerprint = hashString(normalizeImageUrl(imageData.src));
    const stored = await safeStorageGet({ savedFingerprints: {} });
    if (stored.savedFingerprints?.[fingerprint]) {
      duplicateMatch = "这张图片之前已通过本插件保存";
    } else {
      const name = normalizeAssetName(elements.itemName?.value) || buildShortName(imageData);
      const path = `/api/item/list?limit=50&keyword=${encodeURIComponent(name)}`;
      const result = await safeRuntimeMessage({ type: "EAGLE_REQUEST", path });
      const sameSource = result?.ok && (result.data || []).some(item =>
        item.name === name && normalizePageUrl(item.url) === normalizePageUrl(imageData.pageUrl)
      );
      if (sameSource) duplicateMatch = "Eagle 中存在同名且来源页相同的素材";
    }
    if (duplicateMatch) {
      elements.duplicateWarning.textContent = `⚠ ${duplicateMatch}`;
      elements.duplicateWarning.classList.remove("hidden");
    } else if (showCleanState) {
      elements.duplicateWarning.classList.add("hidden");
    }
  }

  async function rememberSavedImage(src, name, pageUrl) {
    const stored = await safeStorageGet({ savedFingerprints: {} });
    const entries = Object.entries(stored.savedFingerprints || {});
    const next = Object.fromEntries(entries.slice(-1999));
    next[hashString(normalizeImageUrl(src))] = { name, pageUrl, savedAt: Date.now() };
    await safeStorageSet({ savedFingerprints: next });
  }

  function normalizeImageUrl(value) {
    try {
      const url = new URL(value);
      ["utm_source", "utm_medium", "utm_campaign"].forEach(key => url.searchParams.delete(key));
      url.hash = "";
      return url.href;
    } catch { return String(value || ""); }
  }

  function normalizePageUrl(value) {
    try {
      const url = new URL(value);
      url.hash = "";
      return url.href.replace(/\/$/, "");
    } catch { return String(value || ""); }
  }

  function hashString(value) {
    let hash = 2166136261;
    for (let i = 0; i < value.length; i += 1) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  function makeDraggable(handle) {
    let startX = 0, startY = 0, startLeft = 0, startTop = 0;
    handle.addEventListener("pointerdown", event => {
      if (event.target.closest("button")) return;
      const rect = host.getBoundingClientRect();
      startX = event.clientX; startY = event.clientY;
      startLeft = rect.left; startTop = rect.top;
      host.style.right = "auto";
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener("pointermove", event => {
      if (!handle.hasPointerCapture(event.pointerId)) return;
      const left = Math.max(0, Math.min(innerWidth - host.offsetWidth, startLeft + event.clientX - startX));
      const top = Math.max(0, Math.min(innerHeight - 54, startTop + event.clientY - startY));
      host.style.left = `${left}px`;
      host.style.top = `${top}px`;
    });
  }

  function safeHost(url) {
    try { return new URL(url).hostname; } catch { return "网页图片"; }
  }
  function nameFromUrl(url) {
    try {
      const part = new URL(url).pathname.split("/").filter(Boolean).pop() || "网页图片";
      return decodeURIComponent(part).replace(/\.[a-z0-9]{2,5}$/i, "") || "网页图片";
    } catch { return "网页图片"; }
  }

  function buildShortName(payload = {}) {
    const source = payload.alt || payload.pageTitle || nameFromUrl(payload.src);
    return shortenName(source, selectedTags());
  }

  function suggestNameFromCurrentState() {
    if (tagList.length) return shortenName(selectedTags().slice(0, 4).join(" "), selectedTags());
    return buildShortName(imageData || {});
  }

  function applyAutoName(name, force) {
    const clean = normalizeAssetName(name) || buildShortName(imageData || {});
    if (!force && itemNameTouched) return;
    autoNameValue = clean;
    elements.itemName.value = clean;
    itemNameTouched = false;
  }

  function selectedTags() {
    return tagList.filter(item => item.selected).map(item => item.text);
  }

  function shortenName(value, fallbackTags = []) {
    const clean = normalizeAssetName(value);
    const fallback = fallbackTags.map(normalizeAssetName).filter(Boolean).slice(0, 3).join(" ");
    const base = clean || fallback || "网页图片";
    if (/[\u4e00-\u9fff]/.test(base)) {
      return base
        .replace(/\s+/g, "")
        .replace(/(.{1,18}).*/, "$1")
        .trim() || "网页图片";
    }
    return base.split(/\s+/).filter(Boolean).slice(0, 8).join(" ") || "web image";
  }

  function normalizeAssetName(value) {
    return String(value || "")
      .replace(/\.[a-z0-9]{2,5}$/i, "")
      .replace(/[\\/:*?"<>|#%{}~&]+/g, " ")
      .replace(/\b(https?|www|com|cn|jpg|jpeg|png|webp|gif)\b/gi, " ")
      .replace(/\s+/g, " ")
      .replace(/^[\s._-]+|[\s._-]+$/g, "")
      .slice(0, 48)
      .trim();
  }

  function icon(name) {
    const attrs = 'viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"';
    const paths = {
      settings: '<circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.8 1.8 0 0 0 .36 1.98l.04.04a2 2 0 1 1-2.83 2.83l-.04-.04a1.8 1.8 0 0 0-1.98-.36 1.8 1.8 0 0 0-1.1 1.65V21a2 2 0 1 1-4 0v-.06a1.8 1.8 0 0 0-1.1-1.65 1.8 1.8 0 0 0-1.98.36l-.04.04a2 2 0 1 1-2.83-2.83l.04-.04A1.8 1.8 0 0 0 4.6 15a1.8 1.8 0 0 0-1.65-1.1H3a2 2 0 1 1 0-4h.06A1.8 1.8 0 0 0 4.7 8.8a1.8 1.8 0 0 0-.36-1.98l-.04-.04A2 2 0 1 1 7.13 3.95l.04.04a1.8 1.8 0 0 0 1.98.36A1.8 1.8 0 0 0 10.25 2.7V3a2 2 0 1 1 4 0v-.06a1.8 1.8 0 0 0 1.1 1.65 1.8 1.8 0 0 0 1.98-.36l.04-.04a2 2 0 1 1 2.83 2.83l-.04.04a1.8 1.8 0 0 0-.36 1.98 1.8 1.8 0 0 0 1.65 1.1H21a2 2 0 1 1 0 4h-.06A1.8 1.8 0 0 0 19.4 15Z"></path>',
      minimize: '<path d="M5 12h14"></path>',
      close: '<path d="M6 6l12 12"></path><path d="M18 6L6 18"></path>',
      back: '<path d="M15 18l-6-6 6-6"></path>',
      download: '<path d="M12 5v10"></path><path d="M8 11l4 4 4-4"></path><path d="M5 19h14"></path>',
      spark: '<path d="M12 3l1.7 5.1L19 10l-5.3 1.9L12 17l-1.7-5.1L5 10l5.3-1.9L12 3Z"></path><path d="M19 15l.7 2.1L22 18l-2.3.9L19 21l-.7-2.1L16 18l2.3-.9L19 15Z"></path>',
      grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"></rect><rect x="14" y="3" width="7" height="7" rx="1.5"></rect><rect x="3" y="14" width="7" height="7" rx="1.5"></rect><rect x="14" y="14" width="7" height="7" rx="1.5"></rect>'
    };
    return `<svg ${attrs}>${paths[name] || ""}</svg>`;
  }

  function quickStyles() {
    return `
      :host{color:#171916}
      *{box-sizing:border-box}
      .quick{display:flex;align-items:center;gap:6px;padding:6px;border:1px solid #dfe3da;border-radius:999px;background:rgba(255,255,255,.94);box-shadow:0 12px 34px #1113;backdrop-filter:blur(14px);transform:translateY(-4px);opacity:0;transition:opacity .16s cubic-bezier(.16,1,.3,1),transform .16s cubic-bezier(.16,1,.3,1)}
      :host(.visible) .quick{opacity:1;transform:translateY(0)}
      button{height:34px;display:inline-flex;align-items:center;gap:6px;border:1px solid #dfe3da;border-radius:999px;padding:0 10px;background:#fff;color:#171916;font:760 12px/1 Inter,"PingFang SC","Microsoft YaHei",system-ui,sans-serif;cursor:pointer;touch-action:manipulation;transition:.16s cubic-bezier(.16,1,.3,1)}
      button:hover{border-color:#171916;box-shadow:0 6px 16px #1112}
      button.primary{background:#171916;color:#fff;border-color:#171916}
      svg{width:14px;height:14px;flex:none}
      .hint{padding:0 7px;color:#6f746b;font:700 10px/1 Inter,"PingFang SC","Microsoft YaHei",system-ui,sans-serif;white-space:nowrap}
      button:focus-visible{outline:2px solid #8cb900;outline-offset:2px}
      @media (prefers-reduced-motion: reduce){.quick,button{transition-duration:.01ms!important}.quick{transform:none!important}}
    `;
  }

  function styles() {
    return `
      :host{--ink:#171916;--muted:#6f746b;--soft:#9ca392;--line:#e1e5dc;--paper:#f6f7f2;--card:#fff;--acid:#c9ff3d;--green:#7fa800;--danger:#be3c2e;font-family:Inter,"PingFang SC","Microsoft YaHei",system-ui,sans-serif;color:var(--ink)}
      *{box-sizing:border-box}.hidden{display:none!important}.panel{height:100%;display:flex;flex-direction:column;background:var(--paper);border:1px solid #d7dccf;border-radius:20px;overflow:hidden;box-shadow:0 22px 70px #10140d33}
      .header{height:64px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:12px 14px;background:linear-gradient(180deg,#fff,#fbfcf8);border-bottom:1px solid var(--line);cursor:grab;user-select:none}
      .header:active{cursor:grabbing}.eyebrow{font-size:8px;font-weight:850;letter-spacing:.18em;text-transform:uppercase;color:var(--green)}h1{margin:4px 0 0;font-size:18px;line-height:1.08;letter-spacing:-.04em}
      .window-actions{display:flex;gap:6px}.window-actions button{width:34px;height:34px;display:grid;place-items:center;border:1px solid var(--line);border-radius:50%;background:#fff;color:#2a2d27;cursor:pointer;transition:.16s cubic-bezier(.16,1,.3,1)}.window-actions button:hover{border-color:var(--ink);box-shadow:0 6px 16px #1111}.window-actions svg{width:15px;height:15px}
      .body{flex:1;min-height:0;padding:12px 14px 16px;overflow:auto}.body::-webkit-scrollbar{width:8px}.body::-webkit-scrollbar-thumb{background:#d5dbc9;border-radius:999px;border:2px solid var(--paper)}
      #mainView{padding:12px;display:grid;grid-template-columns:220px minmax(0,1fr);grid-template-rows:168px minmax(0,1fr);gap:10px;overflow:hidden}
      .preview-wrap{position:relative;height:132px;border:1px solid var(--line);border-radius:14px;overflow:hidden;background:linear-gradient(135deg,#edf0e8,#fff)}#mainView .preview-wrap{grid-column:1;grid-row:1;height:100%}.preview-wrap img{width:100%;height:100%;object-fit:contain}
      .preview-wrap span{position:absolute;left:8px;bottom:8px;max-width:78%;padding:4px 8px;border-radius:999px;background:#14180fcc;color:#fff;font-size:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      section{margin-top:14px;padding:13px;border:1px solid var(--line);border-radius:15px;background:rgba(255,255,255,.72)}#mainView section{margin:0;padding:10px;min-width:0;min-height:0}#mainView section:nth-of-type(1){grid-column:2;grid-row:1 / 3;display:flex;flex-direction:column;overflow:hidden}#mainView section:nth-of-type(2){grid-column:1;grid-row:2;display:flex;flex-direction:column;overflow:hidden}
      .section-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}.section-head h2{margin:0;font-size:13px;letter-spacing:-.02em}.section-head h2 b{display:inline-grid;place-items:center;width:22px;height:18px;margin-right:6px;border-radius:999px;background:#edf6d6;color:var(--green);font:850 9px/1 monospace}.head-actions{display:flex;align-items:center;gap:6px}.count-pill{padding:5px 8px;border-radius:999px;background:#eef2e8;color:#58614f;font-size:10px;font-weight:760}
      button,input,select,textarea{font:inherit}button{touch-action:manipulation}.small{min-height:32px;border:1px solid var(--line);background:#fff;border-radius:999px;padding:6px 10px;font-size:11px;font-weight:700;cursor:pointer;color:var(--ink);transition:.16s cubic-bezier(.16,1,.3,1)}.small:hover:not(:disabled){border-color:#b9c1ae;box-shadow:0 5px 14px #1111}.small:disabled{opacity:.5;cursor:not-allowed}
      .reuse-note{margin:-2px 0 8px;color:#6f746b;font-size:10px;line-height:1.4}.reuse-note b{color:#171916}.reuse-note.has-new-tags{color:#8a5a00}.eai-status{margin:-1px 0 8px;padding:7px 9px;border-radius:10px;background:#f1f3ed;color:var(--muted);font-size:11px;line-height:1.45}.loading:after{content:" ···";animation:pulse 1s infinite}@keyframes pulse{50%{opacity:.3}}.error{color:var(--danger)!important;background:#fff0ee!important}
      .tag-review{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin:0 0 8px}.review-chip{min-height:34px;display:flex;align-items:center;justify-content:space-between;gap:6px;padding:7px 8px;border:1px solid var(--line);border-radius:11px;background:#fff;color:#4d5549}.review-chip span{font-size:10px;font-weight:760;white-space:nowrap}.review-chip b{font-size:15px;line-height:1;font-variant-numeric:tabular-nums;color:var(--ink)}.review-reused{background:#fbfff5;border-color:#d7e4c7}.review-new{background:#fffaf0;border-color:#efd99d}.review-custom{background:#f7f8f3}.review-risk{grid-column:1 / -1;margin-top:-1px;padding:7px 8px;border:1px solid #efc46c;border-radius:10px;background:#fff4d8;color:#7b5200;font-size:10px;line-height:1.35}
      .tags{display:flex;flex-wrap:wrap;align-content:flex-start;gap:6px;min-height:34px}#mainView .tags{flex:1;min-height:112px;overflow:auto;padding-right:2px}#mainView .tags::-webkit-scrollbar{width:6px}#mainView .tags::-webkit-scrollbar-thumb{background:#d5dbc9;border-radius:999px}.tag{min-height:28px;border:1px solid var(--line);background:#fff;padding:6px 9px;border-radius:999px;font-size:11px;line-height:1;cursor:pointer;transition:.16s cubic-bezier(.16,1,.3,1)}.tag:hover{border-color:#b8c1ad}.tag:before{content:"+ ";color:var(--soft)}.tag-reused{border-color:#d7e4c7;background:#fbfff5}.tag-new,.tag-custom{border-style:dashed}.tag-new:after,.tag-custom:after{content:"新";margin-left:5px;color:#8a5a00;font-size:9px;font-weight:800}.tag.selected{border-color:#111;background:var(--acid);box-shadow:0 2px 0 #111}.tag.selected:before{content:"✓ ";color:var(--ink)}
      .field{display:grid;gap:5px;margin-top:9px}.field>span{font-size:11px;font-weight:760;color:#2a2d27}.field small{color:var(--muted);font-weight:450}.name-row{display:grid;grid-template-columns:1fr 54px;gap:7px}.mini-button{min-height:36px;border:1px solid var(--line);border-radius:11px;background:#fff;font-size:11px;font-weight:760;cursor:pointer;transition:.16s cubic-bezier(.16,1,.3,1)}.mini-button:hover{border-color:#b8c1ad}input,select,textarea{width:100%;min-height:36px;border:1px solid var(--line);border-radius:11px;padding:8px 10px;background:#fff;outline:none;color:var(--ink);resize:vertical;transition:.16s cubic-bezier(.16,1,.3,1)}select{appearance:none;-webkit-appearance:none;cursor:pointer;padding-right:34px;background-color:#fff;background-image:linear-gradient(45deg,transparent 50%,#596251 50%),linear-gradient(135deg,#596251 50%,transparent 50%),linear-gradient(180deg,#f8faf4,#fff);background-position:calc(100% - 17px) 50%,calc(100% - 12px) 50%,0 0;background-size:5px 5px,5px 5px,100% 100%;background-repeat:no-repeat;font-weight:650;color:#262a24}select option{background:#fff;color:#171916}select:hover{border-color:#b8c1ad;box-shadow:0 5px 14px #1111}select:disabled{opacity:.55;cursor:not-allowed}textarea{line-height:1.45}#mainView textarea{min-height:62px;max-height:62px}input::placeholder,textarea::placeholder{color:#a1a79a}input:focus,select:focus,textarea:focus{border-color:var(--green);box-shadow:0 0 0 3px #c9ff3d30}
      .connection{font-size:10px;font-weight:700;padding:4px 8px;border-radius:999px;background:#e8eae5;color:var(--muted)}.connection.online{color:#476700;background:#e8fac2}.connection.offline{color:var(--danger);background:#fbe1dd}
      .duplicate-warning{margin-top:7px;padding:7px 8px;border:1px solid #efc46c;border-radius:10px;background:#fff4d8;color:#7b5200;font-size:10px;line-height:1.3;max-height:48px;overflow:auto}
      .save{width:100%;min-height:42px;margin-top:auto;padding:11px 13px;display:flex;align-items:center;justify-content:space-between;border:0;border-radius:12px;background:var(--ink);color:#fff;font-weight:800;cursor:pointer;transition:.16s cubic-bezier(.16,1,.3,1)}.save:hover:not(:disabled){transform:translateY(-1px);box-shadow:0 10px 22px #1113}.save:disabled{opacity:.45;cursor:not-allowed}.save-status{min-height:18px;padding-top:6px;color:var(--muted);font-size:10px;line-height:1.35}.save-status.success{color:#527400}.save-status.error{color:var(--danger)}
      .view-title{display:flex;align-items:center;gap:10px;margin-bottom:12px}.view-title button{width:34px;height:34px;display:grid;place-items:center;border:1px solid var(--line);border-radius:50%;background:#fff;cursor:pointer}.view-title h2{margin:3px 0 0;font-size:17px;letter-spacing:-.03em}.settings-row{display:grid;grid-template-columns:1fr 90px;gap:9px}
      .stats-section{margin:0 0 14px;background:linear-gradient(180deg,#fff,#f8faf3)}.stats-grid{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin-top:9px}.stats-grid>div{display:grid;gap:3px;padding:10px;background:#fff;border:1px solid var(--line);border-radius:11px}.stats-grid strong{font-size:18px;line-height:1;letter-spacing:-.04em}.stats-grid span{font-size:9px;color:var(--muted)}
      .outline{width:100%;min-height:42px;margin-top:8px;padding:10px;border:1px solid var(--line);border-radius:12px;background:#fff;font-weight:760;cursor:pointer;transition:.16s cubic-bezier(.16,1,.3,1)}.outline.compact{min-height:36px;margin-top:7px;padding:8px 10px;font-size:11px}.outline:hover{border-color:#b9c1ae}.text-button{min-height:34px;margin-top:9px;border:0;background:transparent;color:var(--muted);font-size:12px;cursor:pointer}
      .batch-toolbar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:9px}.batch-toolbar .small.active{background:var(--ink);color:#fff;border-color:var(--ink)}
      .batch-mode-row{display:flex;gap:14px;margin:0 0 10px;padding:9px 10px;border:1px solid var(--line);border-radius:11px;background:#fff}.batch-mode{display:flex;align-items:center;gap:6px;font-size:11px;font-weight:700;color:#2a2d27;cursor:pointer}.batch-mode input{width:auto;min-height:0;margin:0;accent-color:var(--green)}
      .batch-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;max-height:296px;overflow:auto;padding:2px;margin-bottom:10px}.batch-grid::-webkit-scrollbar{width:6px}.batch-grid::-webkit-scrollbar-thumb{background:#d5dbc9;border-radius:999px}
      .batch-card{position:relative;aspect-ratio:1;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:#fff;cursor:pointer;padding:0;min-height:0}.batch-card img{width:100%;height:100%;object-fit:cover;display:block;background:#eef1e9}
      .batch-card .batch-check{position:absolute;top:6px;left:6px;width:20px;height:20px;display:grid;place-items:center;border-radius:50%;border:1px solid var(--line);background:#ffffffee;color:transparent;font-size:11px;font-weight:900}
      .batch-card.selected{border-color:var(--ink);box-shadow:0 0 0 2px var(--acid)}.batch-card.selected .batch-check{background:var(--ink);border-color:var(--ink);color:#fff}
      .batch-card .batch-state{position:absolute;left:6px;right:6px;bottom:6px;padding:3px 6px;border-radius:999px;background:#14180fcc;color:#fff;font-size:9px;font-weight:700;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .batch-card.is-done .batch-state{background:#476700dd}.batch-card.is-error .batch-state{background:#be3c2edd}.batch-card.is-busy .batch-state{background:#8a5a00dd}
      .batch-video-badge{position:absolute;top:6px;right:6px;width:20px;height:20px;display:grid;place-items:center;border-radius:50%;background:#14180fcc;color:#fff;font-size:9px}
      .batch-video-ph{width:100%;height:100%;display:grid;place-items:center;background:#171916;color:#fff;font-size:12px;font-weight:800}
      button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:2px solid var(--green);outline-offset:2px}
      @media (prefers-reduced-motion: reduce){*,*::before,*::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important;scroll-behavior:auto!important}.save:hover:not(:disabled){transform:none!important}}
      @media (max-width: 680px),(max-height: 620px){#mainView{height:auto;display:block;overflow:auto}.body{overflow:auto}#mainView .preview-wrap{height:132px}#mainView section{margin-top:12px;display:block;overflow:visible}#mainView .tags{max-height:none;overflow:visible}#mainView textarea{min-height:74px;max-height:none}.save{margin-top:14px}}
      :host(.eai-minimized){height:66px!important}
      :host(.eai-minimized) .body{display:none}
      :host(.eai-minimized) .panel{height:66px}
    `;
  }
})();
