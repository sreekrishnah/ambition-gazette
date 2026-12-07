# Demo video script (the video in this folder: `AmbitionGazette.mp4`, 1:59)

One real headline, followed along the real edges of the graph to a founder's plan, then the running app. Every node, edge and number comes from the real data (Mery George's reality graph: 29 nodes, 10 developments, 6 market factors, 3 assumptions, 1 ambition) or the committed store. Palette and font are the app's (cream, ink, burgundy, DM Sans). The video carries no links.

Narration: Sarvam `bulbul:v4-flash`, voice `shubh_en_narration`, played 25% faster. Scenes S01 to S03, S06 to S09 are animated cards built in HTML; S04, S05 and S10 use screenshots captured by clicking through the running app, with a drawn cursor and highlight rings on top.

| Scene | On screen | Narration |
|---|---|---|
| S01 The problem | Real headlines stream past, a counter reaches 1,007, one headline is highlighted | In one month, our graph held over a thousand real news developments. Most of them do not touch your plan. But one of them might quietly break it. Ambition Gazette finds that story, and shows the exact path from the headline to your goal. |
| S02 Meet Mery | Card for Mery George, rooftop solar founder, with her three assumptions | Meet Mery. She is launching a rooftop solar business in India, and her plan rests on three assumptions. |
| S03 The ripple | The headline travels AFFECTS, PROPAGATES_TO, COVERS through the real graph; the assumption turns Challenged, the ambition At risk | A new story lands: the United States proposes tariffs on fourteen economies, including India. Watch it travel. It hits import duties, ripples into component prices, and reaches the assumption Mery is betting on: import duty on solar modules will not rise sharply. That assumption turns challenged, and her plan turns at risk. |
| S04 The real app | Reality Graph Explorer; rings follow the words; click the challenged assumption, evidence panel opens and scrolls | This is the real app. Everything Mery sees is one connected map: world events, market factors, assumptions, her ambition, and her actions. Click any node, and the evidence behind it is one step away. |
| S05 The next step | Back to the overview; the recommended next action is highlighted | And it does not stop at a warning. It recommends the next step: add a net-metering fee scenario to every customer proposal. |
| S06 Every day tracked | Four real stories arrive day by day (22 to 25 Nov); the verdict goes from holding to unclear | Because it is a graph, it remembers time. It tracks every day, and connects events across days, weeks and months. Our intelligent layer analyses how they relate, and gathers them into one verdict. Here, four stories in four days turn net metering from holding, to unclear. |
| S07 Why a graph | One store holds news, decisions, evidence, plan and actions; SQL join per hop against `*0..2` in Cypher | One embedded Relate graph holds the news, every decision, the evidence, the plan and the actions. In SQL, tracing this path is a join per hop. Here, the hop count is a number in the pattern. |
| S09 Frugal by design | 1,007 developments shrink to 13.3%; 8 to 9 model assessments a day | It is also frugal. Of the one thousand and seven developments in the graph, only thirteen percent reach the language model, about eight or nine assessments a day for Mery. The graph filters out the rest first. |
| S08 Honest close | Three cards: news real, plans are starter plans, effects model-judged | The news is real. The plans are starter plans we wrote. A language model judged the effects, so read them as judgements, and check them against the sources. |
| S10 One workspace | Next Steps, Voice Recaps and Graph Explorer screenshots, then logo and name | All of it lives in one workspace: your next steps, your daily voice recaps, and the graph behind them. Ambition Gazette. Context, connected. |

## Where each number comes from

- 1,007 developments and 13.3% (Mery): `npm run eval:gate`, the 20 days up to 29 Nov 2026 ([EVIDENCE.md](EVIDENCE.md#the-relevance-gate-in-full)). 8 to 9 assessments a day per person is the same section's reading of that.
- The four stories in S06 are real articles in the committed store (timesofindia.indiatimes.com, thehindubusinessline.com, business-standard.com, livemint.com); the tally is the app's own count of supports and challenges per day.
- "Intelligent layer" in S06 means the model-judged effects plus the verdict aggregation in Cypher.
