// Replaces the methods of AI LockDown's `dialogs` object (src/ui/dialogs.ts) so
// no real message boxes or pickers open during a test. Every call is recorded,
// and answers come from scripted queues. With nothing scripted, a message or
// picker is simply dismissed, so a restart of the extensions never happens by
// accident.

import type { QuickPickItem } from "vscode";
import { dialogs } from "../../src/ui/dialogs";

export type DialogKind = "info" | "warn" | "confirm" | "flash" | "pick" | "pickMany" | "input";

export interface Shown {
  kind: DialogKind;
  /** The message, or the picker's title. */
  message: string;
  /** Extra detail (for confirm boxes) or placeholder text. */
  detail: string;
  /** The buttons offered with a message. */
  actions: string[];
  /** The items offered by a picker. */
  items: QuickPickItem[];
}

export type PickAnswer = (items: QuickPickItem[]) => QuickPickItem | undefined;
export type PickManyAnswer = (items: QuickPickItem[]) => QuickPickItem[] | undefined;

export class DialogStub {
  readonly shown: Shown[] = [];
  confirmAnswers: boolean[] = [];
  pickAnswers: PickAnswer[] = [];
  pickManyAnswers: PickManyAnswer[] = [];
  inputAnswers: Array<string | undefined> = [];
  /** What to click on an info or warning message. Default: nothing (dismiss it). */
  messageAnswer: (shown: Shown) => string | undefined = () => undefined;

  /** A position in the list of shown dialogs, for `since`. */
  mark(): number {
    return this.shown.length;
  }

  since(mark: number): Shown[] {
    return this.shown.slice(mark);
  }

  /** Dialogs of one kind (from `mark` on) whose message contains `text`. */
  find(kind: DialogKind, text: string, mark = 0): Shown[] {
    return this.shown.slice(mark).filter((item) => item.kind === kind && item.message.includes(text));
  }

  /** Forgets scripted answers (but keeps the record of what was shown). */
  clearAnswers(): void {
    this.confirmAnswers = [];
    this.pickAnswers = [];
    this.pickManyAnswers = [];
    this.inputAnswers = [];
    this.messageAnswer = () => undefined;
  }

  install(): void {
    const target = dialogs as unknown as Record<string, unknown>;
    const record = (kind: DialogKind, message: string, extra: Partial<Shown> = {}): Shown => {
      const item: Shown = { kind, message, detail: "", actions: [], items: [], ...extra };
      this.shown.push(item);
      return item;
    };
    target.info = (message: string, ...actions: string[]) => Promise.resolve(this.messageAnswer(record("info", message, { actions }))) as Promise<string | undefined>;
    target.warn = (message: string, ...actions: string[]) => Promise.resolve(this.messageAnswer(record("warn", message, { actions }))) as Promise<string | undefined>;
    target.confirm = (message: string, detail: string, action: string) => {
      record("confirm", message, { detail, actions: [action] });
      return Promise.resolve(this.confirmAnswers.shift() ?? false);
    };
    target.flash = (message: string) => {
      record("flash", message);
    };
    target.pick = (items: QuickPickItem[], options: { title?: string; placeHolder?: string }) => {
      record("pick", options.title ?? "", { detail: options.placeHolder ?? "", items });
      const answer = this.pickAnswers.shift();
      return Promise.resolve(answer === undefined ? undefined : answer(items));
    };
    target.pickMany = (items: QuickPickItem[], options: { title?: string; placeHolder?: string }) => {
      record("pickMany", options.title ?? "", { detail: options.placeHolder ?? "", items });
      const answer = this.pickManyAnswers.shift();
      return Promise.resolve(answer === undefined ? undefined : answer(items));
    };
    target.input = (options: { title?: string; prompt?: string }) => {
      record("input", options.title ?? "", { detail: options.prompt ?? "" });
      return Promise.resolve(this.inputAnswers.shift());
    };
  }
}
