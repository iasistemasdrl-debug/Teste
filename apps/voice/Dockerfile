FROM node:22-slim
WORKDIR /app
RUN corepack enable
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY apps/voice ./apps/voice
RUN pnpm install --frozen-lockfile --filter voice...
WORKDIR /app/apps/voice
USER node
CMD ["pnpm", "start"]
