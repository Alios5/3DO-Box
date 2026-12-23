import { Slider } from 'antd';
import { Icon } from './icons.tsx';

/** One value. It shows in the scene while being dragged, and counts as one change once released. */
export function Value({ label, hint, value, range: [min, max], format, changed, onDrag, onSet, onReset }: {
  label: string; hint: string; value: number; range: readonly [number, number]; format: (v: number) => string; changed: boolean;
  onDrag: (v: number) => void; onSet: (v: number) => void; onReset: () => void;
}) {
  return (
    <div className="value">
      <span title={hint}>{label}</span>
      <Slider
        min={min} max={max} step={max - min > 10 ? 1 : 0.01} value={value} tooltip={{ open: false }} ariaLabelForHandle={label}
        onChange={onDrag} onChangeComplete={onSet}
      />
      <output>{format(value)}</output>
      <button type="button" className="tool" disabled={!changed} style={changed ? undefined : { visibility: 'hidden' }} aria-label={`${label} : revenir à la valeur d’origine`} title="Revenir à la valeur d’origine" onClick={onReset}>
        <Icon name="reset" size={13} />
      </button>
    </div>
  );
}
