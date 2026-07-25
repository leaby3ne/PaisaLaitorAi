type MicButtonProps = {
  isRecording: boolean;
  isBusy: boolean;
  onToggle: () => void;
};

export function MicButton({ isRecording, isBusy, onToggle }: MicButtonProps) {
  return (
    <button type="button" className="secondary-button" disabled={isBusy} onClick={onToggle}>
      {isRecording ? 'Stop recording' : 'Use mic'}
    </button>
  );
}