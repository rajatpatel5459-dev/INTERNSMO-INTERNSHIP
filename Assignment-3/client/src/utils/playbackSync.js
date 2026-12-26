export function estimatePlaybackPosition(snapshot, serverClockOffsetMs = 0, nowMs = Date.now()) {
  const position = Number.isFinite(snapshot?.currentTime)
    ? snapshot.currentTime
    : Number.isFinite(snapshot?.positionSeconds)
      ? snapshot.positionSeconds
      : Number.isFinite(snapshot?.position)
        ? snapshot.position
        : NaN;
  if (!Number.isFinite(position) || position < 0) return null;
  if (!snapshot?.isPlaying || !Number.isFinite(snapshot.serverTimestamp)) return position;

  const estimatedServerNow = nowMs + (Number.isFinite(serverClockOffsetMs) ? serverClockOffsetMs : 0);
  return Math.max(0, position + Math.max(0, (estimatedServerNow - snapshot.serverTimestamp) / 1000));
}

export function getPlaybackCorrection(driftSeconds) {
  if (!Number.isFinite(driftSeconds)) return { type: 'none', playbackRate: 1 };
  if (Math.abs(driftSeconds) > 0.25) return { type: 'seek', playbackRate: 1 };
  if (Math.abs(driftSeconds) <= 0.04) return { type: 'rate', playbackRate: 1 };
  return {
    type: 'rate',
    playbackRate: Math.min(1.05, Math.max(0.95, 1 + driftSeconds * 0.2))
  };
}
