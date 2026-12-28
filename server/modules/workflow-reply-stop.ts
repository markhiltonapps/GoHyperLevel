import type { Module } from '../core/app.js';
import { now } from '../core/util.js';

/**
 * "Stop when the contact replies" (docs/workflows.md → Stop when the contact replies): a workflow with `settings.stop_on_reply`
 * ends a contact's active or waiting runs as soon as that contact sends a message (e-mail, SMS, WhatsApp, chat, social DM –
 * not a phone call). Runs that this very message started (a workflow triggered by "Message received") go on. The run log gets
 * a line of type `reply_stop`, the run status becomes `stopped`. Lives in the settings JSON, so no new column.
 */

export const REPLY_STOP_TYPE = 'reply_stop';

export const workflowReplyStopModule: Module = {
  name: 'workflow-reply-stop',
  register(app) {
    const { db } = app;
    app.events.on('message.inbound', (e) => {
      const m = e.data?.message ?? {};
      const cid = e.data?.contactId;
      if (!cid || m.channel === 'call') return;
      // Runs this message started are newer than the message; older ones are what the reply answers.
      const since = typeof m.created_at === 'string' ? m.created_at : now();
      const runs = db.all(
        `SELECT r.id, r.log FROM workflow_runs r JOIN workflows w ON w.id = r.workflow_id
         WHERE r.location_id = ? AND r.contact_id = ? AND r.status IN ('active', 'waiting') AND r.created_at < ?
           AND json_extract(w.settings, '$.stop_on_reply') IN (1, 'true')`,
        e.locationId,
        cid,
        since,
      ) as { id: string; log: string }[];
      for (const r of runs) {
        let log: any[] = [];
        try {
          const v = JSON.parse(r.log);
          if (Array.isArray(v)) log = v;
        } catch {
          /* a broken log starts again */
        }
        log.push({ at: now(), type: REPLY_STOP_TYPE, result: `Gestoppt – der Kontakt hat geantwortet (${String(m.channel ?? 'Nachricht')})`, channel: m.channel ?? null, message_id: m.id ?? null });
        db.run(`UPDATE workflow_runs SET status = 'stopped', next_run_at = NULL, log = ?, updated_at = ? WHERE id = ? AND status IN ('active', 'waiting')`, JSON.stringify(log), now(), r.id);
      }
    });
  },
};
