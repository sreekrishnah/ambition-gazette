/**
 * Shared demo accounts for judges, shown as one-word tabs on the login page. They are fictional people whose plans are matched to real public news
 * (see docs/USE_CASES.md). The password is published on purpose, so these accounts must hold nothing private; rotate it when the contest ends.
 */
export interface DemoAccount {
  role: string;
  name: string;
  summary: string;
  email: string;
  password: string;
}

export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  { role: "Founder", name: "Mery George", summary: "Launching a rooftop solar installation business in India", email: "mery.george@ambitiongazette.demo", password: "Gazette-Demo-2026" },
  { role: "Switcher", name: "Joe Bradski", summary: "A banking manager moving into AI product work", email: "joe.bradski@ambitiongazette.demo", password: "Gazette-Demo-2026" },
];
