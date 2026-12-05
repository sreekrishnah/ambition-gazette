# An outside agent reading the same graph

The committed `graph-store/` is a context layer any agent can read, with no API, schema or login: Relate serves it over MCP. This is the part of the project that is about "connected context" rather than the web app.

## Setup (one line)

```bash
claude mcp add relate-reality -- relate serve --database graph-store --mcp stdio
```

Install the `relate` CLI first ([relatedb.ai/docs/get-started/install](https://relatedb.ai/docs/get-started/install)). The store holds 4 real-news starter plans (solar, AI jobs, fintech, EV charging), 89 real articles published 15 to 30 Nov 2026, and 12 curated market factors.

## Three questions to ask the agent, and the Cypher behind each

These are the queries I ran against the committed store with `relate -d` to check they work. An agent will usually write something close; the point is that it can, with nothing but the store.

**1. "Which of my assumptions are really the same bet?"**

```cypher
MATCH (a:Assumption)-[:COVERS]->(m:MarketFactor)<-[:COVERS]-(b:Assumption)
WHERE a.id < b.id
RETURN a.statement AS a, b.statement AS b, m.name AS factor
```

Returns pairs such as the AI-jobs plan's "hiring junior engineers" and "Python and PyTorch stay in demand", both resting on *Hiring Market, Skills Demand & Wages*.

**2. "What if import duties change? Who is exposed, and how strongly?"**

```cypher
MATCH path = (r:MarketFactor {id: 'mf_trade_tariffs'})-[:PROPAGATES_TO*0..3]->(c:MarketFactor)
MATCH (c)<-[:COVERS]-(a:Assumption)<-[:DEPENDS_ON]-(amb:Ambition)
RETURN amb.title AS plan, a.statement AS assumption, c.name AS reaches,
       length(path) AS hops, [x IN relationships(path) | x.weight] AS weights
```

Bind `path` to the propagation part only (two `MATCH` clauses, as above); if the `COVERS` hop is inside the path, hop counts come out one too high and the last weight is null. Multiply the weights for a strength (0.85 for duties to component prices). The same logic ships as `npm run graph:shock -- mf_trade_tariffs` and `GET /api/graph/shock`.

**3. "What evidence says my net-metering assumption is wrong, and who reported it?"**

```cypher
MATCH (d:Development)-[t:TESTS]->(a:Assumption)<-[:DEPENDS_ON]-(amb:Ambition)
OPTIONAL MATCH (d)-[:CITED_BY]->(s:Source)
RETURN d.headline AS headline, t.effect AS effect, a.statement AS assumption, s.publisher AS outlet
```

## What this does and does not show

- It shows that the context is queryable by an agent with no integration work. A judge can inspect it the same way.
- It shows the stored path itself (verdict, event, source, assumption, ambition) as the thing an agent reads; [`WHY_A_GRAPH.md`](WHY_A_GRAPH.md) says why that matters.
- I ran the three queries through the `relate` CLI on a copy of the store. I did not run a full agent session over MCP in this repository, so the agent's own phrasing of each query is untested.
