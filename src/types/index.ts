import type { IncomingMessage, ServerResponse } from 'http';

export interface NodeModulesInfo {
  path: string;
  size: number;
  sizeFormatted: string;
  packageCount: number;
  /**
   * Last activity: the newest modification time of the node_modules directory, its
   * top-level entries and the project's package.json / lockfiles (used by `--age`).
   */
  lastModified: Date;
  packages: PackageInfo[];
  projectName?: string;
  projectPath: string;
}

export interface PackageInfo {
  name: string;
  version: string;
  size: number;
  dependencies: number;
  path: string;
}

export interface ScanOptions {
  maxDepth?: number;
  excludePaths?: string[];
  includeHidden?: boolean;
  parallel?: boolean;
  showProgress?: boolean;
  /**
   * Called for every directory below the scan root that could not be read
   * (permission denied, ...); it is skipped, and node_modules below it are not found.
   */
  onUnreadable?: (dirPath: string, error: NodeJS.ErrnoException) => void;
}

export interface AnalyzeOptions extends ScanOptions {
  sizeThreshold?: number;
  ageThreshold?: number;
  findDuplicates?: boolean;
}

export interface CleanOptions {
  dryRun?: boolean;
  backup?: boolean;
  force?: boolean;
  interactive?: boolean;
}

export interface DuplicatePackage {
  name: string;
  versions: string[];
  locations: string[];
  totalSize: number;
  potentialSavings: number;
}

export interface DuplicateReport {
  totalDuplicates: number;
  potentialSavings: number;
  packages: DuplicatePackage[];
}

export interface Statistics {
  totalSize: number;
  totalPackages: number;
  totalNodeModules: number;
  averageSize: number;
  largestNodeModules: NodeModulesInfo[];
  oldestNodeModules: NodeModulesInfo[];
}

/** Value of a parsed command-line option (a string, number or boolean by its declared type). */
export type OptionValue = string | number | boolean | undefined;

export interface ParsedArgs {
  command: string;
  args: string[];
  options: Record<string, OptionValue>;
  flags: Set<string>;
  /** Options that no registered command or global option declares. */
  unknownOptions?: string[];
  /** Problems such as a missing or non-numeric option value. */
  errors?: string[];
}

export interface CommandHandler {
  name: string;
  description: string;
  options?: OptionConfig[];
  execute: (args: ParsedArgs) => Promise<void>;
}

export interface OptionConfig {
  name: string;
  alias?: string;
  type: 'string' | 'number' | 'boolean';
  description: string;
  default?: OptionValue;
  /** Flags as written for ArgParser.option() (e.g. "-p, --port <n>"), shown in help. */
  flags?: string;
}

/** Request passed to web route handlers (see Router.handle). */
export interface RouteRequest extends IncomingMessage {
  params: Record<string, string>;
  query: Record<string, string>;
  /** Parsed JSON or form body, the raw text of other bodies, or null when empty. */
  body: unknown;
}

export interface CookieOptions {
  maxAge?: number;
  path?: string;
  domain?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: string;
}

/** Response passed to web route handlers (see Router.enhanceResponse). */
export interface RouteResponse extends ServerResponse {
  status(code: number): RouteResponse;
  json(data: unknown): RouteResponse;
  send(data: string): RouteResponse;
  redirect(url: string): RouteResponse;
  setCookie(name: string, value: string, options?: CookieOptions): RouteResponse;
}

export interface RouteHandler {
  (req: RouteRequest, res: RouteResponse): void | Promise<void>;
}

export interface SSEClient {
  id: string;
  response: ServerResponse;
}

export interface ChartData {
  labels: string[];
  datasets: {
    label: string;
    data: number[];
    backgroundColor?: string[];
    borderColor?: string;
  }[];
}

export interface Column {
  key: string;
  header: string;
  width?: number;
  align?: 'left' | 'center' | 'right';
  formatter?: (value: unknown) => string;
}

export type ProgressCallback = (current: number, total: number, message?: string) => void;
