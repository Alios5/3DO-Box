import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { App as AntApp } from 'antd';
import { useEffect, useMemo } from 'react';
import { CommandsContext, createCommands, handleKey, isSound } from './commands.tsx';
import { Editor } from './Editor.tsx';
import { Home } from './Home.tsx';
import { LAYER_DRAG } from './panels.tsx';
import { messageOf, projects } from './project.ts';
import { ui } from './settings.ts';
import { useStore } from './store.ts';
import { TitleBar } from './TitleBar.tsx';
import { serveTools } from './tools.ts';

export function App({ dark }: { dark: boolean }) {
  const { message, modal } = AntApp.useApp();
  const commands = useMemo(() => createCommands({ message, modal }), [message, modal]);
  const { project } = useStore(projects);
  const title = project ? `${project.name} - 3DO-Box` : '3DO-Box';

  useEffect(() => {
    const problem = (e: unknown) => ui.set({ serverProblem: messageOf(e) });
    const tools = serveTools((activity) => ui.set({ activity }));
    tools.catch(problem);
    invoke<string>('mcp_url').then((url) => ui.set({ url }), problem);
    const closing = getCurrentWindow().onCloseRequested(async (event) => {
      if (!(await commands.beforeQuit())) event.preventDefault();
    });
    const onKey = (e: KeyboardEvent) => {
      if (handleKey(commands, e)) e.preventDefault();
    };
    // The web page's own menu (reload, print...) has no place in an app, except to edit text.
    const onMenu = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('input, textarea')) e.preventDefault();
    };
    // A model or a voice may be dropped anywhere. Any other file dropped beside its place would replace the whole app.
    const onDrag = (e: DragEvent) => {
      // A layer only goes on another layer.
      if (e.dataTransfer?.types.includes(LAYER_DRAG) && !e.defaultPrevented) e.dataTransfer.dropEffect = 'none';
      e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      const file = [...(e.dataTransfer?.files ?? [])].find(({ name }) => /\.(glb|gltf|fbx|obj|stl|usdz)$/i.test(name));
      const sound = [...(e.dataTransfer?.files ?? [])].find(({ name }) => isSound(name));
      if (!file && !sound) return;
      e.stopPropagation();
      if (sound) return void commands.addVoice(sound);
      void commands.importModel(file);
    };
    window.addEventListener('dragover', onDrag);
    window.addEventListener('drop', onDrop, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('contextmenu', onMenu);
    return () => {
      window.removeEventListener('dragover', onDrag);
      window.removeEventListener('drop', onDrop, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('contextmenu', onMenu);
      for (const listener of [tools, closing]) listener.then((stop) => stop(), () => {});
    };
  }, [commands]);

  useEffect(() => {
    document.title = title;
    void getCurrentWindow().setTitle(title).catch(() => {});
  }, [title]);

  return (
    <CommandsContext value={commands}>
      <TitleBar />
      {project ? <Editor key={project.session} project={project} dark={dark} /> : <Home />}
    </CommandsContext>
  );
}
