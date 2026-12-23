import { Alert, App as AntApp, Button, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { messageOf, setCode, type Project } from './project.ts';

const when = new Intl.DateTimeFormat('fr', { dateStyle: 'medium', timeStyle: 'short' });

/** The script that builds the character, and every version that ran before. */
export function ScriptDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const { message } = AntApp.useApp();
  const { versions } = project;
  const [code, edit] = useState(project.code);
  const [problem, setProblem] = useState('');
  const [running, setRunning] = useState(false);

  const run = async () => {
    setRunning(true);
    setProblem('');
    try {
      await setCode(code);
      message.success('Modèle mis à jour. Ctrl Z pour revenir en arrière.');
      onClose();
    } catch (e) {
      setProblem(messageOf(e));
    }
    setRunning(false);
  };

  return (
    <Modal
      open title="Script du personnage" width={860} onCancel={onClose}
      footer={[
        <Button key="close" onClick={onClose}>Fermer</Button>,
        <Button key="run" type="primary" loading={running} disabled={!code.trim() || code === project.code} onClick={run}>Exécuter</Button>,
      ]}
    >
      <div className="script">
        {versions.length > 1 && (
          <Select
            placeholder="Reprendre une ancienne version" aria-label="Anciennes versions" value={null}
            onChange={(index: number | null) => index !== null && edit(versions[index].code)}
            options={versions.map((v, i) => ({ value: i, label: `${when.format(v.at)}${v.code === project.code ? ' (actuelle)' : ''}` }))}
          />
        )}
        {problem && <Alert type="error" showIcon title={problem} />}
        <Input.TextArea className="code" value={code} onChange={(e) => edit(e.target.value)} autoSize={{ minRows: 16, maxRows: 24 }} spellCheck={false} aria-label="Script" placeholder="Claude écrit ici le script du personnage." />
      </div>
    </Modal>
  );
}
