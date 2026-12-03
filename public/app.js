const API_BASE = (window.CLIPDROP_API_BASE || "").replace(/\\/$/, "");
const form = document.querySelector("#download-form");
const urlInput = document.querySelector("#video-url");
const pasteButton = document.querySelector("#paste-button");
const submitButton = form.querySelector('button[type="submit"]');
const errorMessage = document.querySelector("#error-message");
const jobStatus = document.querySelector("#job-status");
const jobMessage = document.querySelector("#job-message");
const jobPercent = document.querySelector("#job-percent");
const progressBar = document.querySelector("#progress-bar");
const fileLink = document.querySelector("#file-link");

pasteButton.addEventListener("click", async () => {
  try {
    urlInput.value = await navigator.clipboard.readText();
    urlInput.dispatchEvent(new Event("input", { bubbles: true }));
    urlInput.focus();
  } catch {
    errorMessage.textContent = "Clipboard access is unavailable. Paste your link into the field.";
    errorMessage.hidden = false;
  }
});

function showJob(job) {
  jobStatus.hidden = false;
  jobMessage.textContent = job.message;
  jobPercent.textContent = job.status === "running" && job.progress
    ? `${Math.round(job.progress)}%`
    : "";
  progressBar.style.width = `${job.progress || 0}%`;

  if (job.status === "completed") {
    fileLink.href = `${API_BASE}/downloads/${encodeURIComponent(job.fileName)}`;
    fileLink.hidden = false;
  }
  if (job.status === "failed") {
    errorMessage.textContent = job.message;
    errorMessage.hidden = false;
  }
}

async function watchJob(jobId) {
  while (true) {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const response = await fetch(`${API_BASE}/api/jobs/${jobId}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not check download status.");
    showJob(data.job);
    if (data.job.status !== "running") break;
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  errorMessage.hidden = true;
  jobStatus.hidden = true;
  fileLink.hidden = true;
  submitButton.disabled = true;

  const format = new FormData(form).get("format");
  try {
    const response = await fetch(`${API_BASE}/api/download`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: urlInput.value.trim(), format }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not start the download.");
    showJob(data.job);
    if (data.job.status === "running") await watchJob(data.job.id);
  } catch (error) {
    errorMessage.textContent = error.message;
    errorMessage.hidden = false;
  } finally {
    submitButton.disabled = false;
  }
});
