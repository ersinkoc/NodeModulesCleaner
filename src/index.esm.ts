// ESM entry (dist/index.js): the CommonJS entry's named exports plus a default
// export. Up to 1.1 the package was CommonJS only, so `import nmc from '@oxog/nmc'`
// received module.exports; the default export keeps that import working.
import * as nmc from './index';

export * from './index';
export default nmc;
