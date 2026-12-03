const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";
const YTDLP = process.env.YTDLP_PATH || "yt-dlp";
const PUBLIC_DIR = path.join(__dirname, "public");
const DOWNLOADS_DIR = path.join(__dirname, "downloads");
const MAX_ACTIVE_JOBS = 2;
const MAX_JOBS = 50;
const JOB_TTL_MS = 30 * 60 * 1000;
const jobs = new Map();
const configuredHost = new URL(`http://${HOST}`).host;
const allowedOrigins = new Set([
  `http://${configuredHost}:${PORT}`,
  `http://localhost:${PORT}`,
  `http://127.0.0.1:${PORT}`,
  `http://[::1]:${PORT}`,
  ...(process.env.FRONTEND_ORIGINS || "").split(",").map((origin) => origin.trim()).filter(Boolean),
]);

fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(data));
}

function isAllowedVideoUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }

  if (url.protocol !== "https:" || url.username || url.password || url.port) {
    return false;
  }

  const host = url.hostname.toLowerCase();
  return ["youtube.com", "youtu.be", "tiktok.com"].some(
    (domain) => host === domain || host.endsWith(`.${domain}`),
  );
}

function cleanupJobs() {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of jobs) {
    if (job.updatedAt < cutoff && job.status !== "running") {
      jobs.delete(id);
    }
  }

  while (jobs.size >= MAX_JOBS) {
    const oldestFinished = [...jobs].find(([, job]) => job.status !== "running");
    if (!oldestFinished) break;
    jobs.delete(oldestFinished[0]);
  }
}

function activeJobCount() {
  return [...jobs.values()].filter((job) => job.status === "running").length;
}

async function readJson(req) {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 16_384) {
      const error = new Error("Request body is too large.");
      error.statusCode = 413;
      throw error;
    }
  }

  try {
    return JSON.parse(body);
  } catch {
    const error = new Error("Send a valid JSON request.");
    error.statusCode = 400;
    throw error;
  }
}

function updateProgress(job, chunk) {
  const text = chunk.toString();
  const match = text.match(/(\d{1,3}(?:\.\d+)?)%/);
  if (match) {
    job.progress = Math.min(100, Number(match[1]));
    job.updatedAt = Date.now();
  }
}

function startDownload(url, format) {
  cleanupJobs();
  if (activeJobCount() >= MAX_ACTIVE_JOBS) {
    return { error: "Two downloads are already running. Try again shortly.", status: 429 };
  }
  if (jobs.size >= MAX_JOBS) {
    return { error: "The download queue is full. Try again shortly.", status: 503 };
  }

  const id = randomUUID();
  const job = {
    id,
    status: "running",
    progress: 0,
    message: "Starting download…",
    fileName: null,
    updatedAt: Date.now(),
  };
  jobs.set(id, job);

  const outputTemplate = path.join(
    DOWNLOADS_DIR,
    "%(title).100B_%(id)s.%(ext)s",
  );
  const args = [
    "--no-playlist",
    "--restrict-filenames",
    "--windows-filenames",
    "--newline",
    "--print",
    "after_move:filepath",
    "-o",
    outputTemplate,
    "-f",
    format === "audio" ? "bestaudio/best" : "best",
    "--",
    url,
  ];

  let outputPath = "";
  let stderr = "";
  let child;
  try {
    child = spawn(YTDLP, args, { windowsHide: true });
  } catch (error) {
    job.status = "failed";
    job.message = error.message;
    job.updatedAt = Date.now();
    return { job };
  }

  child.stdout.on("data", (chunk) => {
    const lines = chunk.toString().split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (lines.length) outputPath = lines[lines.length - 1];
    updateProgress(job, chunk);
  });
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk.toString()).slice(-4000);
    updateProgress(job, chunk);
  });
  child.on("error", (error) => {
    job.status = "failed";
    job.message = error.code === "ENOENT"
      ? "yt-dlp was not found. Install it and make sure it is available on PATH."
      : `Could not start yt-dlp: ${error.message}`;
    job.updatedAt = Date.now();
  });
  child.on("close", (code) => {
    if (job.status !== "running") return;
    if (code !== 0) {
      job.status = "failed";
      job.message = stderr.trim().split(/\r?\n/).filter(Boolean).slice(-1)[0]
        || `yt-dlp exited with code ${code}.`;
      job.updatedAt = Date.now();
      return;
    }

    const resolvedPath = path.resolve(outputPath);
    if (
      !outputPath
      || path.dirname(resolvedPath) !== path.resolve(DOWNLOADS_DIR)
      || !fs.existsSync(resolvedPath)
      || !fs.statSync(resolvedPath).isFile()
    ) {
      job.status = "failed";
      job.message = "Download finished, but its output file could not be verified.";
      job.updatedAt = Date.now();
      return;
    }

    job.status = "completed";
    job.progress = 100;
    job.fileName = path.basename(resolvedPath);
    job.message = "Your download is ready.";
    job.updatedAt = Date.now();
  });

  return { job };
}

function serveStatic(res, fileName) {
  const filePath = path.join(PUBLIC_DIR, fileName);
  if (!fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }

  const contentTypes = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
  };
  res.writeHead(200, {
    "Content-Type": contentTypes[path.extname(filePath)] || "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'",
    "Referrer-Policy": "no-referrer",
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  }
  if (req.method === "OPTIONS") {
    if (origin && !allowedOrigins.has(origin)) return sendJson(res, 403, { error: "This website is not allowed to use the API." });
    res.writeHead(204);
    return res.end();
  }

  const requestUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  if (req.method === "GET" && requestUrl.pathname === "/") {
    return serveStatic(res, "index.html");
  }
  if (req.method === "GET" && ["/app.js", "/styles.css"].includes(requestUrl.pathname)) {
    return serveStatic(res, requestUrl.pathname.slice(1));
  }

  if (req.method === "POST" && requestUrl.pathname === "/api/preview") {
    try {
      if (origin && !allowedOrigins.has(origin)) {
        return sendJson(res, 403, { error: "Cross-origin preview requests are not allowed." });
      }
      const body = await readJson(req);
      if (!body || typeof body.url !== "string" || !isAllowedVideoUrl(body.url)) {
        return sendJson(res, 400, { error: "Enter an HTTPS link from YouTube or TikTok." });
      }

      const preview = await new Promise((resolve, reject) => {
        const child = spawn(YTDLP, [
          "--skip-download",
          "--no-playlist",
          "--no-warnings",
          "--no-call-home",
          "--print",
          "%(title)s\\t%(thumbnail)s\\t%(duration_string)s\\t%(uploader)s",
          "--",
          body.url,
        ], { windowsHide: true });
        let stdout = "";
        let stderr = "";
        let settled = false;
        const finish = (error, value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          if (error) reject(error);
          else resolve(value);
        };
        const timeout = setTimeout(() => {
          child.kill("SIGTERM");
          finish(Object.assign(new Error("Preview took too long. Try again."), { statusCode: 504 }));
        }, 25000);
        child.stdout.on("data", (chunk) => {
          stdout += chunk.toString();
          if (stdout.length > 65536) {
            child.kill("SIGTERM");
            finish(Object.assign(new Error("The video information was too large."), { statusCode: 502 }));
          }
        });
        child.stderr.on("data", (chunk) => { stderr = (stderr + chunk.toString()).slice(-2000); });
        child.on("error", (error) => finish(Object.assign(
          new Error(error.code === "ENOENT" ? "yt-dlp is not installed on the server." : "Could not start video preview."),
          { statusCode: 503 },
        )));
        child.on("close", (code) => {
          if (settled) return;
          if (code !== 0) {
            return finish(Object.assign(
              new Error("Couldn't read this video's details. Check the link and try again."),
              { statusCode: 422 },
            ));
          }
          const line = stdout.trim().split(String.fromCharCode(10)).filter(Boolean).at(-1) || "";
          const [title, thumbnail, duration, uploader] = line.split(String.fromCharCode(9));
          if (!title) return finish(Object.assign(new Error("No video details were returned for this link."), { statusCode: 422 }));
          let safeThumbnail = "";
          try {
            const parsed = new URL(thumbnail || "");
            if (parsed.protocol === "https:") safeThumbnail = parsed.href;
          } catch {}
          finish(null, {
            title: title.slice(0, 300),
            thumbnail: safeThumbnail,
            duration: (duration || "").slice(0, 40),
            uploader: (uploader || "").slice(0, 120),
          });
        });
      });
      return sendJson(res, 200, { preview });
    } catch (error) {
      return sendJson(res, error.statusCode || 400, { error: error.message });
    }
  }

  if (req.method === "POST" && requestUrl.pathname === "/api/download") {
    try {
      if (origin && !allowedOrigins.has(origin)) {
        return sendJson(res, 403, { error: "Cross-origin download requests are not allowed." });
      }
      const body = await readJson(req);
      if (!body || typeof body !== "object" || typeof body.url !== "string" || !isAllowedVideoUrl(body.url)) {
        return sendJson(res, 400, {
          error: "Enter an HTTPS link from YouTube or TikTok.",
        });
      }
      if (!["video", "audio"].includes(body.format)) {
        return sendJson(res, 400, { error: "Choose video or audio format." });
      }

      const result = startDownload(body.url, body.format);
      if (result.error) return sendJson(res, result.status, { error: result.error });
      return sendJson(res, 202, { job: result.job });
    } catch (error) {
      return sendJson(res, error.statusCode || 400, { error: error.message });
    }
  }

  const jobMatch = requestUrl.pathname.match(/^\/api\/jobs\/([0-9a-f-]{36})$/i);
  if (req.method === "GET" && jobMatch) {
    const job = jobs.get(jobMatch[1]);
    if (!job) return sendJson(res, 404, { error: "Download job not found." });
    return sendJson(res, 200, { job });
  }

  const downloadMatch = requestUrl.pathname.match(/^\/downloads\/([^/]+)$/);
  if (req.method === "GET" && downloadMatch) {
    let fileName;
    try {
      fileName = path.basename(decodeURIComponent(downloadMatch[1]));
    } catch {
      res.writeHead(404);
      return res.end("File not found");
    }
    const filePath = path.resolve(DOWNLOADS_DIR, fileName);
    if (
      filePath === path.resolve(DOWNLOADS_DIR)
      || path.dirname(filePath) !== path.resolve(DOWNLOADS_DIR)
      || !fs.existsSync(filePath)
      || !fs.statSync(filePath).isFile()
    ) {
      res.writeHead(404);
      return res.end("File not found");
    }

    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "X-Content-Type-Options": "nosniff",
    });
    return fs.createReadStream(filePath).pipe(res);
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not found");
});

server.listen(PORT, HOST, () => {
  console.log(`Video Downloader running at http://${HOST}:${PORT}`);
});
