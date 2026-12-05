# flea-skills

[![CI](https://github.com/huazie/flea-skills/actions/workflows/ci.yml/badge.svg)](https://github.com/huazie/flea-skills/actions/workflows/ci.yml) [![Stars](https://img.shields.io/github/stars/huazie/flea-skills?style=flat-square&logo=github)](https://github.com/huazie/flea-skills/stargazers) [![License](https://img.shields.io/github/license/huazie/flea-skills?style=flat-square)](./LICENSE)

A collection of practical agent skills.

[中文说明 / Chinese Documentation](README.md)

## Skills

| Skill | Description | Path |
|-------|-------------|------|
| hexo-blog-starter | Hexo + GitHub/GitLab Pages personal blog scaffolding assistant | [hexo-blog-starter](./hexo-blog-starter) |
| release-version-analyzer | Analyze git commits to generate a structured release changelog | [release-version-analyzer](./release-version-analyzer) |
| juejin-daily-checkin | Juejin (juejin.cn) daily auto check-in + free lottery draw (free only, never spends ore) | [juejin-daily-checkin](./juejin-daily-checkin) |
| 51cto-checkin | 51CTO (blog.51cto.com) daily auto check-in, headed system Chrome + persistent profile reuses login state | [51cto-checkin](./51cto-checkin) |
| jd-checkin | JD JingBean daily auto check-in (bean center + web homepage), headed browser + persistent profile reuses login state | [jd-checkin](./jd-checkin) |

## Quick Start

### hexo-blog-starter

One-click scaffold for a Hexo-based personal blog, deployable to GitHub Pages or GitLab Pages:

**Highlights:**
- Scaffold a Hexo blog from scratch and deploy to **GitHub Pages** or **GitLab Pages**
- Initialize a Hexo project and configure CI/CD auto-deploy (GitHub Actions / GitLab CI)
- Answer questions about Hexo setup, themes, and deployment

**Supported platforms:**
- GitHub Pages (default) — deployed via GitHub Actions
- GitLab Pages — deployed via GitLab CI/CD

**Trigger words:** build a blog, create personal blog, Hexo setup, GitHub Pages blog, GitLab Pages blog

### release-version-analyzer

Analyze git commits since a specified base version and generate a structured Markdown release changelog (categorized into new features / improvements / bug fixes, with Chinese & English output):

**Highlights:**
- Generate a changelog over the commit range from a base ref (commit / tag / branch) to HEAD
- Auto-extract PR numbers, classify changes, and count commits
- Output Markdown ready to use as npm / GitHub Release body content

**Trigger words:** generate release notes, changelog, version summary, release notes

### juejin-daily-checkin

Juejin (juejin.cn) daily auto check-in + free lucky draw. Based on a persistent Chrome login session, it invokes the Growth API inside the browser / clicks the real page button. Idempotent and free-draw-only.

**Highlights:**
- Daily auto check-in (idempotent — skips if already signed, never requests twice)
- Daily free lucky draw (clicks only the real "免费抽奖" button, never `fetch POST lottery/draw`, never spends ore)
- Query and report check-in status, consecutive / cumulative days, and current ore balance

**Prerequisites:**
- Juejin login session stored in a persistent Chrome profile (default `~/.agent-browser/profiles/juejin`); log in once in a headed Chrome first
- Depends on the agent-browser managed Chrome and Node.js

**Usage:**
```bash
# Optional path overrides: JB_NODE / JB_AGENT_BROWSER / JB_SKILL_DIR
bash juejin-daily-checkin/scripts/run.sh
```

**Trigger words:** juejin check-in, juejin sign-in, juejin lottery, juejin auto check-in

### 51cto-checkin

51CTO (blog.51cto.com) daily auto check-in. Uses Playwright with a **headed system Chrome** and a dedicated **persistent profile** to carry the login session, opens the dedicated sign-in page, reads the authoritative status (signed / sign button), and completes the check-in. Idempotent (skips if already signed today).

**Highlights:**
- Daily auto check-in (idempotent — skips if already signed, never requests twice)
- Reuses the persistent Chrome profile to carry login state (no cookie export / renewal needed)
- Avoids the EdgeOne WAF headless block by defaulting to **headed** system Chrome

**Prerequisites:**
- A persistent profile login state (default `<skill-dir>/chrome-profile`); run the login helper once in a headed Chrome first
- System Chrome installed (falls back to Playwright's bundled Chromium if absent); Node.js with Playwright installed

**Usage:**
```powershell
cd <skill-dir>
# One-time login (opens headed Chrome, log in to 51CTO)
node scripts/login.mjs
# Daily check-in (idempotent)
node scripts/checkin.mjs
```

**Exit codes / result line:** the script prints a `[RESULT] <KIND>` line at the end for automation parsing — `SUCCESS` / `ALREADY` (exit 0), `COOKIE_EXPIRED` (exit 3, re-run `login.mjs`), `waf_blocked` / `profile_locked` / `no_sign_button` / `no_success_signal` (exit 1).

**Trigger words:** 51cto check-in, 51cto sign-in, 51cto daily check-in, 51CTO 签到

### jd-checkin

JD JingBean daily auto check-in. Uses Playwright with a **headed browser** (auto-falls back to bundled Chromium when system Chrome is absent) and a dedicated **persistent profile** to carry the login session. In one browser session it checks in at two places in sequence: the **bean center** (`bean.jd.com/myJingBean/list`) and the **web daily check-in** card on `home.jd.com`. Idempotent — already-claimed check-ins are skipped.

**Highlights:**
- Bean center: detects the "today" node and clicks the image button "签到领京豆"
- Web homepage: button labeled "领取" → click to claim; "赚更多" → already signed today, skip
- Both places share one profile and run serially in one session; a single `NEED_LOGIN` aborts both
- Result line carries both statuses: `[RESULT] <KIND> | bean=<kind>,web=<kind>`

**Prerequisites:**
- Run the login helper `node scripts/login.mjs` once (headed browser) to log in to JD; the session persists in `chrome-profile/`
- Install dependencies in the skill directory: `npm install playwright`
- ⚠️ No chromium_headless_shell on this machine — keep the default headed mode (never set `HEADLESS=1`)

**Usage:**
```bash
cd <skill-dir>
node scripts/checkin.mjs    # Check in at both places (serial, idempotent)
node scripts/login.mjs      # First-time login / refresh expired session
```

**Exit codes / result line:** `0` `SUCCESS` (at least one place checked in this run) / `ALREADY` (both already claimed, skipped) · `3` `NEED_LOGIN` (re-run `login.mjs`) · `1` `FAILED | <reason>` (`no_sign_button` / `web_no_sign_button` / `web_unknown_button` / `profile_locked` etc., debug snapshots kept in `logs/`)

**Trigger words:** JD check-in, JD JingBean check-in, jd checkin, 京东签到, 签到领京豆

## Project Structure

```
flea-skills/
├── hexo-blog-starter/          # Hexo blog scaffolding skill
│   ├── SKILL.md                # Skill guide
│   └── references/             # Reference docs
│       ├── prerequisites.md           # Prerequisites install guide
│       ├── github-auth.md             # GitHub account & auth setup
│       ├── troubleshooting.md         # Common errors cheat sheet
│       ├── hexo-config.md             # Hexo config details
│       ├── github-actions-advanced.md # GitHub Actions advanced config
│       ├── gitlab-pages.md            # GitLab Pages deploy guide
│       └── project-template.md        # Project templates & plugins
├── release-version-analyzer/   # Release changelog skill
│   └── SKILL.md                # Skill guide
├── juejin-daily-checkin/        # Juejin check-in & lottery skill
│   ├── SKILL.md                # Skill guide (flow / pitfalls / retry strategy)
│   └── scripts/                # One-shot scripts
│       ├── run.sh                     # Chains open+eval in a single Bash call
│       ├── checkin.js                 # Check-in: get_today_status → check_in
│       ├── lottery_config.js          # Read free draw count free_count
│       ├── lottery_click.js           # Click free draw button (excludes 十连抽)
│       ├── metrics.js                 # Ore balance / consecutive & cumulative days
│       └── parse.js                   # eval double JSON serialization fallback
├── 51cto-checkin/              # 51CTO daily check-in skill
│   ├── SKILL.md                # Skill guide
│   ├── package.json            # npm metadata
│   ├── .gitignore              # Ignores node_modules / logs / cookies.json / chrome-profile
│   ├── scripts/                # Scripts
│   │   ├── checkin.mjs         # Check-in main script (headed Chrome + persistent profile, idempotent)
│   │   └── login.mjs           # One-time login helper
│   └── references/             # Reference docs
│       └── login-setup.md      # Login helper usage
├── jd-checkin/                 # JD JingBean check-in skill
│   ├── SKILL.md                # Skill guide (two check-ins / result line / environment)
│   ├── package.json            # npm metadata
│   ├── .gitignore              # Ignores node_modules / logs / chrome-profile / cookies.json
│   ├── scripts/                # Scripts
│   │   ├── checkin.mjs         # Main check-in script (bean center + web, headed, idempotent)
│   │   └── login.mjs           # One-time login helper
│   ├── chrome-profile/         # JD login session (sensitive, not tracked)
│   └── logs/                   # Run logs & debug snapshots (not tracked)
├── LICENSE                     # Open source license
├── README.md                   # Project README (Chinese)
└── README_EN.md                # Project README (English)
```

## Contributing

Contributions of new skills or improvements to existing ones are welcome!

1. Fork this repository
2. Create your skill directory `<skill-name>/`
3. Write the `SKILL.md` guide (optionally with `references/` or `scripts/`)
4. Update the skill list and project structure in the root `README.md`
5. Submit a Pull Request

## License

[MIT](./LICENSE)
