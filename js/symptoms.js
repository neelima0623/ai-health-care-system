// Symptom & Health Notes organizer with live emergency red-flag awareness.

import { SYMPTOM_SUGGESTIONS } from './data.js';
import { icon } from './icons.js';
import { createId, detectRedFlags, escapeHtml, formatShortDate, getState, notify } from './store.js';

let editingId = null;
let searchQuery = '';

function severityLabel(val) {
  const n = Number(val);
  if (n <= 2) return 'Very mild';
  if (n <= 4) return 'Mild';
  if (n <= 6) return 'Moderate';
  if (n <= 8) return 'Strong — noticeable impact';
  return 'Severe — seek prompt care';
}

export function renderSymptomsView(container, callbacks) {
  const state = getState();
  const editingItem = editingId ? state.symptoms.find((s) => s.id === editingId) : null;

  const filtered = state.symptoms
    .filter((s) => {
      if (!searchQuery) return true;
      const q = searchQuery.toLowerCase();
      return (
        s.name.toLowerCase().includes(q) ||
        (s.area || '').toLowerCase().includes(q) ||
        (s.notes || '').toLowerCase().includes(q)
      );
    })
    .slice()
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  const suggestionsHtml = SYMPTOM_SUGGESTIONS.map(
    (s) => `<button type="button" class="chip-btn" data-suggest="${escapeHtml(s)}">${escapeHtml(s)}</button>`
  ).join('');

  const timelineHtml = filtered.length === 0
    ? `
      <div class="empty-state">
        <div class="empty-state-icon">${icon('clipboard-list')}</div>
        <h3>${state.symptoms.length === 0 ? 'No symptom notes yet' : 'No matching notes'}</h3>
        <p>${state.symptoms.length === 0
          ? 'Log what you notice — onset, frequency, triggers, and severity — to make conversations with your clinician clearer and faster.'
          : 'Try a different search phrase or clear your filter.'}</p>
      </div>
    `
    : `<div class="symptom-timeline">
        ${filtered
          .map(
            (s) => `
            <article class="symptom-item ${s.flagged ? 'is-flagged' : ''}">
              <div class="symptom-item-head">
                <div>
                  <h4 class="symptom-title">${escapeHtml(s.name)}</h4>
                  <div class="symptom-meta">
                    ${s.area ? `<span>Area: ${escapeHtml(s.area)}</span>` : ''}
                    ${s.onset ? `<span>Started: ${escapeHtml(formatShortDate(s.onset))}</span>` : ''}
                    ${s.frequency ? `<span>Pattern: ${escapeHtml(s.frequency)}</span>` : ''}
                  </div>
                </div>
                <div style="display:flex; gap:0.35rem; flex-wrap:wrap;">
                  ${s.flagged ? `<span class="badge badge-urgent">${icon('alert-triangle')} Review urgently</span>` : ''}
                  <span class="badge ${Number(s.severity) >= 7 ? 'badge-elevated' : Number(s.severity) >= 4 ? 'badge-moderate' : 'badge-low'} tabular">
                    Severity ${escapeHtml(s.severity)}/10
                  </span>
                </div>
              </div>
              ${s.triggers ? `<p class="symptom-notes-text"><strong>Triggers / relief:</strong> ${escapeHtml(s.triggers)}</p>` : ''}
              ${s.notes ? `<p class="symptom-notes-text">${escapeHtml(s.notes)}</p>` : ''}
              <div class="symptom-actions">
                <label class="checkbox-label">
                  <input type="checkbox" data-toggle-brief="${s.id}" ${s.includeInBrief ? 'checked' : ''} />
                  <span>Include in Doctor Visit Prep</span>
                </label>
                <div style="display:flex; gap:0.3rem;">
                  <button type="button" class="btn-ghost btn-sm" data-edit-sym="${s.id}" aria-label="Edit ${escapeHtml(s.name)}">
                    ${icon('edit')}
                    <span>Edit</span>
                  </button>
                  <button type="button" class="btn-ghost btn-sm" data-del-sym="${s.id}" aria-label="Delete ${escapeHtml(s.name)}" style="color:var(--urgent-text);">
                    ${icon('trash')}
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            </article>
          `
          )
          .join('')}
      </div>`;

  container.innerHTML = `
    <div class="section-stack">
      <div class="callout callout-info">
        ${icon('info', 'callout-icon')}
        <div>
          <strong>Organize Observations — Not a Symptom Checker Diagnosis</strong>
          Recording timeline details (when it started, severity, triggers) helps licensed clinicians evaluate patterns accurately. CareBridge will never guess a diagnosis from your notes.
        </div>
      </div>

      <div id="live-redflag-alert" class="callout callout-urgent" hidden>
        ${icon('alert-triangle', 'callout-icon')}
        <div style="flex:1;">
          <strong>Possible Urgent Warning Sign Detected</strong>
          What you entered mentions symptoms that can sometimes require immediate medical evaluation. Please do not rely on an app or wait for a routine appointment.
          <div style="margin-top:0.55rem;">
            <button type="button" class="btn-danger-outline btn-sm" id="sym-open-emergency">View Emergency Numbers (911 / 112 / 988)</button>
          </div>
        </div>
      </div>

      <div class="grid-2" style="align-items:start;">
        <div class="card card-elevated">
          <div class="card-header">
            <div>
              <h2 class="card-title">${editingItem ? 'Edit Observation' : 'Log a Symptom or Health Note'}</h2>
              <p class="card-desc">Saved privately on this device only.</p>
            </div>
            ${editingItem ? `<button type="button" class="btn-ghost btn-sm" id="sym-cancel-edit">Cancel</button>` : ''}
          </div>

          <form id="symptom-form" class="form-grid" novalidate>
            <div class="field field-full">
              <label for="sym-name">Symptom or observation <span aria-hidden="true">*</span></label>
              <input type="text" id="sym-name" required placeholder="e.g., Persistent afternoon fatigue" value="${escapeHtml(editingItem?.name || '')}" />
              <div class="chip-suggestions" aria-label="Quick examples">${suggestionsHtml}</div>
            </div>

            <div class="field">
              <label for="sym-area">Body area / context</label>
              <input type="text" id="sym-area" placeholder="e.g., Head, upper back, general" value="${escapeHtml(editingItem?.area || '')}" />
            </div>

            <div class="field">
              <label for="sym-onset">Approximate start date</label>
              <input type="date" id="sym-onset" value="${escapeHtml(editingItem?.onset || '')}" />
            </div>

            <div class="field field-full">
              <label for="sym-frequency">Frequency / pattern</label>
              <select id="sym-frequency">
                ${['Once / new today', 'Intermittent / occasional', '1–2 times per week', 'Most days', 'Constant / ongoing']
                  .map((opt) => `<option value="${opt}" ${editingItem?.frequency === opt ? 'selected' : ''}>${opt}</option>`)
                  .join('')}
              </select>
            </div>

            <div class="field field-full range-wrap">
              <div class="range-header">
                <label for="sym-severity">Self-rated severity</label>
                <span class="range-value" id="sym-severity-out">${escapeHtml(editingItem?.severity ?? 4)}/10 &mdash; ${severityLabel(editingItem?.severity ?? 4)}</span>
              </div>
              <input type="range" id="sym-severity" min="1" max="10" step="1" value="${escapeHtml(editingItem?.severity ?? 4)}" />
              <div class="range-anchors">
                <span>1 Mild</span>
                <span>5 Moderate</span>
                <span>10 Severe</span>
              </div>
            </div>

            <div class="field field-full">
              <label for="sym-triggers">Possible triggers or what brings relief</label>
              <input type="text" id="sym-triggers" placeholder="e.g., Better after rest and hydration" value="${escapeHtml(editingItem?.triggers || '')}" />
            </div>

            <div class="field field-full">
              <label for="sym-notes">Additional notes for your clinician</label>
              <textarea id="sym-notes" placeholder="Any context you want to remember during your visit...">${escapeHtml(editingItem?.notes || '')}</textarea>
            </div>

            <div class="field field-full" style="display:flex; flex-direction:row; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.75rem; margin-top:0.2rem;">
              <label class="checkbox-label">
                <input type="checkbox" id="sym-include" ${editingItem ? (editingItem.includeInBrief ? 'checked' : '') : 'checked'} />
                <span>Include in Visit Prep Brief</span>
              </label>
              <button type="submit" class="btn-primary">
                ${icon(editingItem ? 'check' : 'plus')}
                <span>${editingItem ? 'Save Changes' : 'Save Observation'}</span>
              </button>
            </div>
          </form>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Logged Notes (${state.symptoms.length})</h2>
              <p class="card-desc">Checked notes automatically appear in your printable Visit Prep Brief.</p>
            </div>
          </div>
          <div class="field" style="margin-bottom:0.9rem;">
            <label for="sym-search" class="skip-link">Search notes</label>
            <input type="search" id="sym-search" placeholder="Search symptoms, areas, or notes..." value="${escapeHtml(searchQuery)}" />
          </div>
          ${timelineHtml}
        </div>
      </div>
    </div>
  `;

  const nameInput = container.querySelector('#sym-name');
  const notesInput = container.querySelector('#sym-notes');
  const sevInput = container.querySelector('#sym-severity');
  const sevOut = container.querySelector('#sym-severity-out');
  const flagBanner = container.querySelector('#live-redflag-alert');

  const checkLiveFlags = () => {
    const flags = detectRedFlags(`${nameInput.value} ${notesInput.value}`);
    flagBanner.hidden = flags.length === 0;
  };
  checkLiveFlags();

  nameInput.addEventListener('input', checkLiveFlags);
  notesInput.addEventListener('input', checkLiveFlags);
  sevInput.addEventListener('input', () => {
    sevOut.textContent = `${sevInput.value}/10 — ${severityLabel(sevInput.value)}`;
  });

  const emergencyBtn = container.querySelector('#sym-open-emergency');
  if (emergencyBtn) {
    emergencyBtn.addEventListener('click', () => callbacks.openEmergency());
  }

  container.querySelectorAll('[data-suggest]').forEach((btn) => {
    btn.addEventListener('click', () => {
      nameInput.value = btn.getAttribute('data-suggest');
      nameInput.focus();
      checkLiveFlags();
    });
  });

  const cancelBtn = container.querySelector('#sym-cancel-edit');
  if (cancelBtn) {
    cancelBtn.addEventListener('click', () => {
      editingId = null;
      renderSymptomsView(container, callbacks);
    });
  }

  container.querySelector('#symptom-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = nameInput.value.trim();
    if (!name) {
      nameInput.focus();
      callbacks.toast('Please enter a short symptom or observation name.', 'warning');
      return;
    }
    const notes = notesInput.value.trim();
    const flagged = detectRedFlags(`${name} ${notes}`).length > 0;
    const record = {
      id: editingItem ? editingItem.id : createId('sym'),
      name,
      area: container.querySelector('#sym-area').value.trim(),
      onset: container.querySelector('#sym-onset').value,
      frequency: container.querySelector('#sym-frequency').value,
      severity: Number(sevInput.value),
      triggers: container.querySelector('#sym-triggers').value.trim(),
      notes,
      includeInBrief: container.querySelector('#sym-include').checked,
      flagged,
      createdAt: editingItem ? editingItem.createdAt : new Date().toISOString(),
    };

    if (editingItem) {
      const idx = state.symptoms.findIndex((s) => s.id === editingItem.id);
      if (idx >= 0) state.symptoms[idx] = record;
      editingId = null;
      callbacks.toast('Updated observation note.', 'success');
    } else {
      state.symptoms.unshift(record);
      callbacks.toast(
        flagged ? 'Note saved — please review urgent care guidance above.' : 'Observation added to your notes.',
        flagged ? 'warning' : 'success'
      );
    }
    notify('symptoms');
  });

  container.querySelector('#sym-search').addEventListener('input', (e) => {
    searchQuery = e.target.value;
    const pos = e.target.selectionStart;
    renderSymptomsView(container, callbacks);
    const nextSearch = container.querySelector('#sym-search');
    if (nextSearch) {
      nextSearch.focus();
      nextSearch.setSelectionRange(pos, pos);
    }
  });

  container.querySelectorAll('[data-toggle-brief]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const id = cb.getAttribute('data-toggle-brief');
      const item = state.symptoms.find((s) => s.id === id);
      if (item) {
        item.includeInBrief = cb.checked;
        notify('symptoms');
      }
    });
  });

  container.querySelectorAll('[data-edit-sym]').forEach((btn) => {
    btn.addEventListener('click', () => {
      editingId = btn.getAttribute('data-edit-sym');
      renderSymptomsView(container, callbacks);
      container.querySelector('#sym-name')?.focus();
    });
  });

  container.querySelectorAll('[data-del-sym]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-del-sym');
      state.symptoms = state.symptoms.filter((s) => s.id !== id);
      if (editingId === id) editingId = null;
      notify('symptoms');
      callbacks.toast('Deleted observation note.', 'default');
    });
  });
}
