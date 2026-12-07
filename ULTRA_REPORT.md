# Ultra measurement report

## Benchmark setup

`python bench/attach_bench.py --runs 5` compares the High path with the Ultra path for one small file, a 20-file folder, project Q&A, and plain chat. It uses local fixtures and a mock streaming provider configured with 120 ms first-byte latency, 8 ms per 1,000 prompt tokens, and 3 ms between five streamed chunks. No provider credentials or network calls are used.

The reported p95 is the nearest-rank maximum for five samples. “High” is the baseline path; “Ultra” is the candidate path. TTFT and total are measured from the start of each synthetic turn, including attachment preparation/indexing. These results are local synthetic measurements, not real-provider latency claims.

## Before/after results

| Workload | Mode | TTFT p50 (ms) | TTFT p95 (ms) | Total p50 (ms) | Total p95 (ms) |
|---|---:|---:|---:|---:|---:|
| One file | High | 142.59 | 182.07 | 247.35 | 321.14 |
| One file | Ultra | 412.38 | 1,554.25 | 710.18 | 1,873.69 |
| 20-file folder | High | 1,086.70 | 6,332.01 | 1,174.05 | 6,449.31 |
| 20-file folder | Ultra | 1,713.47 | 2,664.96 | 1,753.84 | 2,742.03 |
| Project Q&A | High | 145.00 | 147.27 | 170.44 | 180.10 |
| Project Q&A | Ultra | 192.24 | 216.05 | 212.06 | 248.47 |
| Plain chat | High | 121.22 | 123.92 | 137.41 | 145.52 |
| Plain chat | Ultra | 120.50 | 120.60 | 137.50 | 142.08 |

## Measured effects and limitations

| Ultra path exercised | Median TTFT change vs High | Median total change vs High | Finding |
|---|---:|---:|---|
| Small-file attachment preparation/retrieval | +189.2% | +187.1% | Did not help this small-file workload; indexing overhead dominates. |
| 20-file folder manifest and retrieval | +57.7% | +49.4% | Did not help this synthetic end-to-end case; the sample includes manifest/index work. |
| Project context and retrieval setup | +32.6% | +24.4% | Did not help this small local project fixture. |
| Plain chat | -0.6% | +0.1% | No Ultra workload-specific change is exercised here; treat the small difference as noise. |

| Ultra feature flag / path | Measurement coverage | Result |
|---|---|---|
| `folder_retrieval` | Included in 20-file folder case | Slower end-to-end in this synthetic run (see table). |
| `project_cache` | Included in project Q&A case | Slower on the small fixture; the parallel lookup setup did not amortize. |
| `attachment_preread` / `attachment_cache` | Not isolated; mock inputs are already decoded text | No independent gain measured. |
| `parallel_tools` / `tool_diet` | Mock provider makes no tool calls | Not measured. |
| `stream_coalescing` | Mock provider streams simulated chunks, but does not exercise the UI bridge | Not measured. |
| `provider_reuse` / `prompt_cache` / `gemini_context_cache` | No real provider or cache API is used | Not measured. |
| `query_embedding_cache` / `project_wal` | No repeated embedding query or realistic concurrent DB load | Not measured. |
| `background_jobs` / `debounced_persistence` | No memory synthesis or persistence is triggered | Not measured. |
| `timing_overlay` | Diagnostic path is covered by unit tests, not latency-isolated | No independent gain measured. |

The synthetic workload does not show a gain for the attachment or project paths. Its measurements include all preparation work and deliberately do not model the real app's user think-time between selecting an attachment and pressing Send. The plain-chat differences are not evidence of a feature gain. No feature flags were disabled based on accuracy because the real-provider golden suite has not been run.

## Golden accuracy checks

`bench/golden_ultra.py` defines 12 checkable cases for attachment citations, large-attachment facts, project-file grounding, and valid tool use. It compares High and Ultra pass counts and exits unsuccessfully if Ultra scores lower. It is opt-in only: execution requires `--run-real`, `ZENO_GOLDEN_ALLOW_REAL=1`, `ZENO_GOLDEN_API_KEY`, and optionally `ZENO_GOLDEN_MODEL`.

The golden suite was **not run** in this session because no real-provider opt-in was supplied. Therefore, pass rates and per-feature accuracy ablations remain unknown. Do not treat the accuracy requirement as verified until that opt-in run passes; if it regresses, rerun with `--disable-feature <feature>` (repeatable) and update defaults only after identifying the cause.

## Remaining bottlenecks

- Attachment indexing and project context setup remain on the measured turn path in this benchmark; retrieval/search work is visible in the timing overlay for profiling.
- Real network latency, provider-side prefix-cache hits, and model round trips are provider-dependent and were not simulated as cache behavior.
- The new timing overlay is development-only, hidden by default, and reports only when Ultra timing is enabled. TTFT is unavailable for turns that do not stream.
- The production build still prints the pre-existing Vite `__dirname` configuration warning.
