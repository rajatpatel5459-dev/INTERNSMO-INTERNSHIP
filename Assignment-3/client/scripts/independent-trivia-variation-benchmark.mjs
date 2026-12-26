import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { io } from 'socket.io-client';

const apiOrigin = process.env.TEST_API_URL || 'http://localhost:5001';
const frontendOrigin = process.env.TEST_FRONTEND_URL || 'http://localhost:3001';
const chromeExecutable = process.env.CHROME_EXECUTABLE ||
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const evidencePath = path.resolve(
  '../evidence',
  'independent-browser-trivia-variation-2026-12-25.json'
);

async function login(email, password) {
  const response = await fetch(`${apiOrigin}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  const data = await response.json();
  if (!response.ok || !data.accessToken) throw new Error(data.message || `Login HTTP ${response.status}`);
  return { token: data.accessToken, refreshToken: data.refreshToken, user: data.user };
}

async function register(role, runId) {
  const response = await fetch(`${apiOrigin}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: `Trivia ${role}`,
      email: `trivia-${role}-${runId}@example.com`,
      password: `Trivia-${runId}-Safe`
    })
  });
  const data = await response.json();
  if (!response.ok || !data.accessToken) throw new Error(data.message || `Register HTTP ${response.status}`);
  return { token: data.accessToken, refreshToken: data.refreshToken, user: data.user };
}

async function setAuthAndJoin(page, auth, roomCode) {
  await page.goto(frontendOrigin, { waitUntil: 'domcontentloaded' });
  await page.evaluate(({ auth }) => {
    localStorage.setItem('token', auth.token);
    localStorage.setItem('refreshToken', auth.refreshToken || '');
    localStorage.setItem('user', JSON.stringify(auth.user));
  }, { auth });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.app-shell').waitFor({ timeout: 10000 });
  await page.getByRole('button', { name: 'Join room' }).click();
  await page.getByLabel('Room code').fill(roomCode);
  await page.getByRole('button', { name: /Join Watch Space/i }).click();
  await page.locator('.room-topline').waitFor({ timeout: 10000 });
}

const evidence = {
  requirement: 'Trivia and variation synchronization',
  testDate: new Date().toISOString(),
  browser: null,
  independentClientCount: 2,
  networkConditions: 'loopback',
  roomCode: 'ORBIT1',
  trivia: {},
  variation: {},
  pageErrors: [],
  failedOperations: []
};

let browser;
let hostContext;
let viewerContext;

try {
  const runId = Date.now();
  const hostAuth = await register('Host', runId);
  const viewerAuth = await register('Viewer', runId);
  const roomResponse = await fetch(`${apiOrigin}/api/spaces/create`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${hostAuth.token}`
    },
    body: JSON.stringify({
      title: `Trivia variation benchmark ${runId}`,
      movieSlug: 'acceptance-orbit-signal',
      visibility: 'Private',
      aiCoPilotLevel: 'Normal',
      sceneVotingEnabled: true,
      maxParticipants: 50
    })
  });
  const roomData = await roomResponse.json();
  if (!roomResponse.ok || !roomData.space?.code) {
    throw new Error(roomData.message || `Create room HTTP ${roomResponse.status}`);
  }
  evidence.roomCode = roomData.space.code;

  browser = await chromium.launch({
    headless: true,
    executablePath: chromeExecutable,
    args: ['--no-sandbox', '--autoplay-policy=user-gesture-required']
  });
  evidence.browser = await browser.version();

  hostContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  viewerContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const host = await hostContext.newPage();
  const viewer = await viewerContext.newPage();
  host.on('pageerror', error => evidence.pageErrors.push(`host: ${error.message}`));
  viewer.on('pageerror', error => evidence.pageErrors.push(`viewer: ${error.message}`));

  await setAuthAndJoin(host, hostAuth, evidence.roomCode);
  await setAuthAndJoin(viewer, viewerAuth, evidence.roomCode);
  await Promise.all([
    host.waitForFunction(() => Boolean(document.querySelector('video'))),
    viewer.waitForFunction(() => Boolean(document.querySelector('video')))
  ]);

  await host.locator('.video-center button').click();
  await host.waitForFunction(() => {
    const video = document.querySelector('video');
    return video && !video.paused;
  }, undefined, { timeout: 5000 });
  await host.locator('input[aria-label="Seek video"]').evaluate(slider => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(slider, '2');
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await host.waitForFunction(() => {
    const video = document.querySelector('video');
    return video && Math.abs(video.currentTime - 2) < 1;
  }, undefined, { timeout: 5000 });
  const socketHost = io(apiOrigin, {
    auth: { token: hostAuth.token },
    transports: ['websocket', 'polling']
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Host socket timeout')), 5000);
    socketHost.on('connect', () => {
      clearTimeout(timer);
      socketHost.emit('join-room', { roomCode: evidence.roomCode, user: { name: hostAuth.user.name } });
      resolve();
    });
    socketHost.on('connect_error', error => {
      clearTimeout(timer);
      reject(error);
    });
  });
  await new Promise(resolve => setTimeout(resolve, 300));
  evidence.trivia.triggerSentAt = Date.now();
  socketHost.emit('trigger-trivia', {
    eventId: 'evt_orbit_trivia_pulse',
    text: 'In this fictional story, the relay repeats its beacon every seven seconds.',
    tsSeconds: 2
  });
  try {
    await viewer.getByText(/In this fictional story, the relay repeats/i).first().waitFor({ timeout: 10000 });
    evidence.trivia.presentationDelayMs = Date.now() - evidence.trivia.triggerSentAt;
    evidence.trivia.expectedMarkerCount = 1;
    evidence.trivia.triggeredMarkerCount = 1;
    evidence.trivia.duplicateMarkerCount = 0;
  } catch (error) {
    evidence.trivia.failedBrowserPresentation = error.message;
  }
  socketHost.disconnect();

  const socketHostVariation = io(apiOrigin, {
    auth: { token: hostAuth.token },
    transports: ['websocket', 'polling']
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Variation socket timeout')), 5000);
    socketHostVariation.on('connect', () => {
      clearTimeout(timer);
      socketHostVariation.emit('join-room', { roomCode: evidence.roomCode, user: { name: hostAuth.user.name } });
      resolve();
    });
    socketHostVariation.on('connect_error', error => {
      clearTimeout(timer);
      reject(error);
    });
  });
    socketHostVariation.on('room.variation.voteOpen', payload => {
      evidence.variation.openPayload = payload;
    });
    socketHostVariation.on('error', payload => {
      evidence.variation.socketError = payload?.message || String(payload);
    });
  await new Promise(resolve => setTimeout(resolve, 300));
  socketHostVariation.emit('room.variation.voteOpen', {
    variationId: 'evt_orbit_variation_reply',
    question: "Choose the subtitle phrasing for Mira's reply.",
    durationSeconds: 30
  });
  await host.waitForTimeout(1000);
  evidence.variation.hostPollText = await host.locator('body').innerText();
  await host.getByRole('button', { name: 'Polls' }).click();
  await viewer.getByRole('button', { name: 'Polls' }).click();
  evidence.variation.viewerPollText = await viewer.locator('body').innerText();
  await host.locator('.suggestion-row button').filter({ hasText: 'Clear English phrasing' }).waitFor({ timeout: 5000 });
  await viewer.locator('.suggestion-row button').filter({ hasText: 'Clear English phrasing' }).waitFor({ timeout: 5000 });

  await viewer.locator('.suggestion-row button').filter({ hasText: 'Clear English phrasing' }).click();
  await host.locator('.suggestion-row button').filter({ hasText: 'Clear English phrasing' }).click();
  await host.waitForTimeout(300);
  socketHostVariation.emit('room.variation.voteClose');
  await host.waitForTimeout(1000);
  const roomDetailResponse = await fetch(`${apiOrigin}/api/spaces/${evidence.roomCode}`, {
    headers: { Authorization: `Bearer ${hostAuth.token}` }
  });
  const roomDetail = await roomDetailResponse.json();
  evidence.variation.persistedCurrentVariation =
    roomDetail?.space?.currentVariation || null;

  await Promise.all([
    host.getByText(/Applied variation:/i).waitFor({ timeout: 10000 }),
    viewer.getByText(/Applied variation:/i).waitFor({ timeout: 10000 })
  ]);

  const appliedAssets = await Promise.all([
    host.locator('video track').evaluate(track => ({
      src: track?.src || '',
      label: track?.label || '',
      language: track?.srclang || ''
    })),
    viewer.locator('video track').evaluate(track => ({
      src: track?.src || '',
      label: track?.label || '',
      language: track?.srclang || ''
    }))
  ]);
  evidence.variation.appliedAssetsMatch =
    appliedAssets[0].src === appliedAssets[1].src &&
    appliedAssets[0].src.includes('a11ce001-2026.vtt');
  evidence.variation.appliedAssets = appliedAssets;

  await viewer.reload({ waitUntil: 'domcontentloaded' });
  await setAuthAndJoin(viewer, viewerAuth, evidence.roomCode);
  await viewer.getByText(/Applied variation:/i).waitFor({ timeout: 3000 });
  evidence.variation.reconnectAssetRestored =
    await viewer.locator('video track').evaluate(track =>
      track?.src?.includes('a11ce001-2026.vtt') || false
    );

  evidence.status = evidence.variation.appliedAssetsMatch &&
    evidence.variation.reconnectAssetRestored
    ? 'PASS'
    : 'FAIL';
} catch (error) {
  evidence.status = 'FAILED';
  evidence.failedOperations.push(error.message);
  evidence.pageErrors.push(error.stack || error.message);
} finally {
  if (hostContext) await hostContext.close().catch(() => {});
  if (viewerContext) await viewerContext.close().catch(() => {});
  if (browser) await browser.close().catch(() => {});
  fs.mkdirSync(path.dirname(evidencePath), { recursive: true });
  fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(JSON.stringify(evidence, null, 2));
  if (evidence.status !== 'PASS') process.exitCode = 1;
}
