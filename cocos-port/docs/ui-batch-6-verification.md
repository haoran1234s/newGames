# Batch 6 verification — 团子乐园

Compare at 375×667 logical size (approved PNGs are 750×1334) against [group 18](ui-mockups/README.md#18-团子乐园). Unlock level 2 and open 团子乐园 from the home shortcut or the level-map house. First entry grants three Lv1 cats. A fixture below means local verification only; there is no new URL parameter, global, or debug flag.

| Approved frame | Capture |
|---|---|
| `18-01_garden_map.png` | Open the island. For matched counts, populate board and residents as pictured; level and capacity are derived, not forced. |
| `18-02_garden_coins.png` | House a doll, allow income to accrue, reopen the island, then tap the gold bubble. For a repeatable +24, set `pending: 24` and a current `last` on a local save. Capture before tap and the resulting particles/coin increment. |
| `18-03_garden_workshop.png` | Tap 工坊 with dolls in the garden. The stage reflects the four highest tiers across board, basket and residents. |
| `18-04_garden_empty.png` | Use an already-visited local save with no board dolls, basket dolls or residents; enter 工坊. First entry cannot show this state because of the gift. |
| `18-05_garden_basket.png` | View a populated basket or seed 40 real doll records and bring more back from a round; confirm the overflow coin credit and real toast. To capture the short toast specifically over 工坊 as pictured, replay its normal toast event locally while on that tab (fixture). |
| `18-06_garden_merge.png` | Put the three gift cats on the board. Drag one into another with a third same-tier cat available, or tap 一键合成. Capture the targeting and level-up feedback. |
| `18-07_garden_order.png` | Match the current order with a board doll and compare before and after tapping the order row. A local save can specify a Lv2/3 order and its matching doll. Check the actual reward and next order. |
| `18-08_garden_residence.png` | Tap a board doll to open 入住小岛; fill an open zone and leave another locked to verify both row states. Check close, cancellation, and successful residence. |
| `18-09_garden_facilities.png` | Open 草莓花园 or tap 摆设施 with it selected; compare before placing a facility. |
| `18-10_garden_facility_set.png` | Spend 120 coins on 藤蔓秋千; compare the scene, 已摆放, capacity +4 and the feedback toast. |
| `18-11_garden_locked.png` | Tap locked 甜点广场 on the island (300 coins). |
| `18-12_garden_apartment_locked.png` | Tap 公寓 while locked (600 coins). |
| `18-13_garden_apartment.png` | Unlock the apartment and house dolls in it. A floor has four real resident slots. |
| `18-14_garden_build.png` | Keep 200 coins after unlocking, compare the available second-floor action, then build it. On a save with six or more floors, also check both page-arrow directions. |
| `18-15_garden_mushroom.png` | Tap locked 蘑菇林 (500 coins). |
| `18-16_garden_spring.png` | Tap locked 温泉湖 (2000 coins). |
| `18-17_garden_guide.png` | Tap 指南, check the six rows and live income, then return or tap 去捞团子. |
| `18-18_garden_shiny.png` | Merge three Lv2 dolls of the same kind for the first Lv3 of that kind; capture the short toast in 工坊 before it expires. Do not pre-seed the species' best tier to 3. |

For reproducible local screenshots only, back up storage and edit `tt_garden` in DevTools. Use the normal schema: `visited: true`; `slots` is a 28-entry row-major array (7×4, `null` for empty), `open` is the corresponding boolean array, `basket` is an array, and each doll is e.g. `{"id":"cat","tier":1}`. Zone entries have `open`, `facilities` (zero-based indexes), `floors` and `residents`. Order/reward rotation, merge destination and unlocked cells, production, prices and player coin balance remain game-owned. Do not instrument performance samples.

## Assets and texture accounting

All files below are `assets/game-art/art/atlas/ui/shell-<name>.png` with paired importer metadata, in the **game-art subpackage**. No main-package assets changed. Counts are exact source PNG bytes (not packaged bytes).

| New shell suffixes (all prefixed `garden-`) | Bytes in order |
|---|---:|
| apartment, board | 9,760; 15,092 |
| facility-0, facility-1, facility-2 | 3,990; 3,939; 3,790 |
| floor | 13,077 |
| guide-0, guide-1, guide-2, guide-3 | 4,299; 3,985; 3,983; 4,319 |
| lawn, locked-lavender, locked | 7,799; 8,128; 8,602 |
| map, paper, play, residence, resident, stage | 28,942; 36,415; 12,025; 55,355; 10,700; 28,899 |
| tab-active, tab, unlock | 3,449; 3,546; 13,516 |
| **New total (22)** | **283,610** |

| Compacted existing shell names | New bytes in order |
|---|---:|
| collection-album, collection-page, collection-piggy | 36,492; 24,891; 33,949 |
| collection-row-57-0, -1, -2, -3 | 4,395; 3,984; 4,089; 4,466 |
| collection-row-93-0, -1, -2 | 5,057; 4,719; 4,691 |
| collection-shop, collection-sign | 35,856; 35,375 |
| play-hud, play-pond, play-tools, play-tray | 15,330; 29,926; 10,856; 11,913 |
| **Compacted total (16)** | **265,989 (previously 336,911)** |

The horizontal sliced shells preserve both ends and full vertical gradient/depth. The center uses a two-texel strip; compare its subtle dithering in the real renderer. The residence card has centered tape and remains full-width, as do the shaped action buttons. Across old and new files the source PNG total is **1,616,513 B**. At four bytes per texel before atlas allocation/compression, the 16 compacted files drop from **22,312,448 B to 5,348,128 B**; the 22 new files account for **6,657,488 B**, for a net **10,306,832 B reduction** in source dimensions × RGBA8. This is not a measurement of GPU residency, dynamic atlas capacity, or JS heap.

## macOS acceptance

Build with Creator **3.8.8**, then run `node tools/prepare-wechat-cloud.js`. Check the produced files, not Creator's exit code alone; inspect PNG importer metadata and verify the left/right borders (and zero top/bottom borders) on sliced frames. Compare locked/unlocked garden states, garden-to-play and back transitions, plus the compacted gameplay and group 12–16 panel edges/gradients against their approved art. Keep the full simulator frame in captures to verify the native capsule does not cover header actions. Also check touch targets, apartment pagination, and that the original claw/BGM behavior is unchanged.

Use the same Mac and settings for uninstrumented `main` and feature builds in **WeChat DevTools RC 2.02.2611301 / base library 3.18.1**. Compare idle map/workshop, active merge and coin collection, residence, facilities and apartment transitions; record texture residency/atlas occupancy alongside **heap ≤18.2 MB**, no worse FPS or draw calls, and actual prepared **main package <4 MB**. Linux checks do not validate import, screen fidelity, package size, or runtime performance.
