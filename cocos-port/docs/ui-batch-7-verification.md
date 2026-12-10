# Batch 7 — ranking, profile and share

Compare against the approved group 17, 19 and 20 images. Keep live names,
scores, dates, unlocks and rewards; use disposable local data or mock
provider responses for visual fixtures. No new debug flag was added.

| Approved image | Capture |
|---|---|
| `17-01_rank_friends.png` | Open 排行榜 in WeChat, tap 好友榜 with authorized friends. The native open-data slot remains platform-owned. |
| `17-02_rank_friends_local.png` | Open 好友榜 on Web or without the WeChat friend host. |
| `17-03_rank_world.png` | Tap 全服榜 with cloud available and actual returned entries. |
| `17-04_rank_world_retry.png` | Reject the cloud rank request in a disposable fixture, then restore it and tap retry. Offline without a provider is the simulated board, not a request failure. |
| `17-05_rank_daily.png` | Unlock level 5 and open 每日挑战 with populated data. |
| `17-06_rank_daily_loading.png` | In a fresh renderer, hold the daily-provider promise pending. |
| `17-07_rank_daily_empty.png` | Resolve the daily provider with an empty list (local simulation supplies bot rows by default). |
| `17-08_rank_daily_claim.png` | Seed eligible unclaimed prior-day results; confirm reward is granted once. |
| `17-09_rank_weekly_locked.png` | Open 手账周赛 before clearing level 10. |
| `17-10_rank_weekly_loading.png` | Clear level 10; hold the initial weekly-provider promise pending. |
| `17-11_rank_weekly_live.png` | Open the unlocked board; drag to the real top-eight boundary. |
| `17-12_rank_weekly_claim.png` | Use a save with unclaimed prior-week settlement; check payout, title, and sound. |
| `17-13_rank_daily_locked.png` | Open 每日挑战 before unlocking level 5. For the exact blank list fixture, also return no daily entries. |
| `19-01_profile_normal.png` | Open 我的信息 from home; verify outlined 换头像 and close badge. |
| `19-02_profile_connecting.png` | Hold a WeChat login/profile request pending. |
| `19-03_profile_avatar.png` | Open 换头像 with starter, unlocked and locked avatars; verify paging. |
| `19-04_profile_saving.png` | Hold the avatar save promise pending after selecting an unlocked avatar. |
| `20-01_share_home.png` | Invoke the native share menu on the home screen. |
| `20-02_share_win.png` | Invoke the native share menu on success. |
| `20-03_share_fail.png` | Tap 求助好友 on failure. |
| `20-04_share_friends.png` | Tap 分享卡 on the WeChat friend board. |
| `20-05_share_world.png` | Tap 分享卡 on the populated cloud world board. |
| `20-06_share_local.png` | Tap 分享卡 on a fallback simulated world board. |
| `20-07_share_daily.png` | Tap 分享卡 on the daily board; submit a result to include the self rank. |
| `20-08_share_weekly.png` | Tap 分享卡 on the locked weekly board. |

Compare the generated **500 × 400** image content, not the 750 × 1334
mockup's presentation margins or the platform's native share sheet. Verify
that WeChat and the browser can draw the actual packed logo/cat art, and
that native sharing still works when canvas export fails.

Five 2× slices under `game-art/art/shells/rank/`: `shell-rank-daily.png`
11,898 B; `shell-rank-paper.png` 31,362 B; `shell-rank-status.png` 8,984 B;
`shell-rank-tab-active.png` 8,413 B; `shell-rank-tab.png` 8,402 B.
Total 69,059 source bytes. No main-package textures added. Share art
reuses the existing UI logo and cat SpriteFrames. The claw and BGM are unchanged.

On macOS build with Creator 3.8.8 and run
`node tools/prepare-wechat-cloud.js`. Use WeChat DevTools RC 2.02.2611301
/ base library 3.18.1 for an uninstrumented comparison against main:
heap ≤ 18.2 MB, no FPS or draw-call regression, prepared main package
strictly < 4 MB. Measure ranking enter/switch/scroll, profile enter/paging
and share generation separately. The map backdrop plus rank use two
additional shell page groups relative to main, as does home plus profile
while profile is open. Verify actual generated page count, draw flushes,
and release following repeated open/close. No Linux visual or device
performance result establishes parity.
