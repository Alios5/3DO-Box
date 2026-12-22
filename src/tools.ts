import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getProject, setCode, VIEW_LABELS, warnings } from './project.ts';
import { measure, VIEWS, type ViewName } from './silhouette.ts';
import { getViewport } from './viewport.ts';

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
type Args = Record<string, unknown>;

const IMAGE_SIDE = 1024;
const text = (value: string): Content => ({ type: 'text', text: value });

async function image(source: ImageBitmap | OffscreenCanvas | Blob): Promise<Content> {
  let blob = source as Blob;
  if (!(source instanceof Blob)) {
    const ratio = Math.min(1, IMAGE_SIDE / Math.max(source.width, source.height));
    const canvas = new OffscreenCanvas(Math.round(source.width * ratio), Math.round(source.height * ratio));
    canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
    blob = await canvas.convertToBlob();
  }
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return { type: 'image', data: url.slice(url.indexOf(',') + 1), mimeType: 'image/png' };
}

function number(args: Args, key: string): number | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`"${key}" doit être un nombre.`);
  return value;
}

function viewOf(args: Args): ViewName {
  const view = args.view as ViewName;
  if (!VIEWS.includes(view)) throw new Error(`"view" vaut ${VIEWS.join(', ')}.`);
  return view;
}

const percent = (score: number) => `${(score * 100).toFixed(1)} %`;
const scores = () => VIEWS.flatMap((v) => {
  const m = getProject().matches[v];
  return m ? [`${v}: ${percent(m.score)}`] : [];
}).join(', ');

const handlers: Record<string, (args: Args) => Promise<Content[]>> = {
  async get_references() {
    const project = getProject();
    const views = VIEWS.filter((v) => project.references[v]);
    if (!views.length) throw new Error('Aucune image : il faut d’abord importer les vues dans 3DO-Box.');
    const out: Content[] = [];
    for (const v of views) out.push(text(v), await image(project.references[v]!.bitmap));
    const missing = VIEWS.filter((v) => !project.references[v]);
    if (missing.length) out.push(text(`Missing views: ${missing.join(', ')}`));
    return [...out, ...warnings(project).map(text)];
  },
  async measure(args) {
    const view = viewOf(args);
    const ref = getProject().references[view];
    if (!ref) throw new Error(`Aucune image pour la vue ${view}.`);
    const rows = number(args, 'rows');
    if (rows !== undefined && !(Number.isInteger(rows) && rows >= 1 && rows <= 200)) throw new Error('"rows" va de 1 à 200.');
    const result = measure(ref.silhouette, {
      rows, y0: number(args, 'y0'), y1: number(args, 'y1'), x0: number(args, 'x0'), x1: number(args, 'x1'),
    });
    return [text(result.map(({ y, spans }) => `y=${y}: ${spans.map(([l, r]) => `[${l}, ${r}]`).join(' ') || '-'}`).join('\n'))];
  },
  async read_code() {
    return [text(getProject().code || 'No script yet.')];
  },
  async write_code({ code }) {
    if (typeof code !== 'string') throw new Error('"code" est obligatoire.');
    await setCode(code);
    return [text(`Saved, ${getProject().parts.length} shapes. ${scores() || 'No reference image to compare with.'}`)];
  },
  async compare(args) {
    const view = viewOf(args);
    const project = getProject();
    const m = project.matches[view];
    if (!m) throw new Error(project.parts.length ? `Aucune image pour la vue ${view}.` : 'Aucun modèle : appelle write_code d’abord.');
    const row = (b: [number, number] | null) => (b ? `[${b[0]}, ${b[1]}]` : 'nothing');
    const rows = m.worst.map((w) => `y=${w.y}: image ${row(w.image)}, model ${row(w.model)}`);
    return [text([`${view}: ${percent(m.score)}`, ...rows].join('\n')), await image(m.overlay)];
  },
  async render(args) {
    const viewport = getViewport();
    if (!viewport || !getProject().parts.length) throw new Error('Aucun modèle : appelle write_code d’abord.');
    const [y0, y1] = [number(args, 'y0') ?? 0, number(args, 'y1') ?? 100];
    if (!(y1 - y0 >= 1)) throw new Error('"y1" doit dépasser "y0" d’au moins 1.');
    return [await image(await viewport.shoot({
      yaw: number(args, 'yaw') ?? 30, pitch: number(args, 'pitch') ?? 10, y0, y1, x: number(args, 'x'), z: number(args, 'z'),
    }))];
  },
};

const LABELS: Record<string, string> = {
  get_references: 'regarde tes images',
  measure: 'mesure',
  read_code: 'lit le script',
  write_code: 'construit le modèle',
  compare: 'compare',
  render: 'observe le modèle',
};

/** Answers Claude's calls for as long as the app is open. */
export function serveTools(onCall: (label: string) => void) {
  return listen<{ id: number; tool: string; args: Args }>('mcp-call', async ({ payload: { id, tool, args } }) => {
    const view = VIEW_LABELS[args.view as ViewName];
    onCall((LABELS[tool] ?? tool) + (view ? ` (${view.toLowerCase()})` : ''));
    let result;
    try {
      if (!Object.hasOwn(handlers, tool)) throw new Error(`Outil inconnu : ${tool}`);
      result = { content: await handlers[tool](args) };
    } catch (e) {
      result = { isError: true, content: [text(e instanceof Error ? e.message : String(e))] };
    }
    await invoke('mcp_reply', { id, result });
  });
}
