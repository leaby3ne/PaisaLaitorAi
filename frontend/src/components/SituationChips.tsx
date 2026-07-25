import type { SituationId, SituationOption } from '../lib/types';

type SituationChipsProps = {
  options: SituationOption[];
  value: SituationId;
  onChange: (value: SituationId) => void;
};

export function SituationChips({ options, value, onChange }: SituationChipsProps) {
  return (
    <div className="chips" role="list" aria-label="Situation choices">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          className={`chip${option.id === value ? ' active' : ''}`}
          onClick={() => onChange(option.id)}
          title={option.description}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}