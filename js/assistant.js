// Health Info Assistant with deterministic safety guardrails (emergency triage & non-diagnostic boundaries).

import { ASSISTANT_TOPICS, DIAGNOSIS_PATTERNS, QUICK_PROMPTS } from './data.js';
import { icon } from './icons.js';
import { addQuestionToPrep, createId, detectRedFlags, escapeHtml, getState, notify } from './store.js';

function buildAssistantReply(userText) {
  const lower = userText.toLowerCase();

  // 1. Emergency Red-Flag Check (highest priority)
  const flags = detectRedFlags(lower);
  if (flags.length > 0) {
    return {
      kind: 'urgent',
      title: 'Please Seek Immediate Professional or Emergency Care',
      paragraphs: [
        'Your message mentions symptoms or words that can indicate an urgent or life-threatening situation. I cannot evaluate emergencies or provide reassurance about potentially serious symptoms.',
        'If this is happening right now, please contact emergency services or have someone take you to the nearest emergency department immediately.',
      ],
      bulletsHeading: 'Immediate support contacts',
      bullets: [
        'US / Canada emergency: 911',
        'International / EU / India emergency: 112 (UK: 999, urgent advice: 111)',
        'Mental health crisis (US / Canada): Call or text 988 (24/7)',
      ],
      followUpQuestion: '',
    };
  }

  // 2. Diagnosis / Prescription / Imaging Boundary Check
  const isDiagnosisOrRx = DIAGNOSIS_PATTERNS.some((p) => lower.includes(p));
  if (isDiagnosisOrRx) {
    // Also attach matching topic education if relevant
    const related = ASSISTANT_TOPICS.find((t) => t.keywords.some((kw) => lower.includes(kw)));
    return {
      kind: 'boundary',
      title: 'I Cannot Diagnose or Recommend Treatments',
      paragraphs: [
        'Only a licensed healthcare professional who can examine you and review your full medical history, medications, and test results can diagnose a condition, interpret imaging, or adjust medications.',
        related
          ? `For general background only — ${related.paragraphs[0]}`
          : 'What I can do is help you organize what you are experiencing and draft clear, focused questions to bring to your clinician.',
      ],
      bulletsHeading: 'Helpful next steps with a professional',
      bullets: [
        'Write down when the concern started, how often it occurs, and anything that makes it better or worse.',
        'List all current prescriptions, over-the-counter products, and supplements before asking about changes.',
        'If symptoms feel severe, sudden, or rapidly worsening, contact urgent care or emergency services rather than waiting.',
      ],
      followUpQuestion: `I would like your clinical evaluation regarding: "${userText.slice(0, 120)}${userText.length > 120 ? '…' : ''}" — what factors should we review or rule out?`,
    };
  }

  // 3. Curated Health Literacy Knowledge Base Match
  const matched = ASSISTANT_TOPICS.find((t) => t.keywords.some((kw) => lower.includes(kw)));
  if (matched) {
    return {
      kind: 'normal',
      title: matched.title,
      paragraphs: matched.paragraphs,
      bulletsHeading: matched.bulletsHeading,
      bullets: matched.bullets,
      followUpQuestion: matched.followUpQuestion,
    };
  }

  // 4. Safe Educational Fallback
  return {
    kind: 'normal',
    title: 'How to Explore This Topic Safely With Your Clinician',
    paragraphs: [
      'This built-in demonstration assistant covers core preventive topics (A1C, blood pressure, cholesterol panels, TSH/Vitamin D/iron, BMI limits, headaches, and annual checkup prep) offline without sending your questions to external servers.',
      'For individualized questions — especially about new symptoms, test results, or personal risk — your best next step is a conversation with a licensed healthcare professional who knows your history.',
    ],
    bulletsHeading: 'Ways to frame your question at a visit',
    bullets: [
      'Share the specific concern plus how long it has been on your mind.',
      'Ask what findings, exams, or routine labs would give clearer answers.',
      'Confirm what warning signs would mean you should follow up sooner.',
    ],
    followUpQuestion: `Could we discuss "${userText.slice(0, 120)}${userText.length > 120 ? '…' : ''}" and how it fits into my overall health plan?`,
  };
}

export function renderAssistantView(container, callbacks) {
  const state = getState();

  const messagesHtml = state.chatHistory
    .map((msg) => {
      if (msg.role === 'user') {
        return `
          <div class="msg msg-user">
            <div class="msg-bubble">${escapeHtml(msg.text)}</div>
          </div>
        `;
      }

      const cls = msg.kind === 'urgent' ? 'is-urgent' : msg.kind === 'boundary' ? 'is-boundary' : '';
      return `
        <div class="msg msg-assistant ${cls}">
          <div class="msg-bubble">
            ${msg.title ? `<p><strong>${escapeHtml(msg.title)}</strong></p>` : ''}
            ${(msg.paragraphs || []).map((p) => `<p>${escapeHtml(p)}</p>`).join('')}
            ${msg.bulletsHeading ? `<p class="msg-subheading">${escapeHtml(msg.bulletsHeading)}</p>` : ''}
            ${msg.bullets && msg.bullets.length > 0
              ? `<ul>${msg.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>`
              : ''}
          </div>
          <div class="msg-meta-row">
            <span class="badge ${msg.kind === 'urgent' ? 'badge-urgent' : 'badge-neutral'}">
              ${msg.kind === 'urgent' ? 'Urgent care safety notice' : 'Educational only — not a diagnosis'}
            </span>
          </div>
          <div class="msg-actions">
            ${msg.followUpQuestion
              ? `<button type="button" class="btn-secondary btn-sm" data-save-q="${escapeHtml(msg.followUpQuestion)}">
                   ${icon('plus')}
                   <span>Add suggested question to Visit Prep</span>
                 </button>`
              : ''}
            ${msg.kind === 'urgent'
              ? `<button type="button" class="btn-danger-outline btn-sm" data-open-em="true">
                   ${icon('phone')}
                   <span>Emergency Numbers</span>
                 </button>`
              : ''}
          </div>
        </div>
      `;
    })
    .join('');

  const quickChipsHtml = QUICK_PROMPTS.map(
    (p) => `<button type="button" class="chip-btn" style="white-space:nowrap;" data-quick-prompt="${escapeHtml(p)}">${escapeHtml(p)}</button>`
  ).join('');

  const topicsSidebarHtml = ASSISTANT_TOPICS.map(
    (t) => `<button type="button" class="topic-btn" data-quick-prompt="${escapeHtml(t.prompt)}">${escapeHtml(t.label)}</button>`
  ).join('');

  container.innerHTML = `
    <div class="assistant-layout">
      <div class="card card-elevated chat-card">
        <div class="chat-header">
          <div class="chat-header-id">
            <div class="assistant-avatar">${icon('stethoscope')}</div>
            <div>
              <h2 class="card-title" style="font-size:0.98rem;">Health Info Assistant</h2>
              <p class="card-desc" style="font-size:0.78rem;">Offline educational guide &middot; Cannot diagnose or prescribe</p>
            </div>
          </div>
          <button type="button" class="btn-ghost btn-sm" id="chat-clear-btn">
            ${icon('rotate-ccw')}
            <span>New chat</span>
          </button>
        </div>

        <div class="chat-messages" id="chat-messages" role="log" aria-live="polite" aria-label="Conversation">
          ${messagesHtml}
        </div>

        <div class="chat-prompt-strip" aria-label="Suggested prompts">
          ${quickChipsHtml}
        </div>

        <form class="chat-input-bar" id="chat-form">
          <label for="chat-input" class="skip-link">Ask an educational health question</label>
          <textarea id="chat-input" rows="1" placeholder="Ask about a lab term (e.g., A1C), preventive checkup, or how to prepare a question..."></textarea>
          <button type="submit" class="btn-primary" aria-label="Send message">
            ${icon('send')}
            <span>Send</span>
          </button>
        </form>
      </div>

      <div class="section-stack">
        <div class="card">
          <h3 class="card-title" style="font-size:0.94rem; margin-bottom:0.25rem;">Popular Health Literacy Topics</h3>
          <p class="card-desc" style="margin-bottom:0.75rem;">Plain-language summaries designed for appointment prep.</p>
          <div class="topic-list">
            ${topicsSidebarHtml}
          </div>
        </div>

        <div class="callout callout-teal">
          ${icon('shield', 'callout-icon')}
          <div>
            <strong>Safety Guardrails Active</strong>
            This assistant declines diagnosis and medication-change requests, highlights urgent red-flag wording, and runs locally in your browser.
          </div>
        </div>
      </div>
    </div>
  `;

  const messagesEl = container.querySelector('#chat-messages');
  messagesEl.scrollTop = messagesEl.scrollHeight;

  const submitPrompt = (rawText) => {
    const text = String(rawText || '').trim();
    if (!text) return;

    state.chatHistory.push({
      id: createId('msg'),
      role: 'user',
      text,
      timestamp: new Date().toISOString(),
    });

    const reply = buildAssistantReply(text);
    state.chatHistory.push({
      id: createId('msg'),
      role: 'assistant',
      ...reply,
      timestamp: new Date().toISOString(),
    });

    notify('assistant');
  };

  const form = container.querySelector('#chat-form');
  const input = container.querySelector('#chat-input');

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submitPrompt(input.value);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitPrompt(input.value);
    }
  });

  container.querySelectorAll('[data-quick-prompt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      submitPrompt(btn.getAttribute('data-quick-prompt'));
    });
  });

  container.querySelectorAll('[data-save-q]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const q = btn.getAttribute('data-save-q');
      const added = addQuestionToPrep(q, 'Health Info Assistant');
      callbacks.toast(
        added ? 'Question added to Doctor Visit Prep.' : 'That question is already in your Visit Prep list.',
        added ? 'success' : 'default'
      );
    });
  });

  container.querySelectorAll('[data-open-em]').forEach((btn) => {
    btn.addEventListener('click', () => callbacks.openEmergency());
  });

  container.querySelector('#chat-clear-btn').addEventListener('click', () => {
    state.chatHistory = [
      {
        id: createId('msg'),
        role: 'assistant',
        kind: 'normal',
        title: 'Fresh conversation started',
        paragraphs: [
          'Ask me to explain a medical term, lab test, or preventive care topic in plain English — or tell me what you want to bring up at your next appointment.',
        ],
        bulletsHeading: '',
        bullets: [],
        followUpQuestion: '',
        timestamp: new Date().toISOString(),
      },
    ];
    notify('assistant');
  });
}
