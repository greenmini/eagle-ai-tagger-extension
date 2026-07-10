const gallery = document.querySelector("#gallery");
const statusEl = document.querySelector("#status");
const emptyEl = document.querySelector("#empty");

document.querySelector("#settingsButton").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

(async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"]
    });
    if (!result?.images?.length) {
      statusEl.classList.add("hidden");
      emptyEl.classList.remove("hidden");
      return;
    }
    statusEl.textContent = `找到 ${result.images.length} 张图片 · 点击进入识别`;
    for (const image of result.images) {
      const button = document.createElement("button");
      button.className = "image-card";
      button.title = image.alt || `${image.width} × ${image.height}`;
      const img = document.createElement("img");
      img.src = image.src;
      img.alt = image.alt;
      img.loading = "lazy";
      img.decoding = "async";
      const meta = document.createElement("span");
      meta.textContent = `${image.width}×${image.height}`;
      button.append(img, meta);
      button.addEventListener("click", async () => {
        const payload = {
          src: image.src,
          pageUrl: result.pageUrl,
          pageTitle: result.pageTitle,
          alt: image.alt,
          capturedAt: Date.now()
        };
        await chrome.storage.session.set({ pendingImage: payload });
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ["content-ui.js"]
        });
        await chrome.tabs.sendMessage(tab.id, { type: "SHOW_EAGLE_AI_PANEL", payload });
        window.close();
      });
      gallery.append(button);
    }
  } catch (error) {
    statusEl.textContent = "无法读取这个页面。请在普通网页中使用，或右键点击图片。";
    statusEl.classList.add("error");
  }
})();
