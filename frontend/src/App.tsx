import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ErrorBanner } from './components/ErrorBanner';
import { LandingPage } from './components/LandingPage';
import { SituationChips } from './components/SituationChips';
import { TierCard } from './components/TierCard';
import { synthesizeTier, transcribeAudio, translateText } from './lib/api';
import { SITUATIONS } from './lib/situations';
import type { SituationId, TierId, TranslateResponseBody } from './lib/types';

const EMPTY_RESULTS: TranslateResponseBody | null = null;
const TIERS: TierId[] = ['textbook', 'paisa', 'nea'];
const WAVE_BARS = [28, 48, 34, 72, 40, 26, 56, 78, 34, 46, 70, 42, 28, 58, 44, 86, 64, 38, 54, 34, 48, 30];

const screenMotion = {
  initial: { opacity: 0, y: 22, scale: 0.985 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -18, scale: 0.985 },
  transition: { duration: 0.42, ease: 'easeOut' as const },
};

type AppScreen = 'translate' | 'results';
type InputMode = 'voice' | 'text';

export default function App() {
  const [view, setView] = useState<'landing' | 'translator'>('landing');
  const [input, setInput] = useState('');
  const [situationId, setSituationId] = useState<SituationId>('parcero');
  const [results, setResults] = useState<TranslateResponseBody | null>(EMPTY_RESULTS);
  const [screen, setScreen] = useState<AppScreen>('translate');
  const [inputMode, setInputMode] = useState<InputMode>('voice');
  const [activeTier, setActiveTier] = useState<TierId>('paisa');
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingAudioTier, setLoadingAudioTier] = useState<TierId | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const situationSliderRef = useRef<HTMLDivElement | null>(null);
  const selectedSituation = useMemo(
    () => SITUATIONS.find((situation) => situation.id === situationId) ?? SITUATIONS[0],
    [situationId],
  );

  useEffect(() => {
    return () => {
      recorderRef.current?.stream.getTracks().forEach((track) => track.stop());
    };
  }, []);
  function scrollSituations(direction: 'prev' | 'next') {
  const slider = situationSliderRef.current;
  if (!slider) return;

  const amount = slider.clientWidth * 0.7;
  slider.scrollBy({
    left: direction === 'next' ? amount : -amount,
    behavior: 'smooth',
  });
}

  async function handleTranslate(nextInput = input, source: InputMode = inputMode) {
    const phrase = nextInput.trim();

    if (!phrase) {
      if (source === 'voice') {
        setError(null);
        return;
      }

      setError('Enter an English phrase before translating.');
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const payload = await translateText({ input: phrase, situationId });
      setResults(payload);
      setInputMode(source);
      setActiveTier('paisa');
      setScreen('results');
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : 'Translation failed.');
    } finally {
      setIsLoading(false);
    }
  }

  async function handleVoiceConfirm() {
    if (input.trim()) {
      await handleTranslate(input, 'voice');
      return;
    }

    await handleMicToggle();
  }

  async function handleListen(tier: TierId, text: string) {
    setLoadingAudioTier(tier);
    setError(null);

    try {
      const audioBlob = await synthesizeTier(text, tier);
      const audioUrl = URL.createObjectURL(audioBlob);
      const audio = new Audio(audioUrl);
      audio.addEventListener('ended', () => URL.revokeObjectURL(audioUrl), { once: true });
      await audio.play();
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : 'Audio playback failed.');
    } finally {
      setLoadingAudioTier(null);
    }
  }

  function handleInputModeChange(nextMode: InputMode) {
    if (nextMode === inputMode) {
      return;
    }

    if (nextMode === 'text' && isRecording) {
      recorderRef.current?.stop();
      setIsRecording(false);
    }

    setInputMode(nextMode);
  }

  async function handleMicToggle() {
    if (isRecording) {
      recorderRef.current?.stop();
      setIsRecording(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Microphone capture is not available in this browser.');
      return;
    }

    setError(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = async () => {
        const audioBlob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        stream.getTracks().forEach((track) => track.stop());
        setIsTranscribing(true);

        try {
          const transcription = await transcribeAudio(audioBlob);
          const phrase = transcription.text.trim();
          setInput(phrase);
          setScreen('translate');

          if (phrase) {
            await handleTranslate(phrase, 'voice');
          } else {
            setError("I couldn't hear a phrase. Try the mic again.");
          }
        } catch (caughtError) {
          setError(caughtError instanceof Error ? caughtError.message : 'Transcription failed.');
        } finally {
          setIsTranscribing(false);
        }
      };

      recorder.start();
      recorderRef.current = recorder;
      setIsRecording(true);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : 'Microphone access failed.');
    }
  }

  if (view === 'landing') {
    return <LandingPage onStart={() => setView('translator')} />;
  }

  return (
    <main className="app-shell">
      <div className="app-canvas">
        <AnimatePresence mode="wait" initial={false}>
          {screen === 'translate' ? (
            <motion.section key="translate" className="screen translate-screen" aria-labelledby="translate-title" {...screenMotion}>
              <div className="top-bar">
                <div>
                  <p className="eyebrow">Colombian Spanish</p>
                  <h1 id="translate-title">Habla Real</h1>
                </div>
                {results ? (
                  <button type="button" className="icon-button" onClick={() => setScreen('results')} aria-label="Show translations">
                    Cards
                  </button>
                ) : null}
              </div>

              <div className="mode-header">
                <p>Tell me the English phrase.</p>
                <div className="mode-switch" role="tablist" aria-label="Input mode">
                  <button
                    type="button"
                    className={inputMode === 'voice' ? 'active' : ''}
                    onClick={() => handleInputModeChange('voice')}
                    aria-selected={inputMode === 'voice'}
                  >
                    Voice
                  </button>
                  <button
                    type="button"
                    className={inputMode === 'text' ? 'active' : ''}
                    onClick={() => handleInputModeChange('text')}
                    aria-selected={inputMode === 'text'}
                  >
                    Text
                  </button>
                </div>
              </div>

              <AnimatePresence mode="wait" initial={false}>
                {inputMode === 'voice' ? (
                  <motion.div
                    key="voice-input"
                    className="voice-recorder-card"
                    aria-label="Voice input recorder"
                    initial={{ opacity: 0, y: 16, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -12, scale: 0.98 }}
                    transition={{ duration: 0.3, ease: 'easeOut' }}
                  >
                    <span
                      className={`recording-time${isRecording ? ' is-recording' : ''}${isTranscribing ? ' is-transcribing' : ''}`}
                    >
                      {isTranscribing ? 'Transcribing...' : isRecording ? 'Listening...' : 'Tap mic to speak'}
                    </span>
                    <div className={`reference-wave${isRecording ? ' is-recording' : ''}`} aria-hidden="true">
                      {WAVE_BARS.map((height, index) => (
                        <span
                          key={index}
                          style={{
                            height: `${height}px`,
                            animationDelay: `${index * 42}ms`,
                          }}
                        />
                      ))}
                    </div>
                    {input ? <p className="captured-phrase">{input}</p> : null}
                    <div className="recorder-actions">
                      <button type="button" aria-label="Clear phrase" onClick={() => setInput('')}>
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M6 6l12 12" />
                          <path d="M18 6 6 18" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        className={isRecording ? 'recording' : ''}
                        aria-label={isRecording ? 'Stop recording' : 'Start recording'}
                        disabled={isTranscribing}
                        onClick={handleMicToggle}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M12 14a4 4 0 0 0 4-4V7a4 4 0 0 0-8 0v3a4 4 0 0 0 4 4Z" />
                          <path d="M5 10a7 7 0 0 0 14 0" />
                          <path d="M12 17v4" />
                          <path d="M8.5 21h7" />
                        </svg>
                      </button>
                      <button type="button" aria-label="Translate phrase" disabled={isLoading || isTranscribing} onClick={handleVoiceConfirm}>
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="m5 12 4 4L19 6" />
                        </svg>
                      </button>
                    </div>
                  </motion.div>
                ) : (
                  <motion.div
                    key="text-input"
                    className="input-card text-input-card"
                    initial={{ opacity: 0, y: 16, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -12, scale: 0.98 }}
                    transition={{ duration: 0.3, ease: 'easeOut' }}
                  >
                    <label className="section-title" htmlFor="phrase-input">
                      Type the English phrase
                    </label>
                    <textarea
                      id="phrase-input"
                      value={input}
                      onChange={(event) => setInput(event.target.value)}
                      placeholder="Type what you want to say..."
                    />
                    <div className="actions">
                      <button type="button" className="primary-button" disabled={isLoading} onClick={() => handleTranslate(input, 'text')}>
                        {isLoading ? 'Translating...' : 'Traducir'}
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              <AnimatePresence>
                {isLoading ? (
                  <motion.div
                    className="generating-card"
                    role="status"
                    aria-live="polite"
                    initial={{ opacity: 0, y: 14, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -10, scale: 0.98 }}
                    transition={{ duration: 0.28, ease: 'easeOut' }}
                  >
                    <div>
                      <p className="section-title">Generating</p>
                      <strong>Building translated cards</strong>
                    </div>
                    <div className="loading-dots" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </div>
                  </motion.div>
                ) : null}
              </AnimatePresence>

             <div className="situation-section">
  <div className="section-heading">
    <p className="section-title">Situation</p>
    <span className="slider-hint">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="m15 6-6 6 6 6" />
      </svg>
      Pick the context
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="m9 6 6 6-6 6" />
      </svg>
    </span>
  </div>

    <button
      type="button"
      className="situation-nav-button prev"
      aria-label="Previous situations"
      onClick={() => scrollSituations('prev')}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="m15 6-6 6 6 6" />
      </svg>
    </button>

    <SituationChips
      options={SITUATIONS}
      value={situationId}
      onChange={setSituationId}
      sliderRef={situationSliderRef}
    />

    <button
      type="button"
      className="situation-nav-button next"
      aria-label="Next situations"
      onClick={() => scrollSituations('next')}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="m9 6 6 6-6 6" />
      </svg>
    </button>
  </div>

              <div className="banner-stack">
                {error ? <ErrorBanner message={error} /> : null}
                {isTranscribing ? <div className="banner">Transcribing voice input...</div> : null}
              </div>
            </motion.section>
          ) : null}

          {screen === 'results' && results ? (
            <motion.section key="results" className="screen results-screen" aria-labelledby="results-title" {...screenMotion}>
            <div className="top-bar">
              <button type="button" className="icon-button" onClick={() => setScreen('translate')} aria-label="Back to phrase editor">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M15 6 9 12l6 6" />
                </svg>
              </button>
              <div className="result-heading">
                <p className="eyebrow">{selectedSituation.label}</p>
                <h1 id="results-title">Translated cards</h1>
              </div>
            </div>

              <AnimatePresence mode="wait" initial={false}>
                {inputMode === 'voice' ? (
                  <motion.div
                    key="results-voice-input"
                    className="voice-recorder-card compact"
                    aria-label="Voice input recorder"
                    initial={{ opacity: 0, y: 16, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -12, scale: 0.98 }}
                    transition={{ duration: 0.3, ease: 'easeOut' }}
                  >
                    <span
                      className={`recording-time${isRecording ? ' is-recording' : ''}${isTranscribing ? ' is-transcribing' : ''}`}
                    >
                      {isTranscribing ? 'Transcribing...' : isRecording ? 'Listening...' : 'Tap mic to translate again'}
                    </span>
                    <div className={`reference-wave${isRecording ? ' is-recording' : ''}`} aria-hidden="true">
                      {WAVE_BARS.map((height, index) => (
                        <span
                          key={index}
                          style={{
                            height: `${height}px`,
                            animationDelay: `${index * 42}ms`,
                          }}
                        />
                      ))}
                    </div>
                    {input ? <p className="captured-phrase">{input}</p> : null}
                    <div className="recorder-actions">
                      <button type="button" aria-label="Clear phrase" onClick={() => setInput('')}>
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M6 6l12 12" />
                          <path d="M18 6 6 18" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        className={isRecording ? 'recording' : ''}
                        aria-label={isRecording ? 'Stop recording' : 'Start recording'}
                        disabled={isTranscribing}
                        onClick={handleMicToggle}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M12 14a4 4 0 0 0 4-4V7a4 4 0 0 0-8 0v3a4 4 0 0 0 4 4Z" />
                          <path d="M5 10a7 7 0 0 0 14 0" />
                          <path d="M12 17v4" />
                          <path d="M8.5 21h7" />
                        </svg>
                      </button>
                      <button type="button" aria-label="Translate phrase" disabled={isLoading || isTranscribing} onClick={handleVoiceConfirm}>
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="m5 12 4 4L19 6" />
                        </svg>
                      </button>
                    </div>
                  </motion.div>
                ) : (
                  <motion.div
                    key="results-text-input"
                    className="input-card text-input-card compact"
                    initial={{ opacity: 0, y: 16, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -12, scale: 0.98 }}
                    transition={{ duration: 0.3, ease: 'easeOut' }}
                  >
                    <label className="section-title" htmlFor="results-phrase-input">
                      Type the English phrase
                    </label>
                    <textarea
                      id="results-phrase-input"
                      value={input}
                      onChange={(event) => setInput(event.target.value)}
                      placeholder="Type what you want to say..."
                    />
                    <div className="actions">
                      <button type="button" className="primary-button" disabled={isLoading} onClick={() => handleTranslate(input, 'text')}>
                        {isLoading ? 'Translating...' : 'Traducir'}
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

            {results.lowConfidence ? (
              <div className="banner">Assuming casual context. Adjust the situation if needed.</div>
            ) : null}
            {error ? <ErrorBanner message={error} /> : null}

            <div className="tier-tabs" role="tablist" aria-label="Translation registers">
              {TIERS.map((tier) => (
                <button
                  key={tier}
                  type="button"
                  className={activeTier === tier ? 'active' : ''}
                  onClick={() => setActiveTier(tier)}
                >
                  {tier}
                </button>
              ))}
            </div>

              <section className="cards-grid" aria-live="polite">
                <TierCard
                  key={activeTier}
                  tier={activeTier}
                  result={results.tiers[activeTier]}
                  isActive
                  index={0}
                  isLoadingAudio={loadingAudioTier === activeTier}
                  onFocus={() => setActiveTier(activeTier)}
                  onListen={handleListen}
                />
              </section>
            </motion.section>
          ) : null}
        </AnimatePresence>
      </div>
    </main>
  );
}
