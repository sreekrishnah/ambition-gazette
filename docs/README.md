# Documentation

The top-level [README](../README.md) is the short version. This folder holds the detail, in the order a judge is likely to want it.

## For judges

| Document | Answers |
|---|---|
| [DEMO.md](DEMO.md) | How do I see it working in five minutes, with no key? |
| [VIDEO_SCRIPT.md](VIDEO_SCRIPT.md) | What does the 2-minute video show, second by second? |
| [USE_CASES.md](USE_CASES.md) | Who are the two demo people, and what should their screens show? |
| [WHY_A_GRAPH.md](WHY_A_GRAPH.md) | Is a graph needed here, or would SQL do? (A test runs the SQL.) |
| [RELATE_FIRST.md](RELATE_FIRST.md) | What lives in Relate, what in Postgres, and what does that cost? |
| [EVIDENCE.md](EVIDENCE.md) | Every Relate capability used, what was measured, what failed, what is new in this entry. |
| [AGENT_DEMO.md](AGENT_DEMO.md) | Can an outside agent query the same store over MCP? |

## For developers

| Document | Answers |
|---|---|
| [API.md](API.md) | Graph endpoints, parameters, errors. |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Hosting, environment, and exactly what a redeploy can lose. |
| [DEVPOST_SUBMISSION.md](DEVPOST_SUBMISSION.md) | The text submitted to Devpost, and the pre-submission checklist. |

## Internal working papers

[internal/](internal) holds product requirements, specification, scope, checklists and competitor research written before and during the build. They are history, not documentation of the current system; where they disagree with the documents above, the documents above are right.

## One rule for all of it

Every number has a source (a command or a file) and every limit is stated where the claim is made. If a statement here cannot be checked by running something in this repository, it is labelled as an assumption.
