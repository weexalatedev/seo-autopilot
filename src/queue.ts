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
      if ((m.body.attempt ?? 0) < 1) m.retry({ delaySeconds: 60 });
      else {
        await markRunFailed(env, m.body, String(err)).catch(() => undefined);
        m.ack();
      }
    }
  }
}

