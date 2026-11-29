import { readdir, stat } from "node:fs/promises";
import { notePeriodFromFilename, type NotePeriod } from "./period";

type NoteNames = Record<NotePeriod, string[]>;
export type AdjacentDirection = "previous" | "next";

interface Snapshot {
  readonly directory: string;
  readonly revision: string;
  readonly notes: Promise<NoteNames>;
}

export class NoteIndex {
  private snapshot?: Snapshot;

  clear(): void {
    this.snapshot = undefined;
  }

  async findAdjacent(
    directory: string, current: string, period: NotePeriod, takeDirections: () => readonly AdjacentDirection[],
  ): Promise<string | undefined> {
    // Changes to the directory entries are visible even when they come from outside VS Code.
    const { dev, ino, mtimeNs, ctimeNs } = await stat(directory, { bigint: true });
    const revision = `${dev}:${ino}:${mtimeNs}:${ctimeNs}`;
    let snapshot = this.snapshot;
    if (snapshot?.directory !== directory || snapshot.revision !== revision) {
      snapshot = { directory, revision, notes: this.read(directory) };
      this.snapshot = snapshot;
    }

    let names: string[];
    try {
      names = (await snapshot.notes)[period];
    } catch (error) {
      if (this.snapshot === snapshot) {
        this.clear();
      }
      throw error;
    }

    let start = 0;
    let end = names.length;
    while (start < end) {
      const middle = start + Math.floor((end - start) / 2);
      if (names[middle] < current) {
        start = middle + 1;
      } else {
        end = middle;
      }
    }

    let cursor = start;
    let atNote = names[start] === current;
    let target: string | undefined;
    for (const direction of takeDirections()) {
      const adjacent = direction === "previous" ? cursor - 1 : atNote ? cursor + 1 : cursor;
      if (adjacent >= 0 && adjacent < names.length) {
        cursor = adjacent;
        atNote = true;
        target = names[cursor];
      }
    }
    return target;
  }

  private async read(directory: string): Promise<NoteNames> {
    const names: NoteNames = { day: [], week: [], month: [], quarter: [], year: [] };
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const period = entry.isFile() && notePeriodFromFilename(entry.name);
      if (period) {
        names[period].push(entry.name);
      }
    }
    for (const files of Object.values(names)) {
      files.sort();
    }
    return names;
  }
}
