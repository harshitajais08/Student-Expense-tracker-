/* AirDraw — hand-gesture drawing in the browser.
   Hand tracking: MediaPipe Tasks Vision (runs locally via WebAssembly). */

const $ = (id) => document.getElementById(id);

const els = {
  camera: $('camera'),
  handOverlay: $('handOverlay'),
  camPlaceholder: $('camPlaceholder'),
  cameraCard: document.querySelector('.camera-card'),
  canvasWrap: $('canvasWrap'),
  drawCanvas: $('drawCanvas'),
  cursorCanvas: $('cursorCanvas'),
  startOverlay: $('startOverlay'),
  startBtn: $('startBtn'),
  mouseOnlyBtn: $('mouseOnlyBtn'),
  statusPill: $('statusPill'),
  statusText: $('statusText'),
  gestureBadge: $('gestureBadge'),
  strokeCount: $('strokeCount'),
  emptyHint: $('emptyHint'),
  canvasHint: $('canvasHint'),
  fpsLabel: $('fpsLabel'),
  brushSize: $('brushSize'),
  brushValue: $('brushValue'),
  brushDot: $('brushDot'),
  mirrorToggle: $('mirrorToggle'),
  mouseToggle: $('mouseToggle'),
  responseSlider: $('responseSlider'),
  responseValue: $('responseValue'),
  delegateSelect: $('delegateSelect'),
  permissionBadge: $('permissionBadge'),
  permHint: $('permHint'),
  cameraModal: $('cameraModal'),
  cameraClose: $('cameraClose'),
  permRetryBtn: $('permRetryBtn'),
  permStatus: $('permStatus'),
  cameraErrorText: $('cameraErrorText'),
  helpBtn: $('helpBtn'),
  helpModal: $('helpModal'),
  helpClose: $('helpClose'),
  helpGotIt: $('helpGotIt'),
  toastStack: $('toastStack'),
};

const VISION_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/+esm';
const WASM_ROOT = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const COLORS = {
  ink: '#20243a', red: '#ef4444', blue: '#3b82f6', green: '#10b981', orange: '#f59e0b',
};
const COLOR_NAMES = { ink: 'Ink', red: 'Red', blue: 'Blue', green: 'Green', orange: 'Orange' };
const COLOR_ORDER = ['ink', 'red', 'blue', 'green', 'orange'];
const HAND_CONNECTIONS = [
  [0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],
  [10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17],
];
const DWELL_MS = 550;

// Higher level = lower filtering and more velocity look-ahead.
// All levels stay filtered — a stillness gate removes residual jitter at rest.
const RESPONSE_LEVELS = {
  1: { label: 'Smooth', minCutoff: 1.0, beta: 0.02, lookahead: 0 },
  2: { label: 'Balanced', minCutoff: 1.8, beta: 0.05, lookahead: 0.008 },
  3: { label: 'Responsive', minCutoff: 2.8, beta: 0.10, lookahead: 0.016 },
  4: { label: 'Fast', minCutoff: 4.5, beta: 0.16, lookahead: 0.024 },
  5: { label: 'Instant', minCutoff: 8, beta: 0.28, lookahead: 0.032 },
  6: { label: 'Turbo', minCutoff: 14, beta: 0.40, lookahead: 0.040 },
};

const STILL_WINDOW = 5;
const STILL_DISPLACEMENT = 4;

const HAND_LOSS_GRACE_MS = 220;
const GESTURE_STABLE_FRAMES = 2;
const GESTURE_BREAK_FRAMES = 3;

const state = {
  color: COLORS.ink, colorKey: 'ink', tool: 'brush', brushSize: 7,
  response: 5, delegate: 'GPU', mirror: true, mouseDraw: true,
  cameraOn: false, tracking: false, paused: false,
  gesture: 'none', handVisible: false,
  strokes: [], redo: [], current: null, activeSource: null,
  lastSmoothed: null, cursor: null, cursorMode: 'draw',
  hoveredTool: null, dwellStart: 0, lastActivation: 0,
  lastHandSeenAt: 0, inGrace: false,
  pendingGesture: null, pendingGestureFrames: 0,
};

let handLandmarker = null;
let cameraStream = null;
let dpr = Math.min(window.devicePixelRatio || 1, 2);
let canvasW = 0;
let canvasH = 0;
let dctx = els.drawCanvas.getContext('2d');
let cctx = els.cursorCanvas.getContext('2d');
let octx = els.handOverlay.getContext('2d');
let lastVideoTime = -1;
let lastDetectionTime = 0;
let lastDetectTimestamp = 0;
let rVFCStarted = false;
const useVideoFrameCallback = typeof HTMLVideoElement !== 'undefined' &&
  'requestVideoFrameCallback' in HTMLVideoElement.prototype;
let fpsCount = 0;
let fpsWindowStart = performance.now();

/* ---------- Small helpers ---------- */
function toast(message) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  els.toastStack.appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 260);
  }, 2000);
}

function setStatus(text, kind = '') {
  els.statusText.textContent = text;
  els.statusPill.className = 'status-pill' + (kind ? ' ' + kind : '');
}

function dist(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

/* ---------- Low-latency fingertip filtering ----------
   One Euro Filter: strong smoothing while still, almost none while moving fast. */
class LowPassFilter {
  constructor() { this.y = null; }
  filter(x, alpha) {
    this.y = this.y === null ? x : alpha * x + (1 - alpha) * this.y;
    return this.y;
  }
  get() { return this.y; }
  reset() { this.y = null; }
}

class OneEuroFilter {
  constructor(freq = 30, minCutoff = 2, beta = 0.1, dCutoff = 1) {
    this.freq = freq;
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.x = new LowPassFilter();
    this.dx = new LowPassFilter();
    this.lastTime = null;
  }
  alpha(cutoff) {
    const tau = 1 / (2 * Math.PI * cutoff);
    const te = 1 / this.freq;
    return 1 / (1 + tau / te);
  }
  filter(value, timestamp) {
    if (this.lastTime !== null) {
      const dt = (timestamp - this.lastTime) / 1000;
      if (dt > 0 && dt < 1) this.freq = 1 / dt;
    }
    this.lastTime = timestamp;
    const previous = this.x.get();
    const derivative = previous === null ? 0 : (value - previous) * this.freq;
    const smoothDerivative = this.dx.filter(derivative, this.alpha(this.dCutoff));
    const cutoff = this.minCutoff + this.beta * Math.abs(smoothDerivative);
    return this.x.filter(value, this.alpha(cutoff));
  }
  seed(value) {
    this.x.y = value;
    this.dx.reset();
    this.lastTime = null;
    this.freq = 30;
  }
  reset() {
    this.x.reset();
    this.dx.reset();
    this.lastTime = null;
    this.freq = 30;
  }
}

const filterX = new OneEuroFilter();
const filterY = new OneEuroFilter();
let trackedPoint = null;
let trackedTime = null;
let velocity = { x: 0, y: 0 };
let rawHistory = [];
let stillAnchor = null;

function resetTracking() {
  filterX.reset();
  filterY.reset();
  trackedPoint = null;
  trackedTime = null;
  velocity = { x: 0, y: 0 };
  rawHistory = [];
  stillAnchor = null;
}

function applyTracking(raw, now) {
  const cfg = RESPONSE_LEVELS[state.response];

  // If the fingertip has barely moved over the last few frames, lock onto a
  // fixed anchor. This removes the few-pixel landmark jitter at rest.
  rawHistory.push({ x: raw.x, y: raw.y, t: now });
  if (rawHistory.length > STILL_WINDOW) rawHistory.shift();
  const oldest = rawHistory[0];
  const netMovement = rawHistory.length >= 3 ? dist(raw, oldest) : Infinity;

  if (netMovement < STILL_DISPLACEMENT) {
    if (!stillAnchor) {
      stillAnchor = state.cursor
        ? { x: state.cursor.x, y: state.cursor.y }
        : (trackedPoint ? { x: trackedPoint.x, y: trackedPoint.y } : { x: raw.x, y: raw.y });
    }
    velocity.x = 0;
    velocity.y = 0;
    trackedPoint = stillAnchor;
    trackedTime = now;
    return { x: stillAnchor.x, y: stillAnchor.y };
  }

  if (stillAnchor) {
    // Movement resumed — restart the filter from the stable anchor to avoid a jump.
    filterX.seed(raw.x);
    filterY.seed(raw.y);
    stillAnchor = null;
  }

  filterX.minCutoff = cfg.minCutoff;
  filterY.minCutoff = cfg.minCutoff;
  filterX.beta = cfg.beta;
  filterY.beta = cfg.beta;
  const p = { x: filterX.filter(raw.x, now), y: filterY.filter(raw.y, now) };

  // Fast velocity estimate from the incoming point, used to cancel sensor latency.
  if (trackedPoint && trackedTime) {
    const dt = Math.max(1, now - trackedTime) / 1000;
    const vx = (p.x - trackedPoint.x) / dt;
    const vy = (p.y - trackedPoint.y) / dt;
    const blend = 0.35;
    velocity.x = velocity.x * blend + vx * (1 - blend);
    velocity.y = velocity.y * blend + vy * (1 - blend);
  }
  trackedPoint = p;
  trackedTime = now;

  const speed = Math.hypot(velocity.x, velocity.y);
  if (speed > 2500) {
    velocity.x *= 2500 / speed;
    velocity.y *= 2500 / speed;
  }

  const leadX = clamp(velocity.x * cfg.lookahead, -55, 55);
  const leadY = clamp(velocity.y * cfg.lookahead, -55, 55);
  return { x: clamp(p.x + leadX, 0, canvasW), y: clamp(p.y + leadY, 0, canvasH) };
}

/* ---------- Camera permission helpers ---------- */
const PERMISSION_INFO = {
  granted: {
    label: 'Allowed', cls: 'allowed',
    text: 'Camera permission is allowed for this site. Click “Try camera again” if the camera still does not start.',
    hint: 'Permission is allowed. Having trouble? Open camera setup.',
  },
  denied: {
    label: 'Blocked', cls: 'blocked',
    text: 'Camera is blocked for this site. Click the lock/camera icon in the address bar, set Camera to Allow, then try again.',
    hint: 'Blocked — open camera setup to learn how to allow it.',
  },
  prompt: {
    label: 'Ask me', cls: 'ask',
    text: 'Permission has not been asked yet. Click “Try camera again” and choose Allow in the browser prompt.',
    hint: 'Not asked yet — click to see camera setup.',
  },
  unsupported: {
    label: 'Not available', cls: '',
    text: 'This browser does not report camera permission status. Click “Try camera again” and accept the browser prompt.',
    hint: 'Click to see how to allow your webcam.',
  },
};

function refreshPermissionUI(stateName) {
  const info = PERMISSION_INFO[stateName] || PERMISSION_INFO.unsupported;
  els.permissionBadge.textContent = info.label;
  els.permissionBadge.className = 'perm-badge' + (info.cls ? ' ' + info.cls : '');
  els.permHint.textContent = info.hint;
  els.permStatus.textContent = info.text;
}

async function readCameraPermission() {
  let stateName = 'unsupported';
  try {
    if (navigator.permissions?.query) {
      const permission = await navigator.permissions.query({ name: 'camera' });
      stateName = permission.state;
      permission.onchange = () => readCameraPermission();
    }
  } catch (err) {
    stateName = 'unsupported';
  }
  refreshPermissionUI(stateName);
  return stateName;
}

function cameraErrorMessage(err) {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera permission was denied. Allow it in your browser (address bar → Camera → Allow), then try again.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No camera was found. Connect a webcam and try again.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Your camera is busy in another app such as Zoom, Teams or Photo Booth. Close it and try again.';
    case 'OverconstrainedError':
      return 'The camera could not meet the requested settings. Try again.';
    default:
      return err?.message || 'An unknown camera error occurred.';
  }
}

function cameraShortLabel(err) {
  if (err?.name === 'NotAllowedError' || err?.name === 'SecurityError') return 'Camera blocked';
  if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') return 'No camera found';
  if (err?.name === 'NotReadableError' || err?.name === 'TrackStartError') return 'Camera busy';
  return 'Camera unavailable';
}

function openCameraSetup() {
  readCameraPermission();
  els.cameraModal.hidden = false;
}
function closeCameraSetup() { els.cameraModal.hidden = true; }

/* ---------- Fixed-position finger cursor (selection mode) ---------- */
const fingerCursor = document.createElement('div');
Object.assign(fingerCursor.style, {
  position: 'fixed', left: '0', top: '0', width: '38px', height: '38px',
  borderRadius: '50%', pointerEvents: 'none', zIndex: '80',
  transform: 'translate(-50%, -50%)', display: 'none',
  border: '2px solid #22d3ee', boxShadow: '0 0 18px rgba(34,211,238,.65), inset 0 0 10px rgba(34,211,238,.25)',
  transition: 'opacity .15s ease',
});
document.body.appendChild(fingerCursor);

/* ---------- Canvas sizing & rendering ---------- */
function prepareCanvas(canvas, ctx) {
  canvas.width = Math.round(canvasW * dpr);
  canvas.height = Math.round(canvasH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function fitCanvases() {
  const rect = els.canvasWrap.getBoundingClientRect();
  canvasW = rect.width;
  canvasH = rect.height;
  prepareCanvas(els.drawCanvas, dctx);
  prepareCanvas(els.cursorCanvas, cctx);
  redrawAll();

  const camRect = els.handOverlay.getBoundingClientRect();
  els.handOverlay.width = Math.max(1, Math.round(camRect.width * dpr));
  els.handOverlay.height = Math.max(1, Math.round(camRect.height * dpr));
  octx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function strokeStyle(s) {
  dctx.lineCap = 'round';
  dctx.lineJoin = 'round';
  dctx.lineWidth = s.size;
  dctx.strokeStyle = s.color;
  dctx.fillStyle = s.color;
  dctx.globalCompositeOperation = s.eraser ? 'destination-out' : 'source-over';
}

function drawFullStroke(s) {
  if (!s.points.length) return;
  strokeStyle(s);
  if (s.points.length === 1) {
    dctx.beginPath();
    dctx.arc(s.points[0].x, s.points[0].y, s.size / 2, 0, Math.PI * 2);
    dctx.fill();
  } else {
    dctx.beginPath();
    dctx.moveTo(s.points[0].x, s.points[0].y);
    for (let i = 1; i < s.points.length; i++) dctx.lineTo(s.points[i].x, s.points[i].y);
    dctx.stroke();
  }
  dctx.globalCompositeOperation = 'source-over';
}

function redrawAll() {
  dctx.clearRect(0, 0, canvasW, canvasH);
  state.strokes.forEach(drawFullStroke);
  els.strokeCount.textContent = `${state.strokes.length} stroke${state.strokes.length === 1 ? '' : 's'}`;
  els.emptyHint.classList.toggle('hidden', state.strokes.length > 0);
}

function drawSegment(a, b, s) {
  strokeStyle(s);
  dctx.beginPath();
  dctx.moveTo(a.x, a.y);
  dctx.lineTo(b.x, b.y);
  dctx.stroke();
  dctx.globalCompositeOperation = 'source-over';
}

/* ---------- Stroke lifecycle ---------- */
function startStroke(point, source) {
  if (state.activeSource) return;
  const s = { color: state.color, size: state.brushSize, eraser: state.tool === 'eraser', points: [point] };
  state.strokes.push(s);
  state.redo.length = 0;
  state.current = s;
  state.activeSource = source;
  state.lastSmoothed = point;
  strokeStyle(s);
  dctx.beginPath();
  dctx.arc(point.x, point.y, s.size / 2, 0, Math.PI * 2);
  dctx.fill();
  dctx.globalCompositeOperation = 'source-over';
  els.emptyHint.classList.add('hidden');
  els.strokeCount.textContent = `${state.strokes.length} stroke${state.strokes.length === 1 ? '' : 's'}`;
}

function addStrokePoint(p) {
  if (!state.current) return;
  // Filtering already happens on the hand input; mouse input is already precise.
  const last = state.lastSmoothed;
  const gap = last ? dist(p, last) : 0;
  if (last && gap < 1.2) return;

  // Split long jumps into small steps so fast strokes stay smooth, not angular.
  if (last && gap > 16) {
    const steps = Math.min(10, Math.ceil(gap / 16));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const q = { x: last.x + (p.x - last.x) * t, y: last.y + (p.y - last.y) * t };
      const prev = state.current.points[state.current.points.length - 1];
      state.current.points.push(q);
      drawSegment(prev, q, state.current);
    }
  }
  state.current.points.push(p);
  drawSegment(state.current.points[state.current.points.length - 2] || last || p, p, state.current);
  state.lastSmoothed = p;
}

function endStroke(source) {
  if (source && state.activeSource !== source) return;
  if (!state.activeSource) return;
  state.current = null;
  state.activeSource = null;
  state.lastSmoothed = null;
}

function undo() {
  endStroke();
  const s = state.strokes.pop();
  if (s) state.redo.push(s);
  redrawAll();
  if (s) toast('Undid last stroke');
}

function redo() {
  endStroke();
  const s = state.redo.pop();
  if (s) state.strokes.push(s);
  redrawAll();
  if (s) toast('Redid stroke');
}

function clearCanvas() {
  endStroke();
  state.strokes.length = 0;
  state.redo.length = 0;
  redrawAll();
  toast('Canvas cleared');
}

function savePNG() {
  endStroke();
  const out = document.createElement('canvas');
  out.width = els.drawCanvas.width;
  out.height = els.drawCanvas.height;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#f8f9fd';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(els.drawCanvas, 0, 0);
  const link = document.createElement('a');
  link.download = `airdraw-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
  link.href = out.toDataURL('image/png');
  link.click();
  toast('Drawing saved as PNG');
}

/* ---------- Tool selection ---------- */
function syncToolUI() {
  document.querySelectorAll('.swatch').forEach((b) => b.classList.toggle('active', b.dataset.tool === `color:${state.colorKey}` && state.tool === 'brush'));
  document.querySelector('[data-tool="eraser"]').classList.toggle('active', state.tool === 'eraser');
  els.brushDot.style.width = `${Math.max(6, Math.min(28, state.brushSize))}px`;
  els.brushDot.style.height = els.brushDot.style.width;
  els.brushDot.style.background = state.tool === 'eraser' ? '#94a3b8' : state.color;
}

function selectColor(key) {
  state.colorKey = key;
  state.color = COLORS[key];
  state.tool = 'brush';
  syncToolUI();
  toast(`${COLOR_NAMES[key]} selected`);
}

function selectEraser() {
  state.tool = 'eraser';
  syncToolUI();
  toast('Eraser selected');
}

function activateTool(btn) {
  if (!btn) return;
  const t = btn.dataset.tool;
  if (t.startsWith('color:')) selectColor(t.slice(6));
  else if (t === 'eraser') selectEraser();
  else if (t === 'undo') undo();
  else if (t === 'redo') redo();
  else if (t === 'clear') clearCanvas();
  else if (t === 'save') savePNG();
  else if (t === 'camera') openCameraSetup();
  btn.classList.add('gesture-clicked');
  setTimeout(() => btn.classList.remove('gesture-clicked'), 180);
}

/* ---------- Hand analysis ---------- */
function fingerExtended(lm, tip, pip, wrist) {
  return dist(lm[tip], wrist) > dist(lm[pip], wrist) * 1.12;
}

function readGesture(lm) {
  const wrist = lm[0];
  const index = fingerExtended(lm, 8, 6, wrist);
  const middle = fingerExtended(lm, 12, 10, wrist);
  const ring = fingerExtended(lm, 16, 14, wrist);
  const pinky = fingerExtended(lm, 20, 18, wrist);
  if (index && !middle && !ring && !pinky) return 'draw';
  if (index && middle && !ring && !pinky) return 'select';
  return 'paused';
}

function isPinching(lm, videoW, videoH) {
  const dx = (lm[4].x - lm[8].x) * videoW;
  const dy = (lm[4].y - lm[8].y) * videoH;
  return Math.hypot(dx, dy) < 42;
}

// Prevent one bad frame from breaking a stroke or triggering a false pause.
function stabilizeGesture(raw) {
  if (raw === state.gesture) {
    state.pendingGesture = null;
    state.pendingGestureFrames = 0;
    return state.gesture;
  }
  if (raw !== state.pendingGesture) {
    state.pendingGesture = raw;
    state.pendingGestureFrames = 1;
  } else {
    state.pendingGestureFrames++;
  }
  const needed = state.gesture === 'draw' ? GESTURE_BREAK_FRAMES : GESTURE_STABLE_FRAMES;
  if (state.pendingGestureFrames >= needed) {
    state.pendingGesture = null;
    state.pendingGestureFrames = 0;
    return raw;
  }
  return state.gesture;
}

// Bridge brief tracking dropouts by coasting from the last known velocity.
function heldPoint(now) {
  const base = trackedPoint || state.cursor || { x: canvasW / 2, y: canvasH / 2 };
  const elapsed = Math.min(0.14, Math.max(0, (now - (trackedTime || now)) / 1000));
  return {
    x: clamp(base.x + velocity.x * elapsed, 0, canvasW),
    y: clamp(base.y + velocity.y * elapsed, 0, canvasH),
  };
}

function setGesture(g) {
  if (g === state.gesture) return;
  if (state.gesture === 'draw') endStroke('hand');
  state.gesture = g;
  state.pendingGesture = null;
  state.pendingGestureFrames = 0;
  state.lastSmoothed = null;
  state.hoveredTool = null;
  state.dwellStart = 0;
  resetTracking();
  clearGestureHover();

  els.gestureBadge.className = 'gesture-badge';
  if (g === 'draw') {
    els.gestureBadge.textContent = 'Drawing ✏️';
    els.gestureBadge.classList.add('draw');
    els.canvasHint.textContent = 'Drawing — move your index finger';
  } else if (g === 'select') {
    els.gestureBadge.textContent = 'Selecting 🎯';
    els.gestureBadge.classList.add('select');
    els.canvasHint.textContent = 'Selection mode — pinch or hover over a tool';
  } else if (g === 'paused') {
    els.gestureBadge.textContent = 'Paused ✊';
    els.canvasHint.textContent = 'Show one finger to draw again';
  } else {
    els.gestureBadge.textContent = 'No hand';
    els.canvasHint.textContent = 'Show your index finger to the camera and start drawing';
  }
}

function clearGestureHover() {
  document.querySelectorAll('.gesture-hover').forEach((el) => el.classList.remove('gesture-hover'));
}

function findToolAt(x, y) {
  const buttons = document.querySelectorAll('[data-tool]');
  for (const btn of buttons) {
    const r = btn.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return btn;
  }
  return null;
}

function drawHandOverlay(lm) {
  const w = els.handOverlay.clientWidth;
  const h = els.handOverlay.clientHeight;
  octx.clearRect(0, 0, w, h);
  const accent = state.gesture === 'draw' ? state.color : state.gesture === 'select' ? '#22d3ee' : '#94a3b8';

  octx.lineWidth = 2.5;
  octx.strokeStyle = accent;
  octx.globalAlpha = 0.75;
  octx.beginPath();
  for (const [a, b] of HAND_CONNECTIONS) {
    octx.moveTo(lm[a].x * w, lm[a].y * h);
    octx.lineTo(lm[b].x * w, lm[b].y * h);
  }
  octx.stroke();

  octx.globalAlpha = 1;
  octx.fillStyle = '#0b1020';
  for (const p of lm) {
    octx.beginPath();
    octx.arc(p.x * w, p.y * h, 3, 0, Math.PI * 2);
    octx.fill();
  }

  const tip = lm[8];
  const r = state.gesture === 'draw' ? 9 : 7;
  octx.beginPath();
  octx.arc(tip.x * w, tip.y * h, r, 0, Math.PI * 2);
  octx.fillStyle = accent;
  octx.fill();
  octx.lineWidth = 3;
  octx.strokeStyle = '#ffffff';
  octx.stroke();
}

function toCanvasPoint(landmark) {
  const x = state.mirror ? 1 - landmark.x : landmark.x;
  return { x: clamp(x * canvasW, 0, canvasW), y: clamp(landmark.y * canvasH, 0, canvasH) };
}

function processResult(result, now) {
  const landmarks = result?.landmarks?.[0];
  if (!landmarks) {
    // Bridge short dropouts so the stroke doesn't break on a missed frame.
    if (state.gesture === 'draw' && !state.paused && state.lastHandSeenAt &&
        state.activeSource !== 'mouse' && now - state.lastHandSeenAt < HAND_LOSS_GRACE_MS) {
      state.inGrace = true;
      const p = heldPoint(now);
      state.cursor = { ...p, mode: 'draw' };
      if (!state.current) startStroke(p, 'hand');
      else addStrokePoint(p);
      return;
    }
    state.inGrace = false;
    state.handVisible = false;
    setGesture('none');
    resetTracking();
    octx.clearRect(0, 0, els.handOverlay.clientWidth, els.handOverlay.clientHeight);
    fingerCursor.style.display = 'none';
    state.cursor = null;
    return;
  }

  const wasInGrace = state.inGrace;
  state.handVisible = true;
  state.lastHandSeenAt = now;
  state.inGrace = false;
  const rawGesture = state.paused ? 'paused' : readGesture(landmarks);
  const g = stabilizeGesture(rawGesture);
  setGesture(g);
  drawHandOverlay(landmarks);

  if (g === 'draw') {
    fingerCursor.style.display = 'none';
    // While a gesture change is still being confirmed, hold the brush instead of
    // drawing with a fist or two-finger hand position.
    if (rawGesture !== 'draw') {
      state.cursor = null;
    } else {
      if (wasInGrace) resetTracking();
      const p = applyTracking(toCanvasPoint(landmarks[8]), now);
      state.cursor = { ...p, mode: 'draw' };
      if (!state.activeSource || state.activeSource === 'hand') {
        if (!state.current) startStroke(p, 'hand');
        else addStrokePoint(p);
      }
    }
  } else if (g === 'select') {
    endStroke('hand');
    state.cursor = null;
    const mid = {
      x: (landmarks[8].x + landmarks[12].x) / 2,
      y: (landmarks[8].y + landmarks[12].y) / 2,
    };
    const sx = (state.mirror ? 1 - mid.x : mid.x) * window.innerWidth;
    const sy = mid.y * window.innerHeight;
    fingerCursor.style.display = 'block';
    fingerCursor.style.left = `${sx}px`;
    fingerCursor.style.top = `${sy}px`;

    const btn = findToolAt(sx, sy);
    if (btn !== state.hoveredTool) {
      clearGestureHover();
      state.hoveredTool = btn;
      state.dwellStart = now;
    }
    let progress = 0;
    if (btn) {
      btn.classList.add('gesture-hover');
      progress = clamp((now - state.dwellStart) / DWELL_MS, 0, 1);
      const canActivate = now - state.lastActivation > 900;
      const pinching = isPinching(landmarks, els.camera.videoWidth || 640, els.camera.videoHeight || 480);
      if (canActivate && (progress >= 1 || pinching)) {
        activateTool(btn);
        state.lastActivation = now;
        state.dwellStart = now;
        progress = 0;
      }
    }
    fingerCursor.style.background = `conic-gradient(#22d3ee ${progress * 360}deg, rgba(34,211,238,.10) 0deg)`;
  } else {
    fingerCursor.style.display = 'none';
    state.cursor = null;
    endStroke('hand');
  }
}

/* ---------- Cursor rendering on the canvas ---------- */
function drawCursor() {
  cctx.clearRect(0, 0, canvasW, canvasH);
  const c = state.cursor;
  if (!c) return;
  const color = c.mode === 'draw' && state.tool === 'eraser' ? '#64748b' : state.color;
  cctx.save();
  cctx.shadowColor = color;
  cctx.shadowBlur = 16;
  cctx.beginPath();
  cctx.arc(c.x, c.y, Math.max(5, state.brushSize / 2), 0, Math.PI * 2);
  cctx.fillStyle = color;
  cctx.globalAlpha = 0.85;
  cctx.fill();
  cctx.restore();
  cctx.beginPath();
  cctx.arc(c.x, c.y, Math.max(9, state.brushSize / 2 + 4), 0, Math.PI * 2);
  cctx.strokeStyle = 'rgba(255,255,255,.9)';
  cctx.lineWidth = 1.5;
  cctx.stroke();
}

/* ---------- Main loop ---------- */
function detectFrame(now) {
  if (!state.tracking || state.paused || !handLandmarker || els.camera.readyState < 2) return;
  // MediaPipe requires strictly increasing timestamps; interleave-safe.
  const ts = Math.max(now, lastDetectTimestamp + 1);
  lastDetectTimestamp = ts;
  lastDetectionTime = now;
  try {
    const result = handLandmarker.detectForVideo(els.camera, ts);
    processResult(result, ts);
    fpsCount++;
  } catch (err) {
    console.error('Hand detection error:', err);
  }
}

// React to camera frames as soon as they arrive instead of waiting for the next animation frame.
function watchVideoFrames() {
  if (!useVideoFrameCallback || !state.cameraOn || rVFCStarted) return;
  rVFCStarted = true;
  const onFrame = (now) => {
    if (!state.cameraOn) { rVFCStarted = false; return; }
    detectFrame(now);
    els.camera.requestVideoFrameCallback(onFrame);
  };
  els.camera.requestVideoFrameCallback(onFrame);
}

function loop(now) {
  requestAnimationFrame(loop);

  // Fallback for browsers without requestVideoFrameCallback (or if it stalls).
  if (state.tracking && !state.paused && handLandmarker && els.camera.readyState >= 2) {
    const stalled = now - lastDetectionTime > 110;
    if ((!useVideoFrameCallback || stalled) && els.camera.currentTime !== lastVideoTime) {
      lastVideoTime = els.camera.currentTime;
      detectFrame(now);
    }
  }

  drawCursor();

  if (now - fpsWindowStart >= 700) {
    const fps = Math.round((fpsCount * 1000) / (now - fpsWindowStart));
    els.fpsLabel.textContent = state.tracking && !state.paused ? `${fps} fps` : '— fps';
    fpsCount = 0;
    fpsWindowStart = now;
  }
}

/* ---------- Camera + model startup ---------- */
function stopCamera() {
  if (cameraStream) {
    cameraStream.getTracks().forEach((t) => t.stop());
    cameraStream = null;
    els.camera.srcObject = null;
  }
  if (handLandmarker) {
    try { handLandmarker.close?.(); } catch (err) { console.warn('Could not close landmarker:', err); }
    handLandmarker = null;
  }
  state.cameraOn = false;
  state.tracking = false;
  state.paused = false;
  state.inGrace = false;
  state.lastHandSeenAt = 0;
  state.pendingGesture = null;
  state.pendingGestureFrames = 0;
  rVFCStarted = false;
  resetTracking();
}

async function startCamera() {
  if (state.cameraOn) return;
  els.startBtn.disabled = true;
  els.startBtn.textContent = 'Starting…';
  setStatus('Starting camera…', 'loading');

  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Camera API is unavailable. Open the app from http://localhost or https.');
    }
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 60, max: 60 },
        facingMode: 'user',
      },
      audio: false,
    });
    els.camera.srcObject = cameraStream;
    await els.camera.play();

    setStatus('Loading hand model…', 'loading');
    els.startBtn.textContent = 'Loading model…';
    const vision = await import(VISION_CDN);
    const fileset = await vision.FilesetResolver.forVisionTasks(WASM_ROOT);
    const options = (delegate) => ({
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: 'VIDEO',
      numHands: 1,
      minHandDetectionConfidence: 0.4,
      minHandPresenceConfidence: 0.35,
      minTrackingConfidence: 0.35,
    });
    try {
      handLandmarker = await vision.HandLandmarker.createFromOptions(fileset, options(state.delegate));
    } catch (delegateErr) {
      console.warn(`${state.delegate} delegate unavailable, falling back to CPU:`, delegateErr);
      handLandmarker = await vision.HandLandmarker.createFromOptions(fileset, options('CPU'));
      state.delegate = 'CPU';
      els.delegateSelect.value = 'CPU';
    }

    state.cameraOn = true;
    state.tracking = true;
    state.paused = false;
    lastDetectionTime = 0;
    lastDetectTimestamp = 0;
    state.lastHandSeenAt = 0;
    state.pendingGesture = null;
    state.pendingGestureFrames = 0;
    watchVideoFrames();
    els.camPlaceholder.classList.add('hidden');
    els.cameraCard.classList.add('online');
    els.startOverlay.classList.add('hidden');
    els.cameraErrorText.hidden = true;
    setStatus('Tracking your hand', 'live');
    readCameraPermission();
    toast('Camera ready — raise your index finger');
  } catch (err) {
    console.error('AirDraw startup failed:', err);
    const detail = cameraErrorMessage(err);
    const shortLabel = cameraShortLabel(err);
    stopCamera();
    els.cameraCard.classList.remove('online');
    els.camPlaceholder.classList.remove('hidden');
    els.camPlaceholder.querySelector('p').textContent = shortLabel;
    els.startOverlay.classList.remove('hidden');
    els.startBtn.disabled = false;
    els.startBtn.innerHTML = '<span>Try again</span><span class="btn-arrow">→</span>';
    setStatus(shortLabel, 'error');
    els.cameraErrorText.textContent = detail;
    els.cameraErrorText.hidden = false;
    state.mouseDraw = true;
    els.mouseToggle.checked = true;
    readCameraPermission();
    toast(`${shortLabel} — mouse drawing still works. Click the status pill for help.`);
    if (err?.name === 'NotAllowedError' || err?.name === 'SecurityError') openCameraSetup();
  }
}

function togglePause() {
  if (!state.cameraOn) return;
  state.paused = !state.paused;
  if (state.paused) {
    setStatus('Tracking paused', '');
    setGesture('paused');
    toast('Tracking paused');
  } else {
    setStatus('Tracking your hand', 'live');
    toast('Tracking resumed');
  }
}

/* ---------- Mouse fallback ---------- */
function pointerPos(e) {
  const r = els.drawCanvas.getBoundingClientRect();
  return { x: clamp(e.clientX - r.left, 0, r.width), y: clamp(e.clientY - r.top, 0, r.height) };
}
els.drawCanvas.addEventListener('pointerdown', (e) => {
  if (!state.mouseDraw) return;
  e.preventDefault();
  els.drawCanvas.setPointerCapture(e.pointerId);
  startStroke(pointerPos(e), 'mouse');
});
els.drawCanvas.addEventListener('pointermove', (e) => {
  if (state.activeSource !== 'mouse') return;
  addStrokePoint(pointerPos(e));
});
['pointerup', 'pointercancel', 'pointerleave'].forEach((evt) =>
  els.drawCanvas.addEventListener(evt, () => endStroke('mouse'))
);

/* ---------- UI wiring ---------- */
document.querySelectorAll('[data-tool]').forEach((btn) =>
  btn.addEventListener('click', () => activateTool(btn))
);

els.brushSize.addEventListener('input', () => {
  state.brushSize = Number(els.brushSize.value);
  els.brushValue.textContent = `${state.brushSize} px`;
  syncToolUI();
});
els.mirrorToggle.addEventListener('change', () => { state.mirror = els.mirrorToggle.checked; });
els.mouseToggle.addEventListener('change', () => { state.mouseDraw = els.mouseToggle.checked; });
els.responseSlider.addEventListener('input', () => {
  state.response = Number(els.responseSlider.value);
  els.responseValue.textContent = RESPONSE_LEVELS[state.response].label;
  resetTracking();
  toast(`Tracking: ${RESPONSE_LEVELS[state.response].label}`);
});
els.delegateSelect.addEventListener('change', () => {
  state.delegate = els.delegateSelect.value;
  if (!state.cameraOn) return;
  stopCamera();
  els.cameraCard.classList.remove('online');
  els.camPlaceholder.classList.remove('hidden');
  els.camPlaceholder.querySelector('p').textContent = 'Camera is off';
  els.startOverlay.classList.remove('hidden');
  els.startBtn.disabled = false;
  els.startBtn.innerHTML = '<span>Start camera</span><span class="btn-arrow">→</span>';
  setStatus('Restarting tracking…', 'loading');
  startCamera();
  toast(`Tracking engine: ${state.delegate}`);
});

els.startBtn.addEventListener('click', startCamera);
els.mouseOnlyBtn.addEventListener('click', () => {
  els.startOverlay.classList.add('hidden');
  setStatus('Mouse mode', '');
  toast('Mouse mode — draw by dragging on the canvas');
});
els.statusPill.addEventListener('click', openCameraSetup);
els.cameraClose.addEventListener('click', closeCameraSetup);
els.cameraModal.addEventListener('click', (e) => { if (e.target === els.cameraModal) closeCameraSetup(); });
els.permRetryBtn.addEventListener('click', () => {
  closeCameraSetup();
  els.startOverlay.classList.remove('hidden');
  startCamera();
});

els.helpBtn.addEventListener('click', () => { els.helpModal.hidden = false; });
function closeHelp() { els.helpModal.hidden = true; }
els.helpClose.addEventListener('click', closeHelp);
els.helpGotIt.addEventListener('click', closeHelp);
els.helpModal.addEventListener('click', (e) => { if (e.target === els.helpModal) closeHelp(); });

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  const k = e.key.toLowerCase();
  if ((e.metaKey || e.ctrlKey) && k === 'z') {
    e.preventDefault();
    e.shiftKey ? redo() : undo();
  } else if ((e.metaKey || e.ctrlKey) && k === 'y') {
    e.preventDefault(); redo();
  } else if (e.metaKey || e.ctrlKey || e.altKey) {
    return;
  } else if (COLOR_ORDER[Number(k) - 1] && k.length === 1) {
    selectColor(COLOR_ORDER[Number(k) - 1]);
  } else if (k === 'e') {
    selectEraser();
  } else if (k === 's') {
    e.preventDefault(); savePNG();
  } else if (k === ' ') {
    e.preventDefault(); togglePause();
  } else if (k === 'escape') {
    closeHelp();
    closeCameraSetup();
  }
});

window.addEventListener('resize', fitCanvases);
if (window.ResizeObserver) new ResizeObserver(fitCanvases).observe(els.canvasWrap);

/* ---------- Init ---------- */
fitCanvases();
syncToolUI();
els.responseSlider.value = String(state.response);
els.responseValue.textContent = RESPONSE_LEVELS[state.response].label;
readCameraPermission();
requestAnimationFrame(loop);
