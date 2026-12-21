# Balance report

1000 runs per row, bot samples 10, servers 1–3, 15 threads.

### script-kiddie

1000 runs. Median nodes breached: 11.

| | N1 | N2 | N3 | N4 | BOSS | target |
|---|---|---|---|---|---|---|
| Server 1 | 100% | 100% | 100% | 100% | 93% | 80%–95% ✓ |
| Server 2 | 93% | 93% | 93% | 93% | 59% | 40%–65% ✓ |
| Server 3 | 55% | 50% | 43% | 38% | 14% | 15%–35% ▼ |

- Dead in the first two nodes: 0% (target ≤ 3%) ✓
- Executes per breached node: 1.66 (target 1.6–2.8) ✓
- One-shot nodes: 58% (target 10%–45%) ▲
- Most common deaths (server.node): 2.5 34%, 3.5 24%, 3.3 7%, 1.5 7%, 3.2 5%
- Executes landed with: full 22%, small 18%, four 14%, twopair 13%, large 11%, three 11%, pair 6%, yacht 4%, none 1%

### script-kiddie (classic v1 scoring)

1000 runs. Median nodes breached: 15.

| | N1 | N2 | N3 | N4 | BOSS | target |
|---|---|---|---|---|---|---|
| Server 1 | 100% | 100% | 100% | 100% | 100% | 80%–95% ▲ |
| Server 2 | 100% | 100% | 100% | 100% | 96% | 40%–65% ▲ |
| Server 3 | 92% | 90% | 89% | 88% | 66% | 15%–35% ▲ |

- Dead in the first two nodes: 0% (target ≤ 3%) ✓
- Executes per breached node: 1.33 (target 1.6–2.8) ▼
- One-shot nodes: 76% (target 10%–45%) ▲
- Most common deaths (server.node): 3.5 22%, 3.1 4%, 2.5 4%, 3.2 2%, 3.3 2%
- Executes landed with: none 100%

### pen-tester

1000 runs. Median nodes breached: 9.

| | N1 | N2 | N3 | N4 | BOSS | target |
|---|---|---|---|---|---|---|
| Server 1 | 99% | 95% | 94% | 93% | 60% | 60%–78% ▼ |
| Server 2 | 60% | 58% | 58% | 55% | 24% | 22%–40% ✓ |
| Server 3 | 19% | 14% | 11% | 8% | 3% | 6%–18% ▼ |

- Dead in the first two nodes: 5% (target ≤ 6%) ✓
- Executes per breached node: 1.98 (target 1.8–2.8) ✓
- One-shot nodes: 39% (target 8%–35%) ▲
- Most common deaths (server.node): 1.5 33%, 2.5 32%, 3.2 5%, 3.5 5%, 3.1 4%
- Executes landed with: full 17%, small 17%, twopair 16%, three 15%, pair 14%, four 11%, large 8%, yacht 2%, none 1%

### pen-tester (classic v1 scoring)

1000 runs. Median nodes breached: 14.

| | N1 | N2 | N3 | N4 | BOSS | target |
|---|---|---|---|---|---|---|
| Server 1 | 100% | 100% | 100% | 100% | 96% | 60%–78% ▲ |
| Server 2 | 96% | 96% | 96% | 96% | 81% | 22%–40% ▲ |
| Server 3 | 74% | 71% | 67% | 62% | 28% | 6%–18% ▲ |

- Dead in the first two nodes: 0% (target ≤ 6%) ✓
- Executes per breached node: 1.48 (target 1.8–2.8) ▼
- One-shot nodes: 65% (target 8%–35%) ▲
- Most common deaths (server.node): 3.5 33%, 2.5 15%, 3.1 7%, 3.4 5%, 3.3 4%
- Executes landed with: none 100%

### black-hat

1000 runs. Median nodes breached: 4.

| | N1 | N2 | N3 | N4 | BOSS | target |
|---|---|---|---|---|---|---|
| Server 1 | 99% | 94% | 88% | 85% | 40% | 40%–60% ✓ |
| Server 2 | 39% | 37% | 36% | 32% | 12% | 10%–25% ✓ |
| Server 3 | 9% | 6% | 3% | 2% | 0% | 2%–10% ▼ |

- Dead in the first two nodes: 6% (target ≤ 10%) ✓
- Executes per breached node: 2.21 (target 2–3) ✓
- One-shot nodes: 27% (target 5%–30%) ✓
- Most common deaths (server.node): 1.5 45%, 2.5 20%, 1.3 6%, 1.2 5%, 3.2 4%
- Executes landed with: three 18%, pair 17%, twopair 16%, small 14%, full 14%, four 11%, large 7%, yacht 2%, none 1%

### black-hat (classic v1 scoring)

1000 runs. Median nodes breached: 9.

| | N1 | N2 | N3 | N4 | BOSS | target |
|---|---|---|---|---|---|---|
| Server 1 | 100% | 89% | 77% | 74% | 56% | 40%–60% ✓ |
| Server 2 | 56% | 55% | 54% | 53% | 35% | 10%–25% ▲ |
| Server 3 | 30% | 26% | 22% | 19% | 4% | 2%–10% ✓ |

- Dead in the first two nodes: 11% (target ≤ 10%) ▲
- Executes per breached node: 1.97 (target 2–3) ▼
- One-shot nodes: 45% (target 5%–30%) ▲
- Most common deaths (server.node): 2.5 19%, 1.5 17%, 3.5 15%, 1.3 12%, 1.2 11%
- Executes landed with: none 100%

### nation-state

1000 runs. Median nodes breached: 4.

| | N1 | N2 | N3 | N4 | BOSS | target |
|---|---|---|---|---|---|---|
| Server 1 | 99% | 97% | 92% | 85% | 27% | 20%–40% ✓ |
| Server 2 | 24% | 20% | 18% | 13% | 3% | 3%–12% ▼ |
| Server 3 | 2% | 1% | 1% | 0% | 0% | 0%–5% ✓ |

- Dead in the first two nodes: 3% (target ≤ 15%) ✓
- Executes per breached node: 1.87 (target 1.8–2.6) ✓
- One-shot nodes: 34% (target 3%–30%) ▲
- Most common deaths (server.node): 1.5 59%, 2.5 10%, 1.4 7%, 1.3 5%, 2.4 4%
- Executes landed with: pair 26%, twopair 18%, three 17%, small 17%, full 9%, four 5%, large 5%, none 2%, yacht 1%

### nation-state (classic v1 scoring)

1000 runs. Median nodes breached: 0.

| | N1 | N2 | N3 | N4 | BOSS | target |
|---|---|---|---|---|---|---|
| Server 1 | 0% | 0% | 0% | 0% | 0% | 20%–40% ▼ |
| Server 2 | 0% | 0% | 0% | 0% | 0% | 3%–12% ▼ |
| Server 3 | 0% | 0% | 0% | 0% | 0% | 0%–5% ✓ |

- Dead in the first two nodes: 100% (target ≤ 15%) ▲
- Executes per breached node: 0.00 (target 1.8–2.6) ▼
- One-shot nodes: 0% (target 3%–30%) ▼
- Most common deaths (server.node): 1.1 100%
- Executes landed with: none 100%
