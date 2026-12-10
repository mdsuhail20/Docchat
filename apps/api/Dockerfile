# Debian-based image: the embedding runtime ships glibc binaries, so Alpine does not work.
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY migrations ./migrations
# Download the embedding model into the image, so the first upload does not wait for it.
RUN node dist/llm/warm.js
USER node
EXPOSE 4000
CMD ["node", "dist/index.js"]
