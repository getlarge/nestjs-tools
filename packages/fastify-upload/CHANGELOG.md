## 0.1.13 (2026-12-31)

This was a version bump only for nestjs-tools-fastify-upload to align it with other projects, there were no code changes.

## 0.1.12 (2026-12-23)

### 🚀 Features

- support NestJS 12 ([fb84ce1](https://github.com/getlarge/nestjs-tools/commit/fb84ce1))

## 0.1.11 (2026-12-10)

This was a version bump only for nestjs-tools-fastify-upload to align it with other projects, there were no code changes.

## 0.1.10 (2026-12-05)

This was a version bump only for nestjs-tools-fastify-upload to align it with other projects, there were no code changes.

## 0.1.9 (2026-11-27)

This was a version bump only for nestjs-tools-fastify-upload to align it with other projects, there were no code changes.

## 0.1.8 (2026-09-11)

### 🚀 Features

- **nestjs-mcp-server:** stateful StreamableHTTP with pluggable session store ([b6404df](https://github.com/getlarge/nestjs-tools/commit/b6404df))
- **nestjs-mcp-server:** add McpAuthGuard and @McpScopes ([c735f1f](https://github.com/getlarge/nestjs-tools/commit/c735f1f))
- **nestjs-mcp-server:** add transport adapter selection ([4d5a11b](https://github.com/getlarge/nestjs-tools/commit/4d5a11b))
- **nestjs-mcp-server:** add McpToolRegistrar ([07baa3f](https://github.com/getlarge/nestjs-tools/commit/07baa3f))
- **nestjs-mcp-server:** add @McpTool decorator ([996ce74](https://github.com/getlarge/nestjs-tools/commit/996ce74))
- **nestjs-mcp-server:** scaffold package and bootstrap failing test ([186ebee](https://github.com/getlarge/nestjs-tools/commit/186ebee))

### 🩹 Fixes

- **release:** remove conflicting Nx release flags ([40655ac](https://github.com/getlarge/nestjs-tools/commit/40655ac))
- **nestjs-tools-fastify-upload:** clean files when handlers fail ([7b9bab4](https://github.com/getlarge/nestjs-tools/commit/7b9bab4))
- **nestjs-mcp-server:** regenerate package-lock to include the workspace ([1749a37](https://github.com/getlarge/nestjs-tools/commit/1749a37))

### ❤️ Thank You

- LeGreffier @legreffier[bot]

## 0.1.7 (2026-02-03)

### 🩹 Fixes

- **nestjs-tools-fastify-upload:** accumulate duplicate multipart field names into arrays ([360a3f5](https://github.com/getlarge/nestjs-tools/commit/360a3f5))
- **nestjs-tools-amqp-transport:** upgrade amqplib to 0.10.9 for RabbitMQ 4 compatibility ([4c889ce](https://github.com/getlarge/nestjs-tools/commit/4c889ce))
- **nestjs-tools-fastify-upload:** file interceptor should process all multipart fields ([0f54b45](https://github.com/getlarge/nestjs-tools/commit/0f54b45))

### ❤️ Thank You

- getlarge

## 0.1.6 (2025-01-31)

### 🩹 Fixes

- update SonarCloud scan action to version v4.2.1 ([62fa32b](https://github.com/getlarge/nestjs-tools/commit/62fa32b))
- update SonarCloud GitHub action to use SonarQube scan action version 4 ([69992ae](https://github.com/getlarge/nestjs-tools/commit/69992ae))
- update RabbitMQ Docker image to version 4-management-alpine ([021d6e8](https://github.com/getlarge/nestjs-tools/commit/021d6e8))
- update peer dependencies for NestJS to version 11 and disable legacy cache ([69c5701](https://github.com/getlarge/nestjs-tools/commit/69c5701))
- update file upload tests to reference correct ESLint config file ([c664576](https://github.com/getlarge/nestjs-tools/commit/c664576))
- update file upload tests to reference new ESLint config file ([3f3389c](https://github.com/getlarge/nestjs-tools/commit/3f3389c))
- update NestJS and related package versions to latest ([c041cd5](https://github.com/getlarge/nestjs-tools/commit/c041cd5))
- update peer dependencies for NestJS and TypeScript packages ([3fe6045](https://github.com/getlarge/nestjs-tools/commit/3fe6045))

### ❤️ Thank You

- getlarge

## 0.1.5 (2024-11-06)


### 🩹 Fixes

- **eslint-plugin-nestjs-tools:** follow eslint plugin recommendations ([45dc0a0](https://github.com/getlarge/nestjs-tools/commit/45dc0a0))

- **nestjs-tools-fastify-upload:** implement temporary file handling and improve stream processing ([07c2684](https://github.com/getlarge/nestjs-tools/commit/07c2684))

- **nestjs-tools-fastify-upload:** handle undefined filename by generating a random one ([b076fd9](https://github.com/getlarge/nestjs-tools/commit/b076fd9))


### ❤️  Thank You

- getlarge

## 0.1.4 (2024-08-03)


### 🩹 Fixes

- **nestjs-tools-fastify-upload:** export transformException ([924b3d0](https://github.com/getlarge/nestjs-tools/commit/924b3d0))


### ❤️  Thank You

- getlarge

## 0.1.3 (2024-08-03)

### 🩹 Fixes

- **nestjs-tools-fastify-upload:** fix file stream destruction logic ([e791752](https://github.com/getlarge/nestjs-tools/commit/e791752))

### ❤️ Thank You

- getlarge

## 0.1.2 (2024-08-03)

### 🩹 Fixes

- **nestjs-tools-fastify-upload:** update busboy [skip ci] ([c7708da](https://github.com/getlarge/nestjs-tools/commit/c7708da))

### ❤️ Thank You

- getlarge

## 0.1.1 (2024-08-03)

### 🩹 Fixes

- **nestjs-tools-fastify-upload:** ensure StreamStorage.removeFile does not hang in filtering phase ([78e5d07](https://github.com/getlarge/nestjs-tools/commit/78e5d07))

### ❤️ Thank You

- getlarge

## 0.1.0 (2024-06-13)

### 🚀 Features

- **nestjs-tools-fastify-upload:** add Storage classes ([e2b4d07](https://github.com/getlarge/nestjs-tools/commit/e2b4d07))

- **nestjs-tools-fastify-upload:** implement file upload handlers ([a7ce057](https://github.com/getlarge/nestjs-tools/commit/a7ce057))

- **nestjs-tools-fastify-upload:** add decoratos and interceptors ([dbfb6e9](https://github.com/getlarge/nestjs-tools/commit/dbfb6e9))

### ❤️ Thank You

- getlarge @getlarge
