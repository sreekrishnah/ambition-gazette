// One-off: matches the news already in Relate to the given people's ambitions (the whole briefing window, BRIEFING_WINDOW_DAYS) and builds their briefing,
// script and history. Needs the Gemini key; waits out rate limits and can be re-run, since judgements are cached.
// Usage: npm run build:briefings -- mery.george@ambitiongazette.demo joe.bradski@ambitiongazette.demo
import '../src/config/env';
import { runPatiently } from '../src/lib/gemini';
import { supabase, unwrapMaybe } from '../src/lib/supabase';
import { buildBriefing } from '../src/services/briefing';
import { refreshHistory } from '../src/services/evolution';
import { ensureUserSynced } from '../src/services/graphSync';
import { generateBriefingScript } from '../src/services/script';

async function main(): Promise<void> {
  const emails = process.argv.slice(2);
  if (emails.length === 0) throw new Error('Give at least one email address.');
  for (const email of emails) {
    const user = unwrapMaybe('user.byEmail', await supabase.from('users').select('id').eq('email', email.toLowerCase()).maybeSingle<{ id: string }>());
    if (!user) throw new Error(`No account for ${email}.`);
    console.log(email);
    await runPatiently(async () => {
      await ensureUserSynced(user.id, true);
      const built = await buildBriefing(user.id, { onProgress: (m) => console.log(`  ${m}`) });
      console.log(`  briefing: ${built.items} items from ${built.evaluated} events (${built.failed} failed)`);
      // Spoken script and history summaries need the model; without it the briefing above still stands, and a later run adds them.
      for (const step of [generateBriefingScript, refreshHistory]) await step(user.id).catch((err: Error) => console.warn(`  skipped ${step.name}: ${err.message}`));
    });
  }
}

main().catch((err: unknown) => {
  const code = (err as { code?: string } | null)?.code;
  console.error(code === 'EMBEDDING_UNAVAILABLE' || code === 'MODEL_UNAVAILABLE' ? 'Stopped: a Gemini limit was reached. Run the command again later; judged events are kept.' : err);
  process.exit(1);
});
