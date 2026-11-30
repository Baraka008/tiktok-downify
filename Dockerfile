FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-pip ffmpeg \
  && python3 -m pip install --break-system-packages --no-cache-dir yt-dlp \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json ./
COPY server.js ./
COPY public ./public
RUN mkdir -p /app/downloads

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV YTDLP_PATH=/usr/local/bin/yt-dlp
EXPOSE 3000
CMD ["npm", "start"]
