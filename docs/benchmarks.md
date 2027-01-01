# Benchmark results

| Example | Possible solutions | Tried by the bees | True optimum (method) | Best seed | Worst seed | Optimum found | Median time |
|---|--:|--:|--:|--:|--:|--:|--:|
| `exams.nec` | 279,936 | 20,235 | 5 (brute force) | 5 | 5 | 20 / 20 | 43 ms |
| `knapsack.nec` | 65,536 | 60,916 | 242 (brute force) | 242 | 242 | 20 / 20 | 103 ms |
| `coloring.nec` | 1,048,576 | 9,055 | 4 (brute force) | 4 | 4 | 20 / 20 | 14 ms |
| `dorm.nec` | 1,048,576 | 32,096 | 5 (brute force) | 5 | 5 | 20 / 20 | 233 ms |
| `tsp.nec` | 2.4 × 10^18 | 80,069 | 3141.1 (Held-Karp) | 3141.1 | 3143.13 | 19 / 20 | 293 ms |

Measured with `npm run bench`: seeds 1 to 20, single thread, Node v24.12.0, AMD Ryzen 5 7535HS with Radeon Graphics.
