(() => {
  const input = document.querySelector("#video-url");
  const preview = document.querySelector("#video-preview");
  const image = document.querySelector("#preview-thumbnail");
  const title = document.querySelector("#preview-title");
  const uploader = document.querySelector("#preview-uploader");
  const duration = document.querySelector("#preview-duration");
  const hint = document.querySelector("#preview-hint");
  const API_BASE = (window.CLIPDROP_API_BASE || "").replace(/\\/$/, "");
  let timer;
  let controller;
  let lastUrl = "";

  function isSupportedUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === "https:" &&
        ["youtube.com", "youtu.be", "tiktok.com"].some(host =>
          url.hostname === host || url.hostname.endsWith("." + host)
        );
    } catch { return false; }
  }

  function hidePreview() {
    preview.hidden = true;
    hint.hidden = true;
    image.removeAttribute("src");
  }

  async function loadPreview() {
    const value = input.value.trim();
    if (!value || !isSupportedUrl(value)) {
      hidePreview();
      lastUrl = "";
      return;
    }
    if (value === lastUrl) return;
    lastUrl = value;
    if (controller) controller.abort();
    controller = new AbortController();
    preview.hidden = true;
    hint.hidden = false;
    hint.textContent = "Looking up video details…";
    try {
      const response = await fetch(`${API_BASE}/api/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: value }),
        signal: controller.signal
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not preview this video.");
      if (input.value.trim() !== value) return;
      title.textContent = data.preview.title;
      uploader.textContent = data.preview.uploader ? "By " + data.preview.uploader : "Video details";
      duration.textContent = data.preview.duration || "";
      if (data.preview.thumbnail) {
        image.src = data.preview.thumbnail;
        image.hidden = false;
      } else {
        image.removeAttribute("src");
      }
      preview.hidden = false;
      hint.hidden = true;
    } catch (error) {
      if (error.name === "AbortError" || input.value.trim() !== value) return;
      preview.hidden = true;
      hint.hidden = false;
      hint.textContent = error.message;
    }
  }

  function schedulePreview() {
    clearTimeout(timer);
    lastUrl = "";
    timer = setTimeout(loadPreview, 650);
  }

  input.addEventListener("input", schedulePreview);
  input.addEventListener("paste", () => setTimeout(schedulePreview, 0));
  input.addEventListener("change", loadPreview);
  document.querySelector("#paste-button").addEventListener("click", () => {
    setTimeout(schedulePreview, 100);
  });
})();
