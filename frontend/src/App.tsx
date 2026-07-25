import { useEffect, useRef, useState } from 'react';
import { ErrorBanner } from './components/ErrorBanner';
import { MicButton } from './components/MicButton';
import { SituationChips } from './components/SituationChips';
import { TierCard } from './components/TierCard';
import { synthesizeTier, transcribeAudio, translateText } from './lib/api';
import type { SituationId, SituationOption, TierId, TranslateResponseBody } from './lib/types';

const SITUATIONS: SituationOption[] = [
  { id: 'casa', label: 'Problemas en casa', description: 'Neighbors, roommates, landlord drama' },
  { id: 'parcero', label: 'Con un parcero', description: 'Friends, plans, roasting, catching up' },
  { id: 'vueltas', label: 'Resolviendo vueltas', description: 'Errands, rides, delivery, markets' },
  { id: 'perros', label: 'Tirar los perros', description: 'Flirting or dating' },
  { id: 'otros', label: 'Otros', description: 'Anything else or ambiguous context' },
];

const EMPTY_RESULTS: TranslateResponseBody | null = null;

export default function App() {
  const [input, setInput] = useState('');
  const [situationId, setSituationId] = useState<SituationId>('parcero');
  const [results, setResults] = useState<TranslateResponseBody | null>(EMPTY_RESULTS);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingAudioTier, setLoadingAudioTier] = useState<TierId | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);

  useEffect(() => {
    return () => {
      recorderRef.current?.stream.getTracks().forEach((track) => track.stop());
    };
  }, []);

  async function handleTranslate() {
    if (!input.trim()) {
      setError('Enter an English phrase before translating.');
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const payload = await translateText({ input: input.trim(), situationId });
      setResults(payload);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : 'Translation failed.');
    } finally {
      setIsLoading(false);
    }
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
          setInput(transcription.text);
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

  return (
    <main className="app-shell">
      <header className="hero">
        <p>Colombian Spanish, the way people actually say it.</p>
        <h1>Habla Real</h1>
        <p>
          Translate intent, not just words. Pick the situation, compare textbook Spanish with Paisa and
          Nea register, and keep voice workflows in the same flow.
        </p>
      </header>

      <section className="app-grid">
        <div className="panel">
          <p className="section-title">What do you want to say?</p>
          <textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="Type the English phrase you want to say in Colombia..."
          />

          <p className="section-title">Situation</p>
          <SituationChips options={SITUATIONS} value={situationId} onChange={setSituationId} />

          <div className="actions">
            <button type="button" className="primary-button" disabled={isLoading} onClick={handleTranslate}>
              {isLoading ? 'Translating...' : 'Traducir'}
            </button>
            <MicButton isRecording={isRecording} isBusy={isTranscribing} onToggle={handleMicToggle} />
          </div>
        </div>

        <div className="banner-stack">
          {results?.lowConfidence ? (
            <div className="banner">Assuming this is casual context. Adjust the situation chip if needed.</div>
          ) : null}
          {error ? <ErrorBanner message={error} /> : null}
          {isTranscribing ? <div className="banner">Transcribing voice input...</div> : null}
        </div>

        {results ? (
          <section className="cards-grid">
            {(['textbook', 'paisa', 'nea'] as TierId[]).map((tier) => (
              <TierCard
                key={tier}
                tier={tier}
                result={results.tiers[tier]}
                isLoadingAudio={loadingAudioTier === tier}
                onListen={handleListen}
              />
            ))}
          </section>
        ) : null}
      </section>
    </main>
  );
}