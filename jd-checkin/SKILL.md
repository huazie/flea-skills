---
name: jd-checkin
description: |
  京东京豆每日自动签到助手。基于 Playwright 有头浏览器 + 原生持久化 profile
  （Chrome 自身保管登录态，与「正常 Chrome 一直登录」同机制，无需导出/续期 cookies.json），
  在同一会话里串行完成两个签到点：
  1) https://bean.jd.com/myJingBean/list 点击「签到领京豆」按钮；
  2) https://home.jd.com/ 顶部「签到领京豆」卡片，按钮文案为「领取」/「立即签到」则点击领取，为「赚更多」则跳过。
  脚本幂等（今日已领取 / 已签到则跳过）。触发词："京东签到"、"京东京豆签到"、"JD 签到"、
  "jd checkin"、"签到领京豆"、"京东每日签到"。
version: "1.0.0"
license: MIT
---

# 京东京豆每日自动签到

用 Playwright **有头浏览器** 复用**专属持久化 profile**（`<技能目录>/chrome-profile`）携带登录态，
在同一浏览器会话里串行完成两个签到点：

1. **京豆中心**：`https://bean.jd.com/myJingBean/list`，点击「签到领京豆」按钮；
2. **网页端天天签到**：`https://home.jd.com/` 顶部「我的京东」钱包区「签到领京豆」卡片，
   - 按钮文案为「**领取**」/「**立即签到**」→ 点击领取；
   - 按钮文案为「**赚更多**」（或已领取/明日再来等）→ 今日已签到，跳过。

脚本**幂等**：今日已签到/已领取会直接跳过；两个签到点共用同一 profile、同一会话串行执行，不并行。

## 登录态策略（原生 profile 模式）

- 脚本启动系统 Chrome 时指定一个**专属的持久化 profile 目录**（`chrome-profile/`），Chrome 用自身
  持久化 + App-Bound 加密把京东登录态存在该目录里，与「你正常用 Chrome 一直登录着京东」是同一机制。
- 只要始终复用**同一 profile 路径 + 真实 Chrome**，登录态就长期有效，**无需反复导出 / 续期**。
- 该 profile 独立于你日常使用的 Default profile，互不干扰，也不会和正在运行的 Chrome 抢锁。
- 首次需运行一次登录助手 `node scripts/login.mjs` 登录一次；之后每日签到直接复用。
- 登录态过期后重新运行一次 `node scripts/login.mjs` 即可。

## 安装依赖（首次）

本技能不随附 `node_modules`。首次使用前需在**技能目录**安装 Playwright（浏览器复用系统已装 Chromium：

```powershell
cd <技能目录>
npm install playwright
```

> 无需重复下载浏览器：脚本会先尝试系统 Chrome（channel:'chrome'），失败自动回退到 Playwright 自带
> Chromium（本机已装于 `C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1243`）。

## 前置条件（一次性）

- **首次运行登录助手**：`node scripts/login.mjs`，在打开的浏览器里登录京东（含滑块/验证码）。
  登录态会被 Chrome 持久化保存到 `chrome-profile/`，之后无需再手动导出。
- 判定以页面为准：停留 `bean.jd.com/myJingBean/list` 且能看到「我的京豆 / 签到领金豆」模块视为已登录；
  被重定向到 `passport.jd.com` / 页面出现「请登录 / 登录 / 扫码登录」视为未登录。

## 判定规则（checkin.mjs）

两个签到点串行执行：先京豆中心，后网页端 home.jd.com；登录失效则直接报 `NEED_LOGIN`，
不再尝试网页端。每个签到点各自幂等判定，任一处本次成功即整体 `SUCCESS`。

### 京豆中心（bean.jd.com）

按以下优先级判定，避免误点 / 误判：

1. **未登录 / 登录失效**（被重定向到 passport.jd.com）→ 退出码 3（`NEED_LOGIN`），提示运行 login.mjs，不重试。
2. **今日已签到 / 已领取** → 退出码 0（`ALREADY`），幂等跳过，不点击。
   - 实测 DOM（2026-12-02 校正）：签到组件 `#bean-sign-component` 的进度条含三个节点：
     `.node.prev`（文案「昨天」/「连签N天」）、`.node.current`（文案「今天」）、`.node.next`（文案「明天」）。
     - **只有 `.node.current` 才是「今天」**：今日已签时它带 `sign-in` 类、文案变「连签N天」；未签时是
       `continuity-no-sign`、文案「今天」。
     - ⚠️ 旧规则误把 `.node.prev.sign-in`（昨天的连签记录，只要昨天签过就长期存在）当成今日已签，导致
       2026-12-02 误判跳过。现已改为只认 `.node.current.sign-in`，文案兜底也限定在 `.node.current` 内。
   - ⚠️ 组件是异步渲染（2026-12-06 实测：4s 时只有空组件，约 10s 才有 `.node.current` 和图片按钮），
     脚本轮询至多约 21s 再判定，固定只等 4s 会误报 `no_sign_button`。
3. **找到签到按钮** → 点击，等待页面反馈。按钮是**图片按钮**：`<div class="btn"><img class="img"></div>`,
   文案画在图片里（无 DOM 文本）。未签到时 img src 含 `84199557f1deec98`；已签到时换成
   `db52155f1280125c`。脚本定位 `#bean-sign-component .btn img.img` 并点击其父容器 `.btn`。
4. **点击成功** → 页面出现「签到成功 / 开心收下」或节点变为 `sign-in`，退出码 0（`SUCCESS`）。
5. 其他异常（按钮未找到 / profile 被占用 / 被风控拦截）→ 退出码 1（`FAILED | <reason>`）。

### 网页端（home.jd.com，2026-12-05 实测）

DOM：顶部「我的京东」钱包区 `<div class="_bottomBarCard_*">` 含「签到领京豆 / 做任务赚更多京豆」，
按钮为 `<button class="_actionBtn_* _checkInBtn_*">`。class 带构建哈希，脚本只用 class 前缀
（`[class*="_checkInBtn"]` / `[class*="_bottomBarCard"]`）+ 邻近「签到领京豆」文案定位，不写死完整类名。

1. 按钮文案「赚更多」/「已领取」/「明日再来」→ 今日已签到，跳过（`ALREADY`）；
2. 按钮文案含「领取」或「立即签到」→ 点击，出现「领取成功 / 签到成功」或按钮变为「赚更多」→ `SUCCESS`；
3. 按钮文案无法识别 → 不点击，保存快照，`FAILED | web_unknown_button`；
4. 找不到按钮 → `FAILED | web_no_sign_button`；点击后无成功标识 → `FAILED | web_no_success_signal`。
5. ⚠️ 已登录时顶部仍可能长期显示「你好，请登录」占位（2026-12-06 实测），不能仅凭该文案判定未登录；
   只有跳转登录站，或卡片等待超时后仍同时出现登录引导且无签到卡片，才报 `NEED_LOGIN`。

## 退出码与结果行

脚本结尾打印 `[RESULT] <KIND> | bean=<种类>,web=<种类>` 行，供上层自动化读取。
detail 里 `bean=` 为京豆中心、`web=` 为网页端 home.jd.com，种类为 `SUCCESS/ALREADY/FAILED/NEED_LOGIN/SKIPPED`。
整体 KIND 汇总规则：任一处 `NEED_LOGIN` → `NEED_LOGIN`；任一处 `SUCCESS` → `SUCCESS`；
两处都 `ALREADY` → `ALREADY`；否则 `FAILED`。

| 退出码 | KIND | 含义 |
|---|---|---|
| 0 | `SUCCESS` | 两个签到点中至少一个本次签到/领取成功 |
| 0 | `ALREADY` | 今日两处都已签到/已领取，幂等跳过 |
| 3 | `NEED_LOGIN` | 登录态失效 / 未登录，需人工 login.mjs |
| 1 | `FAILED \| no_sign_button` | 京豆中心未找到签到按钮（保留快照） |
| 1 | `FAILED \| no_success_signal` | 京豆中心点击后未检测到成功标识 |
| 1 | `FAILED \| web_no_sign_button` | 网页端未找到签到卡片按钮 |
| 1 | `FAILED \| web_unknown_button` | 网页端按钮文案无法识别（未点击，保留快照） |
| 1 | `FAILED \| web_no_success_signal` | 网页端点击后未检测到成功标识 |
| 1 | `FAILED \| profile_locked` | profile 被占用，关残留 Chrome |
| 1 | `FAILED \| ...` | 其他异常 |

## 文件结构

```
jd-checkin/
├── SKILL.md
├── package.json
├── .gitignore            # 忽略 node_modules / logs / chrome-profile
├── chrome-profile/       # Chrome 持久化登录态（敏感，已被 .gitignore 忽略）
├── scripts/
│   ├── checkin.mjs       # 签到主脚本（有头系统 Chrome + 持久化 profile，幂等）
│   └── login.mjs         # 一次性登录助手（有头，在 profile 中登录一次）
├── logs/                 # 运行日志与调试快照（已被 .gitignore 忽略）
```

## 环境约定（本机自动化）

- Node.js 在 PATH，Playwright 安装在技能目录 node_modules。
- 自动化调用 checkin.mjs 时应在一次进程内完成，并关闭会终止 GUI 子进程的沙箱/受限执行模式 ——
  脚本使用有头浏览器。
- 严禁设置 `HEADLESS=1`（京东对无头浏览器风控更严），严禁改用 curl / 直接调签到接口。
- 登录态存于 `<技能目录>/chrome-profile`。
- 10:30 主任务与 22:30 兜底任务共享同一 profile，**不要并行运行**。
