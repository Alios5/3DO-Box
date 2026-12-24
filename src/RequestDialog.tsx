import { Button, Input, Modal, Segmented, Typography } from 'antd';
import { useState } from 'react';
import type { Finding } from './check.ts';
import { useCommands } from './commands.tsx';
import { dividesModel, type Project } from './project.ts';
import { LONGEST_REQUEST, REQUESTS, type RequestKind } from './requests.ts';
import { ui } from './settings.ts';

/** A request for Claude, already written: the user may complete it, then opens Claude with it or copies it. */
export function RequestDialog({ project, kind, findings }: { project: Project; kind: RequestKind; findings: Finding[] }) {
  const c = useCommands();
  const { name, path, model, script, rig } = project;
  const [detail, setDetail] = useState('');
  const about = REQUESTS[kind];
  const text = about.write({ name, path, model: Boolean(model), divided: dividesModel(script), bones: rig.bones.length > 0 }, findings)
    + (detail.trim() ? `\n\nMes précisions, qui passent avant le reste\n${detail.trim()}` : '');
  const close = () => ui.set({ asking: null });

  return (
    <Modal
      open title="Demander à Claude" width={720} onCancel={close}
      footer={[
        <Button key="copy" onClick={() => c.copyRequest(text)}>Copier la demande</Button>,
        <Button key="open" type="primary" onClick={() => c.openClaude(text)}>Ouvrir dans Claude</Button>,
      ]}
    >
      <div className="script">
        {model && (
          <Segmented
            block value={kind} aria-label="Demande"
            onChange={(next) => ui.set({ asking: next })}
            options={(Object.keys(REQUESTS) as RequestKind[]).map((k) => ({ value: k, label: REQUESTS[k].title }))}
          />
        )}
        <Typography.Text>{about.about}</Typography.Text>
        <Input.TextArea
          value={detail} onChange={(e) => setDetail(e.target.value)} autoSize={{ minRows: 2, maxRows: 5 }} maxLength={LONGEST_REQUEST / 6}
          aria-label="Précisions" placeholder="Tes précisions, si tu en as. Par exemple : garde le pull et la capuche ensemble."
        />
        <Input.TextArea className="code" value={text} readOnly autoSize={{ minRows: 10, maxRows: 16 }} aria-label="Texte de la demande" />
        <Typography.Text type="secondary">
          « Ouvrir dans Claude » ouvre une nouvelle session avec ce texte déjà écrit : il te reste à l’envoyer. Pour une session déjà ouverte, copie la demande et colle-la. Laisse 3DO-Box ouvert pendant le travail.
        </Typography.Text>
      </div>
    </Modal>
  );
}
