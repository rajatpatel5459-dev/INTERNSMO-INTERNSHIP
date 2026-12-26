function transitionPlaybackState(playbackState, state, positionSeconds, now = new Date()) {
  if (
    !['play', 'pause', 'seek'].includes(state) ||
    !Number.isFinite(positionSeconds) ||
    positionSeconds < 0 ||
    !(now instanceof Date) ||
    !Number.isFinite(now.getTime())
  ) {
    return null;
  }

  const isPlaying = state === 'play'
    ? true
    : state === 'pause'
      ? false
      : Boolean(playbackState?.isPlaying);
  const lastUpdated = playbackState?.lastUpdated
    ? new Date(playbackState.lastUpdated).getTime()
    : NaN;
  const elapsedPlaybackSeconds = playbackState?.isPlaying && Number.isFinite(lastUpdated)
    ? Math.max(0, (now.getTime() - lastUpdated) / 1000)
    : 0;

  return {
    playbackState: {
      isPlaying,
      currentTime: positionSeconds,
      lastUpdated: now
    },
    elapsedPlaybackSeconds
  };
}

function getPlaybackPosition(playbackState, nowMs = Date.now()) {
  const position = Number.isFinite(playbackState?.currentTime)
    ? Math.max(0, playbackState.currentTime)
    : 0;
  const lastUpdatedMs = playbackState?.lastUpdated
    ? new Date(playbackState.lastUpdated).getTime()
    : NaN;
  if (!playbackState?.isPlaying || !Number.isFinite(lastUpdatedMs) || !Number.isFinite(nowMs)) {
    return position;
  }
  return position + Math.max(0, (nowMs - lastUpdatedMs) / 1000);
}

function createPlaybackSnapshot(playbackState, serverTimestamp = Date.now()) {
  return {
    ...playbackState,
    currentTime: getPlaybackPosition(playbackState, serverTimestamp),
    serverTimestamp
  };
}

module.exports = { transitionPlaybackState, getPlaybackPosition, createPlaybackSnapshot };
