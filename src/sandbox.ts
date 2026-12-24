import SandboxWorker from './sandbox.worker.ts?worker&inline';
import type { Rig } from './rig.ts';
import type { Part } from './shapes.ts';

/** Long enough for a detailed character on a busy computer: a script that never ends is still stopped. */
const TIMEOUT = 30_000;

/** Runs a character script away from the app and returns what it built, from nothing or from an imported model. */
export async function runCode(code: string, model: Part[] = []): Promise<{ parts: Part[]; rig: Rig }> {
  const worker = new SandboxWorker();
  // The large images stay here: the script only needs to know which one covers what it takes.
  // A script that takes nothing from a heavy model doesn't have to wait for its copy.
  const bare = (/\btake\b/.test(code) ? model : []).map((part) => ({ ...part, surface: part.surface && { ...part.surface, bitmap: undefined, maps: undefined } }));
  const { parts, rig } = await new Promise<{ parts: Part[]; rig: Rig }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Le script a dépassé 30 secondes.')), TIMEOUT);
    worker.onmessage = ({ data }) => {
      clearTimeout(timer);
      if (data.parts) resolve(data);
      else reject(new Error(data.error));
    };
    worker.onerror = (e) => {
      clearTimeout(timer);
      reject(new Error(e.message || 'Le script n’a pas pu démarrer.'));
    };
    worker.postMessage({ code, model: bare });
  }).finally(() => worker.terminate());
  const dressed = parts.map((part) => {
    const { from, surface } = part;
    if (from === undefined || !surface) return part;
    const { bitmap, maps } = model[from].surface ?? {};
    return { ...part, surface: { ...surface, bitmap: surface.bare ? undefined : bitmap, maps } };
  });
  return { parts: dressed, rig };
}
