// No archive or vault access in this worker. Model files are public artifacts;
// input text is only held in memory and is never sent to a model provider.
import { parentPort, workerData } from 'node:worker_threads';
import { pipeline, env, AutoTokenizer, AutoModelForSequenceClassification } from '@huggingface/transformers';

env.cacheDir = workerData.cacheDir;
env.allowLocalModels = false;
env.backends.onnx.wasm.numThreads = 2;
// Native ONNX uses its own CPU pool; the WASM setting alone does not limit it.
// Two unrestricted model pools oversubscribe the machine and stall queries.
const session_options = { intraOpNumThreads: 2, interOpNumThreads: 1 };
const queue = [];
const canceled = new Set();
let busy = false;
let activeId;
let extractor;
let rerankTokenizer;
let rerankModel;

async function drain() {
  if (busy || !extractor) return;
  busy = true;
  try {
    while (queue.length) {
      queue.sort((a, b) => Number(b.kind !== 'passage') - Number(a.kind !== 'passage'));
      const job = queue.shift();
      if (canceled.delete(job.id)) continue;
      activeId = job.id;
      try {
        if (job.kind === 'rerank') {
          const queries = job.queries.flatMap(q => job.texts.map(() => q));
          const documents = job.queries.flatMap(() => job.texts);
          const inputs = rerankTokenizer(queries, { text_pair: documents, padding: true, truncation: true, max_length: 512 });
          const { logits } = await rerankModel(inputs);
          const pairs = logits.tolist();
          const scores = job.texts.map((_, i) => Math.max(...job.queries.map((_, j) => pairs[j * job.texts.length + i][0])));
          if (!canceled.delete(job.id)) parentPort.postMessage({ id: job.id, scores });
          continue;
        }
        const inputs = job.texts.map(text => `${job.kind === 'query' ? 'query' : 'passage'}: ${text}`);
        const output = await extractor(inputs, { pooling: 'mean', normalize: true, truncation: true });
        if (!canceled.delete(job.id)) parentPort.postMessage({ id: job.id, vectors: output.tolist() });
      } catch {
        parentPort.postMessage({ id: job.id, error: 'Local embedding failed' });
      }
    }
  } finally { busy = false; activeId = undefined; }
}

parentPort.on('message', job => {
  if (job.cancel) {
    const index = queue.findIndex(q => q.id === job.id);
    if (index >= 0) queue.splice(index, 1);
    else if (activeId === job.id) canceled.add(job.id);
    return;
  }
  queue.push(job);
  void drain();
});

try {
  extractor = await pipeline('feature-extraction', workerData.model, { revision: workerData.revision, dtype: 'q8', device: 'cpu', session_options });
  rerankTokenizer = await AutoTokenizer.from_pretrained(workerData.reranker, { revision: workerData.rerankRevision });
  rerankModel = await AutoModelForSequenceClassification.from_pretrained(workerData.reranker, {
    revision: workerData.rerankRevision, dtype: 'q8', device: 'cpu', session_options,
  });
  parentPort.postMessage({ ready: true });
  void drain();
} catch {
  parentPort.postMessage({ fatal: 'Embedding model setup failed; keyword continuity remains available' });
}
