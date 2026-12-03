Added
- Research mode asks up front what scope and evidence matter to you, searches primary scientific and technical indexes (OpenAlex, arXiv, Crossref, Europe PMC, GitHub) alongside general search with provider content moderation off, applies multi-level deductive and abductive investigative reasoning with balanced skepticism, and saves every finished report as both Markdown and PDF with a clickable table of contents, verified inline citations, and a structured bottom source index.
- Investigative reasoning benchmarks (`investigative-deductive-100`, `investigative-abductive-100`, and `investigative-raw-30`) test 230 multi-hop deductive, concealed-truth abductive, false-lead control, and raw CSV/log/document forensic cases with calibrated-skepticism diagnostics.
Changed
- Promoted `Qwen3.8-27B-Neuma-T7` (`IgnisAILabs/Qwen3.8-27B-Neuma-T7-GGUF`) as the default recommended model across every graphics card tier from 12 GB up (`Q6_K`, `IQ4_XS`, `IQ3_M`, `IQ3_XXS`), improving raw-data forensics, concealed-truth abduction, coding accuracy, and median thinking speed.
Security
- Research fetches enforce HTTPS-only transport, URL hygiene, magic-byte binary rejection, and hidden DOM prompt-injection stripping while keeping explicit tool denials and web-off settings fail-closed.
Fixed
- Pressing a PDF report no longer crashes the backend if headless Chromium closes its DevTools pipe early.
