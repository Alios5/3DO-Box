import { Alert, Button, Modal, Tag } from 'antd';
import { lineOf, type Finding } from './check.ts';
import { ui } from './settings.ts';

/** What the check of the character found. A click shows the shapes in question. */
export function CheckDialog({ findings }: { findings: Finding[] }) {
  const close = () => ui.set({ checked: null });
  const show = ({ shapes }: Finding) => ui.set({ checked: null, mode: 'model', tool: 'select', bone: null, placing: null, playing: null, speaking: null, isolated: null, selected: shapes });
  return (
    <Modal
      open title="Contrôle du personnage" width={720} onCancel={close}
      footer={[
        <Button key="close" onClick={close}>Fermer</Button>,
        findings.length > 0 && <Button key="ask" type="primary" onClick={() => ui.set({ asking: 'joints' })}>Demander à Claude de corriger…</Button>,
      ]}
    >
      {findings.length ? (
        <ul className="findings">
          {findings.map((f, i) => (
            <li key={i}>
              <button type="button" disabled={!f.shapes.length} title={f.shapes.length ? 'Choisir ces calques dans la scène' : undefined} onClick={() => show(f)}>
                <Tag color={f.sure ? 'red' : 'orange'}>{f.sure ? 'Problème' : 'À regarder'}</Tag>
                <span>{lineOf(f)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Alert type="success" showIcon title="Aucun problème trouvé : pas de trou, tout est relié, et rien ne traverse la tenue." />
      )}
    </Modal>
  );
}
