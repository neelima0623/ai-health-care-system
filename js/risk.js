// Risk Awareness Studio — transparent educational factor profiling with uncertainty framing.

import { RISK_DOMAINS } from './data.js';
import { icon } from './icons.js';
import { addQuestionToPrep, escapeHtml, getState, notify } from './store.js';

export function computeDomainResult(domainId, selections = {}) {
  const domain = RISK_DOMAINS[domainId];
  if (!domain) return null;

  const totalFactors = domain.factors.length;
  let answeredCount = 0;
  let unknownCount = 0;
  let rawScore = 0;
  let maxAnswered = 0;
  const maxTotal = domain.factors.reduce((sum, f) => sum + f.maxPoints, 0);

  const breakdown = domain.factors.map((factor) => {
    const selectedVal = selections[factor.id];
    const opt = factor.options.find((o) => o.value === selectedVal);
    if (opt) {
      answeredCount += 1;
      rawScore += opt.points;
      maxAnswered += factor.maxPoints;
      if (opt.unknown) unknownCount += 1;
      const ratio = factor.maxPoints > 0 ? opt.points / factor.maxPoints : 0;
      const level = opt.unknown ? 'unknown' : ratio >= 0.65 ? 'elevated' : ratio >= 0.3 ? 'moderate' : 'low';
      return { factor, opt, ratio, level };
    }
    return { factor, opt: null, ratio: 0, level: 'unanswered' };
  });

  if (answeredCount === 0) {
    return {
      domain,
      complete: false,
      answeredCount,
      totalFactors,
      unknownCount,
      indexScore: null,
      tier: 'unassessed',
      tierLabel: 'Not yet explored',
      badgeClass: 'badge-neutral',
      rangeLow: 0,
      rangeHigh: 0,
      breakdown,
      prompts: [],
    };
  }

  // Normalize across answered factors (educational index 0–100, NOT a clinical probability)
  const indexScore = maxAnswered > 0 ? Math.round((rawScore / maxAnswered) * 100) : 0;
  const missingCount = totalFactors - answeredCount;
  // Uncertainty band widens when factors are skipped or marked "unsure"
  const halfSpread = Math.min(24, 6 + missingCount * 5 + unknownCount * 4);
  const rangeLow = Math.max(0, indexScore - halfSpread);
  const rangeHigh = Math.min(100, indexScore + halfSpread);

  let tier = 'low';
  let tierLabel = 'Lower factor profile';
  let badgeClass = 'badge-low';
  if (indexScore >= 60) {
    tier = 'elevated';
    tierLabel = 'Elevated factor profile — prioritize review';
    badgeClass = 'badge-elevated';
  } else if (indexScore >= 32) {
    tier = 'moderate';
    tierLabel = 'Moderate factor profile — worth discussing';
    badgeClass = 'badge-moderate';
  }

  const prompts = breakdown
    .filter((item) => item.opt && (item.level === 'elevated' || item.level === 'moderate' || item.level === 'unknown'))
    .sort((a, b) => b.ratio - a.ratio)
    .slice(0, 3)
    .map((item) => ({
      factorId: item.factor.id,
      text: item.factor.prompt,
      reason: item.level === 'unknown' ? 'Marked unsure' : item.level === 'elevated' ? 'Higher-weight factor' : 'Worth checking in',
    }));

  return {
    domain,
    complete: answeredCount === totalFactors,
    answeredCount,
    totalFactors,
    unknownCount,
    maxTotal,
    indexScore,
    rangeLow,
    rangeHigh,
    tier,
    tierLabel,
    badgeClass,
    breakdown,
    prompts,
  };
}

function renderGaugeSvg(result) {
  const score = result.indexScore ?? 0;
  const lowX = 16 + (result.rangeLow / 100) * 288;
  const highX = 16 + (result.rangeHigh / 100) * 288;
  const markerX = 16 + (score / 100) * 288;
  const bandW = Math.max(6, highX - lowX);

  return `
    <svg class="gauge-svg" viewBox="0 0 320 76" role="img" aria-label="Educational factor index ${score} out of 100 with uncertainty range ${result.rangeLow} to ${result.rangeHigh}">
      <!-- Track Zones -->
      <rect x="16" y="24" width="92" height="14" rx="7" fill="#d7efe0" />
      <rect x="110" y="24" width="84" height="14" rx="4" fill="#fde7c4" />
      <rect x="196" y="24" width="108" height="14" rx="7" fill="#fbd7c8" />
      <!-- Uncertainty Window -->
      <rect x="${lowX.toFixed(1)}" y="19" width="${bandW.toFixed(1)}" height="24" rx="6" fill="rgba(15, 92, 92, 0.16)" stroke="#0f5c5c" stroke-width="1.2" stroke-dasharray="3 2" />
      <!-- Position Marker -->
      <circle cx="${markerX.toFixed(1)}" cy="31" r="8.5" fill="#0f5c5c" stroke="#ffffff" stroke-width="2.5" />
      <!-- Labels -->
      <text x="16" y="60" font-size="10.5" fill="#166534" font-weight="600">Lower</text>
      <text x="152" y="60" text-anchor="middle" font-size="10.5" fill="#92400e" font-weight="600">Moderate</text>
      <text x="304" y="60" text-anchor="end" font-size="10.5" fill="#9a3412" font-weight="600">Elevated</text>
      <text x="160" y="12" text-anchor="middle" font-size="10" fill="#5d706f">Dashed band = self-report uncertainty range (${result.rangeLow}–${result.rangeHigh})</text>
    </svg>
  `;
}

export function renderRiskView(container, callbacks) {
  const state = getState();
  const domainId = state.activeRiskDomain || 'cardio';
  const domain = RISK_DOMAINS[domainId];
  const selections = state.riskSelections[domainId] || {};
  const result = computeDomainResult(domainId, selections);

  const tabsHtml = Object.values(RISK_DOMAINS)
    .map((d) => {
      const active = d.id === domainId;
      return `
        <button type="button" class="tab-btn ${active ? 'is-active' : ''}" data-risk-tab="${d.id}" aria-pressed="${active}">
          ${icon(d.icon)}
          <span>${escapeHtml(d.shortTitle)}</span>
        </button>
      `;
    })
    .join('');

  const factorsHtml = domain.factors
    .map((factor) => {
      const currentVal = selections[factor.id];
      const optionsHtml = factor.options
        .map((opt) => {
          const selected = currentVal === opt.value;
          return `
            <button type="button"
              class="option-pill ${selected ? 'is-selected' : ''}"
              data-factor-id="${factor.id}"
              data-option-val="${opt.value}"
              aria-pressed="${selected}">
              ${escapeHtml(opt.label)}
            </button>
          `;
        })
        .join('');

      return `
        <div class="factor-field">
          <div class="factor-label-row">
            <span class="factor-label">${escapeHtml(factor.label)}</span>
            <span class="factor-tag">${escapeHtml(factor.tag)}</span>
          </div>
          <p class="factor-help">${escapeHtml(factor.help)}</p>
          <div class="option-pills" role="group" aria-label="${escapeHtml(factor.label)}">
            ${optionsHtml}
          </div>
        </div>
      `;
    })
    .join('');

  const resultPanelHtml = result.indexScore === null
    ? `
      <div class="card card-elevated">
        <div class="empty-state">
          <div class="empty-state-icon">${icon('activity')}</div>
          <h3>Select factors to view your awareness profile</h3>
          <p>Choose any options on the left (or load the fictional example profile) to see a transparent breakdown of contributing factors and visit questions.</p>
          <button type="button" class="btn-secondary btn-sm" data-risk-demo="true">Load example profile</button>
        </div>
      </div>
    `
    : `
      <div class="card card-elevated">
        <div class="risk-tier-header">
          <span class="badge ${result.badgeClass}">${escapeHtml(result.tierLabel)}</span>
          <span class="badge badge-neutral tabular">${result.answeredCount}/${result.totalFactors} answered</span>
        </div>
        <h3 class="card-title">${escapeHtml(domain.title)}</h3>
        <div class="risk-score-display">
          <span class="risk-score-value">${result.indexScore}</span>
          <span class="risk-score-unit">/ 100 educational factor index <br />(<strong>Not</strong> a probability or diagnosis)</span>
        </div>
        <div class="gauge-wrap">
          ${renderGaugeSvg(result)}
        </div>
        <div class="uncertainty-note">
          <strong>Why there is a range:</strong>
          Self-reported checks omit physical exams, lab verification, and full clinical history.
          ${result.unknownCount > 0 ? `You marked <strong>${result.unknownCount}</strong> factor(s) as unsure, which widens the uncertainty band.` : ''}
          ${result.answeredCount < result.totalFactors ? `Completing the remaining <strong>${result.totalFactors - result.answeredCount}</strong> item(s) narrows this overview.` : 'Bring this profile to a licensed professional for personalized interpretation.'}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">Transparent Factor Breakdown</h3>
            <p class="card-desc">See which self-reported items contribute most to this awareness profile.</p>
          </div>
        </div>
        <div class="breakdown-bars">
          ${result.breakdown
            .map((item) => {
              const width = item.opt ? Math.max(6, Math.round(item.ratio * 100)) : 0;
              const fillClass = item.level === 'elevated'
                ? 'fill-elevated'
                : item.level === 'moderate'
                  ? 'fill-moderate'
                  : item.level === 'unknown'
                    ? 'fill-unknown'
                    : 'fill-low';
              return `
                <div class="breakdown-row">
                  <div class="breakdown-meta">
                    <span class="breakdown-name">${escapeHtml(item.factor.label)}</span>
                    <span class="breakdown-choice">${item.opt ? escapeHtml(item.opt.label) : 'Not selected'}</span>
                  </div>
                  <div class="breakdown-track">
                    <div class="breakdown-fill ${fillClass}" style="width: ${width}%"></div>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">Suggested Questions for Your Clinician</h3>
            <p class="card-desc">One click adds any question directly to your Doctor Visit Prep Brief.</p>
          </div>
        </div>
        ${result.prompts.length > 0
          ? `<div class="discussion-prompts">
              ${result.prompts
                .map(
                  (p, idx) => `
                  <div class="prompt-card">
                    <div>
                      <span class="badge badge-teal" style="margin-bottom:0.35rem;">${escapeHtml(p.reason)}</span>
                      <p>${escapeHtml(p.text)}</p>
                    </div>
                    <button type="button" class="btn-secondary btn-sm" data-add-prompt-idx="${idx}">
                      ${icon('plus')}
                      <span>Add</span>
                    </button>
                  </div>
                `
                )
                .join('')}
            </div>`
          : `<p class="card-desc">Your selected factors are currently in the lower awareness zone. You can still ask your clinician about routine age-appropriate screenings.</p>`
        }
        <div style="margin-top:0.85rem; display:flex; justify-content:flex-end;">
          <button type="button" class="btn-primary btn-sm" data-go-prep="true">
            <span>Open Visit Prep Brief</span>
            ${icon('arrow-right')}
          </button>
        </div>
      </div>
    `;

  container.innerHTML = `
    <div class="section-stack">
      <div class="callout callout-teal">
        ${icon('info', 'callout-icon')}
        <div>
          <strong>Educational Risk Awareness — Not a Medical Prediction</strong>
          ${escapeHtml(domain.disclaimer)}
        </div>
      </div>

      <div class="card">
        <div class="tabs-bar" role="tablist" aria-label="Risk awareness categories">
          ${tabsHtml}
        </div>

        <div class="card-header" style="margin-bottom:1.1rem;">
          <div>
            <h2 class="card-title" style="font-size:1.15rem;">${escapeHtml(domain.title)}</h2>
            <p class="card-desc">${escapeHtml(domain.summary)}</p>
          </div>
          <div style="display:flex; gap:0.45rem; flex-wrap:wrap;">
            <button type="button" class="btn-secondary btn-sm" data-risk-demo="true">
              ${icon('sparkles')}
              <span>Example</span>
            </button>
            <button type="button" class="btn-ghost btn-sm" data-risk-reset="true">
              ${icon('rotate-ccw')}
              <span>Reset</span>
            </button>
          </div>
        </div>

        <div class="risk-layout">
          <div class="factor-list">
            ${factorsHtml}
          </div>
          <div class="risk-result-sticky">
            ${resultPanelHtml}
          </div>
        </div>
      </div>
    </div>
  `;

  // Wire events
  container.querySelectorAll('[data-risk-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeRiskDomain = btn.getAttribute('data-risk-tab');
      notify('risk');
    });
  });

  container.querySelectorAll('[data-factor-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const fId = btn.getAttribute('data-factor-id');
      const val = btn.getAttribute('data-option-val');
      if (!state.riskSelections[domainId]) state.riskSelections[domainId] = {};
      if (state.riskSelections[domainId][fId] === val) {
        delete state.riskSelections[domainId][fId];
      } else {
        state.riskSelections[domainId][fId] = val;
      }
      notify('risk');
    });
  });

  container.querySelectorAll('[data-risk-reset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.riskSelections[domainId] = {};
      notify('risk');
      callbacks.toast('Cleared factor selections for this category.', 'default');
    });
  });

  container.querySelectorAll('[data-risk-demo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      callbacks.loadDemo();
    });
  });

  container.querySelectorAll('[data-add-prompt-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-add-prompt-idx'));
      const prompt = result.prompts[idx];
      if (!prompt) return;
      const added = addQuestionToPrep(prompt.text, `Risk Awareness (${domain.shortTitle})`);
      callbacks.toast(
        added ? 'Added question to Doctor Visit Prep.' : 'That question is already in your Visit Prep list.',
        added ? 'success' : 'default'
      );
    });
  });

  container.querySelectorAll('[data-go-prep]').forEach((btn) => {
    btn.addEventListener('click', () => callbacks.navigate('prep'));
  });
}
