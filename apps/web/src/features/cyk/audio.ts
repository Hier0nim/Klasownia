/** The timer uses one browser audio context across countdowns and intervals. */
let audio: AudioContext | undefined;

/** Enable sound during a trusted click. Silent timing still works if audio is unavailable. */
export function enableTimerAudio() {
  const Audio =
    globalThis.AudioContext ||
    (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Audio) return;
  try {
    audio ??= new Audio();
    if (audio.state === "suspended") audio.resume().catch(() => {});
  } catch {
    // The timer has a persistent visual end signal.
  }
}

/** Play the cue for a countdown tick, phase change, or completion. */
export function playTimerCue(cue: "tick" | "phase" | "finished") {
  if (audio?.state !== "running") return;
  const pattern =
    cue === "finished"
      ? [
          [660, 0, 0.13],
          [880, 0.14, 0.23],
        ]
      : cue === "phase"
        ? [[740, 0, 0.16]]
        : [[510, 0, 0.08]];
  for (const [pitch, delay, duration] of pattern) {
    const start = audio.currentTime + delay;
    const tone = audio.createOscillator();
    const envelope = audio.createGain();
    tone.frequency.value = pitch;
    envelope.gain.setValueAtTime(0.001, start);
    envelope.gain.exponentialRampToValueAtTime(cue === "tick" ? 0.045 : 0.095, start + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.001, start + duration);
    tone.connect(envelope).connect(audio.destination);
    tone.start(start);
    tone.stop(start + duration);
    tone.onended = () => {
      tone.disconnect();
      envelope.disconnect();
    };
  }
}
