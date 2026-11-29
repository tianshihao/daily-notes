import { join } from "node:path";
import type { Worker } from "node:worker_threads";

interface PendingCount {
  resolve(value: number): void;
  reject(reason: unknown): void;
  removeAbortListener(): void;
}

export class BackgroundWordCounter {
  private worker?: Worker;
  private pending?: PendingCount;

  async count(text: string, signal: AbortSignal): Promise<number> {
    signal.throwIfAborted();
    if (this.pending) {
      throw new Error("The word count worker is already busy.");
    }
    const worker = this.worker ??= this.startWorker();
    return new Promise<number>((resolve, reject) => {
      const abort = () => this.stopWorker(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      this.pending = { resolve, reject, removeAbortListener: () => signal.removeEventListener("abort", abort) };
      try {
        worker.postMessage(text);
      } catch (error) {
        this.stopWorker(error);
      }
    });
  }

  dispose(): void {
    if (this.worker) {
      this.stopWorker(new Error("The word count worker was disposed."));
    }
  }

  private startWorker(): Worker {
    const { Worker } = require("node:worker_threads") as typeof import("node:worker_threads");
    const worker = new Worker(join(__dirname, "word_count_worker.js"), { execArgv: [] });
    const fail = (error: unknown) => {
      if (this.worker === worker) {
        this.stopWorker(error);
      }
    };
    worker.on("error", fail);
    worker.on("messageerror", fail);
    worker.on("message", (value: number) => {
      if (this.worker === worker) {
        this.takePending()?.resolve(value);
      }
    });
    worker.once("exit", code => {
      if (this.worker === worker) {
        this.worker = undefined;
        this.takePending()?.reject(new Error(`The word count worker exited with code ${code}.`));
      }
    });
    return worker;
  }

  private takePending(): PendingCount | undefined {
    const pending = this.pending;
    this.pending = undefined;
    pending?.removeAbortListener();
    return pending;
  }

  private stopWorker(reason: unknown): void {
    const worker = this.worker;
    this.worker = undefined;
    this.takePending()?.reject(reason);
    if (worker) {
      void worker.terminate();
    }
  }
}
