const methods = {
  meditation: {
    inhale: 4,
    exhale: 6,
    description: 'Breathe in for 4 seconds and out for 6.',
    cue: 'Notice your breath. Gently return to it when your mind wanders.'
  },
  casual: { inhale: 5, exhale: 5, description: '5–5 easy breathing. Let your attention rest on the breath.' },
  steady: { inhale: 5, exhale: 5, description: '5–5 steady breathing. Give your attention to the count.' },
  exhale: { inhale: 3, exhale: 5, description: '3–5 long exhale. Let your breath out gently.' },
  ground: { inhale: 4, exhale: 4, description: '4–4 grounding breath. Feel your feet on the floor as you breathe.' }
};

const levels = [
  { sessions: 0, minutes: 1 },
  { sessions: 2, minutes: 2 },
  { sessions: 5, minutes: 3 },
  { sessions: 9, minutes: 5 }
];
const xpPerSession = 25;
const sessionKeyPrefix = 'breathing.completed.';
const sessionIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const sessionIds = new Set();
const savedIds = new Set();
const $ = (id) => document.getElementById(id);
const triangle = document.querySelector('.triangle');
const method = $('method');
const duration = $('duration');
const toggle = $('toggle');
const reset = $('reset');
const rain = $('rain');
const music = $('music');
const audio = new SessionAudio();
const readyNote = 'Breathe gently and follow the pace that feels comfortable.';
const buttonLabels = { ready: 'Start', running: 'Pause', paused: 'Resume', complete: 'Start again' };
let state = 'ready';
let syncing = false;
let syncRequested = false;
let browserStorageAvailable = true;
let elapsed = 0;
let startedAt = 0;
let frameId;
let audioUpdate = 0;
let lastBreathCue;

function readBrowserProgress() {
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (!key?.startsWith(sessionKeyPrefix)) continue;
      const id = key.slice(sessionKeyPrefix.length);
      if (sessionIdPattern.test(id)) sessionIds.add(id);
    }
  } catch {
    browserStorageAvailable = false;
  }
}

function rememberSession(id) {
  if (sessionIds.has(id)) return;
  sessionIds.add(id);
  try {
    localStorage.setItem(sessionKeyPrefix + id, '1');
  } catch {
    browserStorageAvailable = false;
  }
}

async function syncProgress() {
  syncRequested = true;
  if (syncing) return;
  syncing = true;

  try {
    while (syncRequested) {
      syncRequested = false;
      const pending = [...sessionIds].filter((id) => !savedIds.has(id));
      const batch = pending.slice(0, 500);
      const options = { signal: AbortSignal.timeout(5000) };
      if (batch.length) {
        options.method = 'POST';
        options.headers = { 'Content-Type': 'application/json' };
        options.body = JSON.stringify(batch);
      }
      const response = await fetch('/api/progress', options);
      if (!response.ok) throw new Error('Progress is temporarily unavailable');

      const previousCount = sessionIds.size;
      for (const id of await response.json()) {
        savedIds.add(id);
        rememberSession(id);
      }
      if (sessionIds.size !== previousCount) updateProgress();
      syncRequested ||= pending.length > batch.length;
    }
    show('storage-status', 'Progress saved on this Mac.');
  } catch {
    show('storage-status', browserStorageAvailable
      ? 'Local database is offline. New sessions are saved in this browser.'
      : 'Local database is offline. Keep this tab open to retry saving.');
  } finally {
    syncing = false;
  }
}

function updateProgress() {
  const completed = sessionIds.size;
  const levelIndex = levels.findLastIndex((level) => completed >= level.sessions);
  const current = levels[levelIndex];
  const next = levels[levelIndex + 1];
  $('level').textContent = 'Level ' + (levelIndex + 1);
  $('xp').textContent = (completed * xpPerSession) + ' XP';
  $('sessions').textContent = completed + (completed === 1 ? ' session completed' : ' sessions completed');
  const progress = $('progress');
  progress.max = next ? next.sessions - current.sessions : 1;
  progress.value = next ? completed - current.sessions : 1;
  const toGo = next ? next.sessions - completed : 0;
  $('unlock').textContent = next
    ? 'Unlock ' + next.minutes + ' minutes in ' + toGo + (toGo === 1 ? ' session.' : ' sessions.')
    : 'All session lengths unlocked.';

  const selected = duration.value || '1';
  const options = levels.map(({ sessions, minutes }, index) => {
    const unit = minutes === 1 ? ' minute' : ' minutes';
    const option = new Option(minutes + unit, String(minutes));
    option.disabled = completed < sessions;
    if (option.disabled) option.textContent += ' (Level ' + (index + 1) + ')';
    return option;
  });
  duration.replaceChildren(...options);
  duration.value = options.some((option) => option.value === selected && !option.disabled) ? selected : '1';
}

function show(id, text) {
  const element = $(id);
  if (element.textContent !== text) element.textContent = text;
}

function durationMs() {
  return Number(duration.value) * 60000;
}

function formatTime(ms) {
  const seconds = Math.ceil(ms / 1000);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function render(time) {
  show('remaining', formatTime(Math.max(0, durationMs() - time)));
  if (state !== 'running') {
    show('phase', { ready: 'Ready to breathe', paused: 'Paused', complete: 'Session complete' }[state]);
    show('phase-time', '');
    if (state !== 'paused') triangle.style.removeProperty('--breath');
    audio.syncMusicToBreath(0);
    lastBreathCue = undefined;
    return;
  }

  const { inhale, exhale } = methods[method.value];
  const position = (time / 1000) % (inhale + exhale);
  const inhaling = position < inhale;
  const fraction = inhaling ? position / inhale : 1 - (position - inhale) / exhale;
  const expansion = (1 - Math.cos(Math.PI * fraction)) / 2;
  triangle.style.setProperty('--breath', .57 + .43 * expansion);
  audio.syncMusicToBreath(expansion);
  show('phase', inhaling ? 'Breathe in' : 'Breathe out');
  const remaining = Math.ceil(inhaling ? inhale - position : inhale + exhale - position);
  const breathCue = `${inhaling ? 'in' : 'out'}-${remaining}`;
  if (breathCue !== lastBreathCue) {
    audio.pulseBreathSecond(remaining, inhaling);
    lastBreathCue = breathCue;
  }
  show('phase-time', remaining + (remaining === 1 ? ' second' : ' seconds'));
}

function syncControls() {
  const active = state === 'running' || state === 'paused';
  toggle.textContent = buttonLabels[state];
  reset.disabled = state === 'ready';
  method.disabled = active;
  duration.disabled = active;
}

async function syncAudio() {
  const request = ++audioUpdate;
  const playing = state === 'running';
  try {
    await audio.update({ rain: playing && rain.checked, music: playing && music.checked });
    if (request === audioUpdate) show('audio-status', 'Choose either sound or play both together.');
  } catch {
    if (request === audioUpdate) show('audio-status', 'Audio is unavailable in this browser.');
  }
}

function completeSession() {
  state = 'complete';
  elapsed = durationMs();
  const previous = sessionIds.size;
  rememberSession(crypto.randomUUID());
  const unlocked = levels.find((level) => previous < level.sessions && sessionIds.size >= level.sessions);
  syncProgress();
  updateProgress();
  show('session-note', unlocked
    ? '+' + xpPerSession + ' XP. Unlocked ' + unlocked.minutes + '-minute sessions.'
    : '+' + xpPerSession + ' XP earned.');
  syncControls();
  syncAudio();
  render(elapsed);
}

function tick(now) {
  const time = elapsed + Math.max(0, now - startedAt);
  if (time >= durationMs()) {
    completeSession();
    return;
  }
  render(time);
  frameId = requestAnimationFrame(tick);
}

function pause() {
  elapsed += performance.now() - startedAt;
  cancelAnimationFrame(frameId);
  if (elapsed >= durationMs()) {
    completeSession();
    return;
  }
  state = 'paused';
  render(elapsed);
  syncControls();
  syncAudio();
}

function resetSession() {
  cancelAnimationFrame(frameId);
  state = 'ready';
  elapsed = 0;
  show('pattern', methods[method.value].description);
  show('session-note', readyNote);
  render(elapsed);
  syncControls();
  syncAudio();
}

toggle.addEventListener('click', () => {
  if (state === 'running') {
    pause();
    return;
  }
  if (state === 'complete') elapsed = 0;
  state = 'running';
  startedAt = performance.now();
  show('session-note', methods[method.value].cue ?? readyNote);
  syncControls();
  render(elapsed);
  frameId = requestAnimationFrame(tick);
  syncAudio();
});

reset.addEventListener('click', resetSession);
method.addEventListener('change', resetSession);
duration.addEventListener('change', resetSession);
rain.addEventListener('change', syncAudio);
music.addEventListener('change', syncAudio);

document.addEventListener('visibilitychange', () => {
  if (document.hidden && state === 'running') pause();
});

window.addEventListener('storage', (event) => {
  if (!event.key?.startsWith(sessionKeyPrefix)) return;
  readBrowserProgress();
  updateProgress();
  syncProgress();
});
window.addEventListener('online', syncProgress);
window.addEventListener('focus', syncProgress);

readBrowserProgress();
updateProgress();
resetSession();
syncProgress();
