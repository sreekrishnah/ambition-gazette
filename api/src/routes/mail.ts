import { Router } from 'express';
import type { Response } from 'express';
import { rateLimit, route } from '../http/middleware';
import { applyMailAction, readMailToken } from '../services/emailAlerts';

// Public on purpose: the signed link in the email is the credential. No login is needed to tap a button.
const router = Router();
router.use(rateLimit(60, 60_000));

const page = (res: Response, status: number, title: string, body: string): void => {
  res
    .status(status)
    .type('html')
    .send(
      `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:'DM Sans',-apple-system,BlinkMacSystemFont,sans-serif;max-width:440px;margin:15vh auto;padding:0 16px;color:#1A1918"><h2>${title}</h2><p>${body}</p>`,
    );
};

const EXPIRED = 'This link has expired. Open the app to do this instead.';

// Opening the link applies a tap. Stopping emails asks first, because mail scanners open links on their own.
router.get(
  '/:token',
  route(async (req, res) => {
    const link = readMailToken(String(req.params.token));
    if (!link) return page(res, 400, 'Link expired', EXPIRED);
    if (link.a === 'stop') {
      return page(res, 200, 'Stop these emails?', `<form method="post"><button style="padding:10px 18px;border-radius:999px;border:0;background:#701A23;color:#fff;font-size:15px">Yes, stop emailing me</button></form>`);
    }
    const result = await applyMailAction(link);
    if (result === 'missing') return page(res, 404, 'Not found', 'We could not find that update any more.');
    page(res, 200, link.a === 'plan' ? 'Added to your next steps' : 'Thanks, noted', link.a === 'plan' ? 'We saved it as a next step for your plan.' : 'We will use this to show you better updates.');
  }),
);

router.post(
  '/:token',
  route(async (req, res) => {
    const link = readMailToken(String(req.params.token));
    if (!link || link.a !== 'stop') return page(res, 400, 'Link expired', EXPIRED);
    await applyMailAction(link);
    page(res, 200, 'Emails stopped', 'You will not get these emails any more. You can still open the app any time.');
  }),
);

export default router;
