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

  const PANEL_VERSION = "0.4.0";
  if (globalThis.__eagleAiPanelInstalled === PANEL_VERSION) {
    globalThis.__eagleAiPanelReady = true;
    return;
  }
  // 扩展更新后旧版脚本可能仍留在页面里，清理掉旧 DOM，按新版重建
  document.getElementById("eagle-ai-floating-host")?.remove();
  document.getElementById("eagle-ai-quick-host")?.remove();
  globalThis.__eagleAiPanelInstalled = PANEL_VERSION;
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
      sendResponse?.({ ok: true });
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
    if (message?.type === "GET_PAGE_VIDEO") {
      sendResponse({ ok: true, video: pickBestPageVideo() });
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
      showPanel(payload, "analyze");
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

  function showPanel(payload, mode = "analyze") {
    imageData = payload;
    tagList = [];
    duplicateConfirmed = false;
    duplicateMatch = null;
    itemNameTouched = false;
    newTagsConfirmed = false;
    clearAutoCloseTimer();
    if (!host) createPanel();
    navigateTo("mainView");
    elements.preview.src = payload.src;
    elements.source.textContent = safeHost(payload.pageUrl);
    autoNameValue = buildShortName(payload);
    elements.itemName.value = autoNameValue;
    elements.description.value = "";
    elements.reversePrompt.value = "";
    elements.reversePrompt.readOnly = true;
    elements.copyPrompt.disabled = true;
    elements.copyDescription.disabled = true;
    elements.savePrompt.disabled = true;
    elements.variationsButton.disabled = true;
    elements.extractPaletteButton.disabled = true;
    elements.generateImageButton.disabled = true;
    elements.variationList.classList.add("hidden");
    elements.variationList.innerHTML = "";
    elements.paletteBar.classList.add("hidden");
    elements.paletteBar.innerHTML = "";
    elements.generationBox.classList.add("hidden");
    elements.generationGrid.innerHTML = "";
    elements.generationActions.classList.add("hidden");
    elements.generationStatus.textContent = "";
    lastGeneratedImages = [];
    lastGeneratedProportion = "1:1";
    lastPaletteResult = null;
    elements.tags.innerHTML = "";
    updateTagCount();
    elements.tagReview.classList.add("hidden");
    elements.saveStatus.textContent = "";
    elements.saveButton.disabled = true;
    elements.saveButton.innerHTML = '<span>保存并同步标签</span><span aria-hidden="true">→</span>';
    elements.analyzeButton.textContent = "开始识别";
    setStep(1);
    if (mode === "direct") {
      elements.analysisText.textContent = "已跳过 AI，可直接入库";
      elements.analysisStatus.className = "eai-status";
    } else {
      elements.analysisText.textContent = "点「开始识别」分析这张图。识别前不消耗 token。";
      elements.analysisStatus.className = "eai-status";
    }
    elements.pixelLoading.classList.add("hidden");
    loadFolders();
    checkDuplicate(false);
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
      elements.analysisText.textContent = message;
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
        <button id="quickAi" type="button" title="AI 识别并保存到 Eagle" aria-label="AI 识别并保存到 Eagle">${icon("spark")}</button>
        <button id="quickDirect" type="button" title="不识别，直接保存到 Eagle" aria-label="不识别，直接保存到 Eagle">${icon("download")}</button>
      </div>`;
    document.documentElement.append(quickHost);
    quickHost.addEventListener("pointerenter", () => clearTimeout(quickHideTimer));
    quickHost.addEventListener("pointerleave", () => hideQuickToolbarSoon(220));
    quickShadow.querySelector("#quickAi").addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      if (lastPointedImage) showPanel(lastPointedImage, "analyze");
      hideQuickToolbar();
    });
    quickShadow.querySelector("#quickDirect").addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      if (lastPointedImage) showPanel(lastPointedImage, "direct");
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
    const width = 88;
    const top = Math.max(8, rect.top + 8);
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
      "width:min(1120px,calc(100vw - 32px))", "height:min(760px,calc(100vh - 32px))", "display:none"
    ].join(";");
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>${styles()}</style>
      <aside class="panel">
        <header class="header" id="dragHandle">
          <div><div class="eyebrow">EAGLE IMAGE ASSISTANT</div><h1>整理这张图</h1></div>
          <div class="window-actions">
            <button id="paletteMode" title="色卡" aria-label="色卡">${icon("palette")}</button>
            <button id="composerMode" title="灵感抽卡 + 创作工作台" aria-label="灵感抽卡 + 创作工作台">${icon("composer")}</button>
            <button id="batchMode" title="批量整理本页图片" aria-label="批量整理本页图片">${icon("grid")}</button>
            <button id="settings" title="AI 设置" aria-label="打开 AI 设置">${icon("settings")}</button>
            <button id="maximize" title="最大化 / 还原" aria-label="最大化 / 还原面板">${icon("expand")}</button>
            <button id="minimize" title="最小化" aria-label="最小化面板">${icon("minimize")}</button>
            <button id="close" title="关闭" aria-label="关闭面板">${icon("close")}</button>
          </div>
        </header>
        <div class="body" id="mainView">
          <div class="workspace-preview">
            <div class="preview-wrap"><img id="preview" alt="待保存图片预览"><span id="source"></span></div>
            <div class="stepbar">
              <span class="step is-active" data-step="1">① 识别</span>
              <span class="step" data-step="2">② 确认</span>
              <span class="step" data-step="3">③ 入库</span>
          </div>
        </div>
        <div class="body hidden" id="paletteView">
          <div class="view-title"><button id="backFromPalette" aria-label="返回主面板">${icon("back")}</button><div><div class="eyebrow">PALETTE</div><h2>色卡</h2></div></div>
          <div class="palette-view-layout">
            <section class="palette-view-section">
              <div class="section-head"><h2><b>①</b> 提取色卡</h2></div>
              <p class="deck-note" style="margin:0 0 8px">从当前图片提取主色 + 潘通色号，关键词自动同步标签。≈1 次调用。</p>
              <button id="paletteExtractBtn" type="button" class="small primary-action" disabled>从当前图片提取色卡</button>
              <div id="paletteExtractResult" class="palette-extract-result"></div>
            </section>
            <section class="palette-view-section">
              <div class="section-head"><h2><b>②</b> 色卡历史</h2></div>
              <div id="paletteHistoryList" class="palette-history-list"></div>
              <div id="paletteHistoryEmpty" class="deck-note">暂无色卡记录。在主面板识别后点「色卡」提取，这里会累积历史。</div>
            </section>
          </div>
        </div>
          <div class="workspace-right">
            <section class="workspace-section">
              <div class="section-head"><h2><b>01</b> AI 分析</h2><div class="head-actions"><span id="tagCount" class="count-pill">0 已选</span><button id="analyze" class="small primary-action">开始识别</button></div></div>
              <div id="tagGovernance" class="reuse-note">点「开始识别」用 AI 分析图片，生成标签、描述和生图提示词。识别前不消耗 token。</div>
              <div id="analysisStatus" class="eai-status" aria-live="polite"><span class="pixel-loading hidden" id="pixelLoading"><span class="px-cell"></span><span class="px-cell"></span><span class="px-cell"></span><span class="px-cell"></span><span class="px-cell"></span><span class="px-cell"></span><span class="px-cell"></span><span class="px-cell"></span><span class="px-cell"></span></span><span id="analysisText">等待识别…</span></div>
              <div id="tagReview" class="tag-review hidden" aria-live="polite">
                <div class="review-chip review-reused"><span>复用现有</span><b id="reviewReused">0</b></div>
                <div class="review-chip review-new"><span>准备新增</span><b id="reviewNew">0</b></div>
                <div class="review-chip review-custom"><span>手动补充</span><b id="reviewCustom">0</b></div>
                <div id="reviewRisk" class="review-risk hidden"></div>
              </div>
              <div id="tags" class="tags"></div>
              <label class="field"><span>补充标签 <small>Enter 添加，支持 Eagle 标签联想</small></span><input id="customTag" list="eagleTagSuggestions" placeholder="海报、蓝色、极简"><datalist id="eagleTagSuggestions"></datalist></label>
            </section>
            <section class="workspace-section">
              <div class="section-head"><h2><b>02</b> 生成与入库</h2><span id="eagleState" class="connection">检测中</span></div>
              <label class="field"><span>反推提示词 <small>可直接复制进生图工具</small></span><div class="name-row"><textarea id="reversePrompt" rows="2" readonly placeholder="识别后会生成可复用的生图提示词"></textarea><button id="copyPrompt" type="button" class="mini-button" disabled>复制</button></div><div class="prompt-actions"><button id="savePrompt" type="button" class="small" disabled title="收藏到提示词册">收藏提示词</button><button id="variations" type="button" class="small" disabled title="生成 3 个变体提示词 ≈1 次调用">变体</button><button id="extractPalette" type="button" class="small" disabled title="提取主色 + 潘通色号 ≈1 次调用">色卡</button><button id="generateImage" type="button" class="small primary-action" disabled title="用反推提示词生图 ≈1 次调用">生图</button></div></label>
              <div id="variationList" class="variation-list hidden"></div>
              <div id="paletteBar" class="palette-bar hidden"></div>
              <div id="generationBox" class="generation-box hidden">
                <div class="generation-head"><b>生成结果</b><span id="generationStatus" class="eai-status"></span></div>
                <div id="generationGrid" class="generation-grid"></div>
                <div class="generation-actions hidden" id="generationActions">
                  <button id="saveGenerated" type="button" class="small">保存到 Eagle</button>
                  <button id="saveGeneratedLocal" type="button" class="small">保存到本地</button>
                  <button id="regenerate" type="button" class="small">重新生成</button>
                </div>
              </div>
              <label class="field"><span>描述 <small>会写入 Eagle 注释</small></span><div class="name-row"><textarea id="description" rows="3" placeholder="AI 会在这里生成 2-3 句描述"></textarea><button id="copyDescription" type="button" class="mini-button" disabled>复制</button></div></label>
              <div class="section-head"><h2><b>03</b> 入库设置</h2></div>
              <label class="field"><span>目标文件夹</span><select id="folder"><option value="">未分类</option></select></label>
              <label class="field"><span>素材名称 <small>会自动缩写，也可以手动改</small></span><div class="name-row"><input id="itemName" placeholder="给这张图起个容易搜索的名字"><button id="autoName" type="button" class="mini-button">自动</button></div></label>
              <div id="duplicateWarning" class="duplicate-warning hidden"></div>
              <button id="save" class="save pixel-btn" disabled><span>保存并同步标签</span><span aria-hidden="true">→</span></button>
              <div id="saveStatus" class="save-status" aria-live="polite"></div>
            </section>
          </div>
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
          <div class="settings-divider"></div>
          <div class="settings-subtitle">生图配置 <small>独立于视觉识别，分开部署</small></div>
          <label class="field"><span>生图 API 地址</span><input id="settingImageEndpoint" placeholder="https://…/v1 或 /v1/images/generations"></label>
          <label class="field"><span>生图 API Key</span><input id="settingImageKey" type="password" placeholder="sk-…"></label>
          <div class="settings-row">
            <label class="field"><span>生图模型</span><input id="settingImageModel" placeholder="gpt-image-2-lite"></label>
            <label class="field"><span>尺寸</span><select id="settingImageSize"><option value="1024x1024">1:1 方图</option><option value="1152x896">4:3 横图</option><option value="1216x832">3:2 横图</option><option value="1792x1024">16:9 宽屏</option><option value="1024x1792">9:16 竖屏</option><option value="896x1152">3:4 竖图</option><option value="832x1216">2:3 竖图</option></select></label>
          </div>
          <button id="testImageConnection" class="outline compact" type="button">测试生图连接</button>
          <div class="field"><span>识别维度 <small>按勾选顺序写入 Eagle 描述</small></span><div id="settingVisualSections" class="dimension-grid"></div></div>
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
        <div class="body hidden" id="composerView">
          <div class="view-title"><button id="backFromComposer" aria-label="返回主面板">${icon("back")}</button><div><div class="eyebrow">COMPOSER</div><h2>灵感抽卡 · 创作工作台</h2></div></div>
          <div class="composer-layout">
            <section class="composer-section">
              <div class="section-head"><h2><b>①</b> 灵感抽卡</h2><button id="deckReroll" class="small" type="button">全部重抽</button></div>
              <div class="deck-note">从关键词册 + 内置词库按五轴随机抽词，点「锁定」固定满意的词，再点「重抽」换其余。</div>
              <div id="deckAxes" class="deck-axes"></div>
            </section>
            <section class="composer-section">
              <div class="section-head"><h2><b>②</b> 提示词</h2><span id="promptCost" class="count-pill">预估 1 次生图调用</span></div>
              <div class="prompt-rows" id="promptRows"></div>
              <label class="field"><span>正文补画面 <small>自由补充主体、细节、光影、氛围</small></span><textarea id="composerBody" rows="2" placeholder="例如：一位穿红色风衣的女人站在城市天桥上，雨后的傍晚"></textarea></label>
              <div class="prompt-rows">
                <label class="field"><span>尺寸</span><select id="composerSize"><option value="1024x1024">1:1 方图 (1024)</option><option value="1152x896">4:3 横图 (1152×896)</option><option value="1216x832">3:2 横图 (1216×832)</option><option value="1792x1024">16:9 宽屏 (1792)</option><option value="1024x1792">9:16 竖屏 (1792)</option><option value="896x1152">3:4 竖图 (1152×896)</option><option value="832x1216">2:3 竖图 (1216×832)</option></select></label>
                <label class="field"><span>张数</span><input id="composerCount" type="number" min="1" max="4" value="1"></label>
              </div>
              <label class="field"><span>负面提示词 <small>生图时排除的内容</small></span><input id="composerNegative" placeholder="blurry, low quality, watermark, text"></label>
              <div class="field"><span>引用色卡 <small>从色卡册选，把配色注入提示词（可选）</small></span><select id="composerPalette"><option value="">不引用色卡</option></select></div>
              <div class="composer-final">
                <label class="field"><span>最终提示词 <small>自动生成，可手动改</small></span><textarea id="composerPrompt" rows="3"></textarea></label>
                <button id="composerPreview" class="small" type="button">更新提示词</button>
                <button id="composerGenerate" class="save" type="button"><span>开始生成</span><span aria-hidden="true">→</span></button>
                <div id="composerStatus" class="save-status" aria-live="polite"></div>
              </div>
            </section>
            <section class="composer-section">
              <div class="section-head"><h2><b>③</b> 生成结果</h2></div>
              <div id="composerCanvas" class="composer-canvas">生成后在此显示 · 当前画布 <span id="composerCanvasLabel">1:1</span></div>
              <div id="composerGrid" class="composer-grid"></div>
              <div class="generation-actions hidden" id="composerActions">
                <button id="saveAllGenerated" type="button" class="small">保存到 Eagle</button>
                <button id="saveAllGeneratedLocal" type="button" class="small">保存到本地</button>
                <button id="composerRegenerate" type="button" class="small">重新生成</button>
              </div>
            </section>
          </div>
        </div>
        <div id="lightbox" class="lightbox hidden">
          <div class="lightbox-controls">
            <button id="lightboxClose" type="button" class="small">✕</button>
          </div>
          <img id="lightboxImg" alt="生成图片大图预览" draggable="false">
        </div>
      </aside>`;
    document.documentElement.append(host);

    const $ = selector => shadow.querySelector(selector);
    elements = {
      preview: $("#preview"), source: $("#source"), tags: $("#tags"),
      analysisStatus: $("#analysisStatus"), analyzeButton: $("#analyze"),
      pixelLoading: $("#pixelLoading"), analysisText: $("#analysisText"),
      customTag: $("#customTag"), folder: $("#folder"), itemName: $("#itemName"),
      description: $("#description"), reversePrompt: $("#reversePrompt"),
      copyPrompt: $("#copyPrompt"), copyDescription: $("#copyDescription"),
      savePrompt: $("#savePrompt"), variationsButton: $("#variations"),
      variationList: $("#variationList"), paletteBar: $("#paletteBar"),
      extractPaletteButton: $("#extractPalette"), generateImageButton: $("#generateImage"),
      generationBox: $("#generationBox"), generationGrid: $("#generationGrid"),
      generationStatus: $("#generationStatus"), generationActions: $("#generationActions"),
      saveGeneratedButton: $("#saveGenerated"), saveGeneratedLocalButton: $("#saveGeneratedLocal"), regenerateButton: $("#regenerate"),
      imageEndpoint: $("#settingImageEndpoint"), imageKey: $("#settingImageKey"),
      imageModel: $("#settingImageModel"), imageSize: $("#settingImageSize"),
      steps: [...shadow.querySelectorAll(".stepbar .step")],
      eagleState: $("#eagleState"), saveButton: $("#save"), saveStatus: $("#saveStatus"),
      mainView: $("#mainView"), settingsView: $("#settingsView"),
      settingsStatus: $("#settingsStatus"), duplicateWarning: $("#duplicateWarning"),
      tagSuggestions: $("#eagleTagSuggestions"), tagCount: $("#tagCount"),
      tagGovernance: $("#tagGovernance"), tagReview: $("#tagReview"),
      reviewReused: $("#reviewReused"), reviewNew: $("#reviewNew"),
      reviewCustom: $("#reviewCustom"), reviewRisk: $("#reviewRisk"),
      disabledSites: $("#settingDisabledSites"), toggleCurrentSite: $("#toggleCurrentSite"),
      batchView: $("#batchView"), batchGrid: $("#batchGrid"), batchCount: $("#batchCount"),
      batchStatus: $("#batchStatus"), batchStart: $("#batchStart"), batchAutoScroll: $("#batchAutoScroll"),
      composerView: $("#composerView"), deckAxes: $("#deckAxes"), deckReroll: $("#deckReroll"),
      promptRows: $("#promptRows"), composerBody: $("#composerBody"),
      composerSize: $("#composerSize"), composerCount: $("#composerCount"),
      composerNegative: $("#composerNegative"), composerPalette: $("#composerPalette"),
      composerPrompt: $("#composerPrompt"), composerPreview: $("#composerPreview"),
      composerGenerate: $("#composerGenerate"), composerStatus: $("#composerStatus"),
      composerGrid: $("#composerGrid"), composerActions: $("#composerActions"),
      composerCanvas: $("#composerCanvas"), composerCanvasLabel: $("#composerCanvasLabel"),
      saveAllGenerated: $("#saveAllGenerated"), saveAllGeneratedLocal: $("#saveAllGeneratedLocal"), composerRegenerate: $("#composerRegenerate"),
      promptCost: $("#promptCost"),
      lightbox: $("#lightbox"), lightboxImg: $("#lightboxImg"), lightboxClose: $("#lightboxClose"),
      paletteView: $("#paletteView"), paletteExtractBtn: $("#paletteExtractBtn"),
      paletteExtractResult: $("#paletteExtractResult"), paletteHistoryList: $("#paletteHistoryList"),
      paletteHistoryEmpty: $("#paletteHistoryEmpty")
    };

    const ALL_VIEWS = ["mainView", "settingsView", "batchView", "composerView", "paletteView"];
    function navigateTo(viewId) {
      if (!host) createPanel();
      host.style.display = "block";
      host.classList.remove("eai-minimized");
      ALL_VIEWS.forEach(id => { elements[id].classList.toggle("hidden", id !== viewId); });
    }

    $("#close").addEventListener("click", () => closePanel());
    $("#minimize").addEventListener("click", () => host.classList.toggle("eai-minimized"));
    $("#maximize").addEventListener("click", toggleMaximize);
    $("#settings").addEventListener("click", openSettings);
    $("#batchMode").addEventListener("click", openBatchPanel);
    $("#composerMode").addEventListener("click", openComposerPanel);
    $("#paletteMode").addEventListener("click", openPalettePanel);
    $("#backFromPalette").addEventListener("click", () => navigateTo("mainView"));
    $("#backFromComposer").addEventListener("click", () => navigateTo("mainView"));
    $("#backFromSettings").addEventListener("click", () => navigateTo("mainView"));
    $("#backFromBatch").addEventListener("click", () => {
      stopAutoScroll();
      navigateTo("mainView");
    });
    elements.composerPreview.addEventListener("click", updateComposerPrompt);
    elements.composerGenerate.addEventListener("click", composerGenerate);
    elements.saveAllGenerated.addEventListener("click", saveAllGeneratedToEagle);
    elements.saveAllGeneratedLocal.addEventListener("click", saveAllGeneratedLocally);
    elements.composerRegenerate.addEventListener("click", composerGenerate);
    ["composerBody", "composerSize", "composerCount", "composerNegative", "composerPalette"].forEach(id => {
      shadow.querySelector(`#${id}`).addEventListener("change", updateComposerPrompt);
    });
    elements.composerBody.addEventListener("input", updateComposerPrompt);
    elements.composerPalette.addEventListener("change", loadComposerPaletteHexes);
    elements.deckReroll.addEventListener("click", rerollDeck);
    elements.paletteExtractBtn.addEventListener("click", extractPaletteInView);
    $("#batchRescan").addEventListener("click", () => startBatchScan(true));
    $("#batchAutoScroll").addEventListener("click", toggleAutoScroll);
    $("#batchSelectAll").addEventListener("click", () => setAllBatchSelected(true));
    $("#batchSelectNone").addEventListener("click", () => setAllBatchSelected(false));
    $("#batchStart").addEventListener("click", startBatchSave);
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
    elements.copyPrompt.addEventListener("click", () => copyText(elements.reversePrompt.value, elements.copyPrompt, "已复制提示词"));
    elements.copyDescription.addEventListener("click", () => copyText(elements.description.value, elements.copyDescription, "已复制描述"));
    elements.savePrompt.addEventListener("click", savePromptToBook);
    elements.variationsButton.addEventListener("click", generateVariationsUI);
    elements.extractPaletteButton.addEventListener("click", extractPaletteUI);
    elements.generateImageButton.addEventListener("click", generateImageUI);
    elements.saveGeneratedButton.addEventListener("click", saveGeneratedToEagle);
    elements.saveGeneratedLocalButton.addEventListener("click", saveGeneratedLocally);
    elements.regenerateButton.addEventListener("click", generateImageUI);
    $("#testImageConnection").addEventListener("click", testImageConnectionUI);
    elements.lightboxClose.addEventListener("click", closeLightbox);
    elements.lightboxImg.addEventListener("wheel", zoomLightbox, { passive: false });
    elements.lightboxImg.addEventListener("pointerdown", startLightboxDrag);
    elements.lightbox.addEventListener("click", event => { if (event.target === elements.lightbox) closeLightbox(); });
    document.addEventListener("keydown", event => { if (event.key === "Escape" && !elements.lightbox.classList.contains("hidden")) closeLightbox(); });
    makeDraggable($("#dragHandle"));
  }

  async function openSettings() {
    navigateTo("settingsView");
    const settings = await safeStorageGet({
      aiEndpoint: "https://api.openai.com/v1/chat/completions",
      aiModel: "gpt-4.1-mini", apiKey: "", tagLanguage: "zh", tagCount: 12,
      imageEndpoint: "", imageKey: "", imageModel: "gpt-image-2-lite", imageSize: "1024x1024",
      usageStats: { inputTokens: 0, outputTokens: 0, processedImages: 0, apiCalls: 0 },
      disabledSites: DEFAULT_DISABLED_SITES,
      visualPromptSections: DEFAULT_VISUAL_PROMPT_SECTIONS
    });
    const shadow = host.shadowRoot;
    shadow.querySelector("#settingEndpoint").value = settings.aiEndpoint;
    shadow.querySelector("#settingModel").value = settings.aiModel;
    shadow.querySelector("#settingKey").value = settings.apiKey;
    elements.imageEndpoint.value = settings.imageEndpoint || "";
    elements.imageKey.value = settings.imageKey || "";
    elements.imageModel.value = settings.imageModel || "gpt-image-2-lite";
    elements.imageSize.value = settings.imageSize || "1024x1024";
    shadow.querySelector("#settingLanguage").value = settings.tagLanguage;
    shadow.querySelector("#settingCount").value = settings.tagCount;
    shadow.querySelector("#settingPreset").value = presetFromEndpoint(settings.aiEndpoint);
    shadow.querySelector("#settingKeyHint").textContent = keyHintFromEndpoint(settings.aiEndpoint);
    renderVisualPromptSections(settings.visualPromptSections);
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

  function renderVisualPromptSections(selected = DEFAULT_VISUAL_PROMPT_SECTIONS) {
    const container = host.shadowRoot.querySelector("#settingVisualSections");
    if (!container) return;
    const selectedSet = new Set(normalizeVisualPromptSections(selected));
    container.innerHTML = DEFAULT_VISUAL_PROMPT_SECTIONS.map(key => `
      <label class="dimension-pill">
        <input type="checkbox" value="${key}" ${selectedSet.has(key) ? "checked" : ""}>
        <span>${VISUAL_PROMPT_SECTION_LABELS[key]}</span>
      </label>
    `).join("");
  }

  function getSelectedVisualPromptSections() {
    const selected = [...host.shadowRoot.querySelectorAll("#settingVisualSections input:checked")]
      .map(input => input.value);
    return normalizeVisualPromptSections(selected);
  }

  function normalizeVisualPromptSections(value) {
    const allowed = new Set(DEFAULT_VISUAL_PROMPT_SECTIONS);
    const selected = Array.isArray(value) ? value.filter(key => allowed.has(key)) : [];
    return selected.length ? selected : DEFAULT_VISUAL_PROMPT_SECTIONS;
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
      visualPromptSections: getSelectedVisualPromptSections(),
      disabledSites: normalizeDisabledSites(elements.disabledSites?.value || ""),
      imageEndpoint: normalizeImageEndpoint(elements.imageEndpoint?.value || ""),
      imageKey: elements.imageKey?.value?.trim() || "",
      imageModel: elements.imageModel?.value?.trim() || "gpt-image-2-lite",
      imageSize: elements.imageSize?.value || "1024x1024"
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

  function normalizeImageEndpoint(value) {
    const endpoint = String(value || "").trim().replace(/\/+$/, "");
    if (/\/images\/generations$/i.test(endpoint)) return endpoint;
    if (/\/v1$/i.test(endpoint)) return `${endpoint}/images/generations`;
    if (/^https?:\/\/[^/]+$/i.test(endpoint)) return `${endpoint}/v1/images/generations`;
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
    elements.pixelLoading.classList.remove("hidden");
    elements.analysisText.textContent = "AI 正在读图并生成标签…";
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
      elements.pixelLoading.classList.add("hidden");
      elements.analysisText.textContent = result?.error || "识别失败。";
      elements.analysisStatus.className = "eai-status error";
      return;
    }
    const metaByTag = new Map((result.tagMeta || []).map(item => [item.tag, item.source]));
    result.tags.forEach(tag => addTag(tag, true, metaByTag.get(tag) || "new"));
    renderTagGovernance(result.tagStats);
    elements.tagReview.classList.remove("hidden");
    elements.description.value = result.description || "";
    elements.copyDescription.disabled = !result.description;
    elements.reversePrompt.value = result.reversePrompt || "";
    elements.reversePrompt.readOnly = true;
    const hasPrompt = Boolean(result.reversePrompt);
    elements.copyPrompt.disabled = !hasPrompt;
    elements.savePrompt.disabled = !hasPrompt;
    elements.variationsButton.disabled = !hasPrompt;
    elements.extractPaletteButton.disabled = false;
    elements.generateImageButton.disabled = !hasPrompt;
    applyAutoName(result.name || suggestNameFromCurrentState(), false);
    checkDuplicate(false);
    elements.analyzeButton.textContent = "重新识别";
    setStep(2);
    elements.pixelLoading.classList.add("hidden");
    elements.analysisText.textContent = result.timings?.totalMs
      ? `点选要同步到 Eagle 的标签 · 用时 ${formatMs(result.timings.totalMs)}`
      : "点选要同步到 Eagle 的标签";
    elements.analysisStatus.className = "eai-status";
  }

  function setStep(step) {
    if (!elements.steps || !elements.steps.length) return;
    elements.steps.forEach(el => {
      const current = Number(el.dataset.step) || 1;
      el.classList.toggle("is-active", current === step);
      el.classList.toggle("is-done", current < step);
    });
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

  async function copyText(text, button, successText) {
    try {
      await navigator.clipboard.writeText(String(text || ""));
      const original = button.textContent;
      button.textContent = "✓";
      setTimeout(() => { button.textContent = original; }, 1400);
      if (elements.analysisStatus) {
        elements.analysisText.textContent = successText;
        elements.analysisStatus.className = "eai-status";
      }
    } catch {
      if (elements.analysisStatus) {
        elements.analysisText.textContent = "复制失败，请手动复制。";
        elements.analysisStatus.className = "eai-status error";
      }
    }
  }

  async function savePromptToBook() {
    const value = elements.reversePrompt.value.trim();
    if (!value) return;
    const result = await safeRuntimeMessage({
      type: "SAVE_ASSET",
      payload: {
        kind: "prompt",
        value,
        note: elements.itemName?.value || "",
        source: imageData?.pageUrl || ""
      }
    });
    if (elements.analysisStatus) {
      elements.analysisText.textContent = result?.ok
        ? (result.existing ? "这条提示词已在提示词册中" : "已收藏到提示词册")
        : (result?.error || "收藏失败。");
      elements.analysisStatus.className = result?.ok ? "eai-status" : "eai-status error";
    }
  }

  async function generateVariationsUI() {
    if (!elements.reversePrompt.value) return;
    const button = elements.variationsButton;
    button.disabled = true;
    const original = button.textContent;
    button.textContent = "生成中…";
    elements.variationList.classList.remove("hidden");
    elements.variationList.innerHTML = '<div class="eai-status loading">正在生成变体…</div>';
    const result = await safeRuntimeMessage({
      type: "AI_VARIATIONS",
      payload: {
        reversePrompt: elements.reversePrompt.value,
        description: elements.description.value,
        count: 3
      }
    });
    button.disabled = false;
    button.textContent = original;
    if (!result?.ok) {
      elements.variationList.innerHTML = "";
      elements.variationList.classList.add("hidden");
      if (elements.analysisStatus) {
        elements.analysisText.textContent = result?.error || "生成变体失败。";
        elements.analysisStatus.className = "eai-status error";
      }
      return;
    }
    elements.variationList.innerHTML = result.variations.map((variation, index) => `
      <div class="variation-card">
        <div class="variation-head"><b>变体 ${index + 1}</b><span>${escapeHtml(variation.title)}</span></div>
        <div class="variation-prompt">${escapeHtml(variation.prompt)}</div>
        <div class="variation-actions">
          <button type="button" class="small" data-copy>复制</button>
          <button type="button" class="small" data-save>收藏</button>
        </div>
      </div>`).join("");
    elements.variationList.querySelectorAll("[data-copy]").forEach((btn, index) => {
      btn.addEventListener("click", () => copyText(result.variations[index].prompt, btn, "已复制变体提示词"));
    });
    elements.variationList.querySelectorAll("[data-save]").forEach((btn, index) => {
      btn.addEventListener("click", async () => {
        const saveResult = await safeRuntimeMessage({
          type: "SAVE_ASSET",
          payload: {
            kind: "prompt",
            value: result.variations[index].prompt,
            note: result.variations[index].title || "",
            source: imageData?.pageUrl || ""
          }
        });
        btn.textContent = saveResult?.ok ? "已收藏" : "失败";
      });
    });
    if (elements.analysisStatus) {
      elements.analysisText.textContent = `已生成 ${result.variations.length} 个变体`;
      elements.analysisStatus.className = "eai-status";
    }
  }

  async function extractPaletteUI() {
    const button = elements.extractPaletteButton;
    button.disabled = true;
    const original = button.textContent;
    button.textContent = "提取中…";
    const result = await safeRuntimeMessage({
      type: "AI_PALETTE",
      payload: { imageUrl: imageData?.src }
    });
    button.disabled = false;
    button.textContent = original;
    if (!result?.ok || !result.palette?.length) {
      if (elements.analysisStatus) {
        elements.analysisText.textContent = result?.error || "提取色卡失败。";
        elements.analysisStatus.className = "eai-status error";
      }
      return;
    }
    lastPaletteResult = result;
    elements.paletteBar.classList.remove("hidden");
    elements.paletteBar.innerHTML = result.palette.map(color => `
      <div class="palette-card" title="${color.hex} · ${Math.round(color.ratio * 100)}%">
        <div class="palette-top">
          <button type="button" class="palette-swatch pixel-swatch" style="--px-color:${color.hex}" data-hex="${color.hex}" title="点击复制 ${color.hex}">
            ${pixelSwatchCells(color.hex)}
          </button>
          <span class="palette-hex">${color.hex}</span>
          <span class="palette-role">${escapeHtml(color.role)}</span>
        </div>
        <div class="palette-kws">${(color.keywords || []).map(k => `<span class="palette-kw">${escapeHtml(k)}</span>`).join("")}</div>
        ${color.pantone ? `<div class="palette-pantone" title="潘通近似色号">${escapeHtml(color.pantone)}</div>` : ""}
        ${color.note ? `<div class="palette-note">${escapeHtml(color.note)}</div>` : ""}
      </div>`).join("") +
      '<div class="palette-ops">' +
      (result.overall && result.overall.length
        ? `<div class="palette-overall"><span>整图配色</span>${result.overall.map(k => `<span class="palette-kw">${escapeHtml(k)}</span>`).join("")}</div>`
        : "") +
      '<label class="palette-sync"><input type="checkbox" id="paletteSyncTags" checked> 色卡关键词/潘通色号同步为标签</label>' +
      '<button type="button" class="small palette-save">收藏色卡</button>' +
      '</div>';
    elements.paletteBar.querySelectorAll(".palette-swatch").forEach(swatch => {
      swatch.addEventListener("click", () => copyText(swatch.dataset.hex, swatch, `已复制 ${swatch.dataset.hex}`));
    });
    const saveBtn = elements.paletteBar.querySelector(".palette-save");
    if (saveBtn) {
      saveBtn.addEventListener("click", async () => {
        const hexes = result.palette.map(color => color.hex).join(",");
        const keywords = collectPaletteTags(result, false);
        const saveResult = await safeRuntimeMessage({
          type: "SAVE_ASSET",
          payload: {
            kind: "palette",
            value: hexes,
            keywords: collectPaletteTags(result, true),
            note: result.palette.map(color => `${color.hex} ${color.role}${color.pantone ? " · " + color.pantone : ""}`.trim()).join("；"),
            source: imageData?.pageUrl || ""
          }
        });
        saveBtn.textContent = saveResult?.ok ? "已收藏" : "失败";
      });
    }
    if (elements.analysisStatus) {
      elements.analysisText.textContent = `提取到 ${result.palette.length} 个主色，可同步 ${collectPaletteTags(result, false).length} 个标签`;
      elements.analysisStatus.className = "eai-status";
    }
  }

  // 汇总色卡里所有关键词 + 潘通色号（去重），供同步标签
  function collectPaletteTags(paletteResult, includePantone = true) {
    const tags = new Set();
    for (const color of paletteResult.palette || []) {
      for (const kw of color.keywords || []) tags.add(kw);
      if (includePantone && color.pantone) tags.add(`潘通 ${color.pantone}`);
    }
    for (const kw of paletteResult.overall || []) tags.add(kw);
    return [...tags];
  }

  function pixelSwatchCells(hex) {
    const h = hex.replace("#", "");
    const r = parseInt(h.slice(0, 2), 16) || 127;
    const g = parseInt(h.slice(2, 4), 16) || 127;
    const b = parseInt(h.slice(4, 6), 16) || 127;
    let cells = "";
    for (let i = 0; i < 9; i += 1) {
      const t = (i - 4) * 0.3;
      const nr = Math.max(0, Math.min(255, Math.round(r + t * 40)));
      const ng = Math.max(0, Math.min(255, Math.round(g + t * 40)));
      const nb = Math.max(0, Math.min(255, Math.round(b + t * 40)));
      cells += `<span class="px-micro" style="background:rgb(${nr},${ng},${nb})"></span>`;
    }
    return cells;
  }

  // ---- 色卡独立视图 ----

  let lastPaletteViewResult = null;

  async function openPalettePanel() {
    navigateTo("paletteView");
    elements.paletteExtractBtn.disabled = !imageData || !imageData.src;
    lastPaletteViewResult = lastPaletteResult;
    renderPaletteViewResult();
    loadPaletteHistory();
  }

  function renderPaletteViewResult() {
    if (!elements.paletteExtractResult) return;
    if (!lastPaletteViewResult || !lastPaletteViewResult.palette) {
      elements.paletteExtractResult.innerHTML = "";
      return;
    }
    const r = lastPaletteViewResult;
    elements.paletteExtractResult.innerHTML = r.palette.map(c => `
      <div class="palette-vw-item">
        <div class="palette-vw-swatch pixel-swatch" title="${c.hex}">
          ${pixelSwatchCells(c.hex)}
          <span class="palette-vw-hex">${c.hex}</span>
        </div>
        <div class="palette-vw-meta">
          <span class="palette-vw-role">${escapeHtml(c.role)}</span>
          ${c.pantone ? `<span class="palette-pantone">${escapeHtml(c.pantone)}</span>` : ""}
          <div class="palette-vw-kws">${(c.keywords||[]).map(k => `<span class="palette-kw">${escapeHtml(k)}</span>`).join("")}</div>
        </div>
      </div>`).join("") +
      (r.overall?.length ? `<div class="palette-vw-overall"><span>整图配色</span>${r.overall.map(k => `<span class="palette-kw">${escapeHtml(k)}</span>`).join("")}</div>` : "") +
      '<div class="palette-vw-ops"><button id="palVewSaveToBook" type="button" class="small">收藏到色卡册</button></div>';
    const saveBtn = elements.paletteExtractResult.querySelector("#palVewSaveToBook");
    if (saveBtn) saveBtn.addEventListener("click", async () => {
      const hexes = r.palette.map(c => c.hex).join(",");
      await safeRuntimeMessage({ type: "SAVE_ASSET", payload: { kind: "palette", value: hexes, keywords: collectPaletteTags(r, true), note: r.palette.map(c => `${c.hex} ${c.role}`).join("；"), source: imageData?.pageUrl || "" } });
      saveBtn.textContent = "已收藏";
      loadPaletteHistory();
    });
  }

  async function loadPaletteHistory() {
    const histResult = await safeRuntimeMessage({ type: "GET_HISTORY" });
    const paletteHistory = (histResult?.ok ? (histResult.history || []) : []).filter(h => h.type === "palette");
    if (paletteHistory.length) {
      elements.paletteHistoryEmpty.classList.add("hidden");
      elements.paletteHistoryList.innerHTML = paletteHistory.slice(0, 20).map(h => `
        <div class="history-row ${h.status === 'error' ? 'is-error' : ''}">
          <span class="history-type ${h.status}">色卡</span>
          <span class="history-label">${escapeHtml(h.label)}</span>
          ${h.detail ? `<div class="history-detail">${escapeHtml(h.detail)}</div>` : ""}
          <div class="history-meta">${new Date(h.at).toLocaleString("zh-CN")}</div>
        </div>`).join("");
    } else {
      elements.paletteHistoryEmpty.classList.remove("hidden");
      elements.paletteHistoryList.innerHTML = "";
    }
  }

  async function extractPaletteInView() {
    const btn = elements.paletteExtractBtn;
    btn.disabled = true;
    const orig = btn.textContent;
    btn.textContent = "提取中…";
    elements.paletteExtractResult.innerHTML = '<div class="eai-status loading">AI 正在提取色卡…</div>';
    const result = await safeRuntimeMessage({ type: "AI_PALETTE", payload: { imageUrl: imageData?.src } });
    btn.disabled = false;
    btn.textContent = orig;
    if (result?.ok) {
      lastPaletteViewResult = result;
      lastPaletteResult = result;
      renderPaletteViewResult();
      loadPaletteHistory();
    } else {
      elements.paletteExtractResult.innerHTML = `<div class="eai-status error">${escapeHtml(result?.error || '提取失败')}</div>`;
    }
  }

  let lastGeneratedImages = [];
  let lastGeneratedProportion = "1:1";
  let lastPaletteResult = null;

  async function generateImageUI() {
    if (!elements.reversePrompt.value) return;
    const button = elements.generateImageButton;
    button.disabled = true;
    button.classList.add("pixel-btn", "loading");
    const original = button.textContent;
    button.textContent = "生成中…";
    elements.generationBox.classList.remove("hidden");
    elements.generationActions.classList.add("hidden");
    elements.generationStatus.textContent = "正在生成图片…";
    elements.generationStatus.className = "eai-status loading";
    const result = await safeRuntimeMessage({
      type: "GEN_IMAGE",
      payload: { prompt: elements.reversePrompt.value }
    });
    button.disabled = false;
    button.classList.remove("loading");
    button.textContent = original;
    if (!result?.ok || !result.images?.length) {
      elements.generationStatus.textContent = result?.error || "生成失败。";
      elements.generationStatus.className = "eai-status error";
      return;
    }
    lastGeneratedImages = result.images;
    elements.generationGrid.innerHTML = result.images.map((image, index) => {
      const src = image.dataUrl || image.url;
      return `<div class="gen-card">
        <img src="${src}" alt="生成的图片 ${index + 1}" referrerpolicy="no-referrer">
        <button type="button" class="small" data-open>在新标签打开</button>
      </div>`;
    }).join("");
    elements.generationGrid.querySelectorAll("[data-open]").forEach((btn, index) => {
      btn.addEventListener("click", () => {
        const image = lastGeneratedImages[index];
        const url = image.dataUrl || image.url;
        if (url) window.open(url, "_blank");
      });
    });
    elements.generationGrid.querySelectorAll(".gen-card img").forEach(img => {
      img.style.cursor = "zoom-in";
      img.addEventListener("click", () => openLightbox(img.src));
    });
    elements.generationActions.classList.remove("hidden");
    elements.generationStatus.textContent = `已生成 ${result.images.length} 张 · 用时 ${formatMs(result.latency)}`;
    elements.generationStatus.className = "eai-status";
  }

  async function saveGeneratedToEagle() {
    if (!lastGeneratedImages.length) return;
    const button = elements.saveGeneratedButton;
    button.disabled = true;
    const original = button.textContent;
    button.textContent = "保存中…";
    elements.generationStatus.textContent = "正在保存到 Eagle…";
    elements.generationStatus.className = "eai-status loading";
    const image = lastGeneratedImages[0];
    const payload = {
      url: image.url || "",
      dataUrl: image.dataUrl || "",
      name: elements.itemName?.value || suggestNameFromCurrentState(),
      tags: tagList.filter(item => item.selected).map(item => item.text),
      annotation: `${elements.description?.value || ""}\n提示词：${elements.reversePrompt?.value || ""}`.trim(),
      folderId: elements.folder?.value || ""
    };
    const result = await safeRuntimeMessage({
      type: "EAGLE_REQUEST",
      path: "/api/item/addFromURL",
      options: { method: "POST", body: JSON.stringify({
        url: payload.dataUrl || payload.url,
        name: payload.name,
        website: imageData?.pageUrl || "",
        tags: payload.tags,
        annotation: payload.annotation,
        headers: imageData?.pageUrl ? { referer: imageData.pageUrl } : {}
      }) }
    });
    button.disabled = false;
    button.textContent = original;
    if (result?.ok) {
      elements.generationStatus.textContent = "已保存到 Eagle";
      elements.generationStatus.className = "eai-status";
    } else {
      elements.generationStatus.textContent = result?.error || "保存失败。";
      elements.generationStatus.className = "eai-status error";
    }
  }

  async function saveGeneratedLocally() {
    if (!lastGeneratedImages.length) return;
    const button = elements.saveGeneratedLocalButton;
    if (!button) return;
    button.disabled = true;
    const original = button.textContent;
    button.textContent = "保存中…";
    elements.generationStatus.textContent = "正在保存到本地…";
    elements.generationStatus.className = "eai-status loading";
    const image = lastGeneratedImages[0];
    const result = await safeRuntimeMessage({
      type: "SAVE_GENERATED_LOCAL",
      payload: {
        url: image.url || "",
        dataUrl: image.dataUrl || "",
        name: elements.itemName?.value || suggestNameFromCurrentState(),
        tags: tagList.filter(item => item.selected).map(item => item.text),
        annotation: elements.description?.value || "",
        prompt: elements.reversePrompt?.value || "",
        proportion: lastGeneratedProportion || "1:1",
        paletteHexes: lastPaletteResult ? lastPaletteResult.palette.map(c => c.hex).join(",") : "",
        index: 1
      }
    });
    button.disabled = false;
    button.textContent = original;
    if (result?.ok) {
      elements.generationStatus.textContent = `已保存到本地：${result.filename} · 共 ${result.total} 件`;
      elements.generationStatus.className = "eai-status success";
    } else {
      elements.generationStatus.textContent = result?.error || "本地保存失败。";
      elements.generationStatus.className = "eai-status error";
    }
  }

  async function saveAllGeneratedLocally() {
    if (!lastComposerImages.length) return;
    const button = elements.saveAllGeneratedLocal;
    if (!button) return;
    button.disabled = true;
    const original = button.textContent;
    button.textContent = "保存中…";
    elements.composerStatus.textContent = "正在保存到本地…";
    elements.composerStatus.className = "save-status";
    let saved = 0;
    let failed = 0;
    const proportion = buildProportionFromSize(elements.composerSize?.value || "1024x1024");
    const paletteHexes = composerPaletteHexes || "";
    for (let i = 0; i < lastComposerImages.length; i++) {
      const image = lastComposerImages[i];
      const result = await safeRuntimeMessage({
        type: "SAVE_GENERATED_LOCAL",
        payload: {
          url: image.url || "",
          dataUrl: image.dataUrl || "",
          name: elements.composerPrompt?.value?.slice(0, 30) || "创作生成",
          tags: [],
          prompt: elements.composerPrompt?.value || "",
          negativePrompt: elements.composerNegative?.value || "",
          proportion,
          paletteHexes,
          index: i + 1
        }
      });
      if (result?.ok) saved += 1; else failed += 1;
    }
    button.disabled = false;
    button.textContent = original;
    elements.composerStatus.textContent = `已保存到本地：成功 ${saved}，失败 ${failed}`;
    elements.composerStatus.className = failed ? "save-status error" : "save-status success";
  }

  function buildProportionFromSize(size) {
    const parts = (size || "1024x1024").split("x").map(Number);
    if (parts.length < 2 || !parts[0] || !parts[1]) return "1:1";
    const gcd = (a, b) => b ? gcd(b, a % b) : a;
    const g = gcd(parts[0], parts[1]);
    return `${parts[0] / g}:${parts[1] / g}`;
  }

  async function testImageConnectionUI() {
    const button = $("#testImageConnection");
    if (!button) return;
    button.disabled = true;
    const original = button.textContent;
    button.textContent = "测试中…";
    elements.settingsStatus.textContent = "正在测试生图服务…";
    elements.settingsStatus.className = "save-status";
    const result = await safeRuntimeMessage({
      type: "IMAGE_TEST",
      payload: {
        imageEndpoint: elements.imageEndpoint?.value || "",
        imageKey: elements.imageKey?.value || "",
        imageModel: elements.imageModel?.value || ""
      }
    });
    button.disabled = false;
    button.textContent = original;
    if (result?.ok) {
      elements.settingsStatus.textContent = `生图连接成功 · ${result.model} · ${result.latency}ms`;
      elements.settingsStatus.className = "save-status success";
    } else {
      elements.settingsStatus.textContent = result?.error || "生图连接失败。";
      elements.settingsStatus.className = "save-status error";
    }
  }

  function escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[char]));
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
    elements.saveButton.classList.add("loading");
    elements.saveStatus.textContent = "正在保存到 Eagle…";
    elements.saveStatus.className = "save-status";
    const tags = tagList.filter(item => item.selected).map(item => item.text);
    const syncPalette = elements.paletteBar.querySelector("#paletteSyncTags");
    if (lastPaletteResult && syncPalette && syncPalette.checked) {
      for (const tag of collectPaletteTags(lastPaletteResult, true)) {
        if (!tags.includes(tag)) tags.push(tag);
      }
    }
    const payload = {
      url: imageData.src,
      name: normalizeAssetName(elements.itemName.value) || buildShortName(imageData),
      website: imageData.pageUrl,
      tags,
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
      elements.saveButton.classList.remove("loading");
      await rememberSavedImage(imageData.src, payload.name, imageData.pageUrl);
      elements.saveStatus.textContent = `已保存 · 同步 ${payload.tags.length} 个标签`;
      elements.saveStatus.className = "save-status success";
      elements.saveButton.innerHTML = "<span>已保存</span><span>✓</span>";
      setStep(3);
      autoCloseTimer = setTimeout(() => closePanel(), 900);
    } else {
      elements.saveButton.classList.remove("loading");
      elements.saveStatus.textContent = result?.error || "保存失败。";
      elements.saveStatus.className = "save-status error";
      elements.saveButton.disabled = false;
    }
  }

  async function openBatchPanel() {
    navigateTo("batchView");
    loadFolders();
    startBatchScan();
  }

  // ---- 灵感抽卡 + 创作工作台 ----

  const DECK_AXES = [
    { key: "style", label: "风格", pool: ["极简", "复古", "赛博朋克", "莫兰迪", "自然系", "金属感", "糖果色", "暗黑", "马卡龙", "大地色", "扁平插画", "3D 渲染", "水彩", "油画", "像素风", "蒸汽波"] },
    { key: "subject", label: "主体", pool: ["城市街景", "人物肖像", "动物", "植物花卉", "建筑", "交通工具", "产品静物", "自然风景", "食物", "抽象图形"] },
    { key: "composition", label: "构图", pool: ["居中构图", "三分法", "对称构图", "对角线构图", "框架式构图", "留白构图", "俯视", "仰视", "特写", "广角"] },
    { key: "color", label: "色彩", pool: ["暖色调", "冷色调", "高饱和", "低饱和", "高对比", "邻近色", "互补色", "单色系", "黑白灰", "粉彩"] },
    { key: "motion", label: "动态", pool: ["动感", "静止", "流动感", "轨迹光绘", "粒子飘散", "风吹动", "奔跑", "悬浮", "长时间曝光", "镜头运动"] }
  ];
  const deckState = DECK_AXES.map(axis => ({ key: axis.key, locked: false, chosen: "" }));
  let deckLoaded = false;
  let composerPaletteHexes = "";
  let lastComposerImages = [];

  async function loadDeckKeywords() {
    const result = await safeRuntimeMessage({ type: "GET_ASSETS", payload: { kind: "keywords" } });
    const keywords = result?.ok ? (result.assets || []).map(k => k.text).filter(k => k.length <= 12) : [];
    for (const axis of DECK_AXES) {
      axis.fullPool = [...new Set([...axis.pool, ...keywords])];
    }
    deckLoaded = true;
  }

  async function openComposerPanel() {
    navigateTo("composerView");
    if (!deckLoaded) await loadDeckKeywords();
    loadComposerPalettes();
    if (elements.composerCanvas) elements.composerCanvas.classList.remove("hidden");
    elements.composerGrid.innerHTML = "";
    elements.composerActions.classList.add("hidden");
    updateComposerPrompt();
  }

  async function loadComposerPalettes() {
    const result = await safeRuntimeMessage({ type: "GET_ASSETS", payload: { kind: "palettes" } });
    const palettes = result?.ok ? (result.assets || []) : [];
    elements.composerPalette.innerHTML = '<option value="">不引用色卡</option>' + palettes.map((p, i) =>
      `<option value="${i}">${escapeHtml(p.hexes || `色卡 ${i + 1}`)}${p.keywords && p.keywords.length ? " · " + escapeHtml(p.keywords.slice(0, 4).join("/")) : ""}</option>`
    ).join("");
  }

  function loadComposerPaletteHexes() {
    composerPaletteHexes = "";
    const value = elements.composerPalette.value;
    if (!value) { updateComposerPrompt(); return; }
    safeRuntimeMessage({ type: "GET_ASSETS", payload: { kind: "palettes" } }).then(result => {
      const palettes = result?.ok ? (result.assets || []) : [];
      const picked = palettes[Number(value)];
      if (picked) {
        composerPaletteHexes = picked.hexes || "";
        const words = (picked.keywords || []).slice(0, 5).join(", ");
        if (composerPaletteHexes) {
          const promptEl = elements.composerPrompt;
          const base = promptEl.value.replace(/\n\n?【引用色卡】.*$/s, "");
          promptEl.value = `${base}\n\n【引用色卡】${composerPaletteHexes}${words ? `（${words}）` : ""}`;
        }
      }
      updateComposerPrompt();
    });
  }

  function rerollDeck() {
    const chosen = new Set(DECK_AXES.filter(a => a.locked && a.chosen).map(a => a.chosen));
    for (const axis of DECK_AXES) {
      if (axis.locked) continue;
      const pool = (axis.fullPool || axis.pool).filter(w => !chosen.has(w));
      const safePool = pool.length ? pool : (axis.fullPool || axis.pool);
      axis.chosen = safePool[Math.floor(Math.random() * safePool.length)];
      chosen.add(axis.chosen);
    }
    renderDeck();
    updateComposerPrompt();
  }

  function renderDeck() {
    elements.deckAxes.innerHTML = DECK_AXES.map((axis, index) => `
      <div class="deck-axis">
        <span class="deck-axis-label">${axis.label}</span>
        <span class="deck-chip" data-axis="${index}">${escapeHtml(axis.chosen || "—")}</span>
        <button type="button" class="small deck-lock" data-axis="${index}" title="${axis.locked ? "取消锁定" : "锁定此词"}">${axis.locked ? "已锁" : "锁定"}</button>
      </div>`).join("");
    elements.deckAxes.querySelectorAll(".deck-lock").forEach(btn => {
      btn.addEventListener("click", () => {
        const axis = DECK_AXES[Number(btn.dataset.axis)];
        axis.locked = !axis.locked;
        rerollDeck();
      });
    });
    elements.deckAxes.querySelectorAll(".deck-chip").forEach(chip => {
      chip.addEventListener("click", () => {
        const axis = DECK_AXES[Number(chip.dataset.axis)];
        axis.locked = true;
        rerollDeck();
      });
    });
  }

  function buildComposerPrompt() {
    const parts = DECK_AXES.filter(a => a.chosen).map(a => a.chosen);
    const body = elements.composerBody.value.trim();
    if (body) parts.unshift(body);
    let prompt = parts.join(", ");
    if (composerPaletteHexes) {
      prompt += `\n\n【引用色卡】${composerPaletteHexes}`;
    }
    return prompt.trim();
  }

  function updateComposerPrompt() {
    const prompt = buildComposerPrompt();
    elements.composerPrompt.value = prompt;
    const count = Number(elements.composerCount.value) || 1;
    const proportion = buildProportionFromSize(elements.composerSize.value);
    elements.promptCost.textContent = `预估 ${count} 次生图调用 · ${proportion}`;
    elements.composerCanvasLabel.textContent = proportion;
  }

  async function composerGenerate() {
    const prompt = elements.composerPrompt.value.trim();
    if (!prompt) {
      elements.composerStatus.textContent = "提示词为空，请先抽卡或填写正文。";
      elements.composerStatus.className = "save-status error";
      return;
    }
    const button = elements.composerGenerate;
    button.disabled = true;
    const original = button.innerHTML;
    button.innerHTML = "<span>生成中…</span><span>→</span>";
    elements.composerStatus.textContent = "正在生成…";
    elements.composerStatus.className = "save-status";
    elements.composerActions.classList.add("hidden");
    const count = Math.max(1, Math.min(4, Number(elements.composerCount.value) || 1));
    const result = await safeRuntimeMessage({
      type: "GEN_IMAGE",
      payload: {
        prompt,
        size: elements.composerSize.value,
        count,
        negativePrompt: elements.composerNegative.value.trim()
      }
    });
    button.disabled = false;
    button.innerHTML = original;
    if (!result?.ok || !result.images?.length) {
      elements.composerStatus.textContent = result?.error || "生成失败。";
      elements.composerStatus.className = "save-status error";
      return;
    }
    lastComposerImages = result.images;
    elements.promptCost.textContent = `预估 ${count} 次生图调用 · 已生成 ${result.images.length} 张`;
    elements.composerCanvas.classList.add("hidden");
    elements.composerGrid.innerHTML = result.images.map((image, index) => `
      <div class="composer-card">
        <img src="${image.dataUrl || image.url}" alt="生成的图片 ${index + 1}" referrerpolicy="no-referrer">
        <button type="button" class="small" data-open>新标签打开</button>
      </div>`).join("");
    elements.composerGrid.querySelectorAll("[data-open]").forEach((btn, index) => {
      btn.addEventListener("click", () => {
        const url = lastComposerImages[index]?.dataUrl || lastComposerImages[index]?.url;
        if (url) window.open(url, "_blank");
      });
    });
    elements.composerGrid.querySelectorAll(".composer-card img").forEach(img => {
      img.style.cursor = "zoom-in";
      img.addEventListener("click", () => openLightbox(img.src));
    });
    elements.composerActions.classList.remove("hidden");
    elements.composerStatus.textContent = `已生成 ${result.images.length} 张 · 用时 ${formatMs(result.latency)}`;
    elements.composerStatus.className = "save-status success";
  }

  async function saveAllGeneratedToEagle() {
    if (!lastComposerImages.length) return;
    elements.composerStatus.textContent = "正在保存到 Eagle…";
    elements.composerStatus.className = "save-status";
    let saved = 0;
    let failed = 0;
    for (const image of lastComposerImages) {
      const name = `AI ${new Date().toISOString().slice(5, 10)}-${Math.random().toString(36).slice(2, 6)}`;
      const result = await safeRuntimeMessage({
        type: "EAGLE_REQUEST",
        path: "/api/item/addFromURL",
        options: { method: "POST", body: JSON.stringify({
          url: image.dataUrl || image.url,
          name,
          website: imageData?.pageUrl || "",
          tags: [],
          annotation: `提示词：${elements.composerPrompt.value}`,
          headers: imageData?.pageUrl ? { referer: imageData.pageUrl } : {}
        }) }
      });
      if (result?.ok) saved += 1; else failed += 1;
    }
    elements.composerStatus.textContent = `保存完成：成功 ${saved}，失败 ${failed}`;
    elements.composerStatus.className = failed ? "save-status error" : "save-status success";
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

  function pickBestPageVideo() {
    let best = null;
    let bestScore = -1;
    for (const video of document.querySelectorAll("video")) {
      const src = video.currentSrc || video.src || "";
      const poster = video.poster || "";
      if (!src && !poster) continue;
      const rect = video.getBoundingClientRect();
      const area = Math.max(0, Math.min(rect.right, innerWidth) - Math.max(rect.left, 0))
        * Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0));
      const playing = !video.paused && !video.ended && video.currentTime > 0;
      const score = (playing ? 1e12 : 0) + area;
      if (score > bestScore) {
        bestScore = score;
        best = { src, poster: poster ? upgradeImageSrcForPage(poster) : "" };
      }
    }
    return best;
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
    // 视频一律跳过 AI 识别；真实地址解析（直链/嗅探 mp4/m3u8/封面兜底）在 background 完成
    setBatchItemState(item, "saving", "抓取中");
    const result = await safeRuntimeMessage({
      type: "SAVE_VIDEO_REQUEST",
      payload: { src: item.src, poster: item.thumb, pageUrl: item.pageUrl, pageTitle: item.pageTitle, folderId: elements.folder?.value || "" }
    });
    if (result?.ok) {
      await rememberSavedImage(item.src || item.thumb, item.pageTitle, item.pageUrl);
      const viaText = { video: "已存视频", hls: "已存视频", poster: "已存封面" }[result.via] || "已保存";
      setBatchItemState(item, "done", viaText);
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

  function toggleMaximize() {
    if (!host) return;
    host.classList.toggle("eai-maximized");
    const shadow = host.shadowRoot;
    const btn = shadow && shadow.querySelector("#maximize");
    if (btn) btn.title = host.classList.contains("eai-maximized") ? "还原面板" : "最大化";
  }

  // ---- lightbox 预览 ----

  let lightboxScale = 1, lightboxTX = 0, lightboxTY = 0;
  let lightboxDragStartX = 0, lightboxDragStartY = 0, lightboxDragging = false;

  function openLightbox(src) {
    if (!elements.lightbox || !elements.lightboxImg) return;
    elements.lightboxImg.src = src;
    lightboxScale = 1;
    lightboxTX = 0;
    lightboxTY = 0;
    applyLightboxTransform();
    elements.lightbox.classList.remove("hidden");
  }

  function closeLightbox() {
    if (!elements.lightbox) return;
    elements.lightbox.classList.add("hidden");
    elements.lightboxImg.src = "";
    lightboxDragging = false;
  }

  function applyLightboxTransform() {
    elements.lightboxImg.style.transform = `translate3d(${lightboxTX}px,${lightboxTY}px,0) scale(${lightboxScale})`;
  }

  function zoomLightbox(event) {
    event.preventDefault();
    const delta = event.deltaY > 0 ? -0.15 : 0.15;
    lightboxScale = Math.max(0.2, Math.min(4, lightboxScale + delta));
    applyLightboxTransform();
  }

  function startLightboxDrag(event) {
    lightboxDragging = true;
    lightboxDragStartX = event.clientX - lightboxTX;
    lightboxDragStartY = event.clientY - lightboxTY;
    const onMove = ev => {
      if (!lightboxDragging) return;
      lightboxTX = ev.clientX - lightboxDragStartX;
      lightboxTY = ev.clientY - lightboxDragStartY;
      applyLightboxTransform();
    };
    const onUp = () => {
      lightboxDragging = false;
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
    };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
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
      if (host.classList.contains("eai-maximized")) return;
      const rect = host.getBoundingClientRect();
      startX = event.clientX; startY = event.clientY;
      startLeft = rect.left; startTop = rect.top;
      host.style.right = "auto";
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener("pointermove", event => {
      if (!handle.hasPointerCapture(event.pointerId)) return;
      if (host.classList.contains("eai-maximized")) return;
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
      grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"></rect><rect x="14" y="3" width="7" height="7" rx="1.5"></rect><rect x="3" y="14" width="7" height="7" rx="1.5"></rect><rect x="14" y="14" width="7" height="7" rx="1.5"></rect>',
      expand: '<path d="M15 3h6v6"></path><path d="M9 21H3v-6"></path><path d="M21 3l-7 7"></path><path d="M3 21l7-7"></path>',
      composer: '<path d="M4 19V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14"></path><path d="M2 19h20"></path><path d="M9 8l3 3 3-3"></path><path d="M12 11v5"></path>',
      palette: '<circle cx="8" cy="10" r="2"></circle><circle cx="12" cy="6" r="2"></circle><circle cx="16" cy="14" r="2"></circle><path d="M12 3C7 3 3 7 3 12s4 9 9 9c3 0 5.7-1.5 7.3-3.8L12 12"></path>'
    };
    return `<svg ${attrs}>${paths[name] || ""}</svg>`;
  }

  function quickStyles() {
    return `
      :host{color:#171916}
      *{box-sizing:border-box}
      .quick{display:flex;align-items:center;gap:4px;padding:4px;border:1px solid #dfe3da;border-radius:999px;background:rgba(255,255,255,.94);box-shadow:0 12px 34px #1113;backdrop-filter:blur(14px);transform:translateY(-4px);opacity:0;transition:opacity .16s cubic-bezier(.16,1,.3,1),transform .16s cubic-bezier(.16,1,.3,1)}
      :host(.visible) .quick{opacity:1;transform:translateY(0)}
      button{width:32px;height:32px;display:grid;place-items:center;border:1px solid #dfe3da;border-radius:50%;background:#fff;color:#171916;cursor:pointer;touch-action:manipulation;transition:.16s cubic-bezier(.16,1,.3,1)}
      button:hover{border-color:#171916;box-shadow:0 6px 16px #1112}
      button#quickAi{background:#171916;color:#fff;border-color:#171916}
      svg{width:16px;height:16px;flex:none}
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
      /* === Main View (workspace) === */
      .body{flex:1;min-height:0;padding:12px 14px 16px;overflow:auto}.body::-webkit-scrollbar{width:8px}.body::-webkit-scrollbar-thumb{background:#d5dbc9;border-radius:999px;border:2px solid var(--paper)}
      #mainView{padding:12px;display:grid;grid-template-columns:minmax(0,42%) minmax(0,58%);grid-template-rows:minmax(0,1fr);gap:10px;overflow:hidden}
      .workspace-preview{display:grid;grid-template-rows:minmax(0,1fr) auto;gap:10px;min-height:0;min-width:0}
      .workspace-preview .preview-wrap{position:relative;height:auto;border:1px solid var(--line);border-radius:14px;overflow:hidden;background:linear-gradient(135deg,#edf0e8,#fff)}
      .workspace-preview .preview-wrap img{width:100%;height:100%;object-fit:contain;display:block}
      .workspace-preview .preview-wrap span{position:absolute;left:8px;bottom:8px;max-width:78%;padding:4px 8px;border-radius:999px;background:#14180fcc;color:#fff;font-size:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .workspace-right{display:grid;grid-template-rows:minmax(0,auto) minmax(0,1fr);gap:10px;min-height:0;min-width:0}
      .workspace-section{margin:0;padding:10px;min-width:0;min-height:0;display:flex;flex-direction:column;overflow:auto;border:1px solid var(--line);border-radius:15px;background:rgba(255,255,255,.72)}
      .stepbar{display:flex;align-items:center;gap:4px;padding:8px 10px;border:1px solid var(--line);border-radius:12px;background:#fff}
      .stepbar .step{flex:1;text-align:center;padding:6px 4px;border-radius:999px;font-size:11px;font-weight:760;color:var(--muted);background:#f1f3ed;transition:.16s cubic-bezier(.16,1,.3,1)}
      .stepbar .step.is-active{background:var(--ink);color:#fff}
      .stepbar .step.is-done{background:var(--green);color:#fff}
      .section-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}.section-head h2{margin:0;font-size:13px;letter-spacing:-.02em}.section-head h2 b{display:inline-grid;place-items:center;width:22px;height:18px;margin-right:6px;border-radius:999px;background:#edf6d6;color:var(--green);font:850 9px/1 monospace}.head-actions{display:flex;align-items:center;gap:6px}.count-pill{padding:5px 8px;border-radius:999px;background:#eef2e8;color:#58614f;font-size:10px;font-weight:760}
      button,input,select,textarea{font:inherit}button{touch-action:manipulation}.small{min-height:32px;border:1px solid var(--line);background:#fff;border-radius:999px;padding:6px 10px;font-size:11px;font-weight:700;cursor:pointer;color:var(--ink);transition:.16s cubic-bezier(.16,1,.3,1)}.small:hover:not(:disabled){border-color:#b9c1ae;box-shadow:0 5px 14px #1111}.small:disabled{opacity:.5;cursor:not-allowed}
      .reuse-note{margin:-2px 0 8px;color:#6f746b;font-size:10px;line-height:1.4}.reuse-note b{color:#171916}.reuse-note.has-new-tags{color:#8a5a00}.eai-status{margin:-1px 0 8px;padding:7px 9px;border-radius:10px;background:#f1f3ed;color:var(--muted);font-size:11px;line-height:1.45}.loading:after{content:" ···";animation:pulse 1s infinite}@keyframes pulse{50%{opacity:.3}}.error{color:var(--danger)!important;background:#fff0ee!important}
      .tag-review{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin:0 0 8px}.review-chip{min-height:34px;display:flex;align-items:center;justify-content:space-between;gap:6px;padding:7px 8px;border:1px solid var(--line);border-radius:11px;background:#fff;color:#4d5549}.review-chip span{font-size:10px;font-weight:760;white-space:nowrap}.review-chip b{font-size:15px;line-height:1;font-variant-numeric:tabular-nums;color:var(--ink)}.review-reused{background:#fbfff5;border-color:#d7e4c7}.review-new{background:#fffaf0;border-color:#efd99d}.review-custom{background:#f7f8f3}.review-risk{grid-column:1 / -1;margin-top:-1px;padding:7px 8px;border:1px solid #efc46c;border-radius:10px;background:#fff4d8;color:#7b5200;font-size:10px;line-height:1.35}
      .tags{display:flex;flex-wrap:wrap;align-content:flex-start;gap:6px;min-height:34px}#mainView .tags{flex:1;min-height:112px;overflow:auto;padding-right:2px}#mainView .tags::-webkit-scrollbar{width:6px}#mainView .tags::-webkit-scrollbar-thumb{background:#d5dbc9;border-radius:999px}.tag{min-height:28px;border:1px solid var(--line);background:#fff;padding:6px 9px;border-radius:999px;font-size:11px;line-height:1;cursor:pointer;transition:.16s cubic-bezier(.16,1,.3,1)}.tag:hover{border-color:#b8c1ad}.tag:before{content:"+ ";color:var(--soft)}.tag-reused{border-color:#d7e4c7;background:#fbfff5}.tag-new,.tag-custom{border-style:dashed}.tag-new:after,.tag-custom:after{content:"新";margin-left:5px;color:#8a5a00;font-size:9px;font-weight:800}.tag.selected{border-color:#111;background:var(--acid);box-shadow:0 2px 0 #111}.tag.selected:before{content:"✓ ";color:var(--ink)}
      .field{display:grid;gap:5px;margin-top:9px}.field>span{font-size:11px;font-weight:760;color:#2a2d27}.field small{color:var(--muted);font-weight:450}.name-row{display:grid;grid-template-columns:1fr 54px;gap:7px}.mini-button{min-height:36px;border:1px solid var(--line);border-radius:11px;background:#fff;font-size:11px;font-weight:760;cursor:pointer;transition:.16s cubic-bezier(.16,1,.3,1)}.mini-button:hover{border-color:#b8c1ad}input,select,textarea{width:100%;min-height:36px;border:1px solid var(--line);border-radius:11px;padding:8px 10px;background:#fff;outline:none;color:var(--ink);resize:vertical;transition:.16s cubic-bezier(.16,1,.3,1)}select{appearance:none;-webkit-appearance:none;cursor:pointer;padding-right:34px;background-color:#fff;background-image:linear-gradient(45deg,transparent 50%,#596251 50%),linear-gradient(135deg,#596251 50%,transparent 50%),linear-gradient(180deg,#f8faf4,#fff);background-position:calc(100% - 17px) 50%,calc(100% - 12px) 50%,0 0;background-size:5px 5px,5px 5px,100% 100%;background-repeat:no-repeat;font-weight:650;color:#262a24}select option{background:#fff;color:#171916}select:hover{border-color:#b8c1ad;box-shadow:0 5px 14px #1111}select:disabled{opacity:.55;cursor:not-allowed}textarea{line-height:1.45}#mainView textarea{min-height:62px;max-height:62px}input::placeholder,textarea::placeholder{color:#a1a79a}input:focus,select:focus,textarea:focus{border-color:var(--green);box-shadow:0 0 0 3px #c9ff3d30}
      .connection{font-size:10px;font-weight:700;padding:4px 8px;border-radius:999px;background:#e8eae5;color:var(--muted)}.connection.online{color:#476700;background:#e8fac2}.connection.offline{color:var(--danger);background:#fbe1dd}
      .duplicate-warning{margin-top:7px;padding:7px 8px;border:1px solid #efc46c;border-radius:10px;background:#fff4d8;color:#7b5200;font-size:10px;line-height:1.3;max-height:48px;overflow:auto}
      /* === Prompt / Variations / Palette / Generation === */
      .prompt-actions{display:flex;gap:6px;margin-top:6px;flex-wrap:wrap}.prompt-actions .small{min-height:28px;padding:4px 9px;font-size:10px}
      .variation-list{margin-top:8px;display:grid;gap:6px}.variation-card{border:1px solid var(--line);border-radius:11px;background:#fff;padding:8px;display:grid;gap:6px}.variation-head{display:flex;align-items:center;gap:8px;font-size:10px;font-weight:760}.variation-head span{color:var(--muted);font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.variation-prompt{font-size:10px;line-height:1.45;color:#2a2d27;background:#f5f6f1;border-radius:8px;padding:6px 8px;word-break:break-word}.variation-actions{display:flex;gap:6px}
      .palette-bar{margin-top:8px;display:flex;align-items:flex-start;gap:8px;flex-wrap:wrap}.palette-card{display:grid;gap:5px;min-width:96px;border:1px solid var(--line);border-radius:12px;background:#fff;padding:8px}.palette-top{display:flex;align-items:center;gap:7px}      .palette-swatch{position:relative;width:40px;height:40px;border-radius:10px;border:1px solid rgba(0,0,0,.12);cursor:pointer;padding:0;flex:none}
      .palette-swatch.pixel-swatch{display:grid;grid-template-columns:repeat(3,1fr);grid-template-rows:repeat(3,1fr);gap:1px;border-radius:4px;overflow:hidden;background:transparent}
      .px-micro{border-radius:1px}.palette-hex{position:absolute;left:50%;bottom:-4px;transform:translateX(-50%);padding:1px 4px;border-radius:5px;background:#14180fcc;color:#fff;font-size:8px;font-weight:700;white-space:nowrap}.palette-role{font-size:10px;font-weight:800;color:var(--ink)}.palette-kws{display:flex;gap:4px;flex-wrap:wrap}.palette-kw{display:inline-block;padding:2px 6px;border-radius:999px;background:#eef2e8;color:#58614f;font-size:9px;font-weight:700}.palette-pantone{font-size:9px;font-weight:800;color:#476700;background:#e8fac2;border-radius:6px;padding:2px 5px;display:inline-block;width:max-content}.palette-note{font-size:9px;color:var(--muted)}.palette-ops{display:grid;gap:7px;align-content:start;min-width:170px}.palette-overall{display:flex;gap:4px;flex-wrap:wrap;align-items:center}.palette-overall>span{font-size:10px;font-weight:800;color:var(--ink);margin-right:2px}.palette-sync{display:flex;align-items:center;gap:6px;font-size:10px;font-weight:700;color:var(--ink);cursor:pointer}.palette-sync input{width:13px;min-height:13px;margin:0;accent-color:var(--green)}.palette-save{min-height:36px;justify-self:start}
      .generation-box{margin-top:8px;display:grid;gap:8px;border:1px solid var(--line);border-radius:12px;background:#fff;padding:10px}.generation-head{display:flex;align-items:center;gap:8px}.generation-head b{font-size:11px}.generation-head .eai-status{margin:0;flex:1}.generation-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:8px}.gen-card{display:grid;gap:6px}.gen-card img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:10px;border:1px solid var(--line);background:#eef1e9}.gen-card .small{min-height:26px;padding:3px 8px;font-size:9px}.generation-actions{display:flex;gap:6px}
      .primary-action{background:var(--ink)!important;color:#fff!important;border-color:var(--ink)!important}
      /* === Settings View === */
      .settings-divider{height:1px;background:var(--line);margin:12px 0 10px}.settings-subtitle{font-size:11px;font-weight:800;color:var(--ink);margin-bottom:2px}.settings-subtitle small{color:var(--muted);font-weight:450;margin-left:6px}
      /* === Composer View === */
      .composer-layout{display:grid;grid-template-columns:minmax(0,44%) minmax(0,56%);gap:10px;align-content:start}.composer-section{display:grid;gap:9px;padding:11px;border:1px solid var(--line);border-radius:14px;background:rgba(255,255,255,.72);min-width:0}.composer-layout .composer-section:nth-child(1){grid-column:1;grid-row:1}.composer-layout .composer-section:nth-child(2){grid-column:1;grid-row:2}      .composer-layout .composer-section:nth-child(3){grid-column:2;grid-row:1 / 3}
      /* deck / composer widgets */
      .deck-note{font-size:10px;color:var(--muted);line-height:1.45}.deck-axes{display:grid;gap:6px}.deck-axis{display:flex;align-items:center;gap:6px}.deck-axis-label{width:34px;flex:none;font-size:10px;font-weight:800;color:var(--muted)}.deck-chip{flex:1;min-width:0;padding:6px 8px;border:1px solid var(--line);border-radius:999px;background:#fff;font-size:11px;font-weight:760;cursor:pointer;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.deck-chip:hover{border-color:var(--ink)}.deck-lock{min-height:26px;padding:3px 8px;font-size:10px}.prompt-rows{display:grid;grid-template-columns:1fr 1fr;gap:8px}.composer-final{display:grid;gap:8px}.composer-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px}.composer-card{display:grid;gap:6px}.composer-card img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:10px;border:1px solid var(--line);background:#eef1e9}.composer-card .small{min-height:26px;padding:3px 8px;font-size:9px}
      .composer-canvas{min-height:100px;display:flex;align-items:center;justify-content:center;border:2px dashed var(--line);border-radius:14px;color:var(--muted);font-size:13px;font-weight:700}.composer-canvas.hidden{display:none!important}
      /* === Palette View === */
      .palette-view-layout{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px}.palette-view-section{display:grid;gap:9px;padding:11px;border:1px solid var(--line);border-radius:14px;background:rgba(255,255,255,.72);align-content:start}.palette-extract-result{display:grid;gap:8px}.palette-vw-item{display:flex;gap:10px;padding:8px;border:1px solid var(--line);border-radius:11px;background:#fff}.palette-vw-swatch{position:relative;width:48px;height:48px;border-radius:10px;border:1px solid rgba(0,0,0,.12);flex:none}
.palette-vw-swatch.pixel-swatch{display:grid;grid-template-columns:repeat(3,1fr);grid-template-rows:repeat(3,1fr);gap:1px;border-radius:4px;overflow:hidden;background:transparent}.palette-vw-hex{position:absolute;left:50%;bottom:-4px;transform:translateX(-50%);padding:1px 4px;border-radius:5px;background:#14180fcc;color:#fff;font-size:8px;font-weight:700;white-space:nowrap}.palette-vw-meta{display:grid;gap:4px;min-width:0}.palette-vw-role{font-size:10px;font-weight:800}.palette-vw-kws{display:flex;gap:3px;flex-wrap:wrap}.palette-vw-overall{display:flex;gap:4px;flex-wrap:wrap;align-items:center;padding:6px 0;border-top:1px solid var(--line)}.palette-vw-ops{margin-top:4px}.palette-history-list{display:grid;gap:6px;max-height:400px;overflow:auto}
      .lightbox{position:absolute;inset:0;z-index:9999;background:rgba(0,0,0,.92);display:flex;align-items:center;justify-content:center;overflow:hidden;cursor:grab}
      .lightbox.hidden{display:none!important}
      .lightbox img{max-width:94%;max-height:94%;object-fit:contain;transform-origin:center;transition:transform .12s ease;user-select:none;pointer-events:auto}
      .lightbox-controls{position:absolute;top:14px;right:14px;display:flex;gap:8px;z-index:1}
      .lightbox-controls .small{min-height:32px;padding:6px 12px;background:rgba(255,255,255,.14);color:#fff;border-color:rgba(255,255,255,.2)}
      .save{width:100%;min-height:42px;margin-top:auto;padding:11px 13px;display:flex;align-items:center;justify-content:space-between;border:0;border-radius:12px;background:var(--ink);color:#fff;font-weight:800;cursor:pointer;transition:.16s cubic-bezier(.16,1,.3,1)}.save:hover:not(:disabled){transform:translateY(-1px);box-shadow:0 10px 22px #1113}.save:disabled{opacity:.45;cursor:not-allowed}.save-status{min-height:18px;padding-top:6px;color:var(--muted);font-size:10px;line-height:1.35}.save-status.success{color:#527400}.save-status.error{color:var(--danger)}
      .view-title{display:flex;align-items:center;gap:10px;margin-bottom:12px}.view-title button{width:34px;height:34px;display:grid;place-items:center;border:1px solid var(--line);border-radius:50%;background:#fff;cursor:pointer}.view-title h2{margin:3px 0 0;font-size:17px;letter-spacing:-.03em}.settings-row{display:grid;grid-template-columns:1fr 90px;gap:9px}.dimension-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}.dimension-pill{min-height:30px;display:flex;align-items:center;gap:6px;padding:6px 8px;border:1px solid var(--line);border-radius:999px;background:#fff;font-size:10px;font-weight:760;cursor:pointer;transition:.16s cubic-bezier(.16,1,.3,1)}.dimension-pill:hover{border-color:#b8c1ad;box-shadow:0 5px 12px #1111}.dimension-pill input{width:13px;min-height:13px;margin:0;accent-color:var(--green)}.dimension-pill:has(input:checked){border-color:var(--ink);background:var(--green);box-shadow:0 2px 0 var(--ink)}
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
      @media (max-width: 680px),(max-height: 620px){#mainView{height:auto;display:block;overflow:auto}.body{overflow:auto}#mainView .preview-wrap{height:180px}.workspace-preview,.workspace-right{display:block;overflow:visible}.workspace-section{margin-top:12px;display:block;overflow:visible}#mainView .tags{max-height:none;overflow:visible}#mainView textarea{min-height:74px;max-height:none}.save{margin-top:14px}}
      :host(.eai-minimized){height:66px!important}
      :host(.eai-minimized) .body{display:none}
      :host(.eai-minimized) .panel{height:66px}
      :host(.eai-maximized){top:0!important;right:0!important;left:0!important;bottom:0!important;width:100vw!important;height:100vh!important}
      :host(.eai-maximized) .panel{border-radius:0;border:0}
      :host(.eai-maximized) .header{cursor:default}
      /* === 3x3 Pixel Grid (SwiftPixelGrid) === */
      .pixel-loading{display:inline-grid;grid-template-columns:repeat(3,18px);grid-template-rows:repeat(3,18px);gap:2px;width:max-content;height:max-content;vertical-align:middle;margin-right:6px}
      .pixel-loading .px-cell{width:18px;height:18px;border-radius:3px;background:var(--green);opacity:0.95;will-change:opacity}
      .pixel-loading .px-cell:nth-child(1){animation:px-ember 1.6s 0s infinite alternate}
      .pixel-loading .px-cell:nth-child(2){animation:px-ember 1.6s .10s infinite alternate}
      .pixel-loading .px-cell:nth-child(3){animation:px-ember 1.6s .02s infinite alternate}
      .pixel-loading .px-cell:nth-child(4){animation:px-ember 1.6s .22s infinite alternate}
      .pixel-loading .px-cell:nth-child(5){animation:px-ember 1.6s .34s infinite alternate}
      .pixel-loading .px-cell:nth-child(6){animation:px-ember 1.6s .18s infinite alternate}
      .pixel-loading .px-cell:nth-child(7){animation:px-ember 1.6s .42s infinite alternate}
      .pixel-loading .px-cell:nth-child(8){animation:px-ember 1.6s .28s infinite alternate}
      .pixel-loading .px-cell:nth-child(9){animation:px-ember 1.6s .06s infinite alternate}
      @keyframes px-ember{0%,100%{opacity:0.95}12%{opacity:0.25}24%{opacity:0.95}36%{opacity:0.15}48%{opacity:0.8}60%{opacity:0.3}72%{opacity:0.95}84%{opacity:0.2}96%{opacity:0.7}}
      /* pixel swatch (color palette) */
      .pixel-swatch-grid{display:grid;grid-template-columns:repeat(3,1fr);grid-template-rows:repeat(3,1fr);gap:1px;border-radius:3px;overflow:hidden}
      /* button micro-interaction bloom */
      button.pixel-btn:active{box-shadow:0 0 0 4px var(--green)22,0 0 12px var(--green)44!important}
      .pixel-btn.loading{position:relative;overflow:hidden}
      .pixel-btn.loading::after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,transparent,rgba(255,255,255,.25)50%,transparent) no-repeat;animation:px-shimmer .8s infinite}
      @keyframes px-shimmer{0%{transform:translateX(-100%)}100%{transform:translateX(100%)}}
    `;
  }
})();
