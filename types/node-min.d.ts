// Minimal type descriptions for the few Node.js built-ins AI LockDown uses.
// Written by hand instead of installing @types/node, to keep dependencies small.
// Anything not listed here can't be used without the compiler complaining.

declare const process: {
  readonly platform: string;
  readonly env: Record<string, string | undefined>;
  /** This process's ID. */
  readonly pid: number;
  /** With signal 0, only checks that the process exists (throws ESRCH if it doesn't). */
  kill(pid: number, signal?: number | string): boolean;
};

declare function setTimeout(callback: () => void, ms?: number): unknown;
declare function clearTimeout(handle: unknown): void;
declare function setInterval(callback: () => void, ms?: number): unknown;
declare function clearInterval(handle: unknown): void;

declare const console: {
  log(...values: unknown[]): void;
  warn(...values: unknown[]): void;
  error(...values: unknown[]): void;
};

/** Folder of the running compiled file (used by tests to find their scratch folder). */
declare const __dirname: string;

declare class TextDecoder {
  constructor(label?: string);
  decode(input?: Uint8Array): string;
}

declare class TextEncoder {
  encode(input?: string): Uint8Array;
}

declare module "node:fs" {
  interface Stats {
    mtimeMs: number;
    size: number;
    mode: number;
  }
  export function existsSync(path: string): boolean;
  export function readFileSync(path: string, encoding: "utf8"): string;
  export function writeFileSync(path: string, data: string): void;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  export function statSync(path: string): Stats;
  export function watchFile(
    path: string,
    options: { interval: number; persistent: boolean },
    listener: (current: Stats, previous: Stats) => void,
  ): void;
  export function unwatchFile(path: string, listener?: (current: Stats, previous: Stats) => void): void;
  export const promises: {
    readFile(path: string, encoding: "utf8"): Promise<string>;
    writeFile(path: string, data: string, options?: { mode?: number }): Promise<void>;
    rename(from: string, to: string): Promise<void>;
    mkdir(path: string, options?: { recursive?: boolean }): Promise<unknown>;
    rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>;
    chmod(path: string, mode: number): Promise<void>;
    readdir(path: string): Promise<string[]>;
  };
}

declare module "node:path" {
  export function join(...parts: string[]): string;
  export function basename(path: string, ext?: string): string;
  export function dirname(path: string): string;
  export const delimiter: string;
}

declare module "node:crypto" {
  export function createHash(algorithm: string): { update(data: string): { digest(encoding: "hex"): string } };
}

declare module "node:child_process" {
  export function spawnSync(
    command: string,
    args: string[],
    options?: { encoding: "utf8"; env?: Record<string, string | undefined> },
  ): { status: number | null; stdout: string; stderr: string };
}

declare module "node:test" {
  type TestFn = () => void | Promise<void>;
  export function test(name: string, fn: TestFn): Promise<void>;
  export function describe(name: string, fn: () => void): void;
}

declare module "node:assert/strict" {
  interface Assert {
    (value: unknown, message?: string): asserts value;
    ok(value: unknown, message?: string): asserts value;
    equal<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
    notEqual(actual: unknown, expected: unknown, message?: string): void;
    deepEqual<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
    match(value: string, regExp: RegExp, message?: string): void;
    doesNotMatch(value: string, regExp: RegExp, message?: string): void;
    throws(fn: () => unknown, message?: string): void;
  }
  const assert: Assert;
  export default assert;
}
