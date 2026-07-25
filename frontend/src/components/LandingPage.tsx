type LandingPageProps = {
  onStart: () => void;
};

const LEFT_WORDS = ['¿Qué más pues?', 'Qué chimba', 'Dale que vamos', '¿Sí o qué?', 'Todo bien, parcero'];
const RIGHT_WORDS = ['Hágale pues', 'Qué pecao', 'Eso sí es verdad', 'Ave María pues', 'Quihubo, mor'];

export function LandingPage({ onStart }: LandingPageProps) {
  return (
    <main className="landing-hero">
      {/*
        Background video goes here.
        1. Drop your video file at: frontend/public/videos/hero.mp4
        2. If your file has a different name, update the src below to match.
        3. Vite serves anything in /public from the site root, so "/videos/hero.mp4"
           maps to "frontend/public/videos/hero.mp4" — no import needed.
      */}
      <video className="landing-hero-video" autoPlay muted loop playsInline>
        <source src="/videos/VideoPiasa.mp4" type="video/mp4" />
      </video>

      <div className="landing-hero-overlay" />

      <ul className="landing-hero-words landing-hero-words-left">
        {LEFT_WORDS.map((word) => (
          <li key={word}>{word}</li>
        ))}
      </ul>

      <div className="landing-hero-top">
        <img src="/videos/logo/logo-.png" alt="PaisaLAItor logo" className="landing-hero-logo" />
        <h1 className="landing-hero-title">
          PaisaL<span className="ai-text">AI</span>tor
        </h1>
      </div>

      <div className="landing-hero-content">
        <button type="button" className="primary-button landing-hero-cta" onClick={onStart}>
          Entrar
        </button>
      </div>

      <ul className="landing-hero-words landing-hero-words-right">
        {RIGHT_WORDS.map((word) => (
          <li key={word}>{word}</li>
        ))}
      </ul>
    </main>
  );
}
