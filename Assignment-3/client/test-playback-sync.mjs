import assert from 'node:assert/strict';
import { estimatePlaybackPosition, getPlaybackCorrection } from './src/utils/playbackSync.js';

assert.equal(
  estimatePlaybackPosition(
    { currentTime: 30, isPlaying: true, serverTimestamp: 1000 },
    100,
    1050
  ),
  30.15
);
assert.equal(
  estimatePlaybackPosition(
    { currentTime: 30, isPlaying: false, serverTimestamp: 1000 },
    100,
    1050
  ),
  30
);
assert.equal(
  estimatePlaybackPosition({ currentTime: 30, isPlaying: true, serverTimestamp: NaN }, 0, 1050),
  30
);
assert.equal(estimatePlaybackPosition({ currentTime: -1, isPlaying: false }), null);
assert.deepEqual(getPlaybackCorrection(0.3), { type: 'seek', playbackRate: 1 });
assert.deepEqual(getPlaybackCorrection(0.1), { type: 'rate', playbackRate: 1.02 });
assert.deepEqual(getPlaybackCorrection(-0.1), { type: 'rate', playbackRate: 0.98 });
assert.deepEqual(getPlaybackCorrection(0.02), { type: 'rate', playbackRate: 1 });

console.log('Playback sync utility tests passed.');
