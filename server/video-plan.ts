export const videoDurations = [4, 6, 8] as const;

export function generatedSeconds(shot: { durationMs: number; trimInMs: number }) {
  return videoDurations.find((seconds) => seconds * 1000 >= shot.trimInMs + shot.durationMs);
}

export function isCastReference(target: string) {
  return /^cast-[01]$/.test(target);
}

export function referenceMatchesShot(reference: { target: string }, shotId: string) {
  return reference.target === shotId || isCastReference(reference.target);
}

export function videoTakePrompt(shot: {
  location: string; action: string; camera: string; lighting: string;
  performance?: string;
}) {
  const performance = shot.performance === 'visible-speaker'
    ? 'Show restrained speaking gestures and natural mouth motion for later synchronized dialogue.'
    : 'Keep visible mouths quiet and play reactions through gaze, posture and small gestures.';
  return `Original cinematic fiction. ${shot.location}. ${shot.action} Camera: ${shot.camera}. Light: ${shot.lighting}. Preserve the first frame’s fictional identity, wardrobe, props and geography. ${performance} No on-screen writing, logos, generated speech, violence or public figure likenesses.`;
}
