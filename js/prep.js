// Doctor Visit Prep Brief — compiles risk awareness notes, symptoms, meds, and questions into a print/copy-ready summary.

import { RISK_DOMAINS } from './data.js';
import { icon } from './icons.js';
import { computeDomainResult } from './risk.js';
import { addQuestionToPrep, escapeHtml, formatShortDate, getState, notify } from './store.js';

function buildPlainTextBrief(state) {
  const prep = state.prep;
  const lines = [];
  lines.push('CAREBRIDGE — APPOINTMENT PREPARATION BRIEF');
  lines.push('(Self-reported educational summary — NOT a medical diagnosis)');
  lines.push('');
  lines.push(`Visit Type: ${prep.visitType || 'Not specified'}`);
  if (prep.visitDate) lines.push(`Visit Date: ${formatShortDate(prep.visitDate)}`);
  if (prep.clinician) lines.push(`Clinician / Specialty: ${prep.clinician}`);
  if (prep.mainGoal) lines.push(`Main Goal: ${prep.mainGoal}`);
  lines.push('');

  lines.push('1. QUESTIONS TO ASK MY CLINICIAN');
  if (prep.questions.length === 0) {
    lines.push('  - None added yet');
  } else {
    prep.questions.forEach((q, i) => {
      lines.push(`  ${i + 1}. [${q.done ? 'x' : ' '}] ${q.text}`);
    });
  }
  lines.push('');

  const includedSymptoms = state.symptoms.filter((s) => s.includeInBrief);
  lines.push('2. SYMPTOM & OBSERVATION NOTES');
  if (includedSymptoms.length === 0) {
    lines.push('  - None selected');
  } else {
    includedSymptoms.forEach((s) => {
      const bits = [s.name, `Severity ${s.severity}/10`];
      if (s.onset) bits.push(`since ${formatShortDate(s.onset)}`);
      if (s.frequency) bits.push(s.frequency);
      lines.push(`  - ${bits.join(' | ')}`);
      if (s.triggers) lines.push(`    Triggers/relief: ${s.triggers}`);
      if (s.notes) lines.push(`    Notes: ${s.notes}`);
    });
  }
  lines.push('');

  lines.push('3. EDUCATIONAL RISK AWARENESS CONTEXT (SELF-REPORTED)');
  const assessed = Object.keys(RISK_DOMAINS)
    .map((id) => computeDomainResult(id, state.riskSelections[id]))
    .filter((r) => r && r.indexScore !== null);
  if (assessed.length === 0) {
    lines.push('  - No awareness checks completed yet');
  } else {
    assessed.forEach((r) => {
      lines.push(`  - ${r.domain.title}: ${r.tierLabel} (Educational index ${r.indexScore}/100, uncertainty band ${r.rangeLow}-${r.rangeHigh})`);
    });
  }
  lines.push('');

  lines.push('4. MEDICATIONS, SUPPLEMENTS & ALLERGIES');
  lines.push(`  - Medications / Supplements: ${prep.medications.length ? prep.medications.join(', ') : 'None listed'}`);
  lines.push(`  - Allergies: ${prep.allergies.length ? prep.allergies.join(', ') : 'None listed'}`);
  lines.push('');
  lines.push('Prepared locally via CareBridge for discussion with a licensed healthcare professional.');
  return lines.join('\n');
}

export function renderPrepView(container, callbacks) {
  const state = getState();
  const prep = state.prep;
  const includedSymptoms = state.symptoms.filter((s) => s.includeInBrief);
  const assessedDomains = Object.keys(RISK_DOMAINS)
    .map((id) => computeDomainResult(id, state.riskSelections[id]))
    .filter((r) => r && r.indexScore !== null);

  const questionsHtml = prep.questions.length === 0
    ? `<p class="card-desc">No questions added yet. Add one below, or click <strong>Add</strong> inside Risk Awareness or the Health Info Assistant.</p>`
    : `<div class="question-list">
        ${prep.questions
          .map(
            (q) => `
            <div class="question-item ${q.done ? 'is-done' : ''}">
              <input type="checkbox" data-toggle-q="${q.id}" ${q.done ? 'checked' : ''} aria-label="Mark question discussed" style="width:17px;height:17px;accent-color:var(--teal-700);" />
              <span class="q-text">${escapeHtml(q.text)}</span>
              <span class="badge badge-neutral no-print" style="font-size:0.68rem;">${escapeHtml(q.source || 'Personal')}</span>
              <button type="button" class="icon-btn no-print" data-del-q="${q.id}" aria-label="Remove question" style="width:28px;height:28px;color:var(--ink-muted);">
                ${icon('x')}
              </button>
            </div>
          `
          )
          .join('')}
      </div>`;

  const medsHtml = prep.medications.length === 0
    ? `<p class="card-desc">No medications or supplements listed.</p>`
    : `<div class="med-tags">
        ${prep.medications
          .map(
            (m, i) => `
            <span class="med-tag">
              ${escapeHtml(m)}
              <button type="button" class="no-print" data-del-med="${i}" aria-label="Remove ${escapeHtml(m)}">${icon('x')}</button>
            </span>
          `
          )
          .join('')}
      </div>`;

  const allergiesHtml = prep.allergies.length === 0
    ? `<p class="card-desc">No allergies listed.</p>`
    : `<div class="med-tags">
        ${prep.allergies
          .map(
            (a, i) => `
            <span class="med-tag">
              ${escapeHtml(a)}
              <button type="button" class="no-print" data-del-allergy="${i}" aria-label="Remove ${escapeHtml(a)}">${icon('x')}</button>
            </span>
          `
          )
          .join('')}
      </div>`;

  container.innerHTML = `
    <div class="section-stack">
      <div class="card no-print" style="padding:1rem 1.25rem;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.85rem;">
          <div>
            <h2 class="card-title">Your Printable Visit Prep Brief</h2>
            <p class="card-desc">Designed to help you share clear, organized context with a licensed healthcare professional.</p>
          </div>
          <div class="prep-header-actions">
            <button type="button" class="btn-secondary btn-sm" id="prep-copy-btn">
              ${icon('copy')}
              <span>Copy Text Summary</span>
            </button>
            <button type="button" class="btn-primary btn-sm" id="prep-print-btn">
              ${icon('printer')}
              <span>Print / Save PDF</span>
            </button>
            <button type="button" class="btn-ghost btn-sm" id="prep-privacy-btn">
              ${icon('lock')}
              <span>Privacy &amp; Data</span>
            </button>
          </div>
        </div>
      </div>

      <!-- Editable Visit Details (hidden on print) -->
      <div class="card no-print">
        <div class="card-header">
          <div>
            <h3 class="card-title">Appointment Details</h3>
            <p class="card-desc">Optional — stays strictly on this device.</p>
          </div>
        </div>
        <div class="form-grid">
          <div class="field">
            <label for="prep-visit-type">Visit type</label>
            <input type="text" id="prep-visit-type" placeholder="e.g., Annual Preventive Checkup" value="${escapeHtml(prep.visitType)}" />
          </div>
          <div class="field">
            <label for="prep-visit-date">Appointment date</label>
            <input type="date" id="prep-visit-date" value="${escapeHtml(prep.visitDate)}" />
          </div>
          <div class="field">
            <label for="prep-clinician">Clinician / specialty</label>
            <input type="text" id="prep-clinician" placeholder="e.g., Primary Care, Cardiology" value="${escapeHtml(prep.clinician)}" />
          </div>
          <div class="field">
            <label for="prep-goal">Top goal for this visit</label>
            <input type="text" id="prep-goal" placeholder="e.g., Review baseline labs and energy" value="${escapeHtml(prep.mainGoal)}" />
          </div>
        </div>
      </div>

      <!-- Printable Brief Document -->
      <article class="brief-preview" aria-label="Formatted appointment preparation brief">
        <div class="brief-banner">
          <div>
            <span class="badge badge-teal" style="margin-bottom:0.4rem;">CareBridge &middot; Appointment Prep Summary</span>
            <h2>${escapeHtml(prep.visitType || 'Healthcare Visit Preparation Brief')}</h2>
            <p class="card-desc" style="margin-top:0.25rem;">
              ${prep.clinician ? `With: ${escapeHtml(prep.clinician)} &middot; ` : ''}
              Date: ${escapeHtml(formatShortDate(prep.visitDate))}
            </p>
          </div>
          <div style="text-align:right; font-size:0.78rem; color:var(--ink-muted);">
            <strong>Not a Medical Diagnosis</strong><br />
            Self-reported patient discussion notes
          </div>
        </div>

        ${prep.mainGoal
          ? `<div class="brief-section">
               <h3>Main Visit Goal</h3>
               <p style="font-size:0.92rem; color:var(--ink-primary);">${escapeHtml(prep.mainGoal)}</p>
             </div>`
          : ''}

        <div class="brief-section">
          <h3>Questions to Ask My Clinician (${prep.questions.length})</h3>
          ${questionsHtml}
          <form class="inline-add-row no-print" id="prep-add-q-form">
            <label for="prep-new-q" class="skip-link">Add a question</label>
            <input type="text" id="prep-new-q" placeholder="Add another question to bring to your appointment..." />
            <button type="submit" class="btn-secondary btn-sm">
              ${icon('plus')}
              <span>Add Question</span>
            </button>
          </form>
        </div>

        <div class="brief-section">
          <h3>Selected Symptom &amp; Health Notes (${includedSymptoms.length})</h3>
          ${includedSymptoms.length === 0
            ? `<p class="card-desc">No symptom notes selected. <button type="button" class="link-btn no-print" id="prep-go-sym">Log symptom notes</button></p>`
            : `<div class="snapshot-list">
                ${includedSymptoms
                  .map(
                    (s) => `
                    <div class="snapshot-row" style="align-items:flex-start;">
                      <div>
                        <strong>${escapeHtml(s.name)} ${s.flagged ? '<span class="badge badge-urgent" style="margin-left:0.35rem;">Flagged urgent</span>' : ''}</strong>
                        <span class="meta">
                          ${s.area ? `${escapeHtml(s.area)} &middot; ` : ''}
                          ${s.onset ? `Started ${escapeHtml(formatShortDate(s.onset))} &middot; ` : ''}
                          ${escapeHtml(s.frequency || '')}
                        </span>
                        ${s.triggers ? `<span class="meta">Triggers / relief: ${escapeHtml(s.triggers)}</span>` : ''}
                        ${s.notes ? `<p style="font-size:0.84rem; color:var(--ink-secondary); margin-top:0.25rem;">${escapeHtml(s.notes)}</p>` : ''}
                      </div>
                      <span class="badge badge-neutral tabular">Severity ${escapeHtml(s.severity)}/10</span>
                    </div>
                  `
                  )
                  .join('')}
              </div>`
          }
        </div>

        <div class="brief-section">
          <h3>Self-Reported Risk Awareness Signals (${assessedDomains.length})</h3>
          <p class="card-desc" style="margin-bottom:0.65rem;">Educational factor summaries only — intended as conversation starters, not diagnostic probabilities.</p>
          ${assessedDomains.length === 0
            ? `<p class="card-desc">No risk awareness checks completed yet. <button type="button" class="link-btn no-print" id="prep-go-risk">Explore Risk Awareness</button></p>`
            : `<div class="snapshot-list">
                ${assessedDomains
                  .map(
                    (r) => `
                    <div class="snapshot-row">
                      <div>
                        <strong>${escapeHtml(r.domain.title)}</strong>
                        <span class="meta">Factor index: ${r.indexScore}/100 (uncertainty band ${r.rangeLow}–${r.rangeHigh}) &middot; ${r.answeredCount}/${r.totalFactors} answered</span>
                      </div>
                      <span class="badge ${r.badgeClass}">${escapeHtml(r.tierLabel)}</span>
                    </div>
                  `
                  )
                  .join('')}
              </div>`
          }
        </div>

        <div class="brief-section">
          <div class="grid-2">
            <div>
              <h3>Medications &amp; Supplements</h3>
              ${medsHtml}
              <form class="inline-add-row no-print" id="prep-add-med-form">
                <label for="prep-new-med" class="skip-link">Add medication or supplement</label>
                <input type="text" id="prep-new-med" placeholder="e.g., Vitamin D3 1000 IU" />
                <button type="submit" class="btn-secondary btn-sm">Add</button>
              </form>
            </div>
            <div>
              <h3>Allergies</h3>
              ${allergiesHtml}
              <form class="inline-add-row no-print" id="prep-add-allergy-form">
                <label for="prep-new-allergy" class="skip-link">Add allergy</label>
                <input type="text" id="prep-new-allergy" placeholder="e.g., Penicillin, or None known" />
                <button type="submit" class="btn-secondary btn-sm">Add</button>
              </form>
            </div>
          </div>
        </div>

        <p class="print-footer-note" style="display:none;">
          CareBridge educational appointment brief generated locally in browser. Does not constitute medical advice, diagnosis, or treatment.
        </p>
      </article>
    </div>
  `;

  // Bind editable visit fields (debounced light save without re-rendering focus away)
  const bindField = (id, key) => {
    const el = container.querySelector(id);
    if (!el) return;
    el.addEventListener('input', () => {
      state.prep[key] = el.value;
      notify('prep-meta');
    });
  };
  bindField('#prep-visit-type', 'visitType');
  bindField('#prep-visit-date', 'visitDate');
  bindField('#prep-clinician', 'clinician');
  bindField('#prep-goal', 'mainGoal');

  container.querySelector('#prep-add-q-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = container.querySelector('#prep-new-q');
    const added = addQuestionToPrep(input.value, 'Personal');
    if (added) {
      callbacks.toast('Question added to your Visit Prep Brief.', 'success');
    } else if (input.value.trim()) {
      callbacks.toast('That question is already listed.', 'default');
    }
  });

  container.querySelectorAll('[data-toggle-q]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const q = prep.questions.find((item) => item.id === cb.getAttribute('data-toggle-q'));
      if (q) {
        q.done = cb.checked;
        notify('prep');
      }
    });
  });

  container.querySelectorAll('[data-del-q]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-del-q');
      prep.questions = prep.questions.filter((item) => item.id !== id);
      notify('prep');
    });
  });

  container.querySelector('#prep-add-med-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = container.querySelector('#prep-new-med');
    const val = input.value.trim();
    if (!val) return;
    prep.medications.push(val);
    notify('prep');
  });

  container.querySelectorAll('[data-del-med]').forEach((btn) => {
    btn.addEventListener('click', () => {
      prep.medications.splice(Number(btn.getAttribute('data-del-med')), 1);
      notify('prep');
    });
  });

  container.querySelector('#prep-add-allergy-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = container.querySelector('#prep-new-allergy');
    const val = input.value.trim();
    if (!val) return;
    prep.allergies.push(val);
    notify('prep');
  });

  container.querySelectorAll('[data-del-allergy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      prep.allergies.splice(Number(btn.getAttribute('data-del-allergy')), 1);
      notify('prep');
    });
  });

  container.querySelector('#prep-copy-btn').addEventListener('click', async () => {
    const text = buildPlainTextBrief(state);
    try {
      await navigator.clipboard.writeText(text);
      callbacks.toast('Copied plain-text summary to clipboard.', 'success');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      callbacks.toast('Copied plain-text summary to clipboard.', 'success');
    }
  });

  container.querySelector('#prep-print-btn').addEventListener('click', () => {
    window.print();
  });

  container.querySelector('#prep-privacy-btn').addEventListener('click', () => {
    callbacks.openPrivacy();
  });

  container.querySelector('#prep-go-sym')?.addEventListener('click', () => callbacks.navigate('symptoms'));
  container.querySelector('#prep-go-risk')?.addEventListener('click', () => callbacks.navigate('risk'));
}
