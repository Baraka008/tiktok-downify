# Clipdrop

A local web app for saving publicly accessible YouTube and TikTok videos that you own or are authorized to download. It does not bypass logins, paywalls, or DRM.

## Requirements

- Node.js 18 or newer
- [yt-dlp](https://github.com/yt-dlp/yt-dlp) installed and available on your `PATH`

On Windows, one option is to install yt-dlp with Python:

```powershell
py -m pip install -U yt-dlp
```

If yt-dlp is installed somewhere that is not on `PATH`, set `YTDLP_PATH` to its executable path before starting the app.

## Run

```powershell
npm.cmd start
```

Then open http://127.0.0.1:3000. Downloads are saved in the app's `downloads` folder. Audio-only mode saves the best available audio stream in its original format. Video mode requests the best single-file format yt-dlp can select.

The server binds to localhost by default and allows only HTTPS links from YouTube and TikTok domains. Set `PORT` or `HOST` to override the local server address.
