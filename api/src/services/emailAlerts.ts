import crypto from 'crypto';
import nodemailer from 'nodemailer';
import { env } from '../config/env';
import { createLogger } from '../lib/logger';
import { supabase, unwrap, unwrapMaybe, unwrapVoid } from '../lib/supabase';
import { getBriefingItems, istDate } from './briefing';
import { acceptSuggestion, getActionLoop, type Suggestion } from './actionLoop';
import { createAction } from './actionStore';
import { applyFeedback } from './feedback';

const log = createLogger('email');

const LINK_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ITEMS_PER_EMAIL = 3;

// ok = "Got it", no = "Not for me", plan = "Plan around this", stop = stop the emails, act = add the suggested action from the Evidence Ledger.
export type MailAction = 'ok' | 'no' | 'plan' | 'stop' | 'act';
export interface MailLink {
  u: string;
  a: MailAction;
  i?: string;
  e: number;
}

const sign = (body: string): string => crypto.createHmac('sha256', env.AUTH_SECRET).update(`mail:${body}`).digest('base64url');

export function makeMailToken(userId: string, action: MailAction, itemId?: string): string {
  const body = Buffer.from(JSON.stringify({ u: userId, a: action, i: itemId, e: Date.now() + LINK_LIFETIME_MS } satisfies MailLink)).toString('base64url');
  return `${body}.${sign(body)}`;
}

// Returns null for a tampered, malformed or expired link.
export function readMailToken(token: string): MailLink | null {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = Buffer.from(sign(body));
  const actual = Buffer.from(sig);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
  try {
    const link = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as MailLink;
    return typeof link.u === 'string' && ['ok', 'no', 'plan', 'stop', 'act'].includes(link.a) && link.e > Date.now() ? link : null;
  } catch {
    return null;
  }
}

const transport = env.SMTP_HOST
  ? nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: env.SMTP_USER && env.SMTP_PASS ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    })
  : null;

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);
const apiBase = (): string => env.API_PUBLIC_URL ?? `http://localhost:${env.PORT}`;
const link = (userId: string, action: MailAction, itemId?: string): string => `${apiBase()}/api/mail/${makeMailToken(userId, action, itemId)}`;

interface Alert {
  id: string;
  headline: string;
  whyItMatters: string | null;
  source: { name: string; url: string } | null;
}

function render(userId: string, name: string | null, alerts: Alert[]): { subject: string; html: string; text: string } {
  const subject = alerts.length === 1 ? `Something may affect your plan: ${alerts[0].headline}` : `${alerts.length} things may affect your plan`;
  const button = (href: string, label: string, primary = false): string =>
    `<a href="${href}" style="display:inline-block;margin:0 6px 6px 0;padding:9px 16px;border-radius:999px;font-size:14px;text-decoration:none;${primary ? 'background:#701A23;color:#fff' : 'background:#F2EDE5;color:#1A1918'}">${label}</a>`;
  const cards = alerts
    .map(
      (a) => `<div style="border:1px solid #ECE7DF;border-radius:14px;padding:16px;margin:16px 0">
<p style="margin:0 0 6px;font-size:13px;color:#68645E">What happened</p>
<p style="margin:0 0 12px;font-size:16px;font-weight:bold">${esc(a.headline)}</p>
${a.whyItMatters ? `<p style="margin:0 0 6px;font-size:13px;color:#68645E">Why it matters to you</p><p style="margin:0 0 12px;font-size:15px">${esc(a.whyItMatters)}</p>` : ''}
${a.source ? `<p style="margin:0 0 12px;font-size:13px"><a href="${esc(a.source.url)}">Read it on ${esc(a.source.name)}</a></p>` : ''}
${button(link(userId, 'plan', a.id), 'Plan around this', true)}${button(link(userId, 'ok', a.id), 'Got it')}${button(link(userId, 'no', a.id), 'Not for me')}
</div>`,
    )
    .join('');
  const html = `<div style="font-family:'DM Sans',-apple-system,BlinkMacSystemFont,sans-serif;max-width:560px;margin:auto;color:#1A1918">
<p style="font-size:15px">Hi ${esc(name ?? 'there')}, we checked the news for your goal today. ${alerts.length === 1 ? 'One thing' : 'A few things'} may change your plan:</p>
${cards}
<p style="font-size:12px;color:#68645E">We only email you when something may affect your plan. Quiet days stay quiet.
<a href="${link(userId, 'stop')}">Stop these emails</a> · <a href="${env.FRONTEND_URL}/today">Open my plan</a></p></div>`;
  const text = `${alerts.map((a) => `- ${a.headline}${a.whyItMatters ? `\n  Why it matters: ${a.whyItMatters}` : ''}`).join('\n')}\n\nOpen my plan: ${env.FRONTEND_URL}/today\nStop these emails: ${link(userId, 'stop')}`;
  return { subject, html, text };
}

/**
 * Emails each user whose fresh briefing has something that needs attention. Quiet days send nothing.
 * Returns how many emails went out. A failure for one user never stops the others.
 */
export async function sendAlertEmails(userIds: string[]): Promise<number> {
  if (!transport || userIds.length === 0) return 0;
  const users = unwrap(
    'email.users',
    await supabase.from('users').select('id, email, full_name').in('id', userIds).eq('email_alerts', true).returns<Array<{ id: string; email: string; full_name: string | null }>>(),
  );
  let sent = 0;
  for (const user of users) {
    try {
      const { report, items } = await getBriefingItems(user.id, 10);
      // Only today's briefing: an old one must never be sent again.
      if (!report || report.reportDate !== istDate()) continue;
      const alerts = items
        .filter((i) => i.attention === 'act')
        .slice(0, MAX_ITEMS_PER_EMAIL)
        .map((i) => ({ id: i.id, headline: i.headline, whyItMatters: i.whyItMatters, source: i.sources[0] ? { name: i.sources[0].name, url: i.sources[0].url } : null }));
      if (alerts.length === 0) continue;
      const mail = render(user.id, user.full_name, alerts);
      await transport.sendMail({ from: env.MAIL_FROM, to: user.email, ...mail });
      sent += 1;
    } catch (err) {
      log.error('alert email failed', { userId: user.id, err });
    }
  }
  return sent;
}

/** Carries out what the person tapped in an email. Safe to repeat: feedback and the next step are idempotent. */
export async function applyMailAction(link: MailLink): Promise<'done' | 'missing'> {
  if (link.a === 'stop') {
    unwrapVoid('email.stop', await supabase.from('users').update({ email_alerts: false }).eq('id', link.u));
    return 'done';
  }
  if (!link.i) return 'missing';
  if (link.a === 'act') {
    // The suggestion text was stored when the email went out, so the button adds exactly what the email showed.
    const run = unwrapMaybe('email.act', await supabase.from('commitment_job_runs').select('details').eq('job_key', `loop_email:${link.u}:${link.i}`).maybeSingle<{ details: { suggestion?: Suggestion } | null }>());
    const s = run?.details?.suggestion;
    if (!s) return 'missing';
    await acceptSuggestion(link.u, s);
    return 'done';
  }
  if (link.a === 'plan') {
    const item = unwrapMaybe(
      'email.item',
      await supabase
        .from('report_items')
        .select('headline, why_it_matters, ambition_id, development_id, assumption_id, daily_reports!inner(user_id)')
        .eq('id', link.i)
        .eq('daily_reports.user_id', link.u)
        .maybeSingle<{ headline: string; why_it_matters: string | null; ambition_id: string | null; development_id: string | null; assumption_id: string | null }>(),
    );
    if (!item?.ambition_id) return 'missing';
    await createAction(link.u, {
      ambitionId: item.ambition_id,
      developmentId: item.development_id ?? undefined,
      assumptionId: item.assumption_id ?? undefined,
      title: `Check my plan: ${item.headline}`.slice(0, 240),
      rationale: item.why_it_matters?.slice(0, 1200) ?? undefined,
      priority: 'high',
      idempotencyKey: `mail-${link.i}`,
    });
    return 'done';
  }
  await applyFeedback(link.u, { reportItemId: link.i, feedbackType: link.a === 'ok' ? 'relevant' : 'not_relevant' });
  return 'done';
}

const btn = (href: string, label: string, primary = false): string =>
  `<a href="${href}" style="display:inline-block;margin:0 6px 6px 0;padding:9px 16px;border-radius:999px;font-size:14px;text-decoration:none;${primary ? 'background:#701A23;color:#fff' : 'background:#F2EDE5;color:#1A1918'}">${label}</a>`;
const shell = (inner: string, userId: string): string =>
  `<div style="font-family:'DM Sans',-apple-system,BlinkMacSystemFont,sans-serif;max-width:560px;margin:auto;color:#1A1918">${inner}
<p style="font-size:12px;color:#68645E"><a href="${link(userId, 'stop')}">Stop these emails</a> · <a href="${env.FRONTEND_URL}/ledger">Open my Evidence Ledger</a></p></div>`;

/** Claims a one-off job key; false when it already exists (already sent). */
async function claimOnce(jobKey: string, jobType: string, details: unknown): Promise<boolean> {
  const r = await supabase.from('commitment_job_runs').insert({ job_key: jobKey, job_type: jobType, status: 'completed', details }).select('id').maybeSingle<{ id: string }>();
  return !r.error && !!r.data;
}

export function renderActionEmail(userId: string, name: string | null, items: Suggestion[], statements: Map<string, string>): { subject: string; html: string; text: string } {
  const subject = items.length === 1 ? `Your plan needs a decision: ${items[0].title}` : `${items.length} parts of your plan need action`;
  const cards = items.map((s) => `<div style="border:1px solid #ECE7DF;border-radius:14px;padding:16px;margin:16px 0">
<p style="margin:0 0 6px;font-size:13px;color:#68645E">What your plan relies on</p>
<p style="margin:0 0 12px;font-size:15px;font-weight:bold">${esc(statements.get(s.assumptionId) ?? '')}</p>
<p style="margin:0 0 6px;font-size:13px;color:#68645E">Why now</p><p style="margin:0 0 12px;font-size:15px">${esc(s.whyNow)}</p>
<p style="margin:0 0 6px;font-size:13px;color:#68645E">Suggested action</p><p style="margin:0 0 4px;font-size:16px;font-weight:bold">${esc(s.title)}</p>
<p style="margin:0 0 12px;font-size:14px">First step: ${esc(s.firstStep)}</p>
${btn(link(userId, 'act', s.key), 'Add this to my next steps', true)}${btn(`${env.FRONTEND_URL}/ledger`, 'See the evidence')}
</div>`).join('');
  const html = shell(`<p style="font-size:15px">Hi ${esc(name ?? 'there')}, the news now pressures ${items.length === 1 ? 'something' : 'a few things'} your plan relies on. We checked the evidence and suggest:</p>${cards}<p style="font-size:13px;color:#68645E">Once added, we remind you every day until you finish it.</p>`, userId);
  const text = `${items.map((s) => `- ${s.title}\n  Why now: ${s.whyNow}\n  First step: ${s.firstStep}\n  Add it: ${link(userId, 'act', s.key)}`).join('\n\n')}\n\nStop these emails: ${link(userId, 'stop')}`;
  return { subject, html, text };
}

export function renderFollowUpEmail(userId: string, name: string | null, actions: Array<{ title: string; status: string; dueAt: string | null }>): { subject: string; html: string; text: string } {
  const subject = actions.length === 1 ? `Follow-up: ${actions[0].title}` : `${actions.length} actions to follow up today`;
  const rows = actions.map((a) => `<li style="margin:0 0 8px;font-size:15px">${esc(a.title)} <span style="font-size:12px;color:#68645E">(${esc(a.status.replace('_', ' '))}${a.dueAt ? `, due ${a.dueAt.slice(0, 10)}` : ''})</span></li>`).join('');
  const html = shell(`<p style="font-size:15px">Hi ${esc(name ?? 'there')}, a quick check-in on what you decided to do:</p><ul style="padding-left:18px">${rows}</ul>${btn(`${env.FRONTEND_URL}/actions`, 'Update my next steps', true)}`, userId);
  const text = `${actions.map((a) => `- ${a.title} (${a.status})`).join('\n')}\n\nUpdate: ${env.FRONTEND_URL}/actions\nStop these emails: ${link(userId, 'stop')}`;
  return { subject, html, text };
}

/**
 * Emails each opted-in user once per piece of evidence when an assumption needs action and the model has a suggestion for it.
 * The suggestion is stored with the send, so the button adds exactly what the email showed. Returns how many emails went out.
 */
export async function sendActionNeededEmails(userIds: string[]): Promise<number> {
  if (!transport || userIds.length === 0) return 0;
  const users = unwrap('email.action.users', await supabase.from('users').select('id, email, full_name').in('id', userIds).eq('email_alerts', true).returns<Array<{ id: string; email: string; full_name: string | null }>>());
  let sent = 0;
  for (const user of users) {
    try {
      const loop = await getActionLoop(user.id);
      const rows = loop?.ambitions.flatMap((g) => g.assumptions) ?? [];
      const fresh: Suggestion[] = [];
      for (const r of rows) {
        if (!r.suggestion || r.open.length > 0) continue;
        if (await claimOnce(`loop_email:${user.id}:${r.suggestion.key}`, 'loop_email', { suggestion: r.suggestion })) fresh.push(r.suggestion);
      }
      if (fresh.length === 0) continue;
      const top = fresh.slice(0, MAX_ITEMS_PER_EMAIL);
      const mail = renderActionEmail(user.id, user.full_name, top, new Map(rows.map((r) => [r.id, r.statement])));
      await transport.sendMail({ from: env.MAIL_FROM, to: user.email, ...mail });
      sent += 1;
    } catch (err) {
      log.error('action email failed', { userId: user.id, err });
    }
  }
  return sent;
}

/** One digest per user per IST day for their open actions whose follow-up is due. Call it before the follow-ups are rolled forward. Returns how many emails went out. */
export async function sendFollowUpEmails(userIds: string[], now = new Date()): Promise<number> {
  if (!transport || userIds.length === 0) return 0;
  const users = unwrap('email.followup.users', await supabase.from('users').select('id, email, full_name').in('id', [...new Set(userIds)]).eq('email_alerts', true).returns<Array<{ id: string; email: string; full_name: string | null }>>());
  let sent = 0;
  for (const user of users) {
    try {
      const open = unwrap('email.followup.open', await supabase.from('action_commitments').select('title, status, due_at')
        .eq('user_id', user.id).lte('review_at', now.toISOString()).in('status', ['accepted', 'scheduled', 'in_progress', 'blocked']).returns<Array<{ title: string; status: string; due_at: string | null }>>());
      if (open.length === 0 || !(await claimOnce(`followup_email:${user.id}:${istDate(now)}`, 'followup_email', { count: open.length }))) continue;
      const mail = renderFollowUpEmail(user.id, user.full_name, open.map((o) => ({ title: o.title, status: o.status, dueAt: o.due_at })));
      await transport.sendMail({ from: env.MAIL_FROM, to: user.email, ...mail });
      sent += 1;
    } catch (err) {
      log.error('follow-up email failed', { userId: user.id, err });
    }
  }
  return sent;
}
