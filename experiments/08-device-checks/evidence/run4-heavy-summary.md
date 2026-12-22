| phase | keys | slices | fps | cap | sent img/s | seen changes/s per control (median) | drain after stop, median / max |
|---|---|---|---|---|---|---|---|
| heavy-k1-f16 | 1 | 0 | 16 | 33 | 16 | 17.7 | 243 / 243 ms |
| heavy-stock-k27s6 | 27 | 6 | 16 | 33 | 517 | 17.9 | 200 / 237 ms |
| heavy-k36s6-f16 | 36 | 6 | 16 | 1000 | 658 | 17.4 | 375 / 411 ms |
| heavy-k36s6-f20 | 36 | 6 | 20 | 1000 | 807 | 15.2 | 3035 / 6431 ms |
| heavy-k36s6-f24 | 36 | 6 | 24 | 1000 | 975 | 14.4 | 5964 / 5964 ms |
| heavy-k36s6-f32 | 36 | 6 | 32 | 1000 | 1269 | 11.1 | 11103 / 18361 ms |
| heavy-k36s6-f24-30s | 36 | 6 | 24 | 1000 | 975 | 14.4 | 16227 / 16263 ms |
