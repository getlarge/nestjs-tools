// Keep the real Google SDK and its ESM HTTP transport in Node's native runtime.
require('./register.cjs');
require('./google-cloud.ts');
