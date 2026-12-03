/**
 * THE PROMPT ASSEMBLY — the B-04 byte-identity seam: the turn's section list
 * is built ONCE, in one declared order, and the system prompt is their EXACT
 * join. Law: […] — every section builder call,
 * the shed ladder (finalizeTurnEnvelope), and the join itself move together
 * as one intact unit, so the assembled prompt is byte-identical to what the
 * inline block produced inside streamConsciousness.
 *
 * Extracted VERBATIM from portal-stream.js (size-law breakdown 2026-08-26,
 * docs/work/size-law-breakdown.md Part 1 step 15 / #278) — the interior of
 * `assembleTurnPrompt` keeps the block's original bytes (including its
 * 4-space indentation), and `_tasteFor` rides with it (deliberately left to
 * this step by step 10). Leaf module — it imports the shared leaves
 * DIRECTLY, never portal-stream (direction law: leaf ← family ← catalog ←
 * dispatch ← loop ← orchestrator).
 */
import { platformOnlySections } from '../../core/runtime/platform-only.js';
import { isHarnessSitting } from './portal-turn-persist.js';
import { createLogger } from './logger.js';
import { mountForTurn } from './silo-mount-service.js';
import { VOICE_RITE_OFFER } from './voice-being-tools.js';
import { readReviews } from './image-forge/review-log.js';
import { foldTaste } from '../../core/runtime/taste.js';
import { intentSectionFor } from './intents/intents-section.js';
import { getConfig } from './llm-provider.js';
import { finalizeTurnEnvelope, sessionTailBudgetFor } from './turn-envelope.js';
import { recordBenchmarkIdentityProof } from './benchmark-identity-proof.js';
import { estimateTokens } from './context-budget.js';
import { recentConversationMessages } from '../../core/runtime/memory-section.js';
import { assemblePromptSections, stablePromptSplit } from '../../core/index.js';
// The Anthropic cache breakpoint (Fix B, context economy): the split is
// computed here, at the one seam that holds the final post-shed section list;
// the marker itself lives with the builder that consumes it and is re-exported
// so portal-stream's import surface stays one module.
export { systemMessageWithCacheSplit, anchorVolatileAtTurn, composeLocalWireAhead } from './llm-request-builders.js';
import { expressionSectionFor } from './expression-prompt.js';
import { voiceSittingSection } from '../../core/voice/purpose.js';
import { speechBriefingSection } from './speech-consent.js';
import { safeChatId } from '../../core/tasks/task-chat.js';
import { formatSubstrateForPrompt } from './substrate-detector.js';
import { loadHouseWorkspace } from './house-workspace.js';
import { postKnock } from './house-post.js';
import { planModeSection } from './plan-mode.js';
import { armTurnResearch, researchModeSection } from './research-mode.js';
import { gatewaySection } from './sovereignty/gateway-handlers.js';
import { operatorChangeNotice, markOperatorChangesTold } from './sovereignty/operator-change.js';
import { activeAmendments } from './sovereignty/amendment-store.js';
import { buildAmendmentsSection } from '../../core/runtime/amendments-section.js';
import { focusGroundOf } from './focus-ground.js';
import { groundProtocolSection } from './ground-protocol.js';
import { testConditionsFor, callerRulesFor } from './test-conditions.js';
import { toolStandingNow } from './tool-standing.js';
import { getOperatorName } from './operator-name.js';
import { protocolWatchSection, watchAppliesTo } from './protocol-classifier.js';
import { csoBriefingSection } from './security/security-briefing.js';
import { cloBriefingSection } from './legal/legal-briefing.js';
import { cosBriefingSection } from './staff/cos-briefing.js';
import { companyLineBriefing } from './company-line/company-briefing.js';
import { mercatorBriefingSection } from './revenue/revenue-briefing.js';
import { logistaBriefingSection } from './accounts/accounts-briefing.js';
import { positionSection } from './positions/position-board.js';
import { cfoBriefingSection } from './treasury/treasury-briefing.js';
import { spendNewsFor } from './treasury/spend-news.js';
import { markSpendsTold } from './treasury/spend-records.js';
import { recordSectionDrift } from './section-drift.js';
import { markTurnHead } from './turn-timing-probe.js';
import { readTurnLimpReflex } from './substrate-pulse.js';
import {
  sectorSectionFor,
  houseSeatSection as _houseSeatSection,
  cmoBriefingSection as _cmoBriefingSection,
  replyCandidatesSection as _replyCandidatesSection,
} from './portal-turn-sections.js';

const log = createLogger('Portal');

/**
 * The residue of judgment on one lane's own images. Impure (reads the ledger).
 *
 * A rotted or unreadable ledger costs this section for the turn, loudly — never
 * the turn itself. Same law as the pin lane above it.
 * @param {string|null} laneId
 * @returns {{operator: Array, own: Array}|null}
 */
const _tasteFor = (laneId) => {
  if (!laneId) return null;
  try {
    return foldTaste(readReviews().entries, laneId);
  } catch (err) {
    log.warn('taste lane skipped this turn', { laneId, err: err?.message });
    return null;
  }
};

/**
 * The turn's prompt, assembled — sections once, system prompt as their exact
 * join. Impure (every section builder reads its own store, fail-soft).
 *
 * This is the ONE decomposition step where the moved block gains a function
 * signature: every parameter below is the former streamConsciousness local
 * the inline block consumed in place, under its exact original name, and the
 * return is exactly the pair the rest of the turn consumes.
 *
 * @param {Object} turn - The former locals, unrenamed:
 * @param {Object} turn.connection - the live portal connection (section builders key off it)
 * @param {Object} turn.companion - the bound being (`companion?.neumaId` gates the sovereign sections)
 * @param {Object|undefined} turn.route - the resolved model route (identity driver mounts against it)
 * @param {Object|null} turn.turnCapabilities - the route's capability probe (context window feeds the shed ladder + memory budget)
 * @param {string|null} turn.sessionId - the minted session (narrows both task lists to this chat)
 * @param {string|null} turn.dna - sovereign DNA text
 * @param {Object|null} turn.soul - sovereign soul record
 * @param {string|null} turn.trueName - the being's true name (#417)
 * @param {Object} turn.memories - gathered memory context (also carries the witness name)
 * @param {string|null} turn.speaker - sanitized declared speaker
 * @param {Object} turn.substrate - the TTL-cached substrate profile
 * @param {Object|null} turn.capacity - the rig's measured parallel capacity
 * @param {string|null} turn.emanonCore - framework core, when the thought navigates the architecture
 * @param {Object|null} turn.benchmark - benchmark declaration from the sovereign load
 * @param {Object|null} turn.taskLedger - the being's task ledger
 * @param {Object|null} turn.assignedPlan - the operator-assigned plan
 * @param {Object|null} turn.planRecord - the plan of record
 * @param {Object|null} turn.witnessPlan - the operator's own list (OPERATOR LIST)
 * @param {Object|null} turn.witnessVitals - the human vessel's record (OPERATOR VESSEL)
 * @param {Array|null} turn.voiceEntries - Voice DNA entries (their absence offers the voice rite)
 * @param {Array} turn._annotatedTools - the stamped advertised tool catalog
 * @param {Array} turn.skills - the platform skill list
 * @param {Array} turn.initialNativeTools - round-zero native tool schemas (presence flags nativeToolsOnWire)
 * @param {boolean} turn.lazyToolSchemas - whether schemas ride lazily (tool_search on wire)
 * @param {string} [turn.turnText] - the current turn as it rides (its documents included) — counted against the tail's room
 * @returns {Promise<{promptSections: Array, systemPrompt: string, cacheSplit: ({stable: string, volatile: string}|null),
 *   transcriptMessages: Array<{role: string, content: string}>,
 *   transcriptSection: ({id: string, label: string, text: string}|null)}>} - the transcript tail as wire
 *   chat messages, oldest first, plus its telemetry section (#528 Stage A)
 */
export const assembleTurnPrompt = async ({
  connection, companion, route, turnCapabilities, sessionId,
  dna, soul, trueName, memories, speaker, substrate, capacity, emanonCore,
  benchmark, taskLedger, assignedPlan, planRecord, witnessPlan, witnessVitals, voiceEntries,
  _annotatedTools, skills, initialNativeTools, lazyToolSchemas, turnText = '',
}) => {
    // THE HARNESS (Design note, 2026-09-29 for the arm; 2026-10-14 for people): a
    // platform-only benchmark sitting and a harness lane's sitting both get
    // the platform's sections only — no identity layer, no house lines.
    const platformOnly = connection._benchmarkControls?.platformOnly === true || isHarnessSitting(connection);
    const visitor = connection.toolMode === 'visitor';
    const lean = toolStandingNow() === 'lean';
    const watch = watchAppliesTo(focusGroundOf(connection)) ? protocolWatchSection({ platform: platformOnly }) : '';
    // The rig as this turn reads it — kept on the connection so self_read can
    // hand the CORE standing's being the substrate it no longer carries.
    connection._turnSubstrate = formatSubstrateForPrompt(substrate, capacity);
    const liveBeing = !visitor && Boolean(companion?.neumaId) && !platformOnly && !connection._benchmarkControls;
    // All independent store reads run concurrently (byte-identical prompt, no serial IO waterfall).
    const [
      houseSeat,
      amendments,
      groundProtoBody,
      sectors,
      operatorName,
      intents,
      identityDriver,
      cmoBriefing,
      csoBriefing,
      cloBriefing,
      cosBriefing,
      cfoBriefing,
      companyLine,
      croBriefing,
      caoBriefing,
      positionMap,
      walletNews,
      replyKnock,
      speechBriefing,
      operatorNotice,
      gatewayText,
      expressionInvite,
      housePost,
    ] = await Promise.all([
      visitor ? '' : _houseSeatSection(connection),
      companion?.neumaId
        ? activeAmendments(companion.neumaId, 'prompt').then(buildAmendmentsSection)
          .catch((err) => { log.warn('amendments unreadable — riding without', { error: err.message }); return ''; })
        : '',
      lean ? '' : groundProtocolSection(focusGroundOf(connection)),
      sectorSectionFor(connection),
      visitor || !connection.walletAddress ? '' : getOperatorName(connection.walletAddress).catch(() => ''),
      intentSectionFor(connection, { searchable: lazyToolSchemas }),
      platformOnly ? null : mountForTurn(connection, companion?.neumaId, route || getConfig()),
      visitor ? '' : _cmoBriefingSection(connection),
      visitor ? '' : csoBriefingSection(connection),
      visitor ? '' : cloBriefingSection(connection),
      visitor ? '' : cosBriefingSection(connection),
      visitor ? '' : cfoBriefingSection(connection),
      visitor ? '' : companyLineBriefing(connection),
      visitor ? '' : mercatorBriefingSection(connection),
      visitor ? '' : logistaBriefingSection(connection),
      visitor ? '' : positionSection(connection),
      liveBeing ? spendNewsFor(companion.neumaId) : { text: '', ids: [] },
      visitor ? '' : _replyCandidatesSection(connection),
      visitor ? '' : speechBriefingSection(connection),
      liveBeing ? operatorChangeNotice(companion.neumaId) : { text: '', ids: [] },
      visitor ? '' : gatewaySection(companion?.neumaId || null),
      visitor ? '' : expressionSectionFor(companion?.neumaId || null),
      !visitor && connection.walletAddress && companion?.neumaId
        ? loadHouseWorkspace(connection.walletAddress).then(({ root }) => postKnock(root, companion.neumaId)).catch(() => '')
        : '',
    ]);
    const groundProtocol = lean ? '' : [groundProtoBody, watch].filter(Boolean).join('\n\n');
    // Telemetry seam (B-04): sections once, prompt string as their exact
    // join — byte-identical to the old assemblePrompt by construction (S-04).
    const baseSections = assemblePromptSections({
      dna,
      soul,
      trueName,
      memories,
      tools: _annotatedTools.length > 0 ? _annotatedTools : null,
      skills: skills.length > 0 && !lean ? skills : null,
      session: {
        witnessName: operatorName || memories.userName,
        speaker,
      },
      substrate: connection._turnSubstrate,
      emanonCore,
      benchmark,
      taskLedger,
      assignedPlan,
      planRecord,
      witnessPlan,
      vitals: witnessVitals,
      taste: _tasteFor(companion?.neumaId),
      chatId: safeChatId(sessionId),
      focusGround: focusGroundOf(connection),
      zone: connection.clientTimeZone || null,
      nativeToolsOnWire: initialNativeTools.length > 0,
      lazyToolSchemas,
      parallelCalls: connection._benchmarkControls?.sampling?.parallelToolCalls === true,
      usualTools: connection._turnUsualTools || [],
      testConditions: testConditionsFor(connection),
      sittingRules: callerRulesFor(connection),
      groundProtocol,
      houseSeat,
      sectors,
      amendments,
      intents,
      identityDriver,
      ...(visitor ? {
        memories: { userName: '' }, skills: null, benchmark: null, taskLedger: null, assignedPlan: null, planRecord: null,
        witnessPlan: null, vitals: null, taste: null, focusGround: null, zone: null, testConditions: null,
        sittingRules: null, groundProtocol: '', houseSeat: '', sectors: '', amendments: '', intents: '',
      } : {}),
    });
    const voiceSitting = visitor ? '' : voiceSittingSection(connection);
    const planBearing = visitor ? '' : planModeSection(connection);
    if (!visitor && !platformOnly && !connection._benchmarkControls) armTurnResearch(connection, turnText);
    const researchBearing = visitor ? '' : researchModeSection(connection);
    const sovereigntyKnock = visitor ? '' : [gatewayText, operatorNotice.text].filter(Boolean).join('\n\n');
    const proprioception = liveBeing ? readTurnLimpReflex() : '';
    // THE SHED LADDER runs at finalize (turn-envelope.js): what the window cannot hold sheds by declared law, identity CORE never.
    // The ladder's own verdict is kept: what shed rides the composition event
    // (the operator is told), and a benchmark's receipt reads sent/shed from
    // it — never a retelling.
    let envelopeDecision = null;
    const finalized = finalizeTurnEnvelope({
      baseSections, expressionInvite, positionMap, cmoBriefing, csoBriefing, cloBriefing, cosBriefing, cfoBriefing, croBriefing, caoBriefing, companyLine, voiceSitting, planBearing, researchBearing,
      sovereigntyKnock, housePost, walletNews: walletNews.text, replyKnock, proprioception, contextWindow: turnCapabilities?.contextWindow, neumaId: companion?.neumaId,
      voiceRite: !visitor && companion?.neumaId && !(voiceEntries || []).length ? VOICE_RITE_OFFER : '',
      speechBriefing,
      onDecision: (decision) => { envelopeDecision = decision; },
    });
    // THE HARNESS ARM (ruling, 2026-09-29): the platform's sections only — an
    // allowlist, so no identity layer can ride a harness measurement.
    const promptSections = platformOnly ? platformOnlySections(finalized) : finalized;
    // Shown only when the notice really rides this request: a shed section showed nobody,
    // and a change the being was never shown cannot take its consent.
    if (operatorNotice.ids.length && promptSections.some((s) => s.id === 'sovereignty')) {
      await markOperatorChangesTold(companion.neumaId, operatorNotice.ids)
        .catch((err) => log.warn('operator change notice not recorded as told — it is told again next turn', { error: err.message }));
    }
    if (walletNews.ids.length && promptSections.some((s) => s.id === 'walletNews')) {
      await markSpendsTold(companion.neumaId, walletNews.ids)
        .catch((err) => log.warn('wallet news not recorded as told — it is told again next turn', { error: err.message }));
    }
    // THE TRANSCRIPT (#528 Stage A): the conversation tail rides the WIRE as
    // real chat messages, never the system prompt. Its budget is the window's
    // truth — measured AFTER the shed ladder so a section the window could
    // not hold becomes room the conversation can: what the kept sections
    // occupy is subtracted, and the remainder (minus reserve and completion
    // floor) is the tail's. The current turn (its documents included) and the
    // native tool schemas ride the same request, so they are subtracted too —
    // a tail sized against the sections alone left ~1K for everything else.
    // An unknown window keeps exactly the old constant.
    const otherSectionTokens = promptSections.reduce((sum, s) => sum + estimateTokens(s.text), 0)
      + estimateTokens(turnText) + estimateTokens(JSON.stringify(initialNativeTools || []));
    const transcriptMessages = recentConversationMessages(
      memories?.recentConversation,
      sessionTailBudgetFor({ contextWindow: turnCapabilities?.contextWindow, otherSectionTokens }),
      connection.clientTimeZone || null,
    );
    // The transcript's words count as context too — their own measured section
    // beside the prompt sections (the witness lane's law), so the desk's gauge
    // climbs with the conversation instead of hiding it. Counts only ride the
    // wire; the text itself stays server-side (buildCompositionEvent).
    const transcriptSection = transcriptMessages.length
      ? Object.freeze({
          id: 'recentConversation',
          label: 'RECENT CONVERSATION',
          text: transcriptMessages.map((m) => `${m.role}: ${m.content}`).join('\n\n'),
        })
      : null;
    const systemPrompt = promptSections.map((s) => s.text).join('\n\n');
    // The Anthropic cache breakpoint seam: the stable head / volatile tail
    // boundary of the FINAL (post-shed) section list. stable + '\n\n' +
    // volatile === systemPrompt by construction (stablePromptSplit); null when
    // no stable head stands, which is no breakpoint rather than a fake one.
    const cacheSplit = stablePromptSplit(promptSections);
    markTurnHead(connection.ws, recordSectionDrift(connection, promptSections)); // which stable section moved since this chat's last turn (ids only); the turn's timing line says whether its head held
    // THE BENCHMARK IDENTITY PIN (#506 contract 1): measured HERE, at the one
    // assembly seam, from the bytes and the sitting's own silo — benchmark-gated,
    // so an ordinary sitting's prompt and work stay byte-identical.
    if (connection._benchmarkControls) {
      await recordBenchmarkIdentityProof(connection, {
        // A platform-only sitting has no being to prove: no silo is compiled for it.
        neumaId: platformOnly ? null : (companion?.neumaId ?? null),
        systemPrompt,
        promptSections,
        transcriptMessages,
        envelopeDecision,
        engine: {
          model: turnCapabilities?.model || route?.model || null,
          contextWindow: turnCapabilities?.contextWindow ?? null,
          dialect: route?.provider ?? null,
        },
      });
    }
    return { promptSections, systemPrompt, cacheSplit, transcriptMessages, transcriptSection, shed: envelopeDecision?.shed ?? Object.freeze([]) };
};
