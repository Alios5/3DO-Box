import { createShapes } from './shapes.ts';

// The app's CSP already blocks the network here (this worker is a blob: it inherits it).
// `vite dev` has no CSP, hence this second barrier.
for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'WebTransport', 'EventSource', 'Worker', 'indexedDB', 'caches']) {
  Object.defineProperty(self, name, { value: undefined });
}

self.onmessage = async ({ data: code }: MessageEvent<string>) => {
  const { parts, api } = createShapes();
  // Kept on the first line so that error lines match the script.
  const module = `export default async ({ ${Object.keys(api).join(', ')} }) => { ${code}\n}`;
  const url = URL.createObjectURL(new Blob([module], { type: 'text/javascript' }));
  try {
    const { default: run } = await import(/* @vite-ignore */ url);
    await run(api);
    self.postMessage({ parts });
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    const line = error.stack?.split(`${url}:`)[1]?.match(/^\d+/);
    self.postMessage({ error: error.message + (line ? ` (ligne ${line})` : '') });
  }
};
