import SandboxWorker from './sandbox.worker.ts?worker&inline';
import type { Part } from './shapes.ts';

const TIMEOUT = 10_000;

/** Runs a character script away from the app and returns what it built. */
export function runCode(code: string): Promise<Part[]> {
  const worker = new SandboxWorker();
  return new Promise<Part[]>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Le script a dépassé 10 secondes.')), TIMEOUT);
    worker.onmessage = ({ data }) => {
      clearTimeout(timer);
      if (data.parts) resolve(data.parts);
      else reject(new Error(data.error));
    };
    worker.onerror = (e) => {
      clearTimeout(timer);
      reject(new Error(e.message || 'Le script n’a pas pu démarrer.'));
    };
    worker.postMessage(code);
  }).finally(() => worker.terminate());
}
