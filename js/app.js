// CareBridge main entry point — navigation, Overview dashboard, modals, accessibility & toast system.

import { renderAssistantView } from './assistant.js';
import { RISK_DOMAINS } from './data.js';
import { hydrateIcons, icon } from './icons.js';
import { renderPrepView } from './prep.js';
import { computeDomainResult, renderRiskView } from './risk.js';
import {
  applyDemoData,
  clearAllData,
  escapeHtml,
  exportDataAsJson,
  formatShortDate,
  getState,
  notify,
  subscribe,
} from './store.js';
import { renderSymptomsView } from './symptoms.js';

const VIEW_META = {
  overview: {
    title: 'Overview',
    subtitle: 'Understand health information and prepare for professional care',
  },
  risk: {
    title: 'Risk Awareness Studio',
    subtitle: 'Transparent educational factor profiles — never a clinical diagnosis',
  },
  symptoms: {
    title: 'Symptom & Health Notes',
    subtitle: 'Organize patterns, severity, and triggers to share with your clinician',
  },
  assistant: {
    title: 'Health Info Assistant',
    subtitle: 'Plain-language health literacy with built-in safety boundaries',
  },
  prep: {
    title: 'Doctor Visit Prep Brief',
    subtitle: 'Compile a calm, print-ready summary for your next appointment',
  },
};

function toast(message, kind = 'default') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${kind === 'success' ? 'toast-success' : kind === 'warning' ? 'toast-warning' : ''}`;
  el.setAttribute('role', 'status');
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    el.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, 3200);
}

function openModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  if (id === 'privacy-modal') renderPrivacyStats();
  modal.hidden = false;
  hydrateIcons(modal);
  const focusable = modal.querySelector('button, [href], input, select, textarea');
  if (focusable) focusable.focus();
}

function closeModal(id) {
  const modal = document.getElementById(id);
  if (modal) modal.hidden = true;
}

function renderPrivacyStats() {
  const state = getState();
  const grid = document.getElementById('privacy-stats-grid');
  if (!grid) return;
  const assessedCount = Object.keys(RISK_DOMAINS).filter(
    (id) => Object.keys(state.riskSelections[id] || {}).length > 0
  ).length;
  grid.innerHTML = `
    <div class="privacy-stat">
      <strong>${assessedCount}/3</strong>
      <span>Risk profiles started</span>
    </div>
    <div class="privacy-stat">
      <strong>${state.symptoms.length}</strong>
      <span>Symptom notes</span>
    </div>
    <div class="privacy-stat">
      <strong>${state.prep.questions.length}</strong>
      <span>Visit questions</span>
    </div>
  `;
}

function setSidebarOpen(open) {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  const toggleBtn = document.getElementById('menu-toggle-btn');
  if (!sidebar || !backdrop) return;
  sidebar.classList.toggle('is-open', open);
  backdrop.hidden = !open;
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(open));
}

function updateNavAndBadges() {
  const state = getState();
  const view = state.activeView;
  const meta = VIEW_META[view] || VIEW_META.overview;

  document.getElementById('page-title').textContent = meta.title;
  document.getElementById('page-subtitle').textContent = meta.subtitle;

  document.querySelectorAll('[data-view]').forEach((btn) => {
    const active = btn.getAttribute('data-view') === view;
    btn.classList.toggle('is-active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });

  document.querySelectorAll('.view').forEach((sec) => {
    const isTarget = sec.id === `view-${view}`;
    sec.hidden = !isTarget;
    sec.classList.toggle('is-active', isTarget);
  });

  const symBadge = document.getElementById('nav-symptom-count');
  if (symBadge) {
    symBadge.textContent = String(state.symptoms.length);
    symBadge.hidden = state.symptoms.length === 0;
  }

  const openQuestions = state.prep.questions.filter((q) => !q.done).length;
  const prepBadge = document.getElementById('nav-prep-count');
  if (prepBadge) {
    prepBadge.textContent = String(openQuestions);
    prepBadge.hidden = openQuestions === 0;
  }

  document.body.classList.toggle('text-large', state.largeText);
  const textBtn = document.getElementById('text-size-btn');
  const textLabel = document.getElementById('text-size-label');
  if (textBtn && textLabel) {
    textBtn.setAttribute('aria-pressed', String(state.largeText));
    textLabel.textContent = state.largeText ? 'Text size: Comfortable' : 'Text size: Standard';
  }
}

function renderOverviewView(container, callbacks) {
  const state = getState();
  const results = Object.keys(RISK_DOMAINS).map((id) =>
    computeDomainResult(id, state.riskSelections[id])
  );
  const assessedCount = results.filter((r) => r.indexScore !== null).length;
  const includedSymCount = state.symptoms.filter((s) => s.includeInBrief).length;
  const openQCount = state.prep.questions.filter((q) => !q.done).length;
  const hasAnyUserContent = assessedCount > 0 || state.symptoms.length > 0;

  const snapshotHtml = results
    .map(
      (r) => `
      <div class="snapshot-row">
        <div>
          <strong>${escapeHtml(r.domain.title)}</strong>
          <span class="meta">
            ${r.indexScore !== null
              ? `Educational index ${r.indexScore}/100 (uncertainty band ${r.rangeLow}–${r.rangeHigh})`
              : `${r.totalFactors} preventive factors ready to explore`}
          </span>
        </div>
        <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap; justify-content:flex-end;">
          <span class="badge ${r.badgeClass}">${escapeHtml(r.tierLabel)}</span>
          <button type="button" class="btn-secondary btn-sm" data-open-risk="${r.domain.id}">
            ${r.indexScore !== null ? 'Review' : 'Start'}
          </button>
        </div>
      </div>
    `
    )
    .join('');

  const recentSymptoms = state.symptoms.slice(0, 3);
  const symptomsPreviewHtml = recentSymptoms.length === 0
    ? `<p class="card-desc">No symptom notes saved yet. Logging timing, severity, and triggers helps clinicians evaluate patterns accurately.</p>
       <div style="margin-top:0.8rem;">
         <button type="button" class="btn-secondary btn-sm" data-nav="symptoms">${icon('plus')}<span>Log a note</span></button>
       </div>`
    : `<div class="snapshot-list">
        ${recentSymptoms
          .map(
            (s) => `
            <div class="snapshot-row">
              <div>
                <strong>${escapeHtml(s.name)}</strong>
                <span class="meta">${s.onset ? `Started ${escapeHtml(formatShortDate(s.onset))} · ` : ''}${escapeHtml(s.frequency || '')}</span>
              </div>
              <span class="badge ${Number(s.severity) >= 7 ? 'badge-elevated' : Number(s.severity) >= 4 ? 'badge-moderate' : 'badge-low'} tabular">
                ${escapeHtml(s.severity)}/10
              </span>
            </div>
          `
          )
          .join('')}
       </div>`;

  container.innerHTML = `
    <div class="section-stack">
      <section class="hero-card" aria-label="Welcome summary">
        <div>
          <span class="hero-eyebrow">${icon('shield')} Educational Support &middot; Never a Diagnosis</span>
          <h2>Understand your health information. Arrive prepared for care.</h2>
          <p class="hero-copy">
            CareBridge turns self-reported health factors, lab terms, and symptom notes into calm, transparent conversation starters for licensed healthcare professionals.
          </p>
          <div class="hero-actions">
            <button type="button" class="btn-hero-primary" data-nav="risk">
              ${icon('activity')}
              <span>Explore Risk Awareness</span>
            </button>
            <button type="button" class="btn-hero-secondary" data-nav="prep">
              ${icon('file-text')}
              <span>Build Visit Prep Brief</span>
            </button>
            ${!hasAnyUserContent
              ? `<button type="button" class="btn-hero-secondary" id="hero-demo-btn">
                   ${icon('sparkles')}
                   <span>Try Example Profile</span>
                 </button>`
              : ''}
          </div>
        </div>
        <div class="hero-summary-panel">
          <p class="hero-panel-title">Your Local Visit Readiness</p>
          <div class="hero-metrics">
            <div class="hero-metric">
              <strong>${assessedCount}/3</strong>
              <span>Awareness checks</span>
            </div>
            <div class="hero-metric">
              <strong>${state.symptoms.length}</strong>
              <span>Symptom notes</span>
            </div>
            <div class="hero-metric">
              <strong>${openQCount}</strong>
              <span>Open questions</span>
            </div>
            <div class="hero-metric">
              <strong>${includedSymCount}</strong>
              <span>Notes in brief</span>
            </div>
          </div>
        </div>
      </section>

      <div class="grid-4" aria-label="Quick tools">
        <button type="button" class="action-tile" data-nav="risk">
          <span class="action-tile-icon">${icon('heart')}</span>
          <h3>Risk Awareness</h3>
          <p>See transparent factor breakdowns with uncertainty bands — no black-box diagnosis scores.</p>
        </button>
        <button type="button" class="action-tile" data-nav="symptoms">
          <span class="action-tile-icon">${icon('clipboard-list')}</span>
          <h3>Symptom Notes</h3>
          <p>Track onset, triggers, and severity with automatic urgent red-flag safety checks.</p>
        </button>
        <button type="button" class="action-tile" data-nav="assistant">
          <span class="action-tile-icon">${icon('message-circle')}</span>
          <h3>Health Info Assistant</h3>
          <p>Plain-language explanations of labs like A1C, LDL/HDL, BP, and TSH.</p>
        </button>
        <button type="button" class="action-tile" data-nav="prep">
          <span class="action-tile-icon">${icon('printer')}</span>
          <h3>Visit Prep Brief</h3>
          <p>Print or copy a concise one-page handout tailored for your next appointment.</p>
        </button>
      </div>

      <div class="grid-2" style="align-items:start;">
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Awareness Profiles Snapshot</h3>
              <p class="card-desc">Educational factor signals to guide preventive conversations.</p>
            </div>
          </div>
          <div class="snapshot-list">
            ${snapshotHtml}
          </div>
        </div>

        <div class="section-stack">
          <div class="card">
            <div class="card-header">
              <div>
                <h3 class="card-title">Recent Symptom Notes</h3>
                <p class="card-desc">Self-reported observations for your clinician.</p>
              </div>
              <button type="button" class="link-btn" data-nav="symptoms">View all</button>
            </div>
            ${symptomsPreviewHtml}
          </div>

          <div class="card">
            <div class="card-header" style="margin-bottom:0.55rem;">
              <div>
                <h3 class="card-title">Next Appointment</h3>
                <p class="card-desc">${escapeHtml(state.prep.visitType || 'Routine Checkup')}</p>
              </div>
              <span class="badge badge-teal">${escapeHtml(formatShortDate(state.prep.visitDate))}</span>
            </div>
            <p style="font-size:0.84rem; color:var(--ink-secondary); margin-bottom:0.75rem;">
              ${state.prep.mainGoal
                ? escapeHtml(state.prep.mainGoal)
                : 'Add a visit date and top goal in Doctor Visit Prep to organize your questions.'}
            </p>
            <button type="button" class="btn-secondary btn-sm" data-nav="prep">
              <span>Manage Prep Brief</span>
              ${icon('arrow-right')}
            </button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">Responsible AI Commitments</h3>
            <p class="card-desc">Designed to empower patient–clinician conversations, never replace them.</p>
          </div>
          <button type="button" class="link-btn" id="overview-limits-btn">Read full methodology</button>
        </div>
        <div class="pillar-grid">
          <div class="pillar-item">
            <h4>${icon('shield')} Never Diagnoses</h4>
            <p>Outputs are framed strictly as relative educational factor profiles and questions to verify with a licensed professional.</p>
          </div>
          <div class="pillar-item">
            <h4>${icon('alert-triangle')} Safety-First Escalation</h4>
            <p>Mentioning severe warning signs immediately surfaces emergency numbers (911 / 112 / 988) instead of automated speculation.</p>
          </div>
          <div class="pillar-item">
            <h4>${icon('lock')} Transparent &amp; Private</h4>
            <p>Every score shows its exact inputs and uncertainty spread. All data stays on your device inside browser storage.</p>
          </div>
        </div>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => callbacks.navigate(btn.getAttribute('data-nav')));
  });

  container.querySelectorAll('[data-open-risk]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeRiskDomain = btn.getAttribute('data-open-risk');
      callbacks.navigate('risk');
    });
  });

  container.querySelector('#hero-demo-btn')?.addEventListener('click', () => callbacks.loadDemo());
  container.querySelector('#overview-limits-btn')?.addEventListener('click', () => openModal('limits-modal'));
}

const callbacks = {
  navigate(view) {
    const state = getState();
    if (!VIEW_META[view]) return;
    state.activeView = view;
    setSidebarOpen(false);
    notify('navigate');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },
  toast,
  openEmergency() {
    openModal('emergency-modal');
  },
  openPrivacy() {
    openModal('privacy-modal');
  },
  loadDemo() {
    applyDemoData();
    toast('Loaded fictional example profile — explore each tab!', 'success');
  },
};

function renderActiveView() {
  const state = getState();
  const view = state.activeView;
  const el = document.getElementById(`view-${view}`);
  if (!el) return;

  if (view === 'overview') renderOverviewView(el, callbacks);
  else if (view === 'risk') renderRiskView(el, callbacks);
  else if (view === 'symptoms') renderSymptomsView(el, callbacks);
  else if (view === 'assistant') renderAssistantView(el, callbacks);
  else if (view === 'prep') renderPrepView(el, callbacks);
}

function init() {
  hydrateIcons(document);

  // Navigation clicks (sidebar + bottom mobile nav)
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => callbacks.navigate(btn.getAttribute('data-view')));
  });

  // Mobile drawer
  document.getElementById('menu-toggle-btn').addEventListener('click', () => setSidebarOpen(true));
  document.getElementById('sidebar-close-btn').addEventListener('click', () => setSidebarOpen(false));
  document.getElementById('sidebar-backdrop').addEventListener('click', () => setSidebarOpen(false));

  // Global modals
  document.getElementById('emergency-btn').addEventListener('click', () => openModal('emergency-modal'));
  document.getElementById('about-limits-btn').addEventListener('click', () => openModal('limits-modal'));
  document.getElementById('footer-limits-btn').addEventListener('click', () => openModal('limits-modal'));
  document.getElementById('sidebar-privacy-btn').addEventListener('click', () => openModal('privacy-modal'));
  document.getElementById('footer-privacy-btn').addEventListener('click', () => openModal('privacy-modal'));
  document.getElementById('modal-open-privacy-btn').addEventListener('click', () => {
    closeModal('limits-modal');
    openModal('privacy-modal');
  });

  document.getElementById('footer-demo-btn').addEventListener('click', () => callbacks.loadDemo());

  // Privacy modal buttons
  document.getElementById('modal-export-btn').addEventListener('click', () => {
    exportDataAsJson();
    toast('Downloaded JSON backup.', 'success');
  });

  document.getElementById('modal-demo-btn').addEventListener('click', () => {
    callbacks.loadDemo();
    renderPrivacyStats();
  });

  document.getElementById('modal-clear-btn').addEventListener('click', () => {
    if (window.confirm('Erase all locally saved notes, risk selections, chat messages, and visit prep items from this browser?')) {
      clearAllData();
      renderPrivacyStats();
      toast('All local data erased.', 'default');
    }
  });

  // Modal close buttons & backdrop click
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
  });
  document.querySelectorAll('.modal-overlay').forEach((overlay) => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) overlay.hidden = true;
    });
  });

  // Escape key closes drawer/modals
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      setSidebarOpen(false);
      document.querySelectorAll('.modal-overlay').forEach((m) => (m.hidden = true));
    }
  });

  // Accessible font-size toggle
  document.getElementById('text-size-btn').addEventListener('click', () => {
    const state = getState();
    state.largeText = !state.largeText;
    notify('text-size');
    toast(state.largeText ? 'Switched to comfortable larger text.' : 'Switched to standard text size.', 'default');
  });

  // Subscribe to state updates
  subscribe((_state, reason) => {
    updateNavAndBadges();
    if (reason === 'prep-meta') {
      // Keep active text inputs focused while updating the live preview header quietly
      const bannerTitle = document.querySelector('.brief-banner h2');
      const goalEl = document.querySelector('#prep-goal');
      if (bannerTitle) bannerTitle.textContent = _state.prep.visitType || 'Healthcare Visit Preparation Brief';
      const subEl = document.querySelector('.brief-banner .card-desc');
      if (subEl) {
        subEl.textContent = `${_state.prep.clinician ? `With: ${_state.prep.clinician} · ` : ''}Date: ${formatShortDate(_state.prep.visitDate)}`;
      }
      if (goalEl) {
        // Optional goal section updates cleanly on next navigation/print
      }
      return;
    }
    if (reason !== 'text-size') {
      renderActiveView();
    }
  });

  updateNavAndBadges();
  renderActiveView();
}

init();
