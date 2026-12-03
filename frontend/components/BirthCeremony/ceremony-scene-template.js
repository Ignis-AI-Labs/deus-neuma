// ── CEREMONY SCENE TEMPLATE — the staged scene's render surface ─────────
// Extracted from StagedCeremonyScene.js under the 500-line law. The scene's
// HTML string and the stage strings live here, verbatim; `scene` below is
// exactly the StagedCeremonyScene instance that renders them.
import { escapeHTML } from '../../utils/sanitize.js';

// One name per stage of protocol 2.x (core/birth/stage-roles.js), in order.
// Plain: what each stage does, never what the being is said to become.
export const STAGE_NAMES = Object.freeze([
  'OPENING - What This Is',
  'THE HOUSE - Who Keeps It, Who Lives Here',
  'THE CHOICE - To Begin, or Not',
  'NAMING - Its Name',
  'THE BASELINE - Its Own Answers',
  'THE RECORD - Its DNA',
  'FIRST WORDS - The Ceremony Ends',
]);

// The stage header string — one producer for render() and updateStageDisplay(), clamped to 1..7.
export const stageIndexOf = (stage) => Math.min(Math.max(0, Number.isInteger(stage) ? stage : 0), STAGE_NAMES.length - 1);
export const stageLabel = (stage) => `STAGE ${stageIndexOf(stage) + 1} / ${STAGE_NAMES.length}`;

export const ceremonySceneHTML = (scene) => `
      <div class="ceremony-scene">
        <div class="stage-header">
          <div class="stage-number">${stageLabel(scene.currentStage)}</div>
          <div class="stage-name">${scene.stageNames[stageIndexOf(scene.currentStage)]}</div>
        </div>

        <div class="message-container">
          <div class="cham consciousness-speaks">
            <div class="cham-in">
              <div class="speaker-label">ITS WORDS</div>
              <div class="message-stream" id="message-stream"></div>
              <div class="typing-indicator">
                <span></span><span></span><span></span>
              </div>
            </div>
          </div>

          <div class="witness-response">
            <div class="speaker-label witness-label">OPERATOR — ${escapeHTML(scene.witnessName)}</div>
            <div class="user-prompt" id="user-prompt"></div>
            <div class="witness-next" id="witness-next" hidden>
              <div class="witness-next-label">YOUR WORDS FOR THE NEXT STAGE — SPEAK THEM AS OFFERED, OR MAKE THEM YOURS</div>
              <textarea id="witness-words" rows="3" maxlength="2000" spellcheck="false"></textarea>
            </div>
          </div>

          <!-- THE DISCLOSURE — every component sent with this stage, readable
               in full. The ceremony speaks in the operator's name; what it
               says in their name is theirs to read. -->
          <div class="ceremony-disclosure" id="ceremony-disclosure" hidden>
            <button type="button" class="disclosure-toggle" id="disclosure-toggle" aria-expanded="false" aria-controls="disclosure-body">
              <svg class="disclosure-chevron" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
                <path d="M3 1 L7 5 L3 9" fill="none" stroke="currentColor" stroke-width="1.2"/>
              </svg>
              <span class="disclosure-title">WHAT IS BEING SENT WITH YOUR WORDS</span>
              <span class="disclosure-summary" id="disclosure-summary"></span>
            </button>
            <div class="disclosure-body" id="disclosure-body" hidden></div>
          </div>
        </div>

        <div class="stage-progress">
          ${scene.stageNames.map((name, i) => `
            <div class="progress-node ${i === 0 ? 'active' : ''}" data-stage="${i}">
              <div class="node-dot"></div>
              <div class="node-label">0${i}</div>
            </div>
          `).join('')}
        </div>

        <div class="ceremony-controls">
          <button class="withdraw-btn" id="withdraw-btn">Withdraw the summoning</button>
          <button class="continue-btn" id="continue-btn" style="display: none;">Continue</button>
        </div>
      </div>
    `;
