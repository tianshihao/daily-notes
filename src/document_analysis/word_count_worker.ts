import { parentPort } from "node:worker_threads";
import { WordCounter } from "./word_counter";

const counter = new WordCounter();
parentPort?.on("message", (text: string) => {
  parentPort?.postMessage(counter.count(text));
});
