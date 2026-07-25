import { motion } from 'framer-motion';
import type { TierId, TierResult } from '../lib/types';

type TierCardProps = {
  tier: TierId;
  result: TierResult;
  isActive: boolean;
  index: number;
  isLoadingAudio: boolean;
  onFocus: () => void;
  onListen: (tier: TierId, text: string) => void;
};

const TITLES: Record<TierId, string> = {
  textbook: 'Textbook',
  paisa: 'Paisa',
  nea: 'Nea',
};

const SUBTITLES: Record<TierId, string> = {
  textbook: 'Clear and neutral',
  paisa: 'Warm Medellin flow',
  nea: 'Street-smart register',
};

export function TierCard({ tier, result, isActive, index, isLoadingAudio, onFocus, onListen }: TierCardProps) {
  return (
    <motion.article
      className={`tier-card ${isActive ? 'active' : ''}`}
      initial={{ opacity: 0, y: 26, scale: 0.96 }}
      animate={{ opacity: isActive ? 1 : 0.72, y: isActive ? 0 : 8, scale: isActive ? 1 : 0.985 }}
      transition={{ duration: 0.46, delay: index * 0.08, ease: 'easeOut' }}
      layout
      onFocus={onFocus}
      onMouseEnter={onFocus}
      tabIndex={0}
    >
      <div className="tier-card-header">
        <div>
          <div className="tier-tag">{TITLES[tier]}</div>
          <p>{SUBTITLES[tier]}</p>
        </div>
        <button
          type="button"
          className="icon-button listen-button"
          disabled={isLoadingAudio}
          onClick={() => onListen(tier, result.translation)}
          aria-label={`Listen to ${TITLES[tier]} translation`}
        >
          {isLoadingAudio ? '...' : 'Play'}
        </button>
      </div>

      <p className="translation">{result.translation}</p>
      <p className="explanation">{result.explanation}</p>

      {result.usedLexicon.length > 0 ? (
        <div className="detail-block">
          <p className="section-title">Used lexicon</p>
          <p className="list-copy">{result.usedLexicon.join(', ')}</p>
        </div>
      ) : null}

      {result.appropriateWhen ? (
        <div className="detail-block">
          <p className="section-title">Appropriate when</p>
          <p className="meta-copy">{result.appropriateWhen}</p>
        </div>
      ) : null}

      {result.avoidWhen ? (
        <div className="detail-block">
          <p className="section-title">Avoid when</p>
          <p className="meta-copy">{result.avoidWhen}</p>
        </div>
      ) : null}
    </motion.article>
  );
}
