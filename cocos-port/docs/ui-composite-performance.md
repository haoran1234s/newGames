# f27e280 draw-call follow-up

Numbers below are planning estimates, not simulator measurements. Baselines are the modal draw-call counts from both pairs in the supplied `f27e280-perf-evidence.zip`. The ranges subtract only submissions or batch breaks plausibly removed by the changes; they depend on atlas packing, glyph batching, reward state and the native friends surface. Never use these numbers to sign off on the gate.

| Surface | main | f27e280 | New source estimate | Basis |
|---|---:|---:|---:|---|
| Home | 30 | 32 | 27–29 | Paper, logo and pond back become one submission; each shortcut's standalone icon goes into its card. |
| Tutorial | 48 | 50 | 44–47 | Trace showed three shell runs; now one, also enclosing the badges and tape previously drawn between labels. |
| Settled win | 55 | 64 | 48–54 | The trace has **one** standalone result shell and one gameplay board. Replace that legacy shell, the dimming layer and outer sparkles with one settled overlay, while keeping the live board behind it. Stop restoring the gameplay HUD and inactive item controls; group reward chips, icons and text. |
| Shop | 35 | 36 | 24–29 | Composite stock or discounted row backgrounds with the screen; group live offer icons and labels. |
| Check-in | 77 | 84 | 72–77 | One card contains the tape, seven cell backgrounds, and visible action backgrounds; icons and text stay live. |
| Codex | 63 | 89 | 61–65 | Trace showed 12 tile runs interleaved with 12 tile-decoration Graphics runs. Replace them with a contiguous tile pass and atlas-compatible avatars. Results still depend on glyphs and special avatars. |
| Stickers | 25 | 36 | 24–27 | One common board and one contiguous tile run; decorations baked into owned/locked tiles. |
| Friends entry | 20 | 65 | 17–22 with native slot | Remove live map (42–43 submissions before rank content in the separate trace); replace map with striped paper; combine card, tab, close and progress surface. The standalone entry trace was 95/50, not 65/20, and included main-domain avatars, so this estimate cannot be applied when simulated rows are shown. |
| Daily switch | 74 | 107 | 55–64 | Same backdrop and card savings; shells/medals/avatars share a page. Labels, clipping and reward badges still cost draws. |
| Daily scroll | 63 | 103 | 51–60 | Same as switch, and fewer per-avatar texture switches. |
| Profile entry | 44 | 45–46 | 36–41 | Home savings plus a single composite around the live avatar and content; button fills and close are baked. |
| Share export | 30 | 32 | 27–29 for underlying home | Evidence sampled home while exporting. Unchanged: native share delivery and the separate offscreen export draw. |

For ranking, verify both successful native slot allocation and simulator fallback. Test tab switches, scrolling and release to map. For the collection screens, check partially populated pages, locked and owned stickers, all sign states, both shop layouts and a purchased row. For win, sample the reveal window and the first fully settled frame, with no-piggy/with-piggy rewards and the friend-surpass slot. Existing level, ranking, and save rules are unchanged.

Rebuild with Creator 3.8.8, run `node tools/prepare-wechat-cloud.js`, and repeat the identical matrix against main on WeChat DevTools RC 2.02.2611301 / base library 3.18.1. Capture first-open as well as settled texture residency. No visual, FPS, heap, draw-call or package-size gate is certified by local unit tests.
