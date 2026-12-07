# Judge walkthrough: see it working in five minutes

Three ways in, from least to most setup. None needs a Gemini key except where marked.

## 1. In the browser, nothing to install

Open the [browser demo](https://sreekrishnah.github.io/ambition-gazette/) (it works once the owner has enabled GitHub Pages; locally: `cd api && npm install && npm run demo:build && npm run demo:serve`, then http://localhost:8080). Relate runs as WebAssembly in the tab and rebuilds the graph from `demo/graph.json`.

1. Pick the solar plan and click the net-metering assumption. The verdict comes from a Cypher query shown on screen; each row is a real article with publisher and date.
2. Move the date back to 24 Nov. Later news disappears and the verdict changes. Same data, as of that day.
3. In the what-if panel choose *Import Duties, Tariffs and Customs Rules*. The query follows `PROPAGATES_TO` links, multiplies the weights and lists every assumption reached, across plans.

## 2. With the Relate CLI, against the committed store

Install the [`relate` CLI](https://relatedb.ai/docs/get-started/install), then from the repository root:

```bash
relate -d graph-store.rl "MATCH (a:Assumption)<-[t:TESTS]-(d:Development) RETURN a.statement, t.effect, d.headline LIMIT 10"
claude mcp add relate-reality -- relate serve --database graph-store --mcp stdio   # any agent can now query it
```

Or with Node 20 (`cd api && npm install`): `npm run graph:ask -- --dev dev_8079ea073c6d22f9` returns the plans that "Rooftop solar users face net metering charges" reaches, found from the headline's embedding and one traversal. `npm run graph:verdict` and `npm run graph:whatif` show the in-Relate verdict and a rolled-back what-if. [AGENT_DEMO.md](AGENT_DEMO.md) has three questions to put to an agent.

## 3. The full app

Needs a Gemini key; see the README's [Run the full app](../README.md#run-the-full-app). Sign in with the **Founder** or **Switcher** tab on the login page; [USE_CASES.md](USE_CASES.md) says what each screen should show. The briefing, the evidence ledger, a suggested next step and the "Why this action?" path all read the same Relate graph.

## What not to conclude from this

The committed store is real news judged against four plans we wrote, by a model whose judgements nobody outside the authors has labelled. The demo accounts' strongest matches were judged by hand when the model quota ran out (see the README's Scope and limits). The benchmark numbers are small samples we labelled ourselves.

Recording the video: [VIDEO_SCRIPT.md](VIDEO_SCRIPT.md).
