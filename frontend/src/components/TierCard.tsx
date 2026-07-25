import type { TierId, TierResult } from '../lib/types';

type TierCardProps = {
  tier: TierId;
  result: TierResult;
  isLoadingAudio: boolean;
  onListen: (tier: TierId, text: string) => void;
};

const TITLES: Record<TierId, string> = {
  textbook: 'Textbook',
  paisa: 'Paisa',
  nea: 'Nea',
};

export function TierCard({ tier, result, isLoadingAudio, onListen }: TierCardProps) {
  return (
    <article className="panel tier-card">
      <div className="tier-tag">{TITLES[tier]}</div>
      <p className="translation">{result.translation}</p>
      <p className="explanation">{result.explanation}</p>

      {result.usedLexicon.length > 0 ? (
        <div>
          <p className="section-title">Used lexicon</p>
          <p className="list-copy">{result.usedLexicon.join(', ')}</p>
        </div>
      ) : null}

      {result.appropriateWhen ? (
        <div>
          <p className="section-title">Appropriate when</p>
          <p className="meta-copy">{result.appropriateWhen}</p>
        </div>
      ) : null}

      {result.avoidWhen ? (
        <div>
          <p className="section-title">Avoid when</p>
          <p className="meta-copy">{result.avoidWhen}</p>
        </div>
      ) : null}

      <div className="card-actions">
        <button
          type="button"
          className="ghost-button"
          disabled={isLoadingAudio}
          onClick={() => onListen(tier, result.translation)}
        >
          {isLoadingAudio ? 'Loading audio...' : 'Listen'}
        </button>
      </div>
    </article>
  );
}