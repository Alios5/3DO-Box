// The voices of the character: sound files, or sentences said by Windows, ElevenLabs or KidVoice. Its mouth follows them.
import { Alert, Button, Input, Select, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { useCommands, type Speaker } from './commands.tsx';
import { Icon } from './icons.tsx';
import { removeVoice, setVoiceWith, setVoiceYoung, type Project } from './project.ts';
import { drawingsOf } from './rig.ts';
import { Section } from './Section.tsx';
import { ui } from './settings.ts';
import { stopTrial } from './speech.ts';
import { useStore } from './store.ts';
import { Value } from './Value.tsx';
import { canSpeak, type Voice } from './voice.ts';

const ALONE = '';

/** A new voice for the ElevenLabs account, made from a description. */
function NewVoice({ onKept, onCancel }: { onKept: (id: string) => void; onCancel: () => void }) {
  const c = useCommands();
  const [description, setDescription] = useState('');
  const [name, setName] = useState('');
  const [trials, setTrials] = useState<{ id: string; sound: string }[]>([]);
  const [chosen, setChosen] = useState<string>();
  const [busy, setBusy] = useState<'design' | 'keep' | null>(null);
  useEffect(() => stopTrial, []);
  const hear = ({ id, sound }: { id: string; sound: string }) => {
    setChosen(id);
    void c.hear(sound);
  };
  const design = async () => {
    setBusy('design');
    const list = await c.design(description);
    setBusy(null);
    if (!list.length) return;
    setTrials(list);
    hear(list[0]);
  };
  const keep = async () => {
    setBusy('keep');
    const id = await c.keepVoice(name, description, chosen!);
    setBusy(null);
    if (id) onKept(id);
  };
  return (
    <>
      <Input.TextArea
        autoFocus autoSize={{ minRows: 3, maxRows: 8 }} maxLength={1000} value={description} aria-label="Description de la voix"
        placeholder="Une jeune femme à la voix claire et aiguë, joueuse, qui double un personnage de dessin animé. Accent français."
        onChange={(e) => setDescription(e.target.value)}
      />
      {trials.length > 0 && (
        <>
          <div className="presets">
            {trials.map((trial, i) => <button key={trial.id} type="button" className="tool" aria-pressed={chosen === trial.id} onClick={() => hear(trial)}>Essai {i + 1}</button>)}
          </div>
          <Input size="small" maxLength={60} value={name} placeholder="Nom de la voix" aria-label="Nom de la voix" onChange={(e) => setName(e.target.value)} />
        </>
      )}
      <div className="actions">
        {trials.length > 0 && <Button size="small" type="primary" loading={busy === 'keep'} disabled={!name.trim() || !!busy} onClick={keep}>Garder</Button>}
        <Button size="small" type={trials.length ? 'default' : 'primary'} loading={busy === 'design'} disabled={description.trim().length < 20 || !!busy} onClick={design}>{trials.length ? 'Autres essais' : 'Créer des essais'}</Button>
        <Button size="small" onClick={onCancel}>Retour</Button>
      </div>
      <Typography.Text type="secondary" className="small">Les essais utilisent des crédits ElevenLabs.</Typography.Text>
    </>
  );
}

const keyOf = ({ from, id }: Speaker) => `${from} ${id}`;

/** A sentence to be said by one of the voices of Windows, ElevenLabs or KidVoice. */
function Sentence({ onDone }: { onDone: () => void }) {
  const c = useCommands();
  const [windows, setWindows] = useState<Speaker[] | null>(null);
  const [eleven, setEleven] = useState<Speaker[]>([]);
  /** Undefined until it is known, null without ElevenLabs. */
  const [credits, setCredits] = useState<{ left: number | null } | null>();
  const [kid, setKid] = useState<Speaker[]>([]);
  const [kidCredits, setKidCredits] = useState<{ left: number | null } | null>();
  const [chosen, setChosen] = useState<string>();
  const [hearing, setHearing] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    void c.windowsSpeakers().then(setWindows);
    void c.credits().then(async (account) => {
      if (account) setEleven(await c.elevenSpeakers());
      setCredits(account);
    });
    void c.kidCredits().then(async (account) => {
      if (account) setKid(await c.kidSpeakers());
      setKidCredits(account);
    });
    return stopTrial;
  }, [c]);
  const all = [...(windows ?? []), ...eleven, ...kid];
  const known = !!windows && credits !== undefined && kidCredits !== undefined;
  // Windows costs nothing: nobody spends credits without choosing to.
  const speaker = all.find((s) => keyOf(s) === chosen) ?? windows?.[0];
  if (creating) return <NewVoice onCancel={() => setCreating(false)} onKept={async (id) => {
    setEleven(await c.elevenSpeakers());
    setChosen(keyOf({ id, name: '', from: 'ElevenLabs' }));
    setCreating(false);
  }} />;
  if (known && !all.length) return <Alert type="warning" showIcon title="Aucune voix trouvée. Ajoutes-en une dans Windows : Paramètres, Heure et langue, Voix." />;
  const hear = async () => {
    setHearing(true);
    await c.hearExample(speaker!.example!);
    setHearing(false);
  };
  const left = speaker?.from === 'KidVoice' ? kidCredits?.left : credits?.left;
  const say = async () => {
    setBusy(true);
    stopTrial();
    const done = await c.say(text, speaker!);
    setBusy(false);
    if (done) onDone();
  };
  const group = (label: string, list: Speaker[]) => ({ label, options: list.map((s) => ({ value: keyOf(s), label: s.name })) });
  return (
    <>
      <Input.TextArea autoFocus autoSize={{ minRows: 2, maxRows: 6 }} maxLength={2000} value={text} placeholder="Bonjour, je m’appelle…" aria-label="Phrase à dire" onChange={(e) => setText(e.target.value)} />
      <Select
        size="small" aria-label="Voix" showSearch={{ optionFilterProp: 'label' }} loading={!known} value={speaker && keyOf(speaker)} onChange={setChosen}
        options={[group('Windows', windows ?? []), ...(eleven.length ? [group('ElevenLabs', eleven)] : []), ...(kid.length ? [group('KidVoice (enfants)', kid)] : [])]}
      />
      {speaker?.about && <Typography.Text type="secondary" className="small">{speaker.about}</Typography.Text>}
      <div className="actions">
        <Button size="small" type="primary" loading={busy} disabled={!text.trim() || !speaker} onClick={say}>Dire</Button>
        {speaker?.example && <Button size="small" loading={hearing} disabled={busy} title="Un exemple de cette voix, sans crédits" onClick={hear}>Écouter</Button>}
        {credits && <Button size="small" disabled={busy} onClick={() => setCreating(true)}>Créer une voix…</Button>}
        <Button size="small" onClick={onDone}>Annuler</Button>
      </div>
      {speaker && speaker.from !== 'Windows' && <Typography.Text type="secondary" className="small">« Dire » utilise des crédits {speaker.from}.{typeof left === 'number' && ` Il en reste ${left.toLocaleString('fr')}.`}</Typography.Text>}
    </>
  );
}

/** What can be changed in the voice heard last. */
function Tuning({ voice }: { voice: Voice }) {
  const c = useCommands();
  const [dragged, setDragged] = useState<number | null>(null);
  const set = (young: number) => {
    setDragged(null);
    setVoiceYoung(voice.name, young);
    void c.speak(voice.name);
  };
  return (
    <div className="tuning">
      <Value
        label="Plus jeune" hint="Rend la voix plus aiguë, comme celle d’un enfant" value={dragged ?? voice.young ?? 0} range={[0, 100]} format={(v) => `${v} %`}
        changed={!!voice.young} onDrag={setDragged} onSet={set} onReset={() => set(0)}
      />
      <Button size="small" onClick={() => c.exportVoice(voice.name)}>Enregistrer le son…</Button>
    </div>
  );
}

export function Voices({ project: { voices, source, rig: { animations } } }: { project: Project }) {
  const c = useCommands();
  const { speaking } = useStore(ui);
  const [writing, setWriting] = useState(false);
  const [last, setLast] = useState<string | null>(null);
  if (speaking && speaking !== last) setLast(speaking);
  const bodies = [{ value: ALONE, label: 'Bouche seule' }, ...Object.keys(animations).map((name) => ({ value: name, label: name }))];
  return (
    <Section id="voices" title="Voix" extra={speaking && <Button size="small" type="text" onClick={() => c.speak(null)}>Arrêter</Button>}>
      {canSpeak(drawingsOf(source))
        ? !voices.length && !writing && <Typography.Text type="secondary" className="small">Ajoute un son ou écris une phrase : la bouche suit la voix.</Typography.Text>
        : <Alert type="info" showIcon title="Ce personnage n’a pas de bouche qui bouge. Demande à Claude : « Donne-lui un visage qui parle »." />}
      {voices.map((voice) => (
        <div key={voice.name}>
          <div className="voice">
            <button type="button" className="tool" aria-pressed={speaking === voice.name} title={`${voice.name} (${voice.duration.toFixed(1).replace('.', ',')} s)`} onClick={() => c.speak(voice.name)}>{voice.name}</button>
            <Select
              size="small" aria-label={`Animation avec ${voice.name}`} title="Animation qui accompagne la voix" options={bodies}
              value={voice.with !== undefined && Object.hasOwn(animations, voice.with) ? voice.with : ALONE}
              onChange={(name) => setVoiceWith(voice.name, name || undefined)}
            />
            <button type="button" className="tool" aria-label={`Retirer ${voice.name}`} title="Retirer (Ctrl Z pour la reprendre)" onClick={() => removeVoice(voice.name)}><Icon name="trash" size={14} /></button>
          </div>
          {last === voice.name && <Tuning voice={voice} />}
        </div>
      ))}
      {writing ? <Sentence onDone={() => setWriting(false)} /> : (
        <div className="actions">
          <Button size="small" onClick={() => c.addVoice()}>Ajouter un son…</Button>
          <Button size="small" onClick={() => setWriting(true)}>Écrire une phrase…</Button>
        </div>
      )}
    </Section>
  );
}
