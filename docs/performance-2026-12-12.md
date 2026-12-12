# Local server baseline, 2026-12-12

Measured at d330c8ae on an i5-3320M with four logical CPUs. Reproduce with

    node tools/load-test.mjs --steps=2,12 --seconds=20 --ack-delay=100

Each row covers one 20-second match window on loopback with synthetic clients and a 100 ms snapshot acknowledgement delay. This delay ages delta baselines. It does not simulate internet jitter or packet loss.

| Clients + bots | Ticks/s | Tick p95 / p99 / max (ms) | Snapshot gap p99 (ms) | Payload KB/s per client | Estimated total outbound Mbps on wire |
|---|---:|---:|---:|---:|---:|
| 2 + 7 | 60 | 1.22 / 1.91 / 8.3 | 46.3 | 4.03 | 0.101 |
| 12 + 0 | 60 | 1.43 / 1.87 / 5.3 | 50.3 | 4.32 | 0.633 |

All 3,600 sampled full-room snapshots were deltas averaging 149.2 bytes. Self state averaged 76.5 bytes. Both runs stayed below the 16.7 ms simulation budget even at peak. Keep the wire format unchanged pending evidence of bandwidth pressure.

Next, compare low-quality browser frame times offline and online on the same map. Record snapshot arrival gaps alongside frame times to check whether the longer intervals coincide with visible stalls. These short server runs establish neither browser FPS nor sustained hosting capacity.

## Chrome on Drydock

Headless Chrome, low preset, 1366 x 768, pixel ratio 1. Used tools/bench-gpu.mjs against an isolated local server with --maps=drydock --quality=low --repeat=1 and the default seven bots or dummies. One run per scenario. Chrome paced most frames near 40 FPS.

| Scenario | Mean FPS | 1% low FPS | GPU ms | World ms | Post ms | Longest frame ms |
|---|---:|---:|---:|---:|---:|---:|
| Match (--mode=match --samples=2 --seconds=6) | 35.9 | 19.6 | 21.76 | 11.62 | 7.42 | 74 |
| Practice (--mode=views --spots=1 --headings=3 --frames=100) | 36.3 | 17.7 | 19.11 | 9.31 | 7.55 | 74 |

The match used the original build and practice used the updated compass. Camera movement and player activity differ. These samples cannot establish an FPS gain from the HUD change.

For the match, sampled game.netstats before and after each window in a temporary benchmark copy. Snapshot counts rose by 181 and 182. Neither starvedFrames nor heldFrames increased over 198 and 235 frame intervals. This local match had no artificial latency and was separate from the server benchmark. It does not establish how interpolation behaves on a public connection.

Both scenarios logged zero page errors. Each run exceeded the 16.7 ms GPU budget for 60 FPS. A pass breakdown alone cannot explain the longest frames.

## Low preset bloom

Measured on the same HD 4000 before the switch to runner-only testing. In one initial comparison, disabling bloom brought the post pass from 7.48 to 4.21 ms on Drydock and from 7.78 to 4.53 ms on Beacon Point. The old estimate of less than 1 ms for bloom did not hold here.

Low now draws the two levels at quarter and eighth resolution. Both dimensions halve, so this cuts the pixels in the bloom pyramid by about 75%. Threshold, strength, grain, anti-aliasing and the full-resolution scene are unchanged. The slightly wider glow can change the appearance of small highlights. Medium and higher still start at half resolution.

The table compares the old and new starting levels on the same build before the Beacon geometry edits. Each row is the median of two runs from two spawns at four headings each, with 64 measured frames per heading. Use `--maps=drydock,beacon --quality=low --repeat=2 --spots=2 --headings=4 --frames=64 --exp=tune:bloomStart=0,base` with the benchmark above.

| Map | Post ms before / after | Total GPU ms before / after | Mean FPS before / after |
|---|---:|---:|---:|
| Drydock | 7.45 / 6.13 | 19.90 / 18.94 | 38.6 / 38.5 |
| Beacon Point | 7.80 / 6.42 | 20.65 / 19.31 | 39.75 / 39.9 |

Post-processing took about 18% less GPU time. There was no clear change in FPS under Chrome's pacing. Neither map reached a 16.7 ms GPU frame. Software WebGL on a hosted runner is useful for correctness and visual tests only. Its timing cannot be compared to these numbers.
