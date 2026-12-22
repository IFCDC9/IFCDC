import React from "react";

type AuraSpeechPlayControlProps = {
  visible: boolean;
  onPlay: () => void;
  stopVisible?: boolean;
  onStop?: () => void;
};

export function AuraSpeechPlayControl({ visible, onPlay, stopVisible = false, onStop }: AuraSpeechPlayControlProps) {
  return (
    <>
      {visible ? (
        <button type="button" className="hq-btn hq-btn-primary hq-btn-sm" onClick={onPlay}>
          Play
        </button>
      ) : null}
      {stopVisible && onStop ? (
        <button type="button" className="hq-btn hq-btn-ghost hq-btn-sm" onClick={onStop}>
          Stop
        </button>
      ) : null}
    </>
  );
}
