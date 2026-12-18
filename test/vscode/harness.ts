// Small helpers shared by the tests that run inside VS Code: recording each
// result (and saving the file after every step, so a crash keeps what ran so
// far), a check function, and waiting for something to happen.

import * as fs from "node:fs";

export interface TestResult {
  phase: string;
  name: string;
  ok: boolean;
  detail: string;
}

/** How often waitFor looks again, in milliseconds. */
const POLL_MS = 50;

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Throws with `message` unless `condition` is true. */
export function check(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

/** Looks again every POLL_MS until `condition` is true, or throws once `ms` have passed. */
export async function waitFor(condition: () => boolean | Promise<boolean>, ms: number, what: string): Promise<void> {
  const giveUpAt = Date.now() + ms;
  for (;;) {
    if (await condition()) {
      return;
    }
    if (Date.now() > giveUpAt) {
      throw new Error(`Timed out after ${ms} ms waiting for ${what}.`);
    }
    await sleep(POLL_MS);
  }
}

/** Settles with `promise`, or throws if it takes longer than `ms`. */
export function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms waiting for ${what}.`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export class Recorder {
  readonly results: TestResult[] = [];

  constructor(
    readonly phase: string,
    private readonly file: string | undefined,
  ) {}

  /** Runs one step, records PASS or FAIL, and saves the results file. */
  async step(name: string, run: () => void | Promise<void>): Promise<boolean> {
    let ok = true;
    let detail = "";
    try {
      await run();
    } catch (error) {
      ok = false;
      detail = errorMessage(error);
    }
    this.results.push({ phase: this.phase, name: `${this.phase}: ${name}`, ok, detail });
    this.save();
    return ok;
  }

  save(): void {
    if (this.file !== undefined) {
      fs.writeFileSync(this.file, JSON.stringify(this.results, null, 2));
    }
  }

  get failed(): TestResult[] {
    return this.results.filter((result) => !result.ok);
  }

  /** Throws if any step failed (so VS Code reports the run as failed). */
  finish(): void {
    const failed = this.failed;
    if (failed.length > 0) {
      throw new Error(`${failed.length} of ${this.results.length} steps failed: ${failed.map((result) => result.name).join("; ")}`);
    }
  }
}
