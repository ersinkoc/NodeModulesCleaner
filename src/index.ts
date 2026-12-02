// Programmatic API of @oxog/nmc. The `nmc` command line tool is the primary interface;
// these are the building blocks it uses.
export { Scanner, scanner } from './core/scanner';
export { Cleaner, cleaner } from './core/cleaner';
export type { CleanResult } from './core/cleaner';
export { Analyzer, analyzer } from './core/analyzer';
export { SizeCalculator, sizeCalculator } from './core/size-calculator';
export {
  deletionBlockedReason,
  isFilesystemRoot,
  isHomeDirectory,
  isInsideNodeModules,
  isWithin,
  protectedNodeModules,
} from './core/safety';
export type {
  NodeModulesInfo,
  PackageInfo,
  ScanOptions,
  AnalyzeOptions,
  CleanOptions,
  DuplicatePackage,
  DuplicateReport,
  Statistics,
} from './types/index';
