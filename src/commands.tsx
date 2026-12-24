// Everything the user can do, whether from a menu, a button or the keyboard.
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Input, type App as AntApp } from 'antd';
import { createContext, use } from 'react';
import {
  closeProject, createProject, getProject, listProjects, messageOf, openedProject, openProject, pickProject,
  projects, redo, removeLayers, renameProject, resetLayers, saveProject, saveProjectAs, setHidden, undo, type Entry,
  addVoice, findFingers, findMarkers, setBone, setLook, setModel, setSkeleton, turnModel,
} from './project.ts';
import { branchOf } from './adjust.ts';
import { handsOf } from './autorig.ts';
import { inspect } from './check.ts';
import { exportModel } from './export.ts';
import type { HandKind } from './fingers.ts';
import { styleOf } from './look.ts';
import type { RequestKind } from './requests.ts';
import { bytesOf, dataUrl, readModel } from './model.ts';
import { LONGEST_VOICE } from './saved.ts';
import { settings, ui, type Settings, type Tool } from './settings.ts';
import { fileOf, playVoice, soundOf, tryOut } from './speech.ts';
import { getViewport, type Look } from './viewport.ts';
import { listen } from './voice.ts';

/** Someone who can say a sentence. */
export interface Speaker {
  id: string; name: string; from: 'Windows' | 'ElevenLabs' | 'KidVoice'; made?: boolean;
  /** What the service says of the voice, and the address of an example. */
  about?: string; example?: string;
}
/** How each service says a sentence, and the kind of sound it gives. */
const SAYING = { Windows: ['say', 'audio/wav'], ElevenLabs: ['eleven_say', 'audio/mpeg'], KidVoice: ['kid_say', 'audio/mpeg'] } as const;
const GENDERS: Record<string, string> = { girl: 'fille', boy: 'garçon', female: 'femme', male: 'homme' };

type Feedback = Pick<ReturnType<typeof AntApp.useApp>, 'message' | 'modal'>;

const PICTURE = 2048;
const MODEL = '.glb';
const SOUNDS: Record<string, string> = { wav: 'wav', mp3: 'mpeg', ogg: 'ogg', opus: 'ogg', m4a: 'mp4', aac: 'aac', flac: 'flac', webm: 'webm' };
export const isSound = (name: string) => Object.hasOwn(SOUNDS, name.split('.').pop()!.toLowerCase());
const LARGEST_SOUND = 20e6;
/** The movement that suits a voice at first: standing still, rather than walking. */
const calmest = () => {
  const loops = Object.entries(openedProject().rig.animations).filter(([, a]) => a.loop && !a.travel).map(([name]) => name);
  return loops.find((name) => /repos|attente|idle/i.test(name)) ?? loops[0];
};

/** Lets the user choose a file. Gives nothing when they gave up. */
const pickFile = (accept: string) =>
  new Promise<File | undefined>((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept });
    input.addEventListener('change', () => resolve(input.files?.[0]));
    input.addEventListener('cancel', () => resolve(undefined));
    input.click();
  });

export const SHORTCUTS: [string, string][] = [
  ['Ctrl N', 'Nouveau projet'], ['Ctrl O', 'Ouvrir un fichier'], ['Ctrl S', 'Enregistrer'], ['Ctrl Maj S', 'Enregistrer sous'],
  ['Ctrl Z', 'Annuler'], ['Ctrl Y', 'Rétablir'],
  ['V', 'Sélectionner'], ['D', 'Déplacer'], ['T', 'Tourner'], ['E', 'Échelle'],
  ['H', 'Masquer ou afficher le calque'], ['I', 'Isoler le calque'], ['Suppr', 'Supprimer le calque'], ['Échap', 'Désélectionner'],
  ['Ctrl clic', 'Ajouter à la sélection ou en retirer'], ['Maj glisser', 'Sélectionner ce qui est dans le cadre (outil Sélectionner)'],
  ['F', 'Cadrer la sélection'], ['1 à 5', 'Face, profil, dos, dessus, trois quarts'], ['P', 'Avec ou sans perspective'], ['G', 'Grille'], ['R', 'Rendu réaliste ou dessin'],
  ['F11', 'Plein écran'],
];

export function createCommands({ message, modal }: Feedback) {
  const attempt = async (job: () => unknown) => {
    try {
      await job();
    } catch (e) {
      message.error(messageOf(e));
    }
  };

  // One file dialog at a time: Windows does not always block the window behind it.
  let choosing = false;
  const withDialog = (job: () => Promise<unknown>) => attempt(async () => {
    if (choosing) return;
    choosing = true;
    await job().finally(() => (choosing = false));
  });

  let checking = false;

  const askName = (title: string, initial: string, okText: string) =>
    new Promise<string | null>((resolve) => {
      let value = initial;
      const dialog = modal.confirm({
        title, icon: null, okText, cancelText: 'Annuler',
        content: (
          <Input
            autoFocus defaultValue={initial} maxLength={80} aria-label="Nom du projet" onFocus={(e) => e.target.select()}
            onChange={(e) => (value = e.target.value)}
            onPressEnter={() => {
              dialog.destroy();
              resolve(value);
            }}
          />
        ),
        onOk: () => resolve(value),
        onCancel: () => resolve(null),
      });
    });

  const selected = () => ui.get().selected;
  const onSelected = (job: (ids: string[]) => void) => () => {
    const ids = selected();
    if (ids.length && getProject()) job(ids);
  };
  /** Shows only these shapes and those that follow them, or all of them again. */
  const isolate = (ids: string[]) => {
    const { source, layers } = openedProject();
    const branch = [...branchOf(source, layers, ids)];
    ui.set({ isolated: String(ui.get().isolated) === String(branch) ? null : branch });
  };

  /** Finds how the mouth follows a sound, keeps both, and plays them. */
  const learn = async (name: string, blob: Blob) => {
    const { samples, duration } = await soundOf(await blob.arrayBuffer());
    if (!(duration > 0 && duration <= LONGEST_VOICE)) throw new Error(`Une voix dure ${LONGEST_VOICE / 60} minutes au maximum.`);
    const mouth = listen(samples);
    if (!Object.values(mouth).some((moments) => moments.some((v) => v > 20))) throw new Error('Je n’entends aucune voix dans ce son.');
    const kept = addVoice({ name, data: await dataUrl(blob), duration, mouth, with: calmest() });
    await commands.speak(kept);
  };

  const commands = {
    attempt,
    /** Lets the character say a sound file. */
    addVoice: (given?: File) => withDialog(async () => {
      const file = given ?? (await pickFile(Object.keys(SOUNDS).map((end) => `.${end}`).join()));
      if (!file) return;
      if (!getProject()) throw new Error('Ouvre d’abord un personnage.');
      if (!isSound(file.name)) throw new Error('3DO-Box lit les sons WAV, MP3, OGG, M4A et FLAC.');
      if (file.size > LARGEST_SOUND) throw new Error('Ce son dépasse 20 Mo. Un fichier MP3 est bien plus léger.');
      const done = message.loading('Écoute de la voix…', 0);
      // The message shows before the work starts.
      await new Promise((resolve) => setTimeout(resolve, 50));
      const [, name, end] = /^(.*)\.(\w+)$/.exec(file.name)!;
      await learn(name, new Blob([file], { type: `audio/${SOUNDS[end.toLowerCase()]}` })).finally(done);
    }),
    /** The voices of Windows, the French ones first. */
    windowsSpeakers: async (): Promise<Speaker[]> => {
      let list: { id: string; name: string; language: string }[] = [];
      await attempt(async () => (list = (await invoke<typeof list>('list_voices')) ?? []));
      const french = ({ language }: { language: string }) => Number(language.startsWith('fr'));
      return list.sort((a, b) => french(b) - french(a)).map(({ id, name, language }) => ({ id, name: `${name.replace(/^Microsoft /, '')} (${language})`, from: 'Windows' }));
    },
    /** The credits left on ElevenLabs, if it is connected. */
    credits: () => invoke<{ left: number | null } | null>('eleven_account').catch(() => null),
    /** The voices of ElevenLabs, the user's own first. */
    elevenSpeakers: async (): Promise<Speaker[]> => {
      let list: { id: string; name: string; made: boolean }[] = [];
      await attempt(async () => (list = (await invoke<typeof list>('eleven_voices')) ?? []));
      return list.sort((a, b) => Number(b.made) - Number(a.made)).map((s) => ({ ...s, from: 'ElevenLabs' }));
    },
    /** The credits left on KidVoice, if it is connected. */
    kidCredits: () => invoke<{ left: number | null } | null>('kid_account').catch(() => null),
    /** The voices of children of KidVoice, the user's own first. */
    kidSpeakers: async (): Promise<Speaker[]> => {
      let list: { id: string; name: string; made: boolean; gender?: string | null; age?: string | null; about?: string | null; example?: string | null }[] = [];
      await attempt(async () => (list = (await invoke<typeof list>('kid_voices')) ?? []));
      return list.map(({ id, name, made, gender, age, about, example }) => ({
        id, made, from: 'KidVoice', about: about ?? undefined, example: example ?? undefined,
        name: [name, gender && (GENDERS[gender] ?? gender), age && `${age.replace('-', ' à ')} ans`].filter(Boolean).join(', '),
      }));
    },
    /** Plays the example of a voice, which costs nothing. */
    hearExample: (url: string) => attempt(async () => tryOut(`data:audio/mpeg;base64,${await invoke<string>('kid_example', { url })}`)),
    /** Makes a few voices from a description. */
    design: async (description: string) => {
      let list: { id: string; sound: string }[] = [];
      await attempt(async () => {
        list = await invoke<typeof list>('eleven_design', { description });
        if (!list.length) throw new Error('ElevenLabs n’a proposé aucune voix. Change la description.');
      });
      return list.map(({ id, sound }) => ({ id, sound: `data:audio/mpeg;base64,${sound}` }));
    },
    hear: (sound: string) => attempt(() => tryOut(sound)),
    /** Keeps a voice in the ElevenLabs account. Gives its identifier. */
    keepVoice: async (name: string, description: string, id: string) => {
      let kept: string | null = null;
      await attempt(async () => (kept = await invoke<string>('eleven_keep', { name, description, id })));
      return kept as string | null;
    },
    /** Saves the sound of a voice as it is heard, for a game to play it with its animation. */
    exportVoice: (name: string) => withDialog(async () => {
      const { bytes, kind } = await fileOf(openedProject().voices.find((v) => v.name === name)!);
      const url = await dataUrl(new Blob([bytes]));
      const path = await invoke<string | null>('export_sound', { name, kind, data: url.slice(url.indexOf(',') + 1) });
      if (path) message.success(`Voix enregistrée dans ${path}`);
    }),
    /** Lets someone say a sentence for the character. Gives whether it worked. */
    say: async (text: string, { id, from }: Speaker) => {
      let said = false;
      await attempt(async () => {
        const [command, type] = SAYING[from];
        const sound = `data:${type};base64,${await invoke<string>(command, { text, voice: id })}`;
        const words = text.trim().replace(/\s+/g, ' ');
        await learn(words.length > 32 ? `${words.slice(0, 30).trimEnd()}…` : words, new Blob([bytesOf(sound)], { type }));
        said = true;
      });
      return said;
    },
    /** Plays a voice with its animation, or stops it. */
    speak: (name: string | null) => attempt(async () => {
      ui.set({ speaking: null });
      if (name === null) return;
      const { voices, rig: { animations } } = openedProject();
      const voice = voices.find((v) => v.name === name)!;
      const body = voice.with !== undefined && Object.hasOwn(animations, voice.with) ? voice.with : null;
      ui.set({ mode: 'pose', tool: 'rotate', selected: [], isolated: null, bone: null, placing: null, playing: body, speaking: name, paused: false });
      await playVoice(voice, () => ui.set({ speaking: null })).catch((e) => {
        ui.set({ speaking: null });
        throw e;
      });
    }),
    create: () => attempt(async () => {
      const name = await askName('Nouveau projet', 'Nouveau personnage', 'Créer');
      if (name !== null) await createProject(name);
    }),
    open: () => withDialog(pickProject),
    openPath: (path: string) => attempt(() => openProject(path)),
    save: () => attempt(async () => {
      if (!getProject()) return;
      await saveProject();
      message.success('Projet enregistré');
    }),
    saveAs: () => withDialog(async () => {
      if (getProject() && (await saveProjectAs())) message.success(`Enregistré dans ${openedProject().path}`);
    }),
    rename: (entry: Pick<Entry, 'path' | 'name'>) => attempt(async () => {
      const name = await askName('Renommer le projet', entry.name, 'Renommer');
      if (name === null || name === entry.name) return;
      await renameProject(entry.path, name);
      await listProjects();
    }),
    duplicate: (path: string) => attempt(async () => {
      if (getProject()?.path === path) await saveProject();
      await invoke('duplicate_project', { path });
      await listProjects();
      message.success('Copie créée');
    }),
    forget: (path: string) => attempt(async () => {
      await invoke('forget_project', { path });
      await listProjects();
    }),
    trash: ({ path, name }: Entry) =>
      modal.confirm({
        title: `Mettre « ${name} » à la corbeille ?`,
        content: 'Le fichier est déplacé dans Documents\\3DO-Box\\Corbeille. Tu pourras l’y reprendre.',
        okText: 'Mettre à la corbeille', okButtonProps: { danger: true }, cancelText: 'Annuler',
        onOk: () => attempt(async () => {
          await invoke('trash_project', { path });
          await listProjects();
        }),
      }),
    reveal: (path: string) => attempt(() => invoke('reveal_project', { path })),
    home: () => attempt(closeProject),
    /** Brings a model made elsewhere into the open project, or into a new one. */
    importModel: (given?: File) => withDialog(async () => {
      const file = given ?? (await pickFile(MODEL));
      if (!file) return;
      if (!file.name.toLowerCase().endsWith(MODEL)) throw new Error('3DO-Box lit les modèles GLB. Choisis ce format en exportant le tien.');
      const done = message.loading('Lecture du modèle…', 0);
      try {
        const model = await readModel(file);
        if (!getProject()) await createProject(model.name);
        await setModel(model);
      } finally {
        done();
      }
      message.success('Modèle importé. S’il ne regarde pas vers toi, clique sur « Quart de tour ».');
    }),
    turnModel: () => attempt(turnModel),
    removeModel: () => attempt(async () => {
      await setModel();
      message.info('Modèle retiré du projet. Ctrl Z pour le reprendre.');
    }),
    /** Writes the character for another 3D program, with its skeleton and animations. */
    exportModel: () => withDialog(async () => {
      const saved = await exportModel(true);
      if (saved) message.success(`Personnage exporté dans ${saved.path}`);
    }),
    exportImage: () => withDialog(async () => {
      const viewport = getViewport();
      if (!viewport || !openedProject().parts.length) throw new Error('Il n’y a aucun modèle à exporter.');
      const url = await dataUrl(await (await viewport.picture(PICTURE)).convertToBlob());
      const path = await invoke<string | null>('export_image', { name: openedProject().name, data: url.slice(url.indexOf(',') + 1) });
      if (path) message.success(`Image enregistrée dans ${path}`);
    }),

    undo: () => getProject() && undo(),
    redo: () => getProject() && redo(),
    /** A bone has no size to change. */
    tool: (tool: Tool) => (ui.get().mode === 'pose' && tool === 'scale' ? undefined : ui.set({ tool })),
    /** Goes from building the character to moving its skeleton, or back. */
    posing: (on: boolean) => ui.set(on ? { mode: 'pose', tool: 'rotate', selected: [], isolated: null } : { mode: 'model', tool: 'select', bone: null, placing: null, playing: null, speaking: null }),
    /** Shows the points of the automatic skeleton, for the user to put them in place. */
    placeSkeleton: (anew = false) => attempt(() => {
      const { markers, sure } = findMarkers(anew);
      const last = ui.get().placing;
      const hands = anew && last ? findFingers(markers, handsOf(last.markers)) : { markers, found: true };
      ui.set({ placing: { markers: hands.markers, sure, fingers: hands.found }, bone: null, playing: null, speaking: null });
      if (!anew) {
        getViewport()?.look('front');
        getViewport()?.frame();
      }
    }),
    /** Chooses which bones the hands get. With `count`, for so many fingers per hand. */
    placeFingers: (kind: HandKind, count?: number) => attempt(() => {
      const { placing } = ui.get();
      if (!placing) return;
      const { markers, found } = findFingers(placing.markers, kind, count);
      ui.set({ placing: { ...placing, markers, fingers: found } });
    }),
    /** Shows the back of a hand from up close, to put its points in place. */
    lookAtHand: (side: 'left' | 'right') => {
      const { placing } = ui.get();
      if (placing) getViewport()?.lookAtHand(placing.markers[side], side);
    },
    makeSkeleton: () => attempt(async () => {
      const { placing } = ui.get();
      if (!placing) return;
      ui.set({ placing: null });
      await setSkeleton(placing.markers).catch((e) => {
        ui.set({ placing });
        throw e;
      });
      message.success('Squelette créé. Essaie une pose pour le vérifier, ou Ctrl Z pour revenir en arrière.');
    }),
    play: (name: string | null) => ui.set({ playing: name, speaking: null, paused: false, bone: null }),
    pause: () => ui.set({ paused: !ui.get().paused }),
    toggleHidden: onSelected((ids) => {
      const { layers } = openedProject();
      setHidden(ids, !ids.every((id) => layers[id]?.hidden));
    }),
    /** Removes the chosen layer. A bone goes back to rest instead: only the script can take it out. */
    remove: () => {
      const { mode, bone } = ui.get();
      if (mode === 'pose') return bone && setBone(bone, null);
      onSelected((ids) => {
        removeLayers(ids);
        message.info('Suppression faite. Ctrl Z pour reprendre.');
      })();
    },
    isolate,
    isolateSelected: onSelected(isolate),
    resetSelected: onSelected((ids) => resetLayers(ids)),
    resetAll: () => getProject() && resetLayers(),
    frame: () => getViewport()?.frame(selected()),
    look: (look: Look) => getViewport()?.look(look),
    zoom: (factor: number) => getViewport()?.zoom(factor),
    set: (patch: Partial<Settings>) => settings.set(patch),
    toggle: (key: 'grid' | 'snap' | 'symmetry') => settings.set({ [key]: !settings.get()[key] }),
    toggleStyle: () => {
      const project = getProject();
      if (project) setLook({ style: styleOf(project.look, Boolean(project.model)) === 'real' ? 'toon' : 'real' });
    },
    toggleProjection: () => settings.set({ projection: settings.get().projection === 'perspective' ? 'orthographic' : 'perspective' }),
    toggleSpin: () => ui.set({ spin: !ui.get().spin }),
    escape: () => {
      if (getViewport()?.cancel()) return;
      const { mode, bone, boneAt, placing } = ui.get();
      if (placing) ui.set({ placing: null });
      else if (mode === 'pose' && bone && boneAt) ui.set({ boneAt: null });
      else if (mode === 'pose') ui.set({ bone: null, playing: null, speaking: null });
      else if (ui.get().isolated) ui.set({ isolated: null });
      else if (ui.get().tool !== 'select') ui.set({ tool: 'select' });
      else ui.set({ selected: [] });
    },

    fullscreen: () => attempt(async () => {
      const win = getCurrentWindow();
      await win.setFullscreen(!(await win.isFullscreen()));
    }),
    shortcuts: () =>
      modal.info({
        title: 'Raccourcis clavier', icon: null, okText: 'Fermer', width: 460,
        content: <dl className="shortcuts">{SHORTCUTS.map(([keys, label]) => <div key={keys}><dt>{label}</dt><dd><kbd>{keys}</kbd></dd></div>)}</dl>,
      }),
    /** Looks for holes, joints that open and skin through the clothes. */
    check: () => attempt(async () => {
      const { session, parts, rig } = openedProject();
      if (!parts.length) throw new Error('Il n’y a aucun modèle à contrôler.');
      if (checking) return;
      checking = true;
      const done = message.loading('Contrôle du personnage, une dizaine de secondes…', 0);
      try {
        const checked = await inspect(parts, rig);
        if (getProject()?.session === session) ui.set({ checked });
      } finally {
        checking = false;
        done();
      }
    }),
    /** Prepares a request for Claude. */
    ask: (asking: RequestKind) => ui.set({ asking, checked: null }),
    copyRequest: (request: string) => attempt(async () => {
      await navigator.clipboard.writeText(request);
      message.success('Demande copiée : colle-la dans Claude.');
    }),
    openClaude: (request: string) => attempt(async () => {
      // Claude reads the project that is open here.
      await saveProject();
      await invoke('open_claude', { request });
      ui.set({ asking: null, checked: null });
      message.success('Claude s’ouvre avec la demande : il te reste à l’envoyer.');
    }),
    copyCommand: () => attempt(async () => {
      await navigator.clipboard.writeText(`claude mcp add --transport http 3do-box ${ui.get().url}`);
      message.success('Commande copiée : colle-la dans un terminal.');
    }),
    /** Called when the window is closing. Returns false to keep it open. */
    beforeQuit: async () => {
      try {
        await saveProject();
        return true;
      } catch (e) {
        return new Promise<boolean>((resolve) => {
          modal.confirm({
            title: 'Le projet n’a pas pu être enregistré', content: messageOf(e),
            okText: 'Fermer sans enregistrer', okButtonProps: { danger: true }, cancelText: 'Rester',
            onOk: () => resolve(true), onCancel: () => resolve(false),
          });
        });
      }
    },
  };
  return commands;
}
export type Commands = ReturnType<typeof createCommands>;

export const CommandsContext = createContext<Commands>(null!);
export const useCommands = () => use(CommandsContext);

/** Returns true when the key press was a shortcut. */
export function handleKey(c: Commands, e: KeyboardEvent): boolean {
  const typing = (e.target as HTMLElement).closest?.('input, textarea, [contenteditable]');
  const dialog = document.querySelector('.ant-modal-wrap:not([style*="display: none"])');
  if (e.key === 'F11') return c.fullscreen(), true;
  if (dialog) return false;
  const opened = Boolean(projects.get().project);
  const key = e.key.toLowerCase();
  if (e.ctrlKey && !e.altKey) {
    if (key === 'n') return c.create(), true;
    if (key === 'o') return c.open(), true;
    if (!opened) return false;
    if (key === 's') return (e.shiftKey ? c.saveAs() : c.save()), true;
    if (typing) return false;
    if (key === 'y' || (key === 'z' && e.shiftKey)) return c.redo(), true;
    if (key === 'z') return c.undo(), true;
    return false;
  }
  if (typing || !opened || e.altKey || e.metaKey) return false;
  // The digits by their place: on a French keyboard, typing one needs Shift.
  const digit = /^(?:Digit|Numpad)([1-5])$/.exec(e.code);
  if (digit) return c.look((['front', 'side', 'back', 'top', 'angle'] as const)[Number(digit[1]) - 1]), true;
  const actions: Record<string, () => unknown> = {
    v: () => c.tool('select'), d: () => c.tool('translate'), t: () => c.tool('rotate'), e: () => c.tool('scale'),
    h: c.toggleHidden, i: c.isolateSelected, f: c.frame, r: c.toggleStyle, p: c.toggleProjection, g: () => c.toggle('grid'), delete: c.remove, escape: c.escape,
  };
  if (!Object.hasOwn(actions, key)) return false;
  actions[key]();
  return true;
}
