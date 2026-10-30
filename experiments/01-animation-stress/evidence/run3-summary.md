| run | slots | frames sent | sent/s | key updates/s p50 | min | strip updates/s | hold p95/max (camera frames @30fps) | distinct IDs across keys (max) | decode valid min | key(0,0) latency vs reference (ms, p50) | drain after stop (s) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| drain-keys60-tex | 36 | 593 | 64.7 | 21.16 | 20.51 |  | 2/3 | 5 | 0.989 | 0 | 13.73 |
| sustain-keys15-tex | 36 | 228 | 16.1 | 14.86 | 14.36 |  | 3/4 | 4 | 0.993 | -71.09 | 0.07 |
| sustain-keys20-tex | 36 | 296 | 20.8 | 16.41 | 15.99 |  | 3/4 | 5 | 0.998 | -10.81 | 2.19 |
| sustain-keys25-tex | 36 | 375 | 26.5 | 15.25 | 14.54 |  | 3/75 | 5 | 0.995 | -305.26 | 1.14 |
| flat-keys30 | 36 | 303 | 32.9 | 21.09 | 20 |  | 2/3 | 4 | 0.993 | 102.44 | 1.66 |
| hwonly-keys30-tex | 36 | 302 | 32.9 | 21.05 | 19.85 |  | 2/3 | 5 | 0.989 | 86.15 | 2.04 |
| all10-tex-fresh | 42 | 101 | 11.0 | 9.93 | 9.93 | 10.04 | 4/5 | 5 | 0.993 | -72.23 | 0.15 |
| drain-keys60-flat | 36 | 606 | 66.4 | 23.87 | 22.23 |  | 2/3 | 5 | 0.985 | 8.41 | 11.54 |
