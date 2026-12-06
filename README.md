<p align="center">
  <a href="https://github.com/getlarge/nestjs-tools/" target="blank"><img src="https://ipfs.io/ipfs/QmQ6CMaraTMrv8byJfY64mDM6o7citx1pgEobMKWEJaSCB?filename=ory-nestjs-min.png" width="120" alt="NestOry Logo" /></a>
</p>

# NestJS Tools

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache-yellow.svg)](https://opensource.org/license/apache-2-0)
[![CI](https://github.com/getlarge/nestjs-tools/actions/workflows/node.yml/badge.svg)](https://github.com/getlarge/nestjs-tools/actions/workflows/node.yml)
[![code style: Prettier](https://img.shields.io/badge/code_style-prettier-ff69b4.svg?style=flat-square)](https://github.com/prettier/prettier)

This repository contains several helpful packages for NestJS that I have developed for NestJS applications running in production.

## List of packages

| Package                                                         | Description                                                          | Version                                                                                                                                                            |
| --------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [AMQP-Transport](./packages/amqp-transport/README.md)           | A NestJS microservice adapter around [AMQPlib] supporting exchanges. | [![npm](https://img.shields.io/npm/v/@getlarge/nestjs-tools-amqp-transport.svg?style=flat)](https://npmjs.org/package/@getlarge/nestjs-tools-amqp-transport)       |
| [Async-Local-Storage](./packages/async-local-storage/README.md) | A NestJS module to track context with [AsyncLocalStorage].           | [![npm](https://img.shields.io/npm/v/@getlarge/nestjs-tools-async-local-storage?style=flat)](https://npmjs.org/package/@getlarge/nestjs-tools-async-local-storage) |
| [Cluster](./packages/cluster/README.md)                         | A class to manage workers' lifecycle in a (Node.js) [cluster].       | [![npm](https://img.shields.io/npm/v/@getlarge/nestjs-tools-cluster?style=flat)](https://npmjs.org/package/@getlarge/nestjs-tools-cluster)                         |
| [ESLint-Plugin](./packages/eslint-plugin/README.md)             | A set of ESLint rules for NestJS applications.                       | [![npm](https://img.shields.io/npm/v/@getlarge/eslint-plugin-nestjs-tools?style=flat)](https://npmjs.org/package/@getlarge/eslint-plugin-nestjs-tools)             |
| [File-Storage](./packages/file-storage/README.md)               | A NestJS module supporting [FS], [S3] and [GCP] strategies.          | [![npm](https://img.shields.io/npm/v/@getlarge/nestjs-tools-file-storage?style=flat)](https://npmjs.org/package/@getlarge/nestjs-tools-file-storage)               |
| [Lock](./packages/lock/README.md)                               | A NestJS module to provide a distributed lock for your application.  | [![npm](https://img.shields.io/npm/v/@getlarge/nestjs-tools-lock?style=flat)](https://npmjs.org/package/@getlarge/nestjs-tools-lock)                               |
| [Fastify-Upload](./packages/fastify-upload/README.md)           | A NestJS module to provide file upload support for Fastify.          | [![npm](https://img.shields.io/npm/v/@getlarge/nestjs-tools-fastify-upload?style=flat)](https://npmjs.org/package/@getlarge/nestjs-tools-fastify-upload)           |

### Ory integration

NestJS modules and CLIs for [Ory](https://www.ory.sh/) services, previously maintained in [getlarge/nestjs-ory-integration](https://github.com/getlarge/nestjs-ory-integration). These packages are MIT licensed (see each package's `LICENSE`).

| Package                                                             | Description                                                                  | Version                                                                                                                                      |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| [Base-Client-Wrapper](./packages/base-client-wrapper/README.md)     | Shared NestJS module and HTTP client used by the Ory client wrappers.        | [![npm](https://img.shields.io/npm/v/@getlarge/base-client-wrapper?style=flat)](https://npmjs.org/package/@getlarge/base-client-wrapper)     |
| [Hydra-Client-Wrapper](./packages/hydra-client-wrapper/README.md)   | A NestJS module wrapping the [Ory Hydra] API.                                | [![npm](https://img.shields.io/npm/v/@getlarge/hydra-client-wrapper?style=flat)](https://npmjs.org/package/@getlarge/hydra-client-wrapper)   |
| [Keto-Client-Wrapper](./packages/keto-client-wrapper/README.md)     | A NestJS module wrapping the [Ory Keto] API, with an authorization guard.    | [![npm](https://img.shields.io/npm/v/@getlarge/keto-client-wrapper?style=flat)](https://npmjs.org/package/@getlarge/keto-client-wrapper)     |
| [Keto-Relations-Parser](./packages/keto-relations-parser/README.md) | Parse and build Ory Keto relation tuples.                                    | [![npm](https://img.shields.io/npm/v/@getlarge/keto-relations-parser?style=flat)](https://npmjs.org/package/@getlarge/keto-relations-parser) |
| [Keto-CLI](./packages/keto-cli/README.md)                           | A CLI to manage Ory Keto relationships and permissions.                      | [![npm](https://img.shields.io/npm/v/@getlarge/keto-cli?style=flat)](https://npmjs.org/package/@getlarge/keto-cli)                           |
| [Kratos-Client-Wrapper](./packages/kratos-client-wrapper/README.md) | A NestJS module wrapping the [Ory Kratos] API, with an authentication guard. | [![npm](https://img.shields.io/npm/v/@getlarge/kratos-client-wrapper?style=flat)](https://npmjs.org/package/@getlarge/kratos-client-wrapper) |
| [Kratos-CLI](./packages/kratos-cli/README.md)                       | A CLI to drive Ory Kratos self-service flows.                                | [![npm](https://img.shields.io/npm/v/@getlarge/kratos-cli?style=flat)](https://npmjs.org/package/@getlarge/kratos-cli)                       |

## Installation and usage

Check the README of each package for more details.

## Examples

Check out the following projects for examples of using these packages:

- The [ticketing repository](https://github.com/getlarge/ticketing) is a real-world example of AMQP-Transport, File-Storage, Fastify-Upload and Lock

[AMQPlib]: https://amqp-node.github.io/amqplib/
[AsyncLocalStorage]: https://nodejs.org/api/async_context.html#class-asynclocalstorage
[cluster]: https://nodejs.org/api/cluster.html
[FS]: https://nodejs.org/api/fs.html
[S3]: https://aws.amazon.com/s3/
[GCP]: https://cloud.google.com/storage
[Ory Hydra]: https://www.ory.sh/hydra/
[Ory Keto]: https://www.ory.sh/keto/
[Ory Kratos]: https://www.ory.sh/kratos/
