# MHO API. Build from this folder; app/ and utils/ sit side by side here, as the imports expect.
#
#   docker build --target development -t mho-api:dev  Project/backend
#   docker build --target production  -t mho-api:prod Project/backend   (production is also the default)
#
# Stages:
#   base         Node, the work folder and the package files
#   build        every dependency, the source, then only the production dependencies kept
#   development  every dependency plus nodemon; restarts on file changes (mount app/ and utils/ over /app)
#   production   a small image with the built folder from "build", run as the node user
#
# docker-compose.yml builds the production stage as registry.sampledge.com/my-health-opinions/backend:1.0.1,
# which is pushed to the registry and pulled by the server.

FROM node:22-alpine AS base
WORKDIR /app
ENV port=3000
COPY package.json package-lock.json* ./

FROM base AS build
RUN npm ci || npm install
# The whole folder (app, utils, package files); .dockerignore leaves out node_modules and logs.
COPY . .
# app/utils is a link to ../utils. Docker copies it as it is; rebuild it in case a checkout made it a plain file.
RUN rm -rf app/utils && ln -s ../utils app/utils
# The test suite needs MongoDB, so it is not run here. Keep only what production needs.
RUN npm prune --omit=dev

FROM base AS development
ENV NODE_ENV=development
RUN (npm ci || npm install) && npm install -g nodemon
COPY app ./app
COPY utils ./utils
COPY scripts ./scripts
RUN rm -rf app/utils && ln -s ../utils app/utils
EXPOSE 3000
CMD ["nodemon", "app/server.js"]

FROM node:22-alpine AS production
# The code runs from /srv/api, not from /app: the server's compose file puts old copies of some code files on /app/app
# (controller/Profile.js, new-module), and here they can't replace the code of this image. A new image is then all a
# deploy needs. Logs and screenshots still go to /app/app/logs and /app/uploads, where the server keeps them.
WORKDIR /srv/api
ENV NODE_ENV=production
ENV port=3000
# Copy the built folder: it holds node_modules, which a plain `COPY . .` here would not (they are dockerignored).
COPY --from=build --chown=node:node /app ./
RUN rm -rf app/logs uploads \
    && mkdir -p /app/app/logs /app/uploads/social \
    && ln -s /app/app/logs app/logs && ln -s /app/uploads uploads \
    && chown -R node:node /app && chown node:node /srv/api
USER node
EXPOSE 3000
CMD ["node", "app/server.js"]
