// The skeleton of the character: its animations, its poses and its bones.
import { Alert, Button, Checkbox, Empty, Typography } from 'antd';
import { useEffect, useRef } from 'react';
import { handsOf, problemOf } from './autorig.ts';
import { useCommands } from './commands.tsx';
import { digitsOf, type HandKind } from './fingers.ts';
import { mirrorPose, setPose, type Project } from './project.ts';
import { drawingsOf, solved, type Bone, type Pose } from './rig.ts';
import { Section } from './Section.tsx';
import { settings, ui } from './settings.ts';
import { useStore } from './store.ts';
import { Value } from './Value.tsx';
import { Voices } from './VoicePanel.tsx';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const HANDS: [HandKind, string, string][] = [
  ['whole', 'Main entière', 'Un seul os : la main reste d’un bloc.'],
  ['thumb', 'Pouce et doigts', 'Le pouce se plie à part, les autres doigts se plient ensemble, comme dans une moufle.'],
  ['all', 'Tous les doigts', 'Chaque doigt a ses os et se plie séparément.'],
];

/** Which bones the hands get. */
function Fingers() {
  const c = useCommands();
  const { markers, fingers } = useStore(ui).placing!;
  const kind = handsOf(markers);
  const count = digitsOf(markers.left.hand).length;
  return (
    <>
      <div className="field">
        <span>Os des mains</span>
        <div className="presets" role="group" aria-label="Os des mains">
          {HANDS.map(([id, label]) => (
            <button key={id} type="button" className="tool" aria-pressed={kind === id} onClick={() => id !== kind && c.placeFingers(id)}>{label}</button>
          ))}
        </div>
      </div>
      <Typography.Text type="secondary" className="small">{HANDS.find(([id]) => id === kind)![2]}</Typography.Text>
      {kind === 'all' && (
        <div className="field">
          <span>Doigts par main, pouce compris</span>
          <div className="presets" role="group" aria-label="Doigts par main, pouce compris">
            {[3, 4, 5].map((n) => (
              <button key={n} type="button" className="tool" aria-pressed={count === n} onClick={() => n !== count && c.placeFingers('all', n)}>{n}</button>
            ))}
          </div>
        </div>
      )}
      {kind !== 'whole' && (
        <>
          {!fingers && <Alert type="warning" showIcon title="Je n’ai pas trouvé ces doigts sur le personnage : place leurs points à la main." />}
          <Typography.Text>Vérifie leurs points de près : le début de chaque doigt, là où il quitte la paume, et son bout.</Typography.Text>
          <div className="actions">
            <Button size="small" onClick={() => c.lookAtHand('left')}>Main gauche</Button>
            <Button size="small" onClick={() => c.lookAtHand('right')}>Main droite</Button>
            <Button size="small" type="text" onClick={() => { c.look('front'); c.frame(); }}>Tout voir</Button>
          </div>
        </>
      )}
    </>
  );
}

/** Puts the points of the automatic skeleton in place, then makes it. */
function Placing({ again }: { again: boolean }) {
  const c = useCommands();
  const { placing } = useStore(ui);
  const { symmetry } = useStore(settings);
  const { markers, sure } = placing!;
  const problem = problemOf(markers);
  return (
    <Section id="skeleton" title="Squelette automatique">
      <Typography.Text>
        Fais glisser chaque point sur son articulation, au milieu du membre. Passe ensuite de profil (touche 2) pour vérifier la profondeur.
      </Typography.Text>
      {!sure && <Alert type="warning" showIcon title="Les bras sont difficiles à repérer sur ce personnage : place bien les épaules, les coudes et les poignets." />}
      <Checkbox checked={symmetry} onChange={(e) => settings.set({ symmetry: e.target.checked })}>Même chose des deux côtés</Checkbox>
      <Fingers />
      {problem && <Alert type="error" showIcon title={problem} />}
      {again && <Typography.Text type="secondary" className="small">Il remplacera le squelette actuel. Les poses et les animations du script sont gardées.</Typography.Text>}
      <div className="actions">
        <Button type="primary" disabled={Boolean(problem)} onClick={c.makeSkeleton}>
          {again ? 'Refaire le squelette' : 'Créer le squelette'}
        </Button>
        <Button onClick={() => ui.set({ placing: null })}>Annuler</Button>
      </div>
      <Button size="small" type="text" onClick={() => c.placeSkeleton(true)}>Chercher les points à nouveau</Button>
    </Section>
  );
}

/** How much of each drawing of the face shows. */
function Face({ names, pose }: { names: string[]; pose: Pose }) {
  const { draftPose, playing } = useStore(ui);
  const shown = names.filter((id) => pose[id]);
  const rest = Object.fromEntries(Object.entries(pose).filter(([id]) => !names.includes(id)));
  const edit = (id: string, amount: number) => ({ ...pose, [id]: { amount } });
  return (
    <Section
      id="face" title="Visage"
      extra={!playing && shown.length > 0 && <Button size="small" type="text" onClick={() => setPose(rest)}>Au repos</Button>}
    >
      {playing ? <Typography.Text type="secondary" className="small">L’animation bouge le visage. Arrête-la pour le régler.</Typography.Text> : <div className="face">{names.map((id) => (
        <Value
          key={id} label={id.charAt(0).toUpperCase() + id.slice(1)} hint="0 % est le visage au repos" value={(draftPose ?? pose)[id]?.amount ?? 0} range={[0, 1]}
          format={(v) => `${Math.round(v * 100)} %`} changed={Boolean(pose[id])}
          onDrag={(v) => ui.set({ draftPose: edit(id, v) })}
          onSet={(v) => { setPose(edit(id, v)); ui.set({ draftPose: null }); }}
          onReset={() => setPose(edit(id, 0))}
        />
      ))}</div>}
    </Section>
  );
}

export function PosePanel({ project }: { project: Project }) {
  const { rig: { bones, poses, animations }, pose, source } = project;
  const c = useCommands();
  const { bone, boneAt, placing, playing, speaking, paused, speed } = useStore(ui);
  const row = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    row.current?.scrollIntoView({ block: 'nearest' });
  }, [bone]);
  if (placing) return <Placing again={bones.length > 0} />;
  if (!bones.length) {
    return (
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Ce personnage n’a pas encore de squelette.">
        <Button type="primary" disabled={!source.length} onClick={() => c.placeSkeleton()}>Créer un squelette</Button>
        <Typography.Paragraph type="secondary" className="small below">
          L’app propose l’emplacement des articulations et tu les corriges à la souris. Pour un personnage debout, avec deux bras et deux jambes. Sinon, demande à Claude : « Pose un squelette sur le personnage ».
        </Typography.Paragraph>
      </Empty>
    );
  }

  /** Each bone followed by those it carries, however the script lists them. */
  const tree = (parent: number, depth: number): [Bone, number][] =>
    bones.flatMap((b, i) => (b.parent === parent ? [[b, depth] as [Bone, number], ...tree(i, depth + 1)] : []));
  const take = (wanted: Pose) => {
    ui.set({ playing: null });
    setPose(wanted);
  };
  /** Opens the window of a bone in the scene, against this panel and level with the bone's name. */
  const choose = (id: string, button: HTMLElement) => {
    if (id === bone && boneAt) return ui.set({ bone: null });
    const top = button.getBoundingClientRect().top - button.closest('.editor')!.getBoundingClientRect().top;
    ui.set({ playing: null, bone: id, boneAt: { x: innerWidth, y: top } });
  };
  const moves = Object.entries(animations);
  // By name, the mouths, the looks, the eyebrows and the eyes are each together.
  const faces = drawingsOf(source).sort((a, b) => a.localeCompare(b, 'fr'));
  return (
    <>
      <div className="rig-head">
        <span>{bones.length > 1 ? `${bones.length} os` : '1 os'}</span>
        <Button size="small" title="Remettre les articulations en place, ou ajouter des os aux doigts" onClick={() => c.placeSkeleton()}>Refaire le squelette…</Button>
      </div>
      <Section id="animations" title="Animations" extra={playing && <Button size="small" type="text" onClick={() => c.play(null)}>Arrêter</Button>}>
        {moves.length ? (
          <div className="presets" role="group" aria-label="Animations">
            {moves.map(([name, { duration }]) => (
              <button key={name} type="button" className="tool" aria-pressed={playing === name} title={`${String(duration).replace('.', ',')} s`} onClick={() => c.play(name)}>{name}</button>
            ))}
          </div>
        ) : <Typography.Text type="secondary">Aucune animation. Demande à Claude, par exemple : « Fais-le marcher ».</Typography.Text>}
        {(playing || speaking) && (
          <>
            <Value
              label="Vitesse" hint="100 % est la vraie vitesse du mouvement" value={speed} range={[0.1, 2]} format={(v) => `${Math.round(v * 100)} %`} changed={speed !== 1}
              onDrag={(v) => ui.set({ speed: v })} onSet={(v) => ui.set({ speed: v })} onReset={() => ui.set({ speed: 1 })}
            />
            <Button size="small" onClick={c.pause}>{paused ? 'Reprendre' : 'Pause'}</Button>
          </>
        )}
      </Section>

      <Voices project={project} />

      <Section id="poses" title="Poses">
        <div className="presets" role="group" aria-label="Poses">
          <button type="button" className="tool" aria-pressed={!playing && !Object.keys(pose).length} onClick={() => take({})}>Au repos</button>
          {Object.entries(poses).map(([name, wanted]) => (
            <button key={name} type="button" className="tool" aria-pressed={!playing && same(solved(bones, wanted), pose)} onClick={() => take(wanted)}>{name}</button>
          ))}
        </div>
        <Button size="small" disabled={!Object.keys(pose).length || playing !== null} onClick={mirrorPose}>Inverser gauche et droite</Button>
      </Section>

      {faces.length > 0 && <Face names={faces} pose={pose} />}

      <Section id="bones" title="Os">
        <Typography.Text type="secondary" className="small">Clique sur un os, ici ou sur le personnage, pour le régler.</Typography.Text>
        <ul className="layers">
          {tree(-1, 0).map(([b, depth]) => (
            <li key={b.id} className={`layer ${b.id === bone ? 'active' : ''}`} style={{ paddingLeft: depth * 10 }}>
              <button ref={b.id === bone ? row : undefined} type="button" className="layer-name" aria-pressed={b.id === bone} onClick={(e) => choose(b.id, e.currentTarget)}>
                <span>{b.id}</span>
                {pose[b.id] && <b title="Bougé" aria-label="bougé">•</b>}
              </button>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}
