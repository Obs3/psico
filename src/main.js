// ============================================
// PSICOLOGO.EXE - 2D Terminal Room Edition
// ============================================
// WASD move | E interact | type & enter to chat

// ---- CONFIG ----
const OPENROUTER_API_KEY = import.meta.env.VITE_OPENROUTER_API_KEY;
const OPENROUTER_MODEL = import.meta.env.VITE_OPENROUTER_MODEL || 'poolside/laguna-xs-2.1:free';
const API_URL = 'https://openrouter.ai/api/v1/chat/completions';

// ---- STATE ----
let conversationHistory = [{
  role: 'system',
  content: `Sei il Dott. Marco, uno psicologo professionista. Il tuo studio è accogliente.

REGOLE:
- Parla in italiano, calmo, empatico, professionale
- Usa "tu" con il paziente
- Fai domande aperte, pratica ascolto attivo
- Non diagnosticare mai in modo definitivo
- Se emergono pensieri suicidi, invita a chiamare 112/118
- Risposte di 2-4 frasi
- Se il paziente condivide documenti, analizzali con attenzione e usali come contesto per la terapia

Quando ricevi un documento dal paziente, ringrazialo e usalo come contesto per le tue analisi.
Chiama il paziente con "tu".`
}];
let isProcessing = false;
let isListening = false;
let recognition = null;
let synth = window.speechSynthesis;
let selectedVoice = null;
let speechRate = 1.0;
let speechPitch = 1.0;
let docContext = ''; // stored document context

// ---- SESSION MANAGEMENT ----
const STORAGE_KEY = 'psicologo_sessions';
let currentSessionId = null;
let sessions = [];

function loadSessions() {
  try {
    const data = localStorage.getItem(STORAGE_KEY);
    sessions = data ? JSON.parse(data) : [];
  } catch (e) { sessions = []; }
}

function saveSessions() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
}

function getCurrentSession() {
  return sessions.find(s => s.id === currentSessionId);
}

function generateId() {
  return 'sess_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
}

function formatDate(ts) {
  const d = new Date(ts);
  return `${d.getDate()}/${d.getMonth()+1}/${d.getFullYear()} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
}

function getSessionTitle(history) {
  // If there are messages, use first user message as title
  const userMsgs = history.filter(m => m.role === 'user');
  if (userMsgs.length > 0) {
    const first = userMsgs[0].content;
    return first.length > 60 ? first.substring(0, 60) + '...' : first;
  }
  return 'Nuova seduta';
}

function updateSessionDisplay() {
  const el = document.getElementById('session-name-display');
  const sess = getCurrentSession();
  if (sess) {
    el.textContent = `📁 ${sess.name}`;
    el.style.display = 'inline';
  } else {
    el.textContent = '';
    el.style.display = 'none';
  }
}

function saveCurrentSession() {
  // Create session if it doesn't exist
  if (!currentSessionId) {
    currentSessionId = generateId();
    sessions.push({
      id: currentSessionId,
      name: getSessionTitle(conversationHistory),
      created: Date.now(),
      updated: Date.now()
    });
  }

  const sess = getCurrentSession();
  if (sess) {
    sess.updated = Date.now();
    sess.data = {
      history: JSON.parse(JSON.stringify(conversationHistory)),
      messages: chatMessages.innerHTML // save rendered messages too
    };
    // Update name if it's still generic
    if (sess.name === 'Nuova seduta' || sess.name.startsWith('Nuova')) {
      sess.name = getSessionTitle(conversationHistory);
    }
    saveSessions();
    updateSessionDisplay();
  }
}

function loadSessionIntoUI(session) {
  if (!session || !session.data) return;

  currentSessionId = session.id;
  conversationHistory = JSON.parse(JSON.stringify(session.data.history));

  // Restore messages
  chatMessages.innerHTML = session.data.messages;

  // If no messages were saved (fallback), rebuild from history
  if (!session.data.messages || session.data.messages.trim() === '') {
    chatMessages.innerHTML = '';
    for (let i = 1; i < conversationHistory.length; i++) {
      const msg = conversationHistory[i];
      if (msg.role === 'user') {
        addMsg('user', msg.content);
      } else if (msg.role === 'assistant') {
        addMsg('therapist', msg.content);
      }
    }
  }

  updateSessionDisplay();

  // Scroll to bottom
  setTimeout(() => {
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }, 50);

  addMsg('system', `📋 Seduta ripristinata: "${session.name}"`);
}

function deleteSession(id) {
  sessions = sessions.filter(s => s.id !== id);
  saveSessions();
  if (currentSessionId === id) {
    currentSessionId = null;
    // Don't reset - user can continue chatting without a session
  }
  renderSessionsList();
}

function renameSession(id, newName) {
  const sess = sessions.find(s => s.id === id);
  if (sess) {
    sess.name = newName.trim() || sess.name;
    sess.updated = Date.now();
    saveSessions();
    renderSessionsList();
    updateSessionDisplay();
  }
}

function renderSessionsList() {
  const list = document.getElementById('sessions-list');
  const empty = list.querySelector('.sessions-empty');

  // Sort by updated date descending
  const sorted = [...sessions].sort((a, b) => b.updated - a.updated);

  // Remove existing items (keep empty message)
  list.querySelectorAll('.session-item').forEach(el => el.remove());

  if (sorted.length === 0) {
    empty.style.display = 'block';
    return;
  }
  empty.style.display = 'none';

  sorted.forEach(sess => {
    const item = document.createElement('div');
    item.className = 'session-item';
    if (sess.id === currentSessionId) {
      item.style.borderColor = '#7a9e7e';
      item.style.backgroundColor = '#f0f7f0';
    }

    let nameHtml = `<span class="session-item-name" data-id="${sess.id}">${sess.name}</span>`;

    item.innerHTML = `
      <div class="session-item-info">
        ${nameHtml}
        <div class="session-item-meta">
          ${formatDate(sess.created)} ${sess.data ? `• ${countMessages(sess)} msg` : '• (vuota)'}
          ${sess.id === currentSessionId ? '• <strong>attiva</strong>' : ''}
        </div>
      </div>
      <div class="session-item-actions">
        <button class="session-btn rename" data-id="${sess.id}" title="Rinomina">✏️</button>
        <button class="session-btn" data-id="${sess.id}" title="Carica">📂</button>
        <button class="session-btn danger" data-id="${sess.id}" title="Elimina">🗑️</button>
      </div>
    `;

    // Click on name to load
    item.querySelector('.session-item-name').addEventListener('click', () => {
      if (sess.data) {
        loadSessionIntoUI(sess);
        document.getElementById('sessions-modal').classList.add('hidden');
      }
    });

    // Load button
    item.querySelector('.session-btn:not(.rename):not(.danger)').addEventListener('click', () => {
      if (sess.data) {
        loadSessionIntoUI(sess);
        document.getElementById('sessions-modal').classList.add('hidden');
      }
    });

    // Rename
    item.querySelector('.session-btn.rename').addEventListener('click', () => {
      const infoDiv = item.querySelector('.session-item-info');
      const currentName = sess.name;
      infoDiv.innerHTML = `
        <div class="session-name-edit">
          <input type="text" value="${currentName}" id="rename-input-${sess.id}" />
          <button class="session-btn" id="rename-confirm-${sess.id}">✅</button>
          <button class="session-btn" id="rename-cancel-${sess.id}">❌</button>
        </div>
      `;
      document.getElementById(`rename-input-${sess.id}`).focus();
      document.getElementById(`rename-input-${sess.id}`).select();

      document.getElementById(`rename-confirm-${sess.id}`).addEventListener('click', () => {
        const val = document.getElementById(`rename-input-${sess.id}`).value;
        renameSession(sess.id, val);
      });

      document.getElementById(`rename-cancel-${sess.id}`).addEventListener('click', () => {
        renderSessionsList();
      });

      document.getElementById(`rename-input-${sess.id}`).addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          const val = document.getElementById(`rename-input-${sess.id}`).value;
          renameSession(sess.id, val);
        } else if (e.key === 'Escape') {
          renderSessionsList();
        }
      });
    });

    // Delete
    item.querySelector('.session-btn.danger').addEventListener('click', () => {
      if (confirm(`Eliminare la seduta "${sess.name}"?`)) {
        deleteSession(sess.id);
      }
    });

    list.appendChild(item);
  });
}

function countMessages(sess) {
  if (!sess.data || !sess.data.history) return 0;
  return sess.data.history.filter(m => m.role !== 'system').length;
}

function newSession() {
  // Save current first
  if (conversationHistory.length > 1) {
    saveCurrentSession();
  }
  // Reset
  currentSessionId = generateId();
  conversationHistory = [conversationHistory[0]]; // keep system prompt
  chatMessages.innerHTML = '';
  addMsg('therapist', 'Nuova seduta. Come stai oggi?');
  sessions.push({
    id: currentSessionId,
    name: 'Nuova seduta',
    created: Date.now(),
    updated: Date.now()
  });
  saveSessions();
  updateSessionDisplay();
  renderSessionsList();
}

// ---- DOM ----
const canvas = document.getElementById('room-canvas');
const ctx = canvas.getContext('2d');
const chatMessages = document.getElementById('messages');
const userInput = document.getElementById('user-input');
const sendBtn = document.getElementById('send-btn');
const micBtn = document.getElementById('mic-btn');
const voiceResponseCheckbox = document.getElementById('voice-response');
const voiceSettingsBtn = document.getElementById('voice-settings-btn');
const newSessionBtn = document.getElementById('new-session-btn');
const voiceModal = document.getElementById('voice-modal');
const voiceSelect = document.getElementById('voice-select');
const rateSlider = document.getElementById('rate-slider');
const rateValue = document.getElementById('rate-value');
const pitchSlider = document.getElementById('pitch-slider');
const pitchValue = document.getElementById('pitch-value');
const testVoiceBtn = document.getElementById('test-voice-btn');
const loadingOverlay = document.getElementById('loading-overlay');
const interactionHint = document.getElementById('interaction-hint');
const pianoModal = document.getElementById('piano-modal');
const drawingModal = document.getElementById('drawing-modal');
const docModal = document.getElementById('doc-modal');

// ---- MAP ----
const COLS = 20, ROWS = 14;
const MAP = [
  [1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],
  [1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1],
  [1,0,0,0,0,0,0,0,4,0,0,0,0,0,3,0,0,0,0,1],
  [1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1],
  [1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1],
  [1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1],
  [1,0,0,0,0,0,0,0,0,6,0,0,0,0,0,0,0,0,0,1],
  [1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1],
  [1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1],
  [1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1],
  [1,0,0,0,0,0,0,0,0,0,0,0,0,0,2,0,0,0,0,1],
  [1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1],
  [1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1],
  [1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],
];

// Interactive objects
const OBJECTS = [
  { x: 8, y: 2, type: 'bookshelf', label: 'LIBRERIA' },
  { x: 14, y: 2, type: 'plant', label: 'PIANTA' },
  { x: 9, y: 6, type: 'piano', label: 'PIANO' },
  { x: 14, y: 10, type: 'drawing', label: 'DRAWBOOK' },
  { x: 8, y: 7, type: 'doctor', label: 'DOTTORE' }, // The doctor NPC!
];

let player = { x: 2.5, y: 2.5, dir: 'down' };
const keys = {};
let nearObject = null;

// ---- CANVAS ----
function resizeCanvas() {
  const p = document.getElementById('room-panel');
  canvas.width = p.clientWidth;
  canvas.height = p.clientHeight;
}
window.addEventListener('resize', resizeCanvas);

// ---- WARM COZY RENDERER ----
function drawRoom() {
  const w = canvas.width, h = canvas.height;
  const tw = w / COLS, th = h / ROWS;
  const vx = player.x - COLS / 2, vy = player.y - ROWS / 2;

  // Warm background
  ctx.fillStyle = '#3a2a1a';
  ctx.fillRect(0, 0, w, h);

  // Tiles
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const mx = Math.floor(vx + c), my = Math.floor(vy + r);
      const sx = c * tw, sy = r * th;
      if (mx < 0 || mx >= COLS || my < 0 || my >= ROWS || !MAP[my] || MAP[my][mx] === undefined) {
        ctx.fillStyle = '#2a1a0e'; ctx.fillRect(sx, sy, tw, th); continue;
      }
      const tile = MAP[my][mx];
      if (tile === 1) {
        // Wooden wall panels
        ctx.fillStyle = (mx + my) % 2 === 0 ? '#5c3a1e' : '#4e2f14';
        ctx.fillRect(sx, sy, tw, th);
        ctx.strokeStyle = 'rgba(0,0,0,0.15)';
        ctx.lineWidth = 0.5;
        ctx.strokeRect(sx, sy, tw, th);
        ctx.beginPath(); ctx.moveTo(sx, sy + th * 0.4); ctx.lineTo(sx + tw, sy + th * 0.4); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(sx, sy + th * 0.7); ctx.lineTo(sx + tw, sy + th * 0.7); ctx.stroke();
      } else {
        // Wood floor
        const shade = ((mx * 7 + my * 13) % 5) / 20;
        ctx.fillStyle = `rgb(${196 - shade * 40}, ${168 - shade * 30}, ${130 - shade * 30})`;
        ctx.fillRect(sx, sy, tw, th);
        ctx.strokeStyle = 'rgba(0,0,0,0.04)';
        ctx.lineWidth = 0.5;
        ctx.strokeRect(sx, sy, tw, th);
      }
    }
  }

  // Carpet area (green cozy)
  const carpX = (5 - vx) * tw, carpY = (4 - vy) * th;
  const carpW = 10 * tw, carpH = 6 * th;
  ctx.fillStyle = 'rgba(122, 158, 126, 0.2)';
  ctx.beginPath();
  roundRect(ctx, carpX, carpY, carpW, carpH, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(122, 158, 126, 0.3)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  roundRect(ctx, carpX, carpY, carpW, carpH, 12);
  ctx.stroke();

  // Objects
  OBJECTS.forEach(obj => {
    const ox = (obj.x - vx) * tw, oy = (obj.y - vy) * th;
    if (ox < -tw || ox > w + tw || oy < -th || oy > h + th) return;
    drawCozyObject(obj.type, ox, oy, tw, th);
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.font = `${Math.max(9, th * 0.15)}px 'Open Sans', sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(`🪧 ${obj.label}`, ox + tw / 2, oy + th + 14);
  });

  // Couch
  const cx = (11 - vx) * tw, cy = (8 - vy) * th;
  drawCozyCouch(cx, cy, tw * 2.5, th * 1.5);

  // Doctor
  const dx = (7 - vx) * tw, dy = (7.5 - vy) * th;
  drawCozyDoctor(dx, dy, tw, th * 1.2);

  // Player
  const px = (COLS / 2 - 0.5) * tw, py = (ROWS / 2 - 0.5) * th;
  drawCozyPlayer(px, py, tw, th);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
}

function drawCozyObject(type, x, y, tw, th) {
  const pad = tw * 0.1;
  switch (type) {
    case 'bookshelf':
      ctx.fillStyle = '#4a2f1a';
      ctx.fillRect(x + pad, y + pad, tw - pad * 2, th - pad * 2);
      ctx.strokeStyle = '#3a1f0a';
      ctx.lineWidth = 1;
      for (let i = 1; i < 4; i++) {
        const ly = y + pad + (th - pad * 2) * (i / 4);
        ctx.beginPath(); ctx.moveTo(x + pad, ly); ctx.lineTo(x + tw - pad, ly); ctx.stroke();
      }
      const bookColors = ['#e74c3c', '#3498db', '#f39c12', '#2ecc71', '#9b59b6'];
      const bw = (tw - pad * 2) / 7;
      for (let i = 0; i < 10; i++) {
        ctx.fillStyle = bookColors[i % 5];
        const bx = x + pad + (i % 6) * bw + 2, by = y + pad + Math.floor(i / 6) * ((th - pad * 2) / 3) + 3;
        ctx.fillRect(bx, by, bw - 3, (th - pad * 2) / 3 * 0.7);
      }
      break;
    case 'plant':
      ctx.fillStyle = '#8b4513';
      ctx.beginPath();
      const vx = x + tw / 2, vy = y + th * 0.55;
      ctx.moveTo(vx - tw * 0.2, vy + th * 0.3); ctx.lineTo(vx + tw * 0.2, vy + th * 0.3);
      ctx.lineTo(vx + tw * 0.22, vy - th * 0.05); ctx.lineTo(vx - tw * 0.22, vy - th * 0.05);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#2d5a27';
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        ctx.beginPath();
        ctx.ellipse(vx + Math.cos(a) * tw * 0.18, vy - th * 0.15 + Math.sin(a) * tw * 0.08, tw * 0.1, th * 0.2, a, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    case 'piano':
      ctx.fillStyle = '#1a1008';
      ctx.fillRect(x + pad, y + pad + th * 0.15, tw - pad * 2, th * 0.65);
      for (let i = 0; i < 6; i++) {
        const kw = (tw - pad * 2) / 7;
        ctx.fillStyle = '#f5f0ea';
        ctx.fillRect(x + pad + i * kw + kw * 0.4, y + pad + th * 0.2, kw * 0.7, th * 0.5);
        ctx.strokeStyle = '#ccc';
        ctx.strokeRect(x + pad + i * kw + kw * 0.4, y + pad + th * 0.2, kw * 0.7, th * 0.5);
      }
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = '#2a1a0e';
        const bw = (tw - pad * 2) / 12;
        ctx.fillRect(x + pad + bw * 2 + i * bw * 2.5, y + pad + th * 0.2, bw, th * 0.3);
      }
      break;
    case 'drawing':
      ctx.fillStyle = '#faf3e8';
      beginRoundRect(ctx, x + pad, y + pad + th * 0.08, tw - pad * 2, th * 0.7, 4);
      ctx.fill();
      ctx.strokeStyle = '#c4a882';
      ctx.lineWidth = 1;
      beginRoundRect(ctx, x + pad, y + pad + th * 0.08, tw - pad * 2, th * 0.7, 4);
      ctx.stroke();
      ctx.strokeStyle = '#8b6914';
      ctx.beginPath(); ctx.moveTo(x + tw / 2, y + pad + th * 0.08); ctx.lineTo(x + tw / 2, y + pad + th * 0.78); ctx.stroke();
      break;
  }
}

function beginRoundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
}

function drawCozyDoctor(x, y, tw, th) {
  // Chair
  ctx.fillStyle = '#4a2f1a';
  beginRoundRect(ctx, x - tw * 0.1, y + th * 0.1, tw * 1.2, th * 0.65, 6);
  ctx.fill();

  // Body (sitting)
  ctx.fillStyle = '#2c3e50';
  beginRoundRect(ctx, x + tw * 0.2, y - th * 0.05, tw * 0.6, th * 0.5, 4);
  ctx.fill();

  // Head
  ctx.fillStyle = '#f0c8a0';
  ctx.beginPath();
  ctx.arc(x + tw / 2, y - th * 0.25, tw * 0.2, 0, Math.PI * 2);
  ctx.fill();

  // Glasses
  ctx.strokeStyle = '#8b6914';
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(x + tw * 0.42, y - th * 0.25, tw * 0.08, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(x + tw * 0.58, y - th * 0.25, tw * 0.08, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x + tw * 0.34, y - th * 0.25); ctx.lineTo(x + tw * 0.66, y - th * 0.25); ctx.stroke();

  // Smile
  ctx.strokeStyle = '#c0392b';
  ctx.beginPath(); ctx.arc(x + tw / 2, y - th * 0.16, tw * 0.07, 0.2, Math.PI - 0.2); ctx.stroke();

  // Notepad
  ctx.fillStyle = '#faf3e8';
  ctx.fillRect(x + tw * 0.3, y + th * 0.1, tw * 0.4, th * 0.18);
  ctx.strokeStyle = '#ddd';
  ctx.strokeRect(x + tw * 0.3, y + th * 0.1, tw * 0.4, th * 0.18);

  // Label
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.font = `${Math.max(8, th * 0.11)}px 'Open Sans', sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('🧑‍⚕️ Dott. Marco', x + tw / 2, y + th + 12);
}

function drawCozyCouch(x, y, tw, th) {
  // Base
  ctx.fillStyle = '#6b4226';
  beginRoundRect(ctx, x, y + th * 0.15, tw, th * 0.7, 8);
  ctx.fill();

  // Cushions
  ctx.fillStyle = '#8b5e3c';
  beginRoundRect(ctx, x + tw * 0.05, y + th * 0.25, tw * 0.42, th * 0.5, 6);
  ctx.fill();
  beginRoundRect(ctx, x + tw * 0.53, y + th * 0.25, tw * 0.42, th * 0.5, 6);
  ctx.fill();

  // Back
  ctx.fillStyle = '#5a3520';
  beginRoundRect(ctx, x + tw * 0.1, y - th * 0.05, tw * 0.8, th * 0.3, 5);
  ctx.fill();

  // Armrests
  ctx.fillStyle = '#7a4a2a';
  beginRoundRect(ctx, x - tw * 0.03, y + th * 0.12, tw * 0.12, th * 0.6, 4);
  ctx.fill();
  beginRoundRect(ctx, x + tw * 0.91, y + th * 0.12, tw * 0.12, th * 0.6, 4);
  ctx.fill();

  // Pillow dots
  ctx.fillStyle = 'rgba(201,169,110,0.3)';
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(x + tw * 0.15 + i * tw * 0.28, y + th * 0.4, tw * 0.03, 0, Math.PI * 2);
    ctx.fill();
  }

  // Label
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.font = `${Math.max(7, th * 0.09)}px 'Open Sans', sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('🛋️ Divano', x + tw / 2, y + th + 10);
}

function drawCozyPlayer(x, y, tw, th) {
  const cx = x + tw / 2, cy = y + th / 2;
  const dir = player.dir;

  // Shadow
  ctx.fillStyle = 'rgba(0,0,0,0.15)';
  ctx.beginPath();
  ctx.ellipse(cx, y + th * 0.85, tw * 0.3, th * 0.06, 0, 0, Math.PI * 2);
  ctx.fill();

  // Body
  ctx.fillStyle = '#e8ddd0';
  beginRoundRect(ctx, x + tw * 0.22, y + th * 0.32, tw * 0.56, th * 0.48, 5);
  ctx.fill();

  // Head
  ctx.fillStyle = '#f0c8a0';
  ctx.beginPath();
  ctx.arc(cx, y + th * 0.2, tw * 0.18, 0, Math.PI * 2);
  ctx.fill();

  // Eyes (direction-aware)
  const eyeOff = dir === 'left' ? -tw * 0.04 : dir === 'right' ? tw * 0.04 : 0;
  ctx.fillStyle = '#2c1810';
  ctx.beginPath(); ctx.arc(cx - tw * 0.06 + eyeOff, y + th * 0.18, tw * 0.03, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(cx + tw * 0.06 + eyeOff, y + th * 0.18, tw * 0.03, 0, Math.PI * 2); ctx.fill();

  // Smile
  ctx.strokeStyle = '#c0392b';
  ctx.beginPath(); ctx.arc(cx, y + th * 0.26, tw * 0.05, 0.1, Math.PI - 0.1); ctx.stroke();

  // Arms
  ctx.fillStyle = '#f0c8a0';
  ctx.fillRect(x + tw * 0.14, y + th * 0.38, tw * 0.1, th * 0.2);
  ctx.fillRect(x + tw * 0.76, y + th * 0.38, tw * 0.1, th * 0.2);

  // Highlight
  ctx.fillStyle = 'rgba(255,255,255,0.15)';
  ctx.beginPath(); ctx.arc(cx - tw * 0.05, y + th * 0.14, tw * 0.05, 0, Math.PI * 2); ctx.fill();

  // Label
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.font = `${Math.max(7, th * 0.09)}px 'Open Sans', sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('👤 Tu', cx, y + th + 8);
}

// ---- MOVEMENT ----
function movePlayer(dx, dy) {
  const spd = 0.12;
  const nx = player.x + dx * spd, ny = player.y + dy * spd;
  const check = (x, y) => {
    const mx = Math.floor(x), my = Math.floor(y);
    return mx >= 0 && mx < COLS && my >= 0 && my < ROWS && MAP[my] && MAP[my][mx] === 1;
  };
  const m = 0.35;
  if (!check(nx - m, player.y - m) && !check(nx - m, player.y + m) &&
      !check(nx + m, player.y - m) && !check(nx + m, player.y + m)) player.x = nx;
  if (!check(player.x - m, ny - m) && !check(player.x - m, ny + m) &&
      !check(player.x + m, ny - m) && !check(player.x + m, ny + m)) player.y = ny;
  if (dx < 0) player.dir = 'left';
  else if (dx > 0) player.dir = 'right';
  else if (dy < 0) player.dir = 'up';
  else if (dy > 0) player.dir = 'down';
  checkNearObject();
}

function checkNearObject() {
  nearObject = null;
  OBJECTS.forEach(obj => {
    if (Math.sqrt((player.x - obj.x) ** 2 + (player.y - obj.y) ** 2) < 1.5) nearObject = obj;
  });
  if (nearObject) {
    interactionHint.classList.remove('hidden');
    interactionHint.innerHTML = `[E] > ${nearObject.label}`;
  } else interactionHint.classList.add('hidden');
}

// ---- INTERACT ----
function interact() {
  if (!nearObject) return;
  switch (nearObject.type) {
    case 'piano': pianoModal.classList.remove('hidden'); initPiano(); break;
    case 'drawing': drawingModal.classList.remove('hidden'); initDrawing(); break;
    case 'bookshelf':
      addMsg('therapist', '> Ho molti libri qui. Freud, Jung, Rogers. La lettura aiuta.');
      speak('Ho molti libri qui. Freud, Jung, Rogers. La lettura aiuta.');
      break;
    case 'plant':
      addMsg('therapist', '> Prendersi cura di qualcosa fa bene. Anche una pianta.');
      speak('Prendersi cura di qualcosa fa bene. Anche una pianta.');
      break;
    case 'doctor':
      docModal.classList.remove('hidden');
      break;
  }
}

// ---- DOCUMENT DELIVERY ----
function initDocDelivery() {
  // Tabs
  document.querySelectorAll('.doc-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.doc-tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.doc-tab-content').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(`doctab-${tab.dataset.doctab}`).classList.add('active');
    });
  });

  // File upload
  document.getElementById('doc-file-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      docContext = ev.target.result;
      document.getElementById('doc-file-preview').textContent =
        `> Loaded ${file.name} (${file.size} bytes)`;
      document.getElementById('doc-file-preview').style.color = '#33ff33';
    };
    reader.readAsText(file);
  });

  // Send
  document.getElementById('doc-send-btn').addEventListener('click', () => {
    const pasteText = document.getElementById('doc-textarea').value.trim();
    const fileDoc = docContext;

    let content = '';
    if (pasteText) content = pasteText;
    else if (fileDoc) content = fileDoc;

    if (!content) {
      addMsg('system', '> ERRORE: nessun documento da inviare.');
      return;
    }

    // Add to conversation as context
    const docMsg = `[DOCUMENTO FORNITO DAL PAZIENTE]\n${content}\n[FINE DOCUMENTO]\n\nAnalizza questo documento e usalo come contesto per la terapia.`;
    conversationHistory.push({ role: 'user', content: docMsg });

    addMsg('system', `> Documento inviato al Dott. Marco (${content.length} chars)`);
    docModal.classList.add('hidden');

    // Clear forms
    document.getElementById('doc-textarea').value = '';
    document.getElementById('doc-file-preview').textContent = '> Nessun file selezionato.';
    docContext = '';

    // Get doctor's analysis
    isProcessing = true;
    showTyping();
    queryLLM(docMsg).then(reply => {
      removeTyping();
      addMsg('therapist', reply);
      speak(reply);
    }).catch(() => {
      removeTyping();
      addMsg('therapist', '> Ho ricevuto il documento. Grazie, lo terrò in considerazione.');
    }).finally(() => { isProcessing = false; });
  });

  // Cancel
  document.getElementById('doc-cancel-btn').addEventListener('click', () => {
    docModal.classList.add('hidden');
  });
}

// ---- PIANO ----
const pianoNotesFreq = {
  'C4': 261.63, 'C#4': 277.18, 'D4': 293.66, 'D#4': 311.13,
  'E4': 329.63, 'F4': 349.23, 'F#4': 369.99, 'G4': 392.00,
  'G#4': 415.30, 'A4': 440.00, 'A#4': 466.16, 'B4': 493.88, 'C5': 523.25
};
let audioCtx = null;
let recordedNotes = [];
let isPianoInit = false;

function initPiano() {
  if (isPianoInit) return; isPianoInit = true;
  const pk = document.getElementById('piano-keys');
  pk.innerHTML = '';
  const whiteKeys = ['C4','D4','E4','F4','G4','A4','B4','C5'];
  const blackOff = { 0: 0.6, 1: 0.5, 3: 0.6, 4: 0.5, 5: 0.6 };

  whiteKeys.forEach((n, i) => {
    const k = document.createElement('div');
    k.className = 'piano-key white';
    k.dataset.note = n;
    k.textContent = n[0];
    k.addEventListener('mousedown', () => playPianoNote(n));
    k.addEventListener('touchstart', (e) => { e.preventDefault(); playPianoNote(n); });
    pk.appendChild(k);
    if (blackOff[i] !== undefined && i < whiteKeys.length - 1) {
      const bn = whiteKeys[i][0] + '#' + whiteKeys[i][1];
      const bk = document.createElement('div');
      bk.className = 'piano-key black';
      bk.dataset.note = bn;
      bk.style.marginLeft = `-${blackOff[i]}%`;
      bk.style.marginRight = '-0.5%';
      bk.addEventListener('mousedown', () => playPianoNote(bn));
      bk.addEventListener('touchstart', (e) => { e.preventDefault(); playPianoNote(bn); });
      pk.appendChild(bk);
    }
  });

  // Sort keys
  const k2 = pk.querySelectorAll('.piano-key');
  Array.from(k2).sort((a, b) => {
    const wi = n => whiteKeys.indexOf(n.dataset.note);
    return (wi(a) !== -1 ? wi(a) * 2 : whiteKeys.indexOf(whiteKeys.find(w => w[0] === a.dataset.note[0])) * 2 + 1) -
           (wi(b) !== -1 ? wi(b) * 2 : whiteKeys.indexOf(whiteKeys.find(w => w[0] === b.dataset.note[0])) * 2 + 1);
  }).forEach(k => pk.appendChild(k));

  document.getElementById('piano-play-btn').onclick = playRecordedMelody;
  document.getElementById('piano-clear-btn').onclick = () => { recordedNotes = []; document.getElementById('piano-note-count').textContent = '0'; };
}

function playPianoNote(note) {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const freq = pianoNotesFreq[note];
  if (!freq) return;
  document.querySelectorAll('.piano-key').forEach(k => {
    if (k.dataset.note === note) k.classList.add('active');
    setTimeout(() => k.classList.remove('active'), 150);
  });
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = 'sawtooth';
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.3, audioCtx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 1.0);
  osc.connect(gain); gain.connect(audioCtx.destination);
  osc.start(); osc.stop(audioCtx.currentTime + 1.0);
  recordedNotes.push(note);
  document.getElementById('piano-note-count').textContent = recordedNotes.length;
  if (recordedNotes.length === 1) addMsg('system', '> [PIANO] note detected');
}

function playRecordedMelody() {
  if (!recordedNotes.length || !audioCtx) return;
  let time = audioCtx.currentTime;
  recordedNotes.forEach((note, i) => {
    const freq = pianoNotesFreq[note]; if (!freq) return;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.value = freq;
    const st = time + i * 0.15;
    gain.gain.setValueAtTime(0.3, st);
    gain.gain.exponentialRampToValueAtTime(0.001, st + 0.5);
    osc.connect(gain); gain.connect(audioCtx.destination);
    osc.start(st); osc.stop(st + 0.5);
  });
}

// ---- DRAWING ----
let drawCanvas, drawCtx, isDrawing = false;

function initDrawing() {
  drawCanvas = document.getElementById('draw-canvas');
  drawCtx = drawCanvas.getContext('2d');
  const r = drawCanvas.getBoundingClientRect();
  drawCanvas.width = r.width; drawCanvas.height = r.height;
  drawCtx.strokeStyle = '#33ff33';
  drawCtx.lineWidth = 2;
  drawCtx.lineCap = 'round';

  drawCanvas.onmousedown = (e) => { isDrawing = true; const p = getDP(e); drawCtx.beginPath(); drawCtx.moveTo(p.x, p.y); };
  drawCanvas.onmousemove = (e) => { if (!isDrawing) return; const p = getDP(e); drawCtx.lineTo(p.x, p.y); drawCtx.stroke(); };
  drawCanvas.onmouseup = () => isDrawing = false;
  drawCanvas.onmouseleave = () => isDrawing = false;

  drawCanvas.addEventListener('touchstart', (e) => { e.preventDefault(); isDrawing = true; const p = getDP(e); drawCtx.beginPath(); drawCtx.moveTo(p.x, p.y); });
  drawCanvas.addEventListener('touchmove', (e) => { e.preventDefault(); if (!isDrawing) return; const p = getDP(e); drawCtx.lineTo(p.x, p.y); drawCtx.stroke(); });
  drawCanvas.addEventListener('touchend', () => isDrawing = false);

  document.getElementById('draw-color').oninput = (e) => drawCtx.strokeStyle = e.target.value;
  document.getElementById('draw-size').oninput = (e) => drawCtx.lineWidth = parseInt(e.target.value);
  document.getElementById('draw-clear-btn').onclick = () => drawCtx.clearRect(0, 0, drawCanvas.width, drawCanvas.height);

  document.getElementById('notes-save-btn').onclick = () => {
    const n = document.getElementById('notes-textarea').value.trim();
    if (!n) return;
    addMsg('user', `> [NOTES]: ${n.substring(0, 100)}${n.length > 100 ? '...' : ''}`);
    sendMsgSilent(`Ho scritto nei miei appunti: "${n}". Volevo condividertelo.`);
    document.getElementById('notes-textarea').value = '';
  };

  document.querySelectorAll('.drawing-tab').forEach(tab => {
    tab.onclick = () => {
      document.querySelectorAll('.drawing-tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.drawing-tab-content').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(tab.dataset.tab + '-tab').classList.add('active');
    };
  });
}

function getDP(e) {
  const r = drawCanvas.getBoundingClientRect();
  const cx = e.touches ? e.touches[0].clientX : e.clientX;
  const cy = e.touches ? e.touches[0].clientY : e.clientY;
  return { x: (cx - r.left) * (drawCanvas.width / r.width), y: (cy - r.top) * (drawCanvas.height / r.height) };
}

// ---- MODAL CLOSE ----
document.querySelectorAll('.close-modal-btn, .modal').forEach(el => {
  el.addEventListener('click', (e) => {
    if (e.target === el || e.target.classList.contains('close-modal-btn')) {
      const m = el.closest ? el.closest('.modal') : el;
      if (m) m.classList.add('hidden');
      isPianoInit = false;
    }
  });
});

// ---- LLM ----
async function queryLLM(msg) {
  conversationHistory.push({ role: 'user', content: msg });
  const r = await fetch(API_URL, {
    method: 'POST', headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
      'HTTP-Referer': window.location.origin, 'X-Title': 'psicologo'
    },
    body: JSON.stringify({ model: OPENROUTER_MODEL, messages: conversationHistory, temperature: 0.7, max_tokens: 500 })
  });
  if (!r.ok) throw new Error(`API ${r.status}: ${await r.text()}`);
  const data = await r.json();
  const reply = data.choices[0].message.content;
  conversationHistory.push({ role: 'assistant', content: reply });
  if (conversationHistory.length > 21) {
    const sys = conversationHistory[0];
    conversationHistory = [sys, ...conversationHistory.slice(-20)];
  }
  return reply;
}

// ---- MESSAGES ----
function getTime() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
}

function addMsg(type, content) {
  const div = document.createElement('div');
  div.className = `message ${type === 'system' ? 'system' : type}`;
  const avatar = type === 'therapist' ? '🧑‍⚕️' : type === 'system' ? '>' : '👤';
  div.innerHTML = `<div class="message-avatar">${avatar}</div><div class="message-bubble"><p>> ${content}</p><span class="message-time">${getTime()}</span></div>`;
  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function showTyping() {
  const d = document.createElement('div'); d.className = 'message therapist'; d.id = 'typing';
  d.innerHTML = '<div class="message-avatar">🧑‍⚕️</div><div class="message-bubble"><div class="typing-indicator"><span></span><span></span><span></span></div></div>';
  chatMessages.appendChild(d);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function removeTyping() { const e = document.getElementById('typing'); if (e) e.remove(); }
function autoResize() { userInput.style.height = 'auto'; userInput.style.height = Math.min(userInput.scrollHeight, 60) + 'px'; }

// ---- SEND ----
async function sendMessage() {
  const t = userInput.value.trim();
  if (!t || isProcessing) return;
  isProcessing = true;
  userInput.value = ''; autoResize();
  sendBtn.disabled = true; micBtn.disabled = true;
  addMsg('user', t);
  showTyping();
  try {
    const r = await queryLLM(t);
    removeTyping(); addMsg('therapist', r); speak(r);
  } catch (e) {
    removeTyping();
    let err = '> ERRORE: ' + (e.message.includes('401') ? 'API key' : e.message.includes('429') ? 'rate limit' : e.message.includes('fetch') ? 'network' : 'sconosciuto');
    addMsg('therapist', err);
  } finally { isProcessing = false; sendBtn.disabled = false; micBtn.disabled = false; userInput.focus(); }
}

async function sendMsgSilent(t) {
  if (!t || isProcessing) return;
  isProcessing = true; showTyping();
  try { const r = await queryLLM(t); removeTyping(); addMsg('therapist', r); speak(r); }
  catch (e) { removeTyping(); addMsg('therapist', '> ERRORE'); }
  finally { isProcessing = false; }
}

// ---- SPEECH ----
function initSpeech() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { micBtn.style.display = 'none'; return; }
  recognition = new SR();
  recognition.lang = 'it-IT';
  recognition.interimResults = true;
  recognition.onresult = (e) => {
    let f = '', im = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) f += e.results[i][0].transcript;
      else im += e.results[i][0].transcript;
    }
    if (f) { userInput.value = f; autoResize(); stopL(); setTimeout(() => sendMessage(), 400); }
    else if (im) { userInput.value = im; autoResize(); }
  };
  recognition.onerror = () => stopL();
  recognition.onend = stopL;
}

function toggleListening() { isListening ? stopL() : startL(); }
function startL() { try { recognition.start(); isListening = true; micBtn.classList.add('listening'); userInput.placeholder = '> listening...'; } catch(e) {} }
function stopL() { try { recognition.stop(); } catch(e) {} isListening = false; micBtn.classList.remove('listening'); userInput.placeholder = '> type here...'; }

function loadVoices() {
  const v = synth.getVoices();
  const it = v.filter(x => x.lang.startsWith('it'));
  const a = it.length ? it : v;
  voiceSelect.innerHTML = '';
  a.forEach(x => { const o = document.createElement('option'); o.value = x.name; o.textContent = x.name; voiceSelect.appendChild(o); });
  if (it.length) voiceSelect.value = it[0].name;
  selectedVoice = a.find(x => x.name === voiceSelect.value) || a[0];
}

function speak(t) {
  if (!voiceResponseCheckbox.checked || !synth) return;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(t);
  u.lang = 'it-IT'; u.rate = speechRate; u.pitch = speechPitch;
  if (selectedVoice) u.voice = selectedVoice;
  synth.speak(u);
}

// ---- GAME LOOP ----
function update() {
  let dx = 0, dy = 0;
  if (keys['w'] || keys['arrowup']) dy = -1;
  if (keys['s'] || keys['arrowdown']) dy = 1;
  if (keys['a'] || keys['arrowleft']) dx = -1;
  if (keys['d'] || keys['arrowright']) dx = 1;
  if (dx || dy) movePlayer(dx, dy);
}

function gameLoop() { update(); drawRoom(); requestAnimationFrame(gameLoop); }

// ---- EVENTS ----
document.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  keys[k] = true;
  if (k === 'e' && !e.repeat && !document.querySelector('.modal:not(.hidden)')) interact();
  if (k === 'enter' && !e.shiftKey && document.activeElement === userInput) { e.preventDefault(); sendMessage(); }
});
document.addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
sendBtn.addEventListener('click', sendMessage);
userInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); } });
userInput.addEventListener('input', autoResize);
micBtn.addEventListener('click', toggleListening);

voiceSettingsBtn.addEventListener('click', () => { voiceModal.classList.remove('hidden'); loadVoices(); });
voiceSelect.addEventListener('change', () => { const v = synth.getVoices(); selectedVoice = v.find(x => x.name === voiceSelect.value) || null; });
rateSlider.addEventListener('input', () => { speechRate = parseFloat(rateSlider.value); rateValue.textContent = speechRate.toFixed(1); });
pitchSlider.addEventListener('input', () => { speechPitch = parseFloat(pitchSlider.value); pitchValue.textContent = speechPitch.toFixed(1); });
testVoiceBtn.addEventListener('click', () => speak('Buongiorno, sono il Dottor Marco.'));

// ---- SESSION EVENTS INTEGRATION ----
newSessionBtn.addEventListener('click', newSession);

document.getElementById('sessions-btn').addEventListener('click', () => {
  renderSessionsList();
  document.getElementById('sessions-modal').classList.remove('hidden');
});

document.getElementById('save-session-btn').addEventListener('click', () => {
  if (conversationHistory.length <= 1) {
    addMsg('system', 'Nessun messaggio da salvare. Scrivi qualcosa prima!');
    return;
  }
  saveCurrentSession();
  renderSessionsList();
  addMsg('system', `✅ Seduta salvata: "${getCurrentSession()?.name || 'senza nome'}"`);
  document.getElementById('sessions-modal').classList.add('hidden');
});

// Auto-save periodically (every 30 seconds)
setInterval(() => {
  if (conversationHistory.length > 1) {
    saveCurrentSession();
  }
}, 30000);

// ---- INIT ----
function init() {
  resizeCanvas();
  initSpeech();
  initDocDelivery();

  // Load saved sessions
  loadSessions();
  // If there are sessions, restore the most recent
  if (sessions.length > 0) {
    const sorted = [...sessions].sort((a, b) => b.updated - a.updated);
    const latest = sorted[0];
    if (latest.data) {
      loadSessionIntoUI(latest);
    }
  }
  updateSessionDisplay();

  if (synth) { loadVoices(); synth.onvoiceschanged = loadVoices; }
  canvas.tabIndex = 0; canvas.focus();
  window.addEventListener('keydown', (e) => { if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) e.preventDefault(); });
  gameLoop();
}

init();
