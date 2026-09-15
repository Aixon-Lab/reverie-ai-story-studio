export class RetrievalWaitExpired extends Error {}

/** Stop waiting for optional recall without aborting the provider request.
 * Promise.race retains rejection handlers for late failures. The embedder still
 * owns cancellation on vault lock, model change and its network deadline. */
export async function withinRecallBudget<T>(work: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new RetrievalWaitExpired('Recall wait expired')), Math.max(1, milliseconds));
      timer.unref();
    })]);
  } finally { clearTimeout(timer); }
}
