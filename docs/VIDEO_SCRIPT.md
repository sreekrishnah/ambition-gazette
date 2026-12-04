# 2-minute demo video script

Limit: 2:00 hard. About 260 spoken words at a calm pace. Record the browser demo and the terminal; no slides needed. Say only what the screen shows. Do not call the plans real people: they are starter plans.

| Time | On screen | Say |
|---|---|---|
| 0:00 to 0:15 | README top, then the browser demo page | "Plans rest on assumptions. Ambition Gazette watches real news and tells you when one of those assumptions is being challenged, with the evidence. The graph runs in Relate." |
| 0:15 to 0:30 | Demo, "Engine ready: 298 nodes" line | "This page is Relate compiled to WebAssembly. It rebuilt the graph in your browser. No server, no login, no key." |
| 0:30 to 1:00 | Plan: rooftop solar. Click the net-metering assumption. Show the evidence list, then open the Cypher | "A solar installer assumes net metering lets customers sell power back. The verdict comes from this Cypher query. Each row is a real article with its publisher and date. Two reports challenge it, two support it, so the verdict is unclear." |
| 1:00 to 1:20 | Move the date back to 24 Nov; the verdict flips to holding | "Move the date back and the later news disappears: holding. The same data, as of that day. The model labels the effect of each story, so treat those as judgements, and every claim links to its source." |
| 1:20 to 1:40 | What-if panel: factor Import Duties, Tariffs and Customs Rules | "What if import duties change? The query follows propagation links, multiplies their weights and lists every assumption it reaches, across plans. That is a traversal over connected context." |
| 1:40 to 1:55 | Terminal: `relate -d graph-store.rl "..."` and the `STORAGE=relate` start line | "The same store opens in the Relate CLI and over MCP. With one setting the full app, accounts, briefings and actions, runs on Relate alone." |
| 1:55 to 2:00 | README "Honest limits" heading | "Real news, starter plans, model judgements, and the limits are written down." |

Before recording: run `cd api && npm run demo:build && npm run demo:serve`, open http://localhost:8080 (or the Pages URL), and rehearse the 24 Nov step once. Check that the first panel shows the solar plan with net metering at 2 challenged and 2 supported.
