import { defineConfig } from 'tsup';

const shared = {
  // Keep the syntax level of the 1.x tsc builds.
  target: 'es2022',
  platform: 'node',
  // Class names stay as written (Scanner.name, Cleaner.name).
  keepNames: true,
  // __dirname (safety guards, package.json and web UI lookups) in the ESM output.
  shims: true,
  sourcemap: false,
  splitting: false,
  treeshake: false,
} as const;

export default defineConfig([
  {
    ...shared,
    // Programmatic API, ESM: dist/index.js and dist/index.d.ts (named exports and,
    // as with the 1.x CommonJS build imported from ESM, a default export).
    entry: { index: 'src/index.esm.ts' },
    format: ['esm'],
    dts: true,
    clean: false, // the build script empties dist first (the configs run in parallel)
  },
  {
    ...shared,
    // Programmatic API, CommonJS: dist/index.cjs and dist/index.d.cts (named exports only, as in 1.x).
    entry: { index: 'src/index.ts' },
    format: ['cjs'],
    dts: true,
    clean: false,
  },
  {
    ...shared,
    // The `nmc` executable: one ESM file that keeps the 1.x bin path. It resolves
    // ../../package.json and ../../web-ui/public from dist/cli/.
    entry: { 'cli/index': 'src/cli/bin.ts' },
    format: ['esm'],
    dts: false,
    clean: false,
  },
]);
