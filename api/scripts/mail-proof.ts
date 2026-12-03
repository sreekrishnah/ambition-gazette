// Temporary live-proof script: sends the action-needed email to one user. Delete after use.
// Stop the dev API first (it holds the store). Usage: npx tsx scripts/mail-proof.ts <userId>
import { env } from '../src/config/env';
import { initRelate, closeRelate } from '../src/lib/relate';
import { sendActionNeededEmails } from '../src/services/emailAlerts';

const userId = process.argv[2];
if (!userId) throw new Error('usage: npx tsx scripts/mail-proof.ts <userId>');
if (!env.SMTP_HOST) throw new Error('SMTP_HOST is not set in api/.env');

async function main(): Promise<void> {
  initRelate({ dbPath: env.RELATE_DATABASE_PATH });
  try {
    const sent = await sendActionNeededEmails([userId]);
    console.log(sent === 1 ? 'sent 1 email' : 'sent 0: user has email_alerts off, or no assumption needs an action without an open one');
  } finally {
    closeRelate();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
