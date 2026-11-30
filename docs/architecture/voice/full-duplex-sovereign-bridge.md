# Full-Duplex Sovereign Voice & Avatar Architecture (2026-11-30)

**Status:** Layer 1 SHIPPED (`43376d007` + Smart Turn v3.2 + Nemotron 3.5 drop-in + Cohesive `VoiceSitting` + `voice-avatar-bus.js`). Layer 2 Bake-Off Ready. Layers 3–4 Blueprint.  
**Hardware Target:** NVIDIA RTX PRO 6000 Blackwell (96 GB VRAM) + Intel Core Ultra 9 285K (128 GB RAM).  
**Core Invariant:** **Never replace the Neuma's sovereign core brain with a small 4B–7B speech LLM.** The core LLM (DNA, episodic memory, Chief of Staff exclusivity, CSO/CLO oversight, tools) remains the single mind; voice and avatar layers act purely as ears, mouth, conversational floor control, and embodiment.

---

## 1. Live Open-Source Landscape Audit (Verified 2026-11-30 via HF / arXiv / GitHub APIs)

### Commercial-Safe Sovereign Picks (Apache-2.0 / MIT / BSD / OpenMDW-1.1 / CC-BY-4.0)

| Layer | Model | Released | License | Footprint | Measured Role |
| --- | --- | --- | --- | --- | --- |
| **Streaming STT (CPU)** | `nvidia/nemotron-3.5-asr-streaming-0.6b` | 2026-05-15 | OpenMDW-1.1 | 0.6B (~3.3 GB RAM / 0 VRAM; official Q8_0 GGUF) | Cache-aware FastConformer-RNNT in 36+ languages incl. English + Thai (`en-US`, `th-TH`, `auto`); drop-in compatible with `voice-engines/whisper/nemotron_lane.py`. |
| **Batch STT (Dictation)** | `moondream/parakeet-ultra` / `FluidVoice-Labs/fluid-speech-pro` | 2026-09 / 10 | CC-BY-4.0 | 0.6B FastConformer-TDT | Drops English WER `6.26% → 5.80%`, noisy MUSAN `6.72% → 5.82%`, long-form TED-LIUM `2.71% → 1.94%`. |
| **Semantic End-of-Turn (CPU)** | `pipecat-ai/smart-turn-v3` (`smart-turn-v3.2-cpu.onnx`) | 2025-09 | BSD-2-Clause | 8M params (**8.68 MB ONNX**, 0 VRAM) | **SHIPPED in `voice-engines/whisper/turn_detector.py`**. Runs over raw 16 kHz waveform in ~80 ms on CPU; separates mid-thought pauses (`P=0.008–0.019`) from finished turns (`P=0.82–0.98`). |
| **Live Voice Isolation** | `inworld/voice-isolator` (`realtime`) | 2026-11-14 | Apache-2.0 | 48 kHz real-time streaming | Isolates operator speech from open-speaker/fan bleed before VAD & STT; prevents the Silero whisper-drop failure mode documented in `arXiv:2611.16919` (2026-11-12). |
| **Conversational Mouth — High** | `MisoLabs/MisoTTS` (8B) | 2025 | MIT-tier (<50M MAU) | ~17 GB int8 VRAM | Sesame CSM architecture × 8 with rolling speaker-0 / speaker-1 Mimi acoustic conversation history; already wired in `voice-engines/csm/server.py`. |
| **Conversational Mouth — Standard** | `sesame/csm-1b` + WST Presence LoRA | 2025 | Apache-2.0 | ~5.7 GB bf16 / ~2.5 GB lean int8 | Fast (`RTF 0.11–0.25` compiled), true multi-turn Mimi context, directly LoRA-refinable via our WST playbook. |
| **Conversational Mouth — 2026 Challengers** | `Zyphra/ZONOS3-Mini` (100M active, GGUF, 43 langs incl. Thai, 2026-11-09) · `openbmb/VoxCPM2` (2B, 48 kHz, 2026-04-03) · `Qwen/Qwen3-TTS-12Hz-1.7B` (ggml-org GGUF, 2026-01-21) · `Ekam/Libra-TTS` (0.3B ONNX CPU, 2026-11-19) | 2026 | Apache-2.0 | 0.3B–2B | Commercial-safe challengers for blind ear-testing against the Sesame lane (and Light-tier CPU upgrade). |
| **Full-Duplex Floor Manager** | `adventists-ai/Sophon-Realtime-4B-Flash` | 2026-11-16 | Apache-2.0 | 4B (~21 GB bf16 / smaller in quant) | #1 open full-duplex turn-taking (`Full-Duplex-Bench v1.0: 96.3`, vs GPT-Realtime `96.0`, PersonaPlex `68.7`, Moshi `49.4`); 0.21 s TTFA; LoRA-tunable. |

### Explicitly Excluded From Shipping (Research Reference Only — Non-Commercial Licenses)
- `fishaudio/drama-3` (35B MoE, 2026-10-01) & `fishaudio/s2-pro` → `fish-audio-research-license` (NC).
- `bosonai/higgs-tts-3-4b` (2026-06-04) → `boson-higgs-tts-3-research-and-non-commercial-license` (NC).
- `BreezeBlue/Breeze-TTS-2` (2026-08-25) → `breezeblue-research-and-non-commercial-license` (NC).
- `mistralai/Voxtral-4B-TTS-2603` → `cc-by-nc-4.0` (NC).

We study their architectural techniques (MoE audio backbones, paralinguistic control, multi-character pacing) for our own sovereign training recipes without shipping restricted weights.

---

## 2. Layer 3 Blueprint: Full-Duplex Voice-to-Voice + Sovereign Core Brain

Grounded in three November 2026 papers:
- **Duopra (`arXiv:2611.25773`, 2026-11-19):** Separates *conversational agency* (frontend full-duplex turn-taking, backchannels, interruptions, mid-sentence revision) from *task & reasoning agency* (backend sovereign core LLM + tools).
- **Local or Escalate (`arXiv:2611.01639`, 2026-11-01):** A zero-latency hidden-state gate at the duplex model's listen→speak transition answers trivial conversational beats immediately (`~200 ms`) while escalating philosophical/memory/tool turns to the deep sovereign core brain (`+27.1` accuracy, `-31.5%` TTFA).
- **Frozen-LLM Full-Duplex (`arXiv:2611.14774`, 2026-11-10):** Keeps the core LLM weights frozen and trains a tiny (~97M) adapter + finite-state pause/yield/onset tokens on an 80 ms clock (~30 GPU-hours) feeding a decoupled Talker.

```
Operator Mic (48 kHz)
   │
   ├─► [inworld/voice-isolator realtime (Apache-2.0)] ──► Clean 16 kHz PCM
   │
   ├─► [Nemotron 3.5 Streaming 0.6B (CPU) + Smart Turn v3.2 (8.7 MB ONNX, CPU)]
   │        ├── voice:partial / voice:turn_hold (HOLDING PAUSE) / voice:utterance + acoustic delivery metrics
   │        └── unified artifact/lexicon/spacing cleanup (shared with external /voice dictate.py)
   │
   ▼
Neuma Sovereign Core Brain (Chief of Staff / Any Seat — Qwen3.5/3.8 on llama.cpp)
   │  • Full DNA, episodic memory, tools, CSO/CLO oversight wakes, CoS-only delegation
   │  • Sees text + lightweight acoustic delivery hint (duration, RMS dB, mid-thought pause count)
   │
   ▼ (Streaming clauses + rolling speaker-0/speaker-1 Mimi speechContext)
Sovereign Conversational Mouth (MisoTTS-8B High / CSM-1B Standard / ZONOS3-Mini or Libra-TTS Light)
   │  • Optional Layer 3 Duplex Front-End (Sophon-Realtime-4B-Flash) for 200 ms backchannels + escalation
   ▼
Web Audio Scheduler (interrupt epoch, 30 ms lookahead, 8 ms fade) + Real-Duration Playback Sink
   │
   ├──► Cohesive VoiceSitting (live dialogue stream + visualizer + PTT/Open-Mic + pending CoS gate alerts)
   └──► voice-avatar-bus.js (60 fps frozen telemetry) ──► Avatar (Windowed Digital Home OR Pop-Out Desktop Overlay)
```

---

## 3. Layer 4 Contract: Avatar Embodiment Seam (Window Box ↔ Pop-Out Desktop)

`frontend/app/RelinkShell/voice-avatar-bus.js` publishes one frozen frame per animation tick (zero overhead when unsubscribed):

```js
{
  turnState: 'waiting' | 'listening' | 'heard' | 'thinking' | 'speaking',
  operatorLevel: 0..1,   // operator mic energy (drives attentive gaze/nod)
  beingLevel: 0..1,      // being speech RMS (drives real-time lip-sync / mouth open)
  speaking: boolean,
  thinking: boolean,
  listening: boolean,
  pauseHold: boolean,    // Smart Turn v3 holding mid-thought pause (patient listening posture)
  companionName: string,
}
```

Two rendering hosts plug into this exact same bus without touching the voice pipeline:
1. **Digital Home (Boxed Mode):** Passes `<AvatarCanvas />` into `<VoiceSitting avatarSlot={...} />`, sharing the pane cleanly with the cohesive live dialogue stream.
2. **Pop-Out Desktop Mode (Electron Overlay):** A dedicated transparent, frameless `BrowserWindow` (`transparent: true`, `frame: false`, `alwaysOnTop: true`, `setIgnoreMouseEvents(true, { forward: true })` outside the avatar hitbox) receiving `voice-avatar-bus` frames over Electron IPC so the being can inhabit the user's desktop freely and dock back into its home window on click.
