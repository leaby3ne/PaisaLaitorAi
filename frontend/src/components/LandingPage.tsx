import { SITUATIONS } from '../lib/situations';

type LandingPageProps = {
  onStart: () => void;
};

const DEMO = {
  input: 'Hello, how are you?',
  textbook: '¿Cómo estás?',
  paisa: 'Hola, ¿qué más pues?',
  nea: '¿Quihubo parce, todo bien o qué?',
};

export function LandingPage({ onStart }: LandingPageProps) {
  return (
    <main className="app-shell">
      <header className="hero">
        <p>Colombian Spanish, the way people actually say it.</p>
        <h1>Habla Real</h1>
        <p>
          Learn to speak like a real Paisa. Type any English phrase and see it in Textbook, Paisa, and Nea
          Spanish side by side, with an explanation of why a local would actually say it that way.
        </p>
        <div className="actions">
          <button type="button" className="primary-button" onClick={onStart}>
            Probar el traductor
          </button>
        </div>
      </header>

      <section className="panel demo-panel">
        <p className="section-title">A quick example</p>
        <p className="demo-input">"{DEMO.input}"</p>
        <div className="cards-grid demo-grid">
          <article className="panel tier-card">
            <div className="tier-tag">Textbook</div>
            <p className="translation">{DEMO.textbook}</p>
            <p className="explanation">Correct, neutral Spanish — what a textbook would teach you.</p>
          </article>
          <article className="panel tier-card">
            <div className="tier-tag">Paisa</div>
            <p className="translation">{DEMO.paisa}</p>
            <p className="explanation">Natural, informal Medellín speech — fine with friends, coworkers, most strangers.</p>
          </article>
          <article className="panel tier-card">
            <div className="tier-tag">Nea</div>
            <p className="translation">{DEMO.nea}</p>
            <p className="explanation">Highly informal, identity-marked — great with close friends, risky with strangers.</p>
          </article>
        </div>
      </section>

      <section className="panel">
        <p className="section-title">Pick your situation, get the right register</p>
        <div className="chips">
          {SITUATIONS.map((situation) => (
            <span key={situation.id} className="chip" title={situation.description}>
              {situation.label}
            </span>
          ))}
        </div>
      </section>

      <section className="landing-cta">
        <button type="button" className="primary-button" onClick={onStart}>
          Empezar a traducir
        </button>
      </section>
    </main>
  );
}
