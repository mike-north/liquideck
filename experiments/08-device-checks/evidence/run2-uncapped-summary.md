| phase | keys | slices | fps | cap | sent img/s | seen changes/s per control (median) | drain after stop, median / max |
|---|---|---|---|---|---|---|---|
| free-k1-f16 | 1 | 0 | 16 | 1000 | 16 | 18.8 | 272 / 272 ms |
| free-k36s6-f16 | 36 | 6 | 16 | 1000 | 667 | 19 | 237 / 3705 ms |
| free-k36s6-f20 | 36 | 6 | 20 | 1000 | 821 | 21.4 | 260 / 4499 ms |
| free-k36s6-f24 | 36 | 6 | 24 | 1000 | 999 | 22.2 | 325 / 361 ms |
| free-k36s6-f32 | 36 | 6 | 32 | 1000 | 1297 | 19.9 | 755 / 791 ms |
| free-k18-f32 | 18 | 0 | 32 | 1000 | 564 | 22.2 | 257 / 292 ms |
| free-k27-f32 | 27 | 0 | 32 | 1000 | 840 | 22.4 | 265 / 288 ms |
