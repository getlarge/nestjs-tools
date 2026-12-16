const { resolve } = require('node:path');

const root = resolve(__dirname, '../../../..');
require('ts-node').register({
  project: resolve(root, 'tsconfig.base.json'),
  transpileOnly: true,
  compilerOptions: { rootDir: root, ignoreDeprecations: '6.0' },
});
