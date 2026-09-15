# Long-conversation retrieval and memory

## Recommendation

Use a **hybrid memory system**: preserve the original conversation, keep a complete recent exchange, retrieve relevant older evidence with both words and semantic vectors, and retain Character Mind as the character's subjective memory. A vector database is useful infrastructure, but similarity search alone does not understand chronology, corrections, or which character witnessed an event.

The implementation uses an embedded, vault-protected vector index, **user-selected OpenRouter embeddings**, hybrid lexical/semantic retrieval, and automatic context sizing. There is no local embedding or reranking inference in normal use, no model download, and no additional database service to install. Configure **Connections > Memory embeddings**, or the same section of the API drawer. Semantic search is disabled until a model is selected. Character Mind and skills retain their existing behavior.

This is **not a claim of perfect recall or demonstrated 600-million-token capacity**. The current app still loads the complete JSONL transcript and builds lexical evidence from it. The semantic index reads a bounded number of shards, but archive loading, lexical preparation, and routing metadata still grow with history. Those limits matter independently of the LLM's context window.

## Why models forget recent messages

There are two different failure classes. Application failures omit, truncate, misorder, or under-budget evidence before the provider receives it. Model failures happen even when the evidence is present: the model can overlook negation, confuse participants, or prefer a repeated older account. Improving storage cannot by itself eliminate the second class.

Earlier work in this repository fixed silent loss of the latest exchange, inconsistent memory/output budgets, stale summaries, invalid source references after edits, and assumptions that every mentioned participant witnessed an event. The current work found another concrete application issue: taking the minimum of the selected model window and a stale preset cap prevented automatic expansion when switching to a larger model.

The distinction between an advertised context window and reliable use of that window is supported by long-context research. *Lost in the Middle* found that evidence position affects performance. *LongMemEval* evaluates extraction, multi-session reasoning, temporal reasoning, knowledge updates, and abstention; its results show that long context alone is insufficient for reliable sustained memory. These findings support preserving direct source evidence and testing updates and unknowns, rather than treating a large token limit as a recall guarantee. [Lost in the Middle](https://arxiv.org/abs/2307.03172), [LongMemEval](https://arxiv.org/abs/2410.10813).

A separate upstream risk exists at the router. OpenRouter's current documentation describes a context-compression plugin that removes or truncates middle messages; small-context endpoints can enable it by default. Requests carrying chat messages now explicitly disable that plugin. The ZDR wrapper still rejects enabled plugins and retention-permitting preferences. An oversized request should fail rather than be silently compressed. [OpenRouter message transforms](https://openrouter.ai/docs/guides/features/message-transforms).

## Research findings

### Vectors remain useful, but a complete retrieval system needs more

Embeddings represent text as numeric vectors. A program computes similarity between the current query vector and stored vectors; an LLM does not need to read the entire database on each turn. Embeddings are particularly useful when a question uses different words from its source. Exact word matching remains valuable for proper names, unusual objects, numbers, and explicit constraints.

Anthropic's contextual-retrieval experiments support combining lexical and semantic retrieval, preserving chunk context, and reranking candidates. Their results concern the evaluated corpora and configurations; they do not establish a universal accuracy figure for roleplay. This implementation uses source identity and neighboring sentences as context, rather than generating an LLM-written description for every chunk. That choice avoids an additional indexing inference bill and another opportunity to invent facts. [Contextual Retrieval](https://www.anthropic.com/engineering/contextual-retrieval).

Recent work has not made vectors obsolete. HyMem's May 2026 revision combines multiple memory granularities with a lightweight path and a more expensive, selectively activated retrieval/reasoning path. It reinforces the need to preserve raw evidence beneath compressed memories. Its architecture is useful guidance, but its benchmark results do not transfer directly to this application or hardware. Repeated LLM reflection is not added to the normal chat path because it would introduce serial generation latency. [HyMem v2](https://arxiv.org/abs/2602.13933v2).

A 2026 comparison on text-and-table documents also found a strong two-stage hybrid/reranking approach, while lexical retrieval remained competitive on exact financial details. This is evidence against assuming that one semantic technique wins in every domain, not a roleplay benchmark. The appropriate decision is to combine complementary signals and measure the actual product. [From BM25 to Corrective RAG](https://arxiv.org/abs/2604.01733).

### Storage options

| Option | Installation and runtime | Fit for this app |
|---|---|---|
| Separate vector service | Service/container lifecycle, ports, upgrades, credentials | Poor fit for the user's no-extra-install requirement. |
| Embedded LanceDB | Local library and files; no separate server required | A credible larger-scale candidate. Its normal local storage path does not automatically participate in this app's per-file vault encryption; a compatible encrypted storage integration would need independent validation. |
| SQLite FTS5 plus vector extension | Embedded full-text search; vector functionality requires additional integration | Strong exact-search option. Standard SQLite is not this app's encrypted vault; SEE is a separately licensed/compiled extension. It is not sufficient to put plaintext FTS or vectors next to encrypted chat files. |
| DuckDB with VSS | Embedded analytics, native encryption available | Promising, but current VSS documentation still describes experimental HNSW persistence and recovery caveats. Its index also loads into memory. Not selected as the default durable memory backend. |
| Orama | JavaScript full-text/vector/hybrid search | Useful embedded search option, but it does not solve this app's encrypted persistence or large-archive loading by itself. |
| Vault-protected immutable shards | Existing storage/crypto and JavaScript runtime | Selected for this implementation: no additional engine installation and direct compatibility with the existing vault. The tradeoff is custom routing and a lower demonstrated scale ceiling than a dedicated large-corpus engine. |

These are product-fit judgments, not claims that the selected approach beats every database. LanceDB explicitly supports embedded local paths; SQLite documents BM25 and a separate encryption extension; DuckDB documents its encryption and VSS persistence behavior; Orama documents hybrid search. [LanceDB quickstart](https://docs.lancedb.com/quickstart), [SQLite FTS5](https://www.sqlite.org/fts5.html), [SQLite SEE](https://www.sqlite.org/see/doc/trunk/www/readme.wiki), [DuckDB encryption](https://duckdb.org/2025/11/19/encryption-in-duckdb), [DuckDB VSS](https://duckdb.org/docs/lts/core_extensions/vss), [Orama search](https://docs.orama.com/docs/orama-js/search).

### Model choice, prices and ZDR

The embedding selector fetches OpenRouter's embedding catalog and intersects it with the published ZDR endpoint list. Only available ZDR routes are selectable. Prices come from those routes, not from possibly cheaper non-ZDR endpoints. The searchable picker uses the same row styles as the LLM catalog: full names, separate price badges and input limits. It offers name, price and input-limit sorting; it does not display artificial numbered cost ranks. The catalog supplies no dependable common embedding-quality rank. The UI links to the [MTEB leaderboard](https://huggingface.co/spaces/mteb/leaderboard) instead of inventing a quality score. A price range is shown when verified routes have different prices. [Embedding catalog](https://openrouter.ai/api/v1/embeddings/models), [ZDR endpoints](https://openrouter.ai/api/v1/endpoints/zdr).

All embedding POSTs go through the platform's `zdrFetch` choke point. They force `provider.zdr: true` and `provider.data_collection: "deny"`, allow only the selected verified route, disable provider fallback, and reject redirects. Policy evidence expires after 60 seconds; refresh failures never authorize using expired evidence. The request-level ZDR restriction remains mandatory even during that cache interval. The embeddings API documents provider preferences. This enforces OpenRouter's published routing contract; the app cannot independently audit a provider's internal retention practices. [Embedding API](https://openrouter.ai/docs/api/api-reference/embeddings/submit-an-embedding-request), [Provider routing](https://openrouter.ai/docs/guides/routing/provider-selection).

A fixed public-text probe establishes the selected model's native dimensions before chat data is embedded. The index identity includes model ID, canonical revision, selected route, dimensions, input convention and a server-owned configuration revision. Native model-name aliases and capitalization are accepted using catalog identities, including published Hugging Face names. An omitted model echo is bound to the explicit pinned request identity. Explicitly different models, changed dimensions, duplicate or mixed/malformed indices, non-finite values and zero vectors are rejected. When every index is omitted, array order is preserved, matching the OpenRouter SDK convention; explicitly indexed rows are reordered. Vectors are normalized before use. [OpenRouter embedding response schema](https://github.com/OpenRouterTeam/ai-sdk-provider/blob/main/src/embedding/schemas.ts). Query/document input types are separate; E5 models also receive their documented prefixes. Model-specific behavior beyond this common API still requires evaluation.

The former local E5-small and local cross-encoder were an unsuitable default for the stated 4 GB laptop. Their source remains available for historical developer experiments, but production retrieval neither imports nor starts them.

The embedding path reads the same `text.openrouter.apiKey` secret as OpenRouter text generation. It has no separate key field.

### Changing models and restarting

Saving a different model aborts old embedding requests, discards in-memory plans and starts an automatic sweep of every canonical chat. One chat is loaded at a time; chunks are embedded in batches of at most 32, with at most two concurrent remote requests and a 128-vector in-memory cache. Foreground retrieval and background rebuilding share the existing bounded plan scheduler.

Each newly visited chat rejects the previous embedding identity, removes obsolete derived shards and builds the new index. New query vectors are never compared with old-model vectors, even if dimensions match. Completed immutable shards are restart checkpoints. On app reload/unlock, the settings load resumes the sweep. **Retry / resume** preserves the configuration revision and reuses compatible completed shards. **Rebuild all** creates a new revision and incurs a full embedding bill. Rapid A-to-B-to-A changes and older in-flight settings reads cannot restore an obsolete generation. Source rewrites interrupt/reload the affected background plan.

Both indexing and querying cost input tokens. A failed request may still have incurred charges before the connection failed; it is never automatically retried. The compatibility probe also has a small input-token cost.
## Implemented request flow

```mermaid
flowchart TD
    A[Selected model metadata] --> B[Input budget after reply and safety reserve]
    C[Current visible conversation] --> D[Complete recent exchange]
    C --> E[BM25 evidence matching]
    C --> F[ZDR remote embedding and encrypted shards]
    G[Human cue and recent scene] --> H[ZDR remote query embeddings]
    H --> I[Route to candidate shards]
    F --> I
    I --> J[Semantic rank and relevance gates]
    E --> K[Source validation and budgeted continuity]
    J --> K
    B --> K
    D --> L[Final prompt allocation]
    K --> L
    M[Character Mind and skills] --> L
    L --> N[Provider with compression disabled]
```

### Context allocation

Automatic mode is the default, including for existing presets without an explicit mode. It uses the resolved model context window. Manual mode retains the preset's Max Context cap. The mode survives preset import/export. OpenRouter and Google live metadata are supported; compatible custom servers can expose `max_model_len` or `context_length`. Providers that publish neither still require a table or conservative estimate. The Inspector warns when a heuristic/default is used, including cached estimates. Model metadata is not proof that every upstream deployment behaves identically. [OpenRouter model properties](https://openrouter.ai/docs/api/api-reference/models/get-models).

The budget hierarchy is:

1. Reserve the actual output allowance and a 4% safety margin.
2. Pay for mandatory instructions and protect the latest three complete messages plus the latest human message.
3. Aim to retain a recent-history suffix using approximately half the remaining input capacity.
4. Allow source continuity up to 12% of the input budget, limited by actual remaining room.
5. Allocate Character Mind and skills within their existing ceilings and the remaining room.
6. Admit optional summaries/selectors and spend remaining capacity on older complete messages and examples.

These are elastic ceilings rather than fixed padding. No unrelated text is added merely to consume an allocation. If the mandatory exchange cannot fit, generation returns an explicit budget error. Source excerpts are admitted whole, counted after serialization, and placed in chronological order. The context ratio grows or shrinks with the selected model, but a small window necessarily supports fewer simultaneous details.

### Retrieval and indexing

The continuity corpus excludes hidden messages and model reasoning. Exact source offsets, message IDs, speakers, and writer/character authority are retained. Embedding chunks use a conservative UTF-8 byte bound so a Unicode-heavy tail does not disappear merely because a character-count limit underestimated tokenization. Neighboring sentences can share an embedding chunk while their original spans remain individually verifiable.

Indexing runs in small background batches. Each immutable shard holds up to 128 chunks. Its key includes the schema version, embedding identity, and complete chunk content. A manifest is published only after a complete shard is written. Existing shards survive a restart; changed sources produce different keys. Up to two active chat plans are cached in memory, and work rotates between them.

Each query searches up to 16 candidate shards. Multiple representative vectors per shard preserve more topic variety than a single averaged vector. This is approximate routing and can miss relevant shards. Up to 24 distinct semantic candidates receive rank-based scores. Production uses no local cross-encoder. A minimum cosine and relative-to-best gate are heuristics, not calibrated relevance probabilities for every selectable embedding model. BM25 evidence remains an independent path over the current branch; the final allocator combines it with semantic rank and continuity priorities. Recent constraints and relevant explicit corrections receive extra weight.

The human cue and recent scene are embedded separately, reducing the chance that a long assistant reply overwhelms a short human correction. Query length is bounded while retaining its beginning and end. Similarity thresholds are heuristics; their scores are not probabilities that a statement is true.

### Character knowledge and conflicts

Retrieved story text is evidence available to the writer, not knowledge automatically granted to every character. An existing private disclosure, witnessing event, or explicit learning event is still required before the character can act on a secret. Character Mind remains a separate, fallible psychological system with its existing graph recall, dispositions, and skills.

New explicit human corrections take precedence over incompatible older accounts. A later established event can also change an earlier state: “has never met” can become false after an actual meeting. Questions, speculation, plans, and character boasts do not establish that event. Conflicting evidence without a clear resolution should remain uncertain. These instructions improve grounding; they cannot mechanically prove that a generated reply respects every implication.

The vector index currently covers conversation evidence. It does not separately vectorize every inferred psychological node or replace skill selection. Source-backed episodes remain retrievable even when their psychological representation was not admitted into Character Mind. Purely inferred beliefs still use the existing mind graph and its budget.

## Failure handling and privacy

| Condition | Implemented behavior |
|---|---|
| No embedding model selected | Use keyword continuity; no local inference or downloads. |
| Normal indexing/rebuild | Use keyword continuity plus already completed new-model shards. |
| Policy, API, invalid-vector or indexing-write failure | Stop remote embedding work; show an error and require an explicit retry/model change. Writing continues using keyword continuity; no further embedding requests are issued until an explicit retry/model change. |
| Recall wait expires | Use keyword evidence for this turn. The already-authorized embedding request can finish within its own 30-second network deadline and cache its result. The recall wait limit does not abort or permanently disable the connection. |
| Actual embedding network/policy failure | Stop embedding requests until explicit retry; writing continues with keyword continuity. Never relax routing policy. Setup and query waits are bounded separately; archive parsing and OS stalls can still add latency. |
| Model/schema revision changes | Reject incompatible cache metadata and rebuild from current evidence. |
| Corrupt or missing shard | Do not inject it; mark it incomplete and rebuild. |
| Edit, hide, swipe, truncate, or branch restore | Invalidate the derived cache before the transcript rewrite; exact current-source validation is still performed at use time. |
| Chat/group deletion | Remove the associated retrieval cache along with the conversation. |
| Vault lock during background inference | Discard decrypted caches, abort remote requests, and prevent the completed old batch from publishing. Already transmitted requests cannot be recalled. |
| Too much relevant evidence | Preserve the protected exchange, admit whole excerpts by priority, and report omissions rather than silently expanding beyond the model limit. |
| No relevant evidence | Allow an empty retrieval result; do not force top-k filler into context. |

Index content, embeddings, and manifests use the existing vault-aware storage helpers. Selected visible chat chunks and bounded search cues are sent to the chosen OpenRouter embedding route under the enforced ZDR policy. Hidden messages and reasoning are excluded. Source IDs and routing metadata remain local; error messages never echo raw provider responses, API keys or indexed prose. No embedding model files are downloaded in normal operation.

Encrypted storage protects files under the existing vault threat model. It does not make a running, unlocked process immune to memory inspection, operating-system swap, or a compromised machine. JavaScript garbage collection is not a cryptographic memory-erasure guarantee.

## Validation and measured limits

The normal regression suite uses synthetic conversations and mocked providers/storage. New coverage includes automatic expansion/contraction, manual caps, custom metadata, retained fallback provenance, restart reuse, source edits and hiding, cross-chat isolation, corrupt caches, failed writes and recovery, late background results after lock or edits, reranker rejection, Unicode spans, and explicit disabling of upstream compression. A separate vault suite verifies encrypted retrieval content and lock notifications using a fresh temporary directory. The production build passes; its existing large frontend bundle warning remains.

Validation after the remote migration: 1,022 unique regression tests passed across the broad suite and focused follow-up runs. The production build passed (with the existing bundle-size warning).

Current remote-provider tests use synthetic data and intercepted HTTP requests: no user chats, user API keys or paid model requests were used. They verify forced ZDR policies, route checks, failure latching, invalid responses, cancellation, model/dimension migration, revision races, all-chat rebuilding and continued writing with keyword evidence during embedding outages. They do not establish retrieval accuracy or real-provider latency.

The following are **historical local-model experiments**, not measurements of the selectable remote models:

| Experiment | Result | Scope |
|---|---|---|
| E5-only paraphrase ranking | Correct top result on 5 of 6 questions | Eight synthetic story facts; exposed a wrong ranking and unsafe fixed-cutoff assumptions. |
| Local reranker | Correct top result on all 6 relevant questions | Same small fixture; an unrelated astronomy question scored below the relevance gate. |
| Full hybrid path | All 7 checks passed, including the no-answer case | Previous local implementation, current-source validation and final evidence allocation; in-memory test persistence. Observed runs were approximately 49–137 ms per query after warmup. |
| Structural scale test | First-message evidence retrieved from 4,096 messages / 32 shards; p50 16 ms, p95 22 ms over 20 queries | Deterministic synthetic vectors and in-memory persistence. Excludes model inference, encrypted disk I/O, and LLM generation. |

These results are engineering smoke tests, not a LongMemEval score, a production latency SLA, or a near-perfect accuracy estimate. The initial end-to-end run also exposed native ONNX CPU oversubscription; explicitly limiting both models' native thread pools resolved the observed timeout cascade. Those local download/startup costs no longer apply to the production embedding path.

Reproduce without using personal data:

```powershell
npx vitest run server/retrieval server/providers/contextLimits.test.ts server/zdr.test.ts shared/engine/contextContinuity.test.ts server/contextGeneration.test.ts
node --import tsx docs/research/hybrid-eval.ts
node --import tsx docs/research/retrieval-scale-eval.ts
```

The opt-in scripts are local research artifacts under ignored `docs/research/`; the automated regression tests and this document ship with the source. No personal runtime files were opened to conduct the research or evaluation.

## What 600 million tokens would require

Persistent storage can hold much more text than an LLM can consume in one request. “Effectively infinite memory” means retaining an addressable archive and retrieving a small relevant subset, not sending the entire archive every turn. It remains limited by storage, indexing throughput, retrieval recall, and the model's ability to interpret the selected evidence.

As an illustrative lower bound, 600 million tokens at 100 tokens per embedding chunk would produce about six million vectors. At 384 float32 dimensions, vectors alone would occupy roughly 9.2 GB before text, metadata, index overhead, encryption framing, or backups. The current JSON representation is larger than that binary lower bound. This is a capacity calculation, not a measured supported workload.

Production support at that scale requires a paged or seekable canonical archive, bounded transcript loading, a disk-backed lexical index, hierarchical or disk-native nearest-neighbor routing, compact vector encoding, background ingestion checkpoints, and paginated UI/history operations. The current full-transcript generation loader and lexical scan remain bottlenecks. A vector cache cannot hide them. A future storage migration should preserve source IDs, revisions, branches, vault behavior, and existing Character Mind provenance rather than merely importing the text into another database.

Before claiming that capacity, evaluate millions of chunks on encrypted disk, measure p95/p99 latency under concurrent indexing, test crash/restart recovery and deletion, and assess retrieval on temporal corrections, multilingual paraphrases, multiple relevant events, and deliberate no-answer cases. End-to-end story consistency also needs evaluation with the actual generation models. No such 600-million-token or near-perfect-accuracy claim is made by this change.

## Source dates and applicability

Research cutoff: **15 September 2026**. Search-result relative timestamps were not used to establish paper dates. Sources published after that cutoff were excluded. Product documentation describes the publicly available behavior checked for this implementation and can change.

- *Lost in the Middle*: first submitted July 2023; evidence about position sensitivity, not this app's retrieval accuracy.
- *LongMemEval*: first submitted October 2024; long-term-memory evaluation dimensions and reported baseline limitations.
- Anthropic contextual retrieval: September 2024; hybrid/contextual retrieval experiments, not a universal optimal configuration.
- HyMem: February 2026 submission, May 2026 revision; multi-granularity and adaptive retrieval research.
- *From BM25 to Corrective RAG*: April 2026; text-and-table domain, used as evidence of task-dependent tradeoffs.
- DuckDB encryption: November 2025 announcement; current VSS documentation still carries the persistence caveat noted above.
- Model artifacts: E5 ONNX revision `761b726dd34fb83930e26aab4e9ac3899aa1fa78`; reranker revision `a09144355adeed5f58c8ed011d209bf8ee5a1fec`. Repository availability and revisions were checked through the public Hugging Face model API.

## Source map

- `server/retrieval/core.ts`: source chunks, vector primitives, routing representatives, exact-span validation.
- `server/retrieval/service.ts`: encrypted shard lifecycle, background indexing, search and diagnostics.
- `server/retrieval/remoteEmbeddings.ts`: strict ZDR remote requests, compatibility and cancellation.
- `server/retrieval/configuration.ts`: automatic all-chat model migration and progress.
- `server/providers/embeddingModels.ts`: live catalog, ZDR evidence and cost ranks.
- `src/components/EmbeddingSettings.tsx`: settings, shared-key connection status and retry/rebuild controls.
- `server/retrieval/embeddings.ts` and `embeddingWorker.mjs`: historical local experiment code; not imported by production retrieval.
- `shared/engine/continuity.ts`: BM25, semantic ranking and source-evidence allocation.
- `shared/engine/contextBudget.ts`: automatic/manual context selection and request boundary.
- `server/routes/generate.ts`: request integration; `server/routes/chats.ts`: rewrite/deletion invalidation.
- `server/providers/contextLimits.ts`: context metadata; `server/providers/zdr.ts`: retention enforcement and compression disablement.

## Recall timeout correction

The foreground recall wait and the provider network deadline are independent. Previously the three-second recall target became a network abort and permanently disabled embeddings, and the generation route propagated that optional failure into Write Me. The current path waits within its recall budget, keeps the provider request bounded independently, and preserves keyword continuity on timeout or a blocked embedding connection. Policy refusals still stop all embedding requests with no permissive fallback. Synthetic tests exercise a delayed successful response, a late network failure, and both ordinary and draft generation during an embedding outage.
