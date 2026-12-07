# Zeno performance modes: detailed benchmark and guide

This report replaces the former Ultra-only report. It compares **Low, Medium, High, and Ultra** with the same local test data and a simulated streaming provider. It explains what the numbers mean, what this benchmark does and does not measure, and how to rerun it.

> **Important:** These are synthetic backend measurements, not timings from a real model provider or the full desktop UI. Do not interpret small differences between Low, Medium, and High as evidence that one chat mode is faster. In the current implementation, their chat backend follows the original path; their main differences are UI/resource settings. Ultra alone activates the guarded backend optimizations.

## What the modes are intended to do

| Mode | Intended behavior | What this benchmark can measure |
|---|---|---|
| **Low** | Simplifies the UI, reduces animations and background polling, and disables Thistle IDE to save memory. | The original backend chat/attachment/project path. The Python benchmark does not measure UI rendering, IDE memory, animations, or polling. |
| **Medium** | Simplifies the UI and reduces background polling while keeping Thistle IDE available. | The same original backend path as Low and High in these test cases. UI responsiveness and memory use are not measured. |
| **High** | Full UI, standard polling, and the original chat behavior. This is the baseline for comparison. | Full-context file inclusion, standard project-context construction, and simulated provider latency. |
| **Ultra** | Keeps the full UI and enables individually guarded backend optimizations such as attachment pre-reading/cache, folder retrieval, project retrieval/parallel lookup, prompt caching, provider reuse, and stream coalescing. | The attachment, folder, and project paths exercised by this benchmark. Network/provider cache benefits are intentionally not simulated. |

Ultra features are gated independently; the benchmark does not prove that every listed feature makes every workload faster. Some features target repeated turns, large contexts, or actual network calls and are not represented by these fixtures.

## How to run

From the repository root:

```powershell
python bench\attach_bench.py --runs 5
```

The script uses temporary folders and a local SQLite project store. It makes no provider requests and needs no API key. It prints JSON results for each workload and each mode. `--runs` can be increased to reduce the influence of one-off machine activity; the default is five runs per workload and mode.

The optional real-provider golden suite is separate and opt-in:

```powershell
$env:ZENO_GOLDEN_ALLOW_REAL = "1"
$env:ZENO_GOLDEN_API_KEY = "<your provider key>"
python bench\golden_ultra.py --run-real
```

The golden suite needs explicit opt-in and a key because every case sends requests to a real provider, which may incur cost and transmit its synthetic test prompts. It compares answer assertions in High and Ultra. The golden suite was **not run** for the measurements below; therefore accuracy parity is still unverified.

## Benchmark design

The script, [attach_bench.py](./bench/attach_bench.py), runs four workloads:

1. **One small file:** attaches a short text note.
2. **20-file folder:** attaches a folder containing 20 medium-sized text files, with the answer in one file.
3. **Project Q&A:** loads a local project with a single indexed knowledge file and asks a question about it.
4. **Plain chat:** sends a short greeting with no attachments or project.

Each mode/workload pair runs five times. A local mock provider simulates 120 ms before its first token, an additional 8 ms per 1,000 estimated prompt tokens, and five streamed chunks separated by 3 ms each. The mock provider does not reason, call tools, make network requests, or simulate a provider-side cache.

The timer starts before the benchmark builds the prompt. Thus, **time to first token** includes local attachment and project preparation plus the mock provider's simulated wait. **Total time** includes that preparation and the complete simulated stream.

Prompt size is estimated as one token per four characters. This is a coarse benchmark approximation, not the tokenizer used by a particular model. The same approximation is used when simulating provider latency.

## Results from the recorded five-run sample

All measurements are milliseconds. p50 is the median; p95 is described in the glossary below.

| Workload | Mode | TTFT p50 | TTFT p95 | Total p50 | Total p95 |
|---|---|---:|---:|---:|---:|
| One file | Low | 140.84 | 185.90 | 238.02 | 280.69 |
| One file | Medium | 153.82 | 164.55 | 265.18 | 311.54 |
| One file | High | 144.03 | 162.85 | 196.19 | 263.51 |
| One file | Ultra | 429.42 | 1,693.21 | 496.98 | 1,759.53 |
| 20-file folder | Low | 1,085.11 | 4,384.72 | 1,133.40 | 4,432.07 |
| 20-file folder | Medium | 1,105.49 | 1,124.82 | 1,188.73 | 1,264.28 |
| 20-file folder | High | 1,094.61 | 1,103.81 | 1,152.85 | 1,174.44 |
| 20-file folder | Ultra | 2,440.38 | 2,831.08 | 2,476.16 | 2,888.66 |
| Project Q&A | Low | 167.86 | 180.77 | 189.45 | 203.33 |
| Project Q&A | Medium | 151.55 | 160.74 | 182.34 | 196.83 |
| Project Q&A | High | 163.11 | 167.47 | 189.42 | 207.76 |
| Project Q&A | Ultra | 214.53 | 358.99 | 238.33 | 382.21 |
| Plain chat | Low | 125.36 | 137.57 | 147.74 | 239.16 |
| Plain chat | Medium | 123.28 | 127.21 | 147.94 | 151.15 |
| Plain chat | High | 126.81 | 129.46 | 149.40 | 151.49 |
| Plain chat | Ultra | 122.85 | 125.96 | 145.97 | 153.66 |

This one run shows the Ultra path slower in the small-file, folder, and project fixtures. Relative to High, the observed Ultra medians were approximately:

| Workload | Ultra TTFT change | Ultra total-time change | Plain-language reading |
|---|---:|---:|---|
| One file | 198.2% slower | 153.4% slower | Building the Ultra attachment index cost more than it saved for a small input. |
| 20-file folder | 123.0% slower | 114.8% slower | Folder preparation/retrieval added overhead in this synthetic turn. |
| Project Q&A | 31.5% slower | 25.8% slower | The small project did not benefit enough from Ultra context/retrieval work to offset its setup cost. |
| Plain chat | 3.1% faster | 2.3% faster | Effectively tied; differences at this scale are measurement noise. |

The Low/Medium/High differences within each row should also be treated as measurement noise: the benchmark's backend logic does not have separate Low or Medium chat optimizers.

## What the results do and do not prove

### Supported by this run

- The benchmark can execute the same four synthetic tasks in all four runtime modes.
- Low, Medium, and High use the original attachment path in this test. Ultra uses the guarded attachment retrieval path.
- In these fixtures, setup/indexing overhead dominated for small attachments and a small project.
- Ultra did not demonstrate a speedup for those tested attachment/project cases.
- Plain chat was effectively tied across modes because the prompt and simulated provider work are nearly identical.

### Not established by this run

- **Real model quality or answer correctness:** the mock provider returns fixed stream chunks, not answers. Use the golden suite for answer assertions.
- **Real provider latency:** API queues, geographic distance, model load, rate limits, and network quality are absent from this measurement.
- **Provider prompt caching:** no real provider was called, so cache hit/miss performance cannot be measured here.
- **Tool selection or tool-call count:** the mock does not decide to call tools.
- **Streaming UI smoothness:** mock chunks do not go through the desktop bridge or React renderer.
- **Low/Medium UI savings:** the script does not measure memory use, animation frames, polling, or IDE usage.
- **Repeated-turn wins:** the test uses fresh attachment thread IDs and does not model a long chat where cached extraction, embeddings, provider prefixes, or prepared attachments can be reused.
- **Accuracy parity:** the real-provider golden run is opt-in and was not executed for this report.

The large p95 outlier for the Low 20-file folder case is a reminder that five samples are too few for a stable tail-latency claim. A p95 computed from five samples is effectively the maximum. Re-run on an otherwise idle machine with more runs before using small differences to make product decisions.

## Glossary: performance terms in plain language

- **Benchmark:** a repeatable test used to compare measured behavior. It is not automatically representative of real users; its usefulness depends on realistic inputs and workload.
- **Workload / fixture:** the specific test scenario and the files/data it uses. This benchmark uses local synthetic files.
- **Mock provider:** a small stand-in that pretends to be a model API by sleeping for configured durations and emitting fixed chunks. It avoids network calls and API costs, but cannot model model quality or real provider behavior.
- **Latency:** elapsed waiting time. Here it is reported in milliseconds (ms); 1,000 ms equals one second.
- **TTFT (time to first token):** elapsed time from the beginning of a turn until the first piece of generated text is available. It includes local preparation and simulated provider delay in this benchmark.
- **Total time:** elapsed time until the complete simulated response stream has finished.
- **p50 (50th percentile / median):** the middle result after sorting runs. Half the observations are at or below it and half at or above it.
- **p95 (95th percentile):** a tail-latency estimate intended to show slower experiences. With only five samples, the nearest-rank calculation selects the slowest sample, so it is very unstable.
- **Tail latency:** the slower end of timings, represented here by p95. Users may experience tail delays even when the median is good.
- **Token:** a piece of text as counted by a language model tokenizer. Tokens are not exactly words or characters. This benchmark uses the rough estimate of four characters per token and labels it approximate.
- **Prompt:** all instructions, history, attachment text, and other context sent to a model for a turn.
- **Prompt size / prompt tokens:** estimated amount of text sent to a model. Larger prompts can take longer to upload/process and may cost more.
- **Attachment extraction:** turning file data (for example PDF or DOCX bytes) into readable text.
- **Pre-reading / pre-processing:** preparing an attachment immediately after selection, before the user presses Send. The user may not experience all of this as send delay if preparation finishes while they are composing.
- **Chunk:** a segment of text emitted during streaming. A response can arrive as many chunks rather than one completed string.
- **Streaming:** delivering response chunks as they are generated instead of waiting for the entire answer.
- **Manifest:** a list/tree of folder file paths and metadata, typically built without reading every file's content.
- **Retrieval:** searching an index for relevant portions of a larger attachment or project, rather than putting every file into the prompt.
- **Index:** searchable metadata and text structures built to make retrieval possible. Creating an index takes time and storage; it pays off only if the saved prompt/model work exceeds that setup cost or if the index is reused.
- **Cache:** saved intermediate data that can be reused. A cache helps repeated work but costs memory and can make a first/cold run slower.
- **Cache hit / miss:** a hit means the requested data was found in the cache; a miss means it had to be computed or fetched again.
- **Prompt-prefix caching:** a provider optimization that may reuse processing for an unchanged beginning of a prompt. It requires actual provider support and a sufficiently identical prefix; this mock does not test it.
- **Parallel work:** running independent operations at the same time. It can reduce wall-clock time when tasks overlap, but thread startup, coordination, and disk contention can outweigh savings for small tasks.
- **Wall-clock time:** the real elapsed time visible to a user, including work, waits, and coordination; this is what the benchmark timer measures.
- **Optimization overhead:** additional work introduced by an optimization, such as building a manifest, index, cache key, or parallel worker pool. If that cost is larger than the later savings, the optimization is a net loss for that workload.
- **Accuracy regression:** a performance change that causes more incorrect or incomplete answers. Latency alone cannot detect this; checkable golden assertions are used for that reason.
- **Ablation:** temporarily disabling one optimization while keeping the rest enabled. Comparing golden results with and without a feature can help identify which feature caused a quality change.

## Per-feature measurement status

| Feature/path | Status in this benchmark |
|---|---|
| Folder retrieval | Measured as part of the Ultra 20-file folder workload; slower in this sample. |
| Project context / parallel lookup | Project setup is measured; the small fixture was slower in Ultra. This does not isolate parallel lookup by itself. |
| Attachment pre-read / extraction cache | Not isolated. The benchmark supplies decoded text; it does not measure the UI's time between selection and Send. |
| Tool diet / parallel tool execution | Not measured; the mock provider does not choose or execute tools. |
| Stream coalescing | Mock chunks are generated, but the desktop/UI event path is not exercised. |
| Provider reuse / prompt caching / Gemini context cache | Not measured; the benchmark never calls a provider. |
| Query-embedding cache / SQLite WAL | Not isolated under repeated embedding queries or concurrent database load. |
| Background jobs / debounced persistence | Not measured; the benchmark does not create memory jobs or persist chat history. |
| Timing overlay | Unit-tested separately; it is diagnostic instrumentation, not a speed optimization. |

No Ultra feature has been disabled based on accuracy results: the golden checks must be run against the real provider before drawing that conclusion.

## Suggested next measurements

1. Run this mock benchmark with at least 30 runs on an idle machine to reduce noise in p95.
2. Use representative large and small attachments, and report preparation time separately from the delay after pressing Send.
3. Measure repeated turns separately from cold turns so cache benefits are not mixed with first-run index costs.
4. Run the opt-in golden suite in High and Ultra, then repeat with one feature disabled at a time if Ultra passes fewer assertions.
5. For actual user-visible latency, collect anonymized timings from the hidden development overlay with the same provider/model, network, prompt, and repeated-turn pattern.

## Recorded verification

For the reported sample, `python bench\attach_bench.py --runs 5` completed locally. No real provider credentials were used. The production frontend build and lint checks are run separately from this benchmark. A real-provider accuracy result is intentionally not claimed.
