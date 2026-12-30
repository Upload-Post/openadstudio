# OpenAdStudio for many people at one address: `openadstudio serve` (docs/server.md). It installs nothing, runs no AI
# model and needs no ffmpeg, so all there is in here is Node and its own files. What draws and cuts the videos, for whoever
# has no computer to do it on, is another image: Dockerfile.workshop.
#
#   docker build -t openadstudio .
#   docker run -d --name openadstudio --stop-timeout 30 -v openadstudio:/data -p 127.0.0.1:4520:4520 \
#     -e OPENADSTUDIO_URL=https://ads.example.com -e OPENADSTUDIO_SECRET=... -e OPENADSTUDIO_BEHIND_PROXY=1 openadstudio
FROM node:22-bookworm-slim

# The files are root's and whoever runs them is not, so the server cannot change its own code.
WORKDIR /app
COPY package.json LICENSE ./
COPY bin ./bin
COPY server ./server
COPY agent ./agent
COPY assets ./assets
COPY web ./web

# Everything that has to stay is in /data. A new volume takes its owner from here; a folder of the machine that is put in
# its place has to belong to 1000:1000, who is `node` in here.
RUN install -d -m 700 -o node -g node /data
VOLUME /data
USER node

ENV OPENADSTUDIO_HOST=0.0.0.0 OPENADSTUDIO_PORT=4520 OPENADSTUDIO_DATA=/data
EXPOSE 4520

# There is no curl in here. A server that starts on a large bucket or a slow disk has a minute for it.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 CMD ["node", "--disable-sigusr1", "-e", "fetch('http://127.0.0.1:' + process.env.OPENADSTUDIO_PORT + '/healthz').then((answer) => process.exit(answer.ok ? 0 : 1), () => process.exit(1))"]

# Without a shell in between, so that it hears when it is told to stop. It then lets what is on its way end, which takes up
# to 26 seconds: whoever stops it has to wait for 30 (--stop-timeout, or `docker stop -t 30`). No signal opens Node's
# debugger in it, nor in the one above: each can read all that is in /data.
CMD ["node", "--disable-sigusr1", "bin/openadstudio.mjs", "serve"]
