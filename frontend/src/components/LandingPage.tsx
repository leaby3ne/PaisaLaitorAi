type LandingPageProps = {
  onStart: () => void;
};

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

      <div className="landing-hero-content">
        <h1 className="landing-hero-title">Que mas pues Mor</h1>
        <button type="button" className="primary-button landing-hero-cta" onClick={onStart}>
          Entrar
        </button>
      </div>
    </main>
  );
}
