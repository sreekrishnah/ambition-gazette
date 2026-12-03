# Independent labelling pack

**Who should fill this in:** a person who did not build this project and has not seen the model's answers. Authors must not label (our own labels are the weakness this pack exists to fix). About 45 minutes.

**What you are given:** `factors-pack.csv` (30 real news headlines) and `verdicts-pack.csv` (up to 20 headline-and-assumption pairs; 13 in the current store), plus `factor-list.txt`. Nothing shows what the model decided.

## Task 1: factors (`factors-pack.csv`, last column but one)

For each headline, name the broad external condition(s) it is about, using ids from `factor-list.txt`:

- one or more ids separated by `;` (for example `mf_trade_tariffs;mf_component_prices`)
- `none` if no listed factor fits, or the headline is not about any business condition
- `other: your words` if a real condition is involved but none of the 12 fits

Label what the headline is about, not what a plan might do about it. Read the article through the `url` column only if the headline is unclear.

## Task 2: verdicts (`verdicts-pack.csv`, `effect` column)

Each row has a plan, one assumption in it, and a headline. Say whether the news:

- `challenges` the assumption (makes it less likely to hold),
- `supports` it (makes it more likely), or
- `none` (does not bear on it, or only sounds related).

A proposal that has not been decided yet is weaker evidence than a decision; judge as a careful reader would.

## Returning it

Save your filled copies as `factors-filled.csv` and `verdicts-filled.csv` (same columns, only the answer cells added). Then, from `api/`:

```bash
npm run eval:labels-score
```

This compares your labels with the model's stored answers and writes `results.json`: factor precision and recall, and verdict agreement with Cohen's kappa. Nothing is scored until the filled files exist.

## Limits, stated up front

- The verdict sample only contains verdicts the store recorded (challenges or supports). Articles the model judged `none` are not stored with their plan, so this measures precision of recorded verdicts, not recall.
- 30 articles and 20 pairs is small: report the numbers with that caveat.
- If the labeller is a friend of the authors, say so in the README next to the result.
