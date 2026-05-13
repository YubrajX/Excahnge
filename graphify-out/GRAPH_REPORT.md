# Graph Report - .  (2026-05-04)

## Corpus Check
- Corpus is ~10,188 words - fits in a single context window. You may not need a graph.

## Summary
- 110 nodes · 161 edges · 17 communities (10 shown, 7 thin omitted)
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 5 edges (avg confidence: 0.8)
- Token cost: 500 input · 100 output

## Community Hubs (Navigation)
- [[_COMMUNITY_Community 0|Community 0]]
- [[_COMMUNITY_Community 1|Community 1]]
- [[_COMMUNITY_Community 2|Community 2]]
- [[_COMMUNITY_Community 3|Community 3]]
- [[_COMMUNITY_Community 4|Community 4]]
- [[_COMMUNITY_Community 5|Community 5]]
- [[_COMMUNITY_Community 6|Community 6]]
- [[_COMMUNITY_Community 7|Community 7]]
- [[_COMMUNITY_Community 8|Community 8]]
- [[_COMMUNITY_Community 9|Community 9]]
- [[_COMMUNITY_Community 10|Community 10]]
- [[_COMMUNITY_Community 16|Community 16]]

## God Nodes (most connected - your core abstractions)
1. `$()` - 23 edges
2. `MatchingEngine` - 13 edges
3. `OrderBook` - 12 edges
4. `TradeHistory` - 10 edges
5. `formatNum()` - 9 edges
6. `PriceFeed` - 8 edges
7. `loadPairs()` - 6 edges
8. `updateAvailable()` - 6 edges
9. `PriceSimulator` - 6 edges
10. `subscribeToPair()` - 5 edges

## Surprising Connections (you probably didn't know these)
- `checkPriceAlerts()` --calls--> `isDBConnected()`  [INFERRED]
  server.js → src/db/connection.js
- `startServer()` --calls--> `connectDB()`  [INFERRED]
  server.js → src/db/connection.js
- `persistUserBalances()` --calls--> `isDBConnected()`  [INFERRED]
  src/data/users.js → src/db/connection.js
- `persistAllDirtyUsers()` --calls--> `isDBConnected()`  [INFERRED]
  src/data/users.js → src/db/connection.js
- `loginUser()` --calls--> `isDBConnected()`  [INFERRED]
  src/data/users.js → src/db/connection.js

## Communities (17 total, 7 thin omitted)

### Community 0 - "Community 0"
Cohesion: 0.15
Nodes (11): creditFunds(), getOrCreateUserSync(), loginUser(), persistAllDirtyUsers(), persistUserBalances(), unlockFunds(), connectDB(), isDBConnected() (+3 more)

### Community 4 - "Community 4"
Cohesion: 0.29
Nodes (10): $(), buildPairDropdown(), initDepthChart(), loadAlerts(), loadLeaderboard(), loadPairs(), populateAlertPairs(), updateMarketsPage() (+2 more)

### Community 5 - "Community 5"
Cohesion: 0.27
Nodes (7): formatCompact(), loadAllOrders(), renderOrderBook(), showToast(), showTradeMatchBanner(), updateDepthChart(), updateStatsBar()

### Community 7 - "Community 7"
Cohesion: 0.43
Nodes (7): addTradeRow(), fetchPortfolio(), formatNum(), updateAvailable(), updateBalanceDisplay(), updateOpenOrders(), updateOrderTotal()

### Community 9 - "Community 9"
Cohesion: 0.67
Nodes (3): initChart(), subscribeToPair(), updateOrderButton()

## Knowledge Gaps
- **3 isolated node(s):** `Order Book UI`, `Trading Chart`, `Portfolio Sidebar`
  These have ≤1 connection - possible missing edges or undocumented components.
- **7 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `$()` connect `Community 4` to `Community 9`, `Community 5`, `Community 7`?**
  _High betweenness centrality (0.018) - this node is a cross-community bridge._
- **What connects `Order Book UI`, `Trading Chart`, `Portfolio Sidebar` to the rest of the system?**
  _3 weakly-connected nodes found - possible documentation gaps or missing edges._