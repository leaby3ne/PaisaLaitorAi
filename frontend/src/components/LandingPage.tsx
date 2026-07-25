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
    <main className="landing-shell">
      <section className="landing-hero" aria-labelledby="landing-title">
        <p className="eyebrow">Colombian Spanish</p>
        <h1 id="landing-title">Habla Real</h1>
        <p>Speak like people actually talk. Compare textbook Spanish with Paisa and Nea register before you say it.</p>
        <button type="button" className="primary-button" onClick={onStart}>
          Probar el traductor
        </button>
      </section>

      <section className="landing-demo" aria-label="Translation example">
        <div className="landing-demo-copy">
          <p className="section-title">A quick example</p>
          <p className="demo-input">"{DEMO.input}"</p>
        </div>
        <div className="landing-card-stack">
          <article className="landing-result-card">
            <div className="tier-tag">Textbook</div>
            <p>{DEMO.textbook}</p>
            <span>Correct, neutral Spanish.</span>
          </article>
          <article className="landing-result-card featured">
            <div className="tier-tag">Paisa</div>
            <p>{DEMO.paisa}</p>
            <span>Natural Medellin speech.</span>
          </article>
          <article className="landing-result-card">
            <div className="tier-tag">Nea</div>
            <p>{DEMO.nea}</p>
            <span>Highly informal register.</span>
          </article>
        </div>
      </section>

      <section className="landing-situations">
        <div className="section-heading">
          <p className="section-title">Situations</p>
          <span>Choose the context</span>
        </div>
        <div className="landing-situation-row">
          {SITUATIONS.map((situation) => (
            <span key={situation.id} title={situation.description}>
              {situation.label}
            </span>
          ))}
        </div>
      </section>
    </main>
  );
}
