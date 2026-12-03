# Accuracy evaluation

The product's promise is "we warn you only when something really threatens an assumption". This folder measures how often
that warning is right.

| File | What it is |
|---|---|
| `assumption-cases.json` | 27 starter cases **written by us**, not copied from real news. Good for catching regressions. The prompt was tuned against them, so their score is optimistic. |
| `candidates.json` | **Real** recent articles from `npm run eval:collect`, **unlabelled** (`"expect": null`). Unlabelled cases are skipped. |

## How to get a number you can quote

1. `npm run eval:collect` (reads the feeds and official sources, then each matched article's full text; no news API).
2. Open `eval/candidates.json`. For each article you can judge, set:
   - `"expect": { "effect": "...", "assumption": "<assumption id>" }`
   - `"split": "dev"` or `"holdout"`. Put roughly a third in `holdout` and **never tune the prompt against those**.
3. `npm run eval:assumptions -- --file eval/candidates.json`. Quote the **HOLDOUT** line, not the overall one.

## Labelling rule (the same rule the prompt uses)

- `challenges`: the article itself reports a change to the exact condition the assumption states (a rule, price, deadline,
  availability), or a concrete step that makes that change likely. Same country, market or party as the assumption.
- `supports`: it reports that same condition holding or improving. An extension or confirmation is `supports`, never `challenges`.
- `opportunity`: a new scheme, product, funding or market this ambition could concretely use. Set `assumption` to `null`.
- `none`: everything else, including forecasts, opinions, analyst warnings, other countries and adjacent topics.

Label what the article says, not what you think will happen. Have **two people** label the same cases and keep only those
they agree on; where they disagree, the rule is ambiguous and the product will be too.

## Sample size

With 8 true challenges, one miss moves recall by 12 points. Aim for 150+ labelled cases with at least 40 true challenges
before quoting any percentage outside the team.
