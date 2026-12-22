// Client-side state store backed strictly by localStorage.
// Zero external network requests.

import { RED_FLAG_PATTERNS, SAMPLE_DEMO_DATA } from './data.js';

const STORAGE_KEY = 'carebridge_state_v1';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function createId(prefix = 'id') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function defaultState() {
  return {
    activeView: 'overview',
    activeRiskDomain: 'cardio',
    largeText: false,
    riskSelections: {
      cardio: {},
      metabolic: {},
      sleepStress: {},
    },
    symptoms: [],
    chatHistory: [
      {
        id: 'msg-welcome',
        role: 'assistant',
        kind: 'normal',
        title: 'Welcome to the Health Info Assistant',
        paragraphs: [
          'I can explain common medical terms and lab markers in plain language, share general preventive health context, and help you draft clear questions for your next appointment.',
          'Remember: I cannot diagnose conditions, interpret imaging, prescribe medications, or handle medical emergencies. What health topic would you like to explore?',
        ],
        bulletsHeading: '',
        bullets: [],
        followUpQuestion: '',
        timestamp: new Date().toISOString(),
      },
    ],
    prep: {
      visitDate: '',
      visitType: 'Routine Checkup / Follow-up',
      clinician: '',
      mainGoal: '',
      medications: [],
      allergies: [],
      questions: [
        {
          id: 'q-default-1',
          text: 'What are the most important next steps or screenings I should prioritize over the next 6–12 months?',
          source: 'Starter',
          done: false,
        },
      ],
    },
  };
}

function mergeState(saved) {
  const base = defaultState();
  if (!saved || typeof saved !== 'object') return base;
  return {
    ...base,
    activeView: typeof saved.activeView === 'string' ? saved.activeView : base.activeView,
    activeRiskDomain: ['cardio', 'metabolic', 'sleepStress'].includes(saved.activeRiskDomain)
      ? saved.activeRiskDomain
      : base.activeRiskDomain,
    largeText: Boolean(saved.largeText),
    riskSelections: {
      cardio: saved.riskSelections?.cardio || {},
      metabolic: saved.riskSelections?.metabolic || {},
      sleepStress: saved.riskSelections?.sleepStress || {},
    },
    symptoms: Array.isArray(saved.symptoms) ? saved.symptoms : [],
    chatHistory: Array.isArray(saved.chatHistory) && saved.chatHistory.length > 0
      ? saved.chatHistory
      : base.chatHistory,
    prep: {
      ...base.prep,
      ...(saved.prep || {}),
      medications: Array.isArray(saved.prep?.medications) ? saved.prep.medications : [],
      allergies: Array.isArray(saved.prep?.allergies) ? saved.prep.allergies : [],
      questions: Array.isArray(saved.prep?.questions) ? saved.prep.questions : base.prep.questions,
    },
  };
}

let state = loadState();
const listeners = new Set();

function loadState() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    return mergeState(JSON.parse(raw));
  } catch {
    return defaultState();
  }
}

export function getState() {
  return state;
}

export function saveState() {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in private browsing modes
  }
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notify(reason = 'update') {
  saveState();
  listeners.forEach((fn) => fn(state, reason));
}

export function addQuestionToPrep(text, source = 'CareBridge') {
  const clean = String(text || '').trim();
  if (!clean) return false;
  const exists = state.prep.questions.some(
    (q) => q.text.toLowerCase() === clean.toLowerCase()
  );
  if (exists) return false;
  state.prep.questions.unshift({
    id: createId('q'),
    text: clean,
    source,
    done: false,
  });
  notify('prep');
  return true;
}

export function applyDemoData() {
  state.riskSelections = JSON.parse(JSON.stringify(SAMPLE_DEMO_DATA.riskSelections));
  state.symptoms = JSON.parse(JSON.stringify(SAMPLE_DEMO_DATA.symptoms));
  state.prep = JSON.parse(JSON.stringify(SAMPLE_DEMO_DATA.prep));
  notify('demo');
}

export function clearAllData() {
  const keepLarge = state.largeText;
  state = defaultState();
  state.largeText = keepLarge;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // noop
  }
  notify('clear');
}

export function exportDataAsJson() {
  const payload = {
    exportedAt: new Date().toISOString(),
    app: 'CareBridge (Educational Care Preparation — Not a Diagnosis)',
    data: {
      riskSelections: state.riskSelections,
      symptoms: state.symptoms,
      prep: state.prep,
    },
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `carebridge-visit-data-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

export function formatShortDate(isoOrDate) {
  if (!isoOrDate) return 'Not set';
  const d = isoOrDate.length === 10 ? new Date(`${isoOrDate}T12:00:00`) : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return isoOrDate;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function detectRedFlags(text) {
  const lower = String(text || '').toLowerCase();
  if (!lower) return [];
  return RED_FLAG_PATTERNS.filter((pattern) => lower.includes(pattern));
}
