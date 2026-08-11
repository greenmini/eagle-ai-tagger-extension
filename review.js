let imageData = null;
let tagList = [];
let autoNameValue = "";
let itemNameTouched = false;

const preview = document.querySelector("#preview");
const sourceEl = document.querySelector("#source");
const tagsEl = document.querySelector("#tags");
const analysisStatus = document.querySelector("#analysisStatus");
const analyzeButton = document.querySelector("#analyzeButton");
const analysisText = document.querySelector("#analysisText");
const pixelLoading = document.querySelector("#pixelLoading");
const saveButton = document.querySelector("#saveButton");
const saveStatus = document.querySelector("#saveStatus");
const folderSelect = document.querySelector("#folder");
const itemNameInput = document.querySelector("#itemName");
const customTagInput = document.querySelector("#customTag");
const descriptionInput = document.querySelector("#description");
const reversePromptInput = document.querySelector("#reversePrompt");
const copyPromptButton = document.querySelector("#copyPromptButton");
const copyDescriptionButton = document.querySelector("#copyDescriptionButton");
const eagleState = document.querySelector("#eagleState");
const autoNameButton = document.querySelector("#autoNameButton");

document.querySelector("#settingsButton").addEventListener("click", () => chrome.runtime.openOptionsPage());
analyzeButton.addEventListener("click", analyze);
saveButton.addEventListener("click", saveToEagle);
autoNameButton.addEventListener("click", () => applyAutoName(suggestNameFromCurrentState(), true));
copyPromptButton.addEventListener("click", () => copyText(reversePromptInput.value, copyPromptButton, "已复制提示词"));
copyDescriptionButton.addEventListener("click", () => copyText(descriptionInput.value, copyDescriptionButton, "已复制描述"));
itemNameInput.addEventListener("input", () => {
  itemNameTouched = normalizeAssetName(itemNameInput.value) !== normalizeAssetName(autoNameValue);
});
customTagInput.addEventListener("keydown", event => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  const values = customTagInput.value.split(/[,，]/).map(value => value.trim()).filter(Boolean);
  values.forEach(value => addTag(value, true));
  customTagInput.value = "";
});

(async () => {
  const stored = await chrome.storage.session.get("pendingImage");
  imageData = stored.pendingImage;
  if (!imageData?.src) {
    analysisText.textContent = "没有收到图片，请回到网页重新选择。";
    analysisStatus.classList.add("error");
    return;
  }
  preview.src = imageData.src;
  sourceEl.textContent = safeHost(imageData.pageUrl);
  autoNameValue = buildShortName(imageData);
  itemNameInput.value = autoNameValue;
  analysisText.textContent = "点「开始识别」分析这张图。识别前不消耗 token。";
  analysisStatus.className = "status";
  await loadFolders();
})();

async function analyze() {
  if (!imageData) return;
  analyzeButton.disabled = true;
  pixelLoading.classList.remove("hidden");
  analysisText.textContent = "AI 正在读图…";
  analysisStatus.className = "status loading";
  tagsEl.innerHTML = "";
  tagList = [];
  const result = await chrome.runtime.sendMessage({
    type: "AI_ANALYZE",
    payload: { imageUrl: imageData.src, pageTitle: imageData.pageTitle }
  });
  analyzeButton.disabled = false;
  if (!result?.ok) {
    pixelLoading.classList.add("hidden");
    analysisText.textContent = result?.error || "识别失败。";
    analysisStatus.className = "status error";
    return;
  }
  result.tags.forEach(tag => addTag(tag, true));
  descriptionInput.value = result.description || "";
  copyDescriptionButton.disabled = !result.description;
  reversePromptInput.value = result.reversePrompt || "";
  copyPromptButton.disabled = !result.reversePrompt;
  applyAutoName(result.name || suggestNameFromCurrentState(), false);
  analyzeButton.textContent = "重新识别";
  pixelLoading.classList.add("hidden");
  analysisText.textContent = "点选要同步到 Eagle 的标签";
  analysisStatus.className = "status";
}

function addTag(text, selected) {
  if (tagList.some(item => item.text === text)) return;
  const item = { text, selected };
  tagList.push(item);
  const button = document.createElement("button");
  button.className = `tag ${selected ? "selected" : ""}`;
  button.textContent = text;
  button.addEventListener("click", () => {
    item.selected = !item.selected;
    button.classList.toggle("selected", item.selected);
  });
  tagsEl.append(button);
}

async function loadFolders() {
  const result = await chrome.runtime.sendMessage({ type: "EAGLE_REQUEST", path: "/api/folder/list" });
  if (!result?.ok) {
    eagleState.textContent = "未连接";
    eagleState.className = "connection offline";
    saveStatus.textContent = result?.error || "";
    return;
  }
  eagleState.textContent = "已连接";
  eagleState.className = "connection online";
  appendFolders(result.data || [], 0);
  saveButton.disabled = false;
}

function appendFolders(folders, depth) {
  for (const folder of folders) {
    const option = document.createElement("option");
    option.value = folder.id;
    option.textContent = `${"　".repeat(depth)}${depth ? "↳ " : ""}${folder.name}`;
    folderSelect.append(option);
    appendFolders(folder.children || [], depth + 1);
  }
}

async function saveToEagle() {
  saveButton.disabled = true;
  saveStatus.textContent = "正在保存到 Eagle…";
  saveStatus.className = "save-status";
  const payload = {
    url: imageData.src,
    name: normalizeAssetName(itemNameInput.value) || buildShortName(imageData),
    website: imageData.pageUrl,
    tags: tagList.filter(item => item.selected).map(item => item.text),
    annotation: buildEagleAnnotation(descriptionInput.value, reversePromptInput.value),
    headers: imageData.pageUrl ? { referer: imageData.pageUrl } : {}
  };
  if (folderSelect.value) payload.folderId = folderSelect.value;
  const result = await chrome.runtime.sendMessage({
    type: "EAGLE_REQUEST",
    path: "/api/item/addFromURL",
    options: { method: "POST", body: JSON.stringify(payload) }
  });
  if (result?.ok) {
    saveStatus.textContent = `已保存 · 同步 ${payload.tags.length} 个标签`;
    saveStatus.className = "save-status success";
    saveButton.innerHTML = "<span>已保存</span><span>✓</span>";
  } else {
    saveStatus.textContent = result?.error || "保存失败。";
    saveStatus.className = "save-status error";
    saveButton.disabled = false;
  }
}

function nameFromUrl(url) {
  try {
    const part = new URL(url).pathname.split("/").filter(Boolean).pop() || "网页图片";
    return decodeURIComponent(part).replace(/\.[a-z0-9]{2,5}$/i, "") || "网页图片";
  } catch {
    return "网页图片";
  }
}

function buildShortName(payload = {}) {
  const source = payload.alt || payload.pageTitle || nameFromUrl(payload.src);
  return shortenName(source, selectedTags());
}

function buildEagleAnnotation(description, reversePrompt) {
  const parts = [];
  const desc = String(description || "").trim();
  const prompt = String(reversePrompt || "").trim();
  if (desc) parts.push(desc);
  if (prompt) parts.push(`提示词：${prompt}`);
  return parts.join("\n");
}

function suggestNameFromCurrentState() {
  if (tagList.length) return shortenName(selectedTags().slice(0, 4).join(" "), selectedTags());
  return buildShortName(imageData || {});
}

function applyAutoName(name, force) {
  const clean = normalizeAssetName(name) || buildShortName(imageData || {});
  if (!force && itemNameTouched) return;
  autoNameValue = clean;
  itemNameInput.value = clean;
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
    return base.replace(/\s+/g, "").replace(/(.{1,18}).*/, "$1").trim() || "网页图片";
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

function safeHost(url) {
  try { return new URL(url).hostname; } catch { return "网页图片"; }
}

async function copyText(text, button, successText) {
  try {
    await navigator.clipboard.writeText(String(text || ""));
    const original = button.textContent;
    button.textContent = "✓";
    setTimeout(() => { button.textContent = original; }, 1400);
    if (analysisText) {
      analysisText.textContent = successText;
      analysisStatus.className = "status";
    }
  } catch {
    if (analysisText) {
      analysisText.textContent = "复制失败，请手动复制。";
      analysisStatus.className = "status error";
    }
  }
}
