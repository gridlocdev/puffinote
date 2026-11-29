import { signal } from '@preact/signals';

/**
 * One file action that Undo can take back (PRD §6.1): a rename, a move, a new note, a delete. `undo` and
 * `redo` resolve false when they couldn't (the file went, or its old name is taken now); the status bar says why.
 */
export interface FileStep {
  /** What it did, as a phrase after “Undid” or “Redid”: “the rename of “a.md””. */
  readonly label: string;
  undo(): Promise<boolean>;
  redo(): Promise<boolean>;
}

/** How many file actions Undo goes back through. */
const KEPT = 100;

/**
 * The notebook's file actions, for Undo and Redo while the file list has the keyboard (PRD §6.1), apart from the
 * text undo in each note. Undo and Redo run one at a time. What they do themselves records nothing.
 */
export class FileHistory {
  /** The step Undo would take back, or null. */
  readonly undoable = signal<FileStep | null>(null);
  /** The step Redo would do again, or null. */
  readonly redoable = signal<FileStep | null>(null);
  #done: FileStep[] = [];
  #undone: FileStep[] = [];
  #replaying = 0;
  readonly #groups: FileStep[][] = [];
  #turn: Promise<void> = Promise.resolve();

  /** Add a step the user just took. Redo's list goes, as in any editor. */
  record(step: FileStep): void {
    if (this.#replaying > 0) return;
    const group = this.#groups.at(-1);
    if (group) {
      group.push(step);
      return;
    }
    this.#done.push(step);
    if (this.#done.length > KEPT) this.#done.shift();
    this.#undone = [];
    this.#show();
  }

  /** Run `fn`, keeping the steps it records as one (moving several items is one Undo). */
  async group<T>(label: string, fn: () => Promise<T>): Promise<T> {
    const steps: FileStep[] = [];
    this.#groups.push(steps);
    try {
      return await fn();
    } finally {
      this.#groups.splice(this.#groups.indexOf(steps), 1);
      if (steps.length === 1) this.record(steps[0]!);
      else if (steps.length > 1) this.record(combined(label, steps));
    }
  }

  /** Take back the last step. Null when there was none; `ok` false when it couldn't (the step is dropped). */
  undo(): Promise<{ step: FileStep; ok: boolean } | null> {
    return this.#inTurn(async () => {
      const step = this.#done.pop();
      if (!step) return null;
      const ok = await this.#replay(() => step.undo());
      if (ok) this.#undone.push(step);
      this.#show();
      return { step, ok };
    });
  }

  /** Do the last undone step again. */
  redo(): Promise<{ step: FileStep; ok: boolean } | null> {
    return this.#inTurn(async () => {
      const step = this.#undone.pop();
      if (!step) return null;
      const ok = await this.#replay(() => step.redo());
      if (ok) this.#done.push(step);
      this.#show();
      return { step, ok };
    });
  }

  /**
   * Take back `step` wherever it is in the list (the status bar's Undo after a delete). False when it was
   * taken back already or couldn't be. Only the last step can be redone after.
   */
  undoStep(step: FileStep): Promise<boolean> {
    return this.#inTurn(async () => {
      const i = this.#done.lastIndexOf(step);
      if (i < 0) return false;
      const last = i === this.#done.length - 1;
      this.#done.splice(i, 1);
      const ok = await this.#replay(() => step.undo());
      if (ok && last) this.#undone.push(step);
      this.#show();
      return ok;
    });
  }

  /** Forget every step (the notebook closed). */
  clear(): void {
    this.#done = [];
    this.#undone = [];
    this.#show();
  }

  async #replay(fn: () => Promise<boolean>): Promise<boolean> {
    this.#replaying++;
    try {
      return await fn();
    } catch {
      return false;
    } finally {
      this.#replaying--;
    }
  }

  /** Run `fn` after the Undo or Redo before it has finished. */
  async #inTurn<T>(fn: () => Promise<T>): Promise<T> {
    const before = this.#turn;
    let release!: () => void;
    this.#turn = new Promise<void>((r) => (release = r));
    await before;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  #show(): void {
    this.undoable.value = this.#done.at(-1) ?? null;
    this.redoable.value = this.#undone.at(-1) ?? null;
  }
}

/** Several steps as one: Undo takes them back last first, Redo does them again in order. */
function combined(label: string, steps: readonly FileStep[]): FileStep {
  const all = async (list: readonly FileStep[], run: (s: FileStep) => Promise<boolean>) => {
    let ok = true;
    for (const s of list) if (!(await run(s))) ok = false;
    return ok;
  };
  return {
    label,
    undo: () => all([...steps].reverse(), (s) => s.undo()),
    redo: () => all(steps, (s) => s.redo()),
  };
}
