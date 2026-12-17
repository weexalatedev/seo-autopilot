// Queue consumer — every agent step is ONE message. A queue consumer does one
// step, logs it, enqueues the next. Long work never lives inside a request.

import type { Env, JobMessage } from './types';
import { handleJob, markRunFailed } from './pipeline';

export async function queueBatch(batch: MessageBatch<JobMessage>, env: Env): Promise<void> {
  for (const m of batch.messages) {
    try {
      await handleJob(env, m.body);
      m.ack();
    } catch (err) {
      // Safety net: handleJob handles its own retries; if we still blew up,
      // retry once with a delay, then give up and mark the run failed.
      // m.attempts counts deliveries (1 on the first). The body never changes on retry,
      // so it can't count tries itself; without this a failed run stayed "running" forever.
      if (queueShouldRetry(m.attempts)) m.retry({ delaySeconds: 60 });
      else {
        await markRunFailed(env, m.body, String(err)).catch(() => undefined);
        m.ack();
      }
    }
  }
}


/** One retry, then fail. Stays under the queue's own maxRetries (2) so the run is always closed. */
export const queueShouldRetry = (attempts: number | undefined): boolean => (attempts ?? 1) < 2;
