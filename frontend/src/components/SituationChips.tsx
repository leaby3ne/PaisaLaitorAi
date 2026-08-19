import type { SituationId, SituationOption } from '../lib/types';

type SituationChipsProps = {
  options: SituationOption[];
  value: SituationId;
  onChange: (value: SituationId) => void;
  sliderRef?: React.RefObject<HTMLDivElement | null>;
};

function SituationIcon({ id }: { id: SituationId }) {
  if (id === 'casa') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 10.5 12 4l8 6.5" />
        <path d="M6.5 9.5V20h11V9.5" />
        <path d="M10 20v-6h4v6" />
      </svg>
    );
  }

  if (id === 'parcero') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M8.5 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" />
        <path d="M15.5 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" />
        <path d="M3.5 20c.6-3.2 2.4-5 5-5s4.4 1.8 5 5" />
        <path d="M10.5 20c.6-3.2 2.4-5 5-5 2.1 0 3.7 1.2 4.6 3.5" />
      </svg>
    );
  }

  if (id === 'vueltas') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M7 7h10l2 5v6H5v-6l2-5Z" />
        <path d="M7.5 18.5h0" />
        <path d="M16.5 18.5h0" />
        <path d="M8 12h8" />
      </svg>
    );
  }

  if (id === 'perros') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 20s-7-4.2-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.8-7 10-7 10Z" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 12h14" />
      <path d="M12 5v14" />
      <path d="M7.5 7.5 16.5 16.5" />
      <path d="M16.5 7.5 7.5 16.5" />
    </svg>
  );
}

export function SituationChips({ options, value, onChange, sliderRef }: SituationChipsProps) {
  return (
    <div className="situation-slider" role="list" aria-label="Situation choices" ref={sliderRef}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          className={`situation-card${option.id === value ? ' active' : ''}`}
          onClick={() => onChange(option.id)}
          title={option.description}
        >
          <span className="situation-icon">
            <SituationIcon id={option.id} />
          </span>
          <span>
            <strong>{option.label}</strong>
            <small>{option.description}</small>
          </span>
        </button>
      ))}
    </div>
  );
}
