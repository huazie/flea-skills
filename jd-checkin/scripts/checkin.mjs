#!/usr/bin/env node
'use strict';

// 京东京豆每日自动签到
// 原理：用系统真实 Chrome 打开 bean.jd.com/myJingBean/list，靠【原生持久化 profile】携带登录态，
// 点击「签到领金豆」按钮完成签到；脚本幂等（今日已签到/已领取跳过）。
//
// 登录态策略：复用 <技能目录>/chrome-profile 专属持久化 profile，Chrome 自身保管登录态。
//   · 首次：运行 `node login.mjs` 在该 profile 的浏览器里登录一次；
//   · 之后：每日签到直接复用该 profile，打开签到页点按钮即可。
//
// 退出码：
//   0  成功 / 今日已签到（幂等跳过）
//   3  登录态失效 / 未登录
//   1  其他失败（按钮未找到 / 未检测到成功标识 / profile 被占用 / 异常）

import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const LOG_DIR = path.join(ROOT, 'logs');
const PROFILE_DIR = process.env.PROFILE_DIR || path.join(ROOT, 'chrome-profile');
const SIGN_URL = process.env.SIGN_URL || 'https://bean.jd.com/myJingBean/list';
// 网页端天天签到领京豆：同一会话串行执行，共用同一 profile
const HOME_URL = process.env.HOME_URL || 'https://home.jd.com/';
const DEBUG = process.env.DEBUG === '1' || process.env.DEBUG === 'true';
// 默认有头（反风控）；HEADLESS=1 强制无头（不推荐）
const HEADLESS = process.env.HEADLESS === '1';

// ---------- 日志 ----------
function ts() { return new Date().toISOString().replace('T', ' ').slice(0, 19); }
const logLines = [];
function log(level, msg) {
  const line = `[${ts()}] [${level}] ${msg}`;
  console.log(line);
  logLines.push(line);
}
function result(kind, detail = '') {
  log('RESULT', `${kind}${detail ? ' | ' + detail : ''}`);
}
function flushLog() {
  try {
    if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
    const f = path.join(LOG_DIR, `checkin-${new Date().toISOString().slice(0, 10)}.log`);
    fs.appendFileSync(f, logLines.join('\n') + '\n');
  } catch (_) { /* 日志失败不影响主流程 */ }
}
function exit(code) { flushLog(); process.exit(code); }

// ---------- 浏览器启动 ----------
async function launch() {
  const channel = process.env.BROWSER_CHANNEL ?? 'chrome';
  const args = ['--disable-blink-features=AutomationControlled', '--no-proxy-server'];
  const opts = { headless: HEADLESS, args, locale: 'zh-CN' };
  try {
    const ctx = await chromium.launchPersistentContext(PROFILE_DIR, { ...opts, channel });
    return { browser: ctx.browser(), context: ctx };
  } catch (e) {
    log('WARN', `系统 Chrome（channel: ${channel}）启动失败，回退到自带 Chromium：${e.message}`);
  }
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, opts);
  return { browser: ctx.browser(), context: ctx };
}

// ---------- 页面状态判定 ----------
// 未登录：被重定向到 passport.jd.com，或页面出现登录引导且缺失「我的京豆」模块
function isLoginPage(url, text) {
  if (/passport\.jd\.com|login\.jd\.com|reg\.jd\.com/.test(url || '')) return true;
  // 页面含明确登录引导文案
  const loginCue = /你好，请登录|请登录|立即登录|账号登录|扫码登录|扫码登录更便捷|登录\/注册/.test(text || '');
  // 已登录特征：两站文案不同（bean 为「签到领金豆」，home 为「签到领京豆」）
  const loggedCue = /我的京豆|签到领金豆|签到领京豆|豆说明|京豆明细/.test(text || '');
  return loginCue && !loggedCue;
}
// 今日已签到 / 已领取：
// 京东 DOM（2026-12-02 实测改版）：进度条三个节点 prev / current / next：
//   .node.prev.sign-in            = 昨天的连签记录（文案「昨天」/「连签N天」），只要昨天签过就一直存在，不能据此判定今日；
//   .node.current.continuity-no-sign = 今天未签（文案「今天」）；
//   .node.current.sign-in         = 今天已签（文案由「今天」变「连签N天」）。
// 因此只认「今天」节点（.node.current）的 sign-in 状态，文案兜底也限定在该节点内，
// 避免误命中 prev 历史节点及收支明细里的「连续签到京豆」历史记录。
async function isAlreadyToday(page) {
  return await page.evaluate(() => {
    const c = document.querySelector('#bean-sign-component');
    if (!c) return false;
    const cur = c.querySelector('.node.current');
    if (!cur) return false;
    if (cur.classList.contains('sign-in')) return true;
    const t = (cur.innerText || '').replace(/\s+/g, '');
    return /连签\d+天|已签到|已领取/.test(t);
  }).catch(() => false);
}
// 点击签到后的成功判定：出现成功弹层，或「今天」节点变为 sign-in
async function isSignSuccess(page) {
  return await page.evaluate(() => {
    const t = (document.body.innerText || '').replace(/\s+/g, '');
    if (/签到成功|领取成功|开心收下/.test(t)) return true;
    const c = document.querySelector('#bean-sign-component');
    return !!(c && c.querySelector('.node.current.sign-in'));
  }).catch(() => false);
}
async function dumpDebug(page, tag) {
  try {
    if (!page) return;
    if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
    const stamp = Date.now();
    await page.screenshot({ path: path.join(LOG_DIR, `debug-${tag}-${stamp}.png`) }).catch(() => {});
    const html = await page.content().catch(() => '');
    if (html) fs.writeFileSync(path.join(LOG_DIR, `debug-${tag}-${stamp}.html`), html);
    log('WARN', `已保存页面快照：logs/debug-${tag}-${stamp}.html`);
  } catch (_) {}
}

// 读页面文本：京东登录后常发生多次重定向，evaluate 可能撞上 navigation 被销毁，需重试
async function readText(page, tries = 6) {
  for (let i = 0; i < tries; i++) {
    try {
      return await page.evaluate(() => document.body.innerText || '');
    } catch (e) {
      if (i === tries - 1) throw e;
      await page.waitForTimeout(1200);
    }
  }
  return '';
}

// 查找「签到领京豆」按钮（2026-11-29 实测：图片按钮 `<div class="btn"><img class="img"></div>`，无文本）
// 未签到时按钮 img src 含 84199557f1deec98；已签到时 src 换成 db52155f1280125c（此时应已被 isAlreadyToday 拦截）。
async function findSignButton(page) {
  const loc = page.locator('#bean-sign-component .btn img.img').first();
  if (!(await loc.count().catch(() => 0)) || !(await loc.isVisible().catch(() => false))) return null;
  const box = await loc.boundingBox().catch(() => null);
  if (!box || box.width < 60 || box.height < 20) return null;
  const src = await loc.getAttribute('src').catch(() => '');
  // 已签到按钮的 src 不同，防御性跳过（主判定已在 isAlreadyToday）
  if (src && /db52155f1280125c/.test(src)) return null;
  // 点父容器 .btn（点击区域更大、更贴近真实事件）
  return page.locator('#bean-sign-component .btn').first();
}

// ---------- 网页端（home.jd.com）「签到领京豆」 ----------
// 2026-12-05 实测 DOM：顶部「我的京东」钱包区
//   <div class="_bottomBarCard_xxx">…「签到领京豆 / 做任务赚更多京豆」…
//     <button class="_actionBtn_xxx _checkInBtn_xxx">赚更多</button></div>
// 用户约定：按钮文案「赚更多」= 今日已签到，跳过；「领取」/「立即签到」= 可点击签到领取。
// class 带构建哈希，故只用 class 前缀 + 邻近文案定位，不写死完整类名。
async function findWebSignButton(page) {
  return await page.evaluate(() => {
    const clean = s => (s || '').replace(/\s+/g, '');
    const buttons = [];
    const card = [...document.querySelectorAll('div[class*="_bottomBarCard"]')]
      .find(el => clean(el.innerText).includes('签到领京豆'));
    if (card) buttons.push(...card.querySelectorAll('button'));
    const byClass = document.querySelector('button[class*="_checkInBtn"]');
    if (byClass && !buttons.includes(byClass)) buttons.push(byClass);
    if (!buttons.length) {
      const label = [...document.querySelectorAll('div,span')]
        .find(el => clean(el.textContent) === '签到领京豆');
      let p = label;
      for (let i = 0; i < 4 && p; i++) {
        const b = p.querySelector('button');
        if (b) { buttons.push(b); break; }
        p = p.parentElement;
      }
    }
    const btn = buttons.find(b => {
      const box = b.getBoundingClientRect();
      return box.width > 30 && box.height > 15;
    });
    if (!btn) return null;
    btn.setAttribute('data-jdcheckin-web', '1');
    return {
      text: clean(btn.innerText || btn.textContent),
      cardText: clean(btn.parentElement ? btn.parentElement.innerText : ''),
    };
  }).catch(() => null);
}

async function doWebSignIn(page) {
  log('INFO', `打开网页端签到页：${HOME_URL}`);
  await page.goto(HOME_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  // 该页区块为异步渲染，轮询等待按钮出现（最多约 15 秒）
  // 注意：home.jd.com 即使已登录，顶部也常保留「你好，请登录」占位文案，
  // 卡片渲染前不能据此判定未登录，否则会误报 NEED_LOGIN。
  let btn = null;
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(1500);
    // 只有明确跳转到登录站才算登录失效
    if (/passport\.jd\.com|login\.jd\.com|reg\.jd\.com/.test(page.url())) {
      log('ERROR', '网页端未登录 / 登录态失效（跳转登录页）。');
      return { kind: 'NEED_LOGIN' };
    }
    btn = await findWebSignButton(page);
    if (btn) break;
  }
  if (!btn) {
    const text = await readText(page).catch(() => '');
    if (isLoginPage(page.url(), text)) {
      log('ERROR', '网页端未登录 / 登录态失效。');
      return { kind: 'NEED_LOGIN' };
    }
    log('WARN', '网页端未找到「签到领京豆」卡片按钮，保存快照。');
    await dumpDebug(page, 'web-nobtn');
    return { kind: 'FAILED', detail: 'web_no_sign_button' };
  }
  log('INFO', `网页端签到按钮文案：${btn.text}`);
  if (/赚更多|已领取|已签到|明日|明天再/.test(btn.text)) {
    log('INFO', '网页端今日已签到 / 已领取（幂等跳过）。');
    return { kind: 'ALREADY' };
  }
  if (!/领取|立即签到/.test(btn.text)) {
    log('WARN', `网页端按钮文案未识别：${btn.text}，不点击，保存快照。`);
    await dumpDebug(page, 'web-unknown');
    return { kind: 'FAILED', detail: 'web_unknown_button' };
  }
  log('INFO', `网页端点击「${btn.text}」按钮…`);
  await page.locator('[data-jdcheckin-web="1"]').first().click();
  await page.waitForTimeout(3500);
  const after = await findWebSignButton(page);
  const text = await readText(page).catch(() => '');
  if (isLoginPage(page.url(), text)) return { kind: 'NEED_LOGIN' };
  const hasSuccessText = /领取成功|签到成功|开心收下/.test(text.replace(/\s+/g, ''));
  const btnChanged = after && /赚更多|已领取|已签到|明日|明天再/.test(after.text);
  if (hasSuccessText || btnChanged) {
    log('INFO', '网页端领取成功。');
    if (DEBUG) await page.screenshot({ path: path.join(LOG_DIR, `web-success-${Date.now()}.png`) }).catch(() => {});
    return { kind: 'SUCCESS' };
  }
  log('WARN', '网页端点击后未检测到明确成功标识，保存快照。');
  await dumpDebug(page, 'web-result');
  return { kind: 'FAILED', detail: 'web_no_success_signal' };
}

// ---------- 京豆中心（bean.jd.com）签到 ----------
async function doBeanSignIn(page) {
  log('INFO', `打开签到页：${SIGN_URL}`);
  await page.goto(SIGN_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  // 京豆模块为 JS 异步渲染：实测「今天」节点与图片按钮可晚至 10s 才出现，
  // 固定等 4s 会误报 no_sign_button，改为轮询到可判定状态（最多约 21s）。
  let text = '';
  let btn = null;
  for (let i = 0; i < 15; i++) {
    if (i) await page.waitForTimeout(1500);
    text = await readText(page).catch(() => '');
    if (i === 0) log('INFO', `当前页面：${page.url()}`);

    // 步骤 1：登录失效。URL 跳转即时判定；「你好，请登录」占位在内容异步渲染前
    // 常驻（2026-12-07 实测），文案判定只在轮询末尾做，避免把已登录误判为未登录。
    if (isLoginPage(page.url(), i === 14 ? text : '')) {
      log('ERROR', '未登录 / 登录态失效。请人工运行登录助手（有头浏览器登录一次）：\n  node "E:/fleaworkspace/flea-skills/jd-checkin/scripts/login.mjs"');
      await dumpDebug(page, 'login');
      return { kind: 'NEED_LOGIN' };
    }

    // 步骤 2：今日已签到 / 已领取（先于找按钮，避免误点禁用态）
    if (await isAlreadyToday(page)) {
      log('INFO', '京豆中心今日已签到 / 已领取（幂等跳过）。');
      if (DEBUG) await page.screenshot({ path: path.join(LOG_DIR, `debug-${Date.now()}.png`) }).catch(() => {});
      return { kind: 'ALREADY' };
    }

    // 步骤 3：按钮出现后再点击
    btn = await findSignButton(page);
    if (btn) break;
  }
  if (!btn) {
    log('WARN', '未找到「签到领金豆」按钮，保存快照用于排查。');
    await dumpDebug(page, 'nobtn');
    return { kind: 'FAILED', detail: 'no_sign_button' };
  }
  log('INFO', '找到「签到领京豆」按钮，点击中…');
  await btn.click();
  await page.waitForTimeout(3500);
  text = await readText(page);

  // 步骤 4：点击后判定
  if (await isSignSuccess(page)) {
    log('INFO', '京豆中心签到成功。');
    if (DEBUG) await page.screenshot({ path: path.join(LOG_DIR, `success-${Date.now()}.png`) }).catch(() => {});
    return { kind: 'SUCCESS' };
  }
  if (isLoginPage(page.url(), text)) {
    log('ERROR', '点击后跳转到登录页，说明登录态失效。请运行 login.mjs 重新登录。');
    await dumpDebug(page, 'login');
    return { kind: 'NEED_LOGIN' };
  }
  log('WARN', '点击后未检测到明确成功标识，保存快照。');
  await dumpDebug(page, 'result');
  return { kind: 'FAILED', detail: 'no_success_signal' };
}

// 两个签到点汇总：登录失效优先；有 SUCCESS 即今日已领到豆；全跳过才 ALREADY
function summarize(bean, web) {
  const detail = `bean=${bean.kind}${bean.detail ? ':' + bean.detail : ''},web=${web.kind}${web.detail ? ':' + web.detail : ''}`;
  if (bean.kind === 'NEED_LOGIN' || web.kind === 'NEED_LOGIN') return { kind: 'NEED_LOGIN', code: 3, detail };
  if (bean.kind === 'FAILED' || web.kind === 'FAILED') {
    if (bean.kind === 'SUCCESS' || web.kind === 'SUCCESS') return { kind: 'SUCCESS', code: 0, detail };
    const reasons = [bean, web].filter(x => x.kind === 'FAILED').map(x => x.detail || 'unknown');
    return { kind: 'FAILED', code: 1, detail: reasons.join('+') };
  }
  if (bean.kind === 'SUCCESS' || web.kind === 'SUCCESS') return { kind: 'SUCCESS', code: 0, detail };
  return { kind: 'ALREADY', code: 0, detail };
}

// ---------- 主流程 ----------
async function main() {
  let browser, context, page;
  try {
    ({ browser, context } = await launch());
    page = await context.newPage();

    const bean = await doBeanSignIn(page);
    // 登录失效时无需再试网页端；其余情况都继续，保证两个签到点都覆盖
    const web = bean.kind === 'NEED_LOGIN' ? { kind: 'SKIPPED' } : await doWebSignIn(page);
    const summary = summarize(bean, web);
    result(summary.kind, summary.detail);
    await browser.close();
    return exit(summary.code);
  } catch (e) {
    if (USE_PROFILE_GUARD(e)) {
      log('ERROR', '持久化 profile 被占用（可能上次 Chrome 未正常关闭）。请关闭残留 Chrome 进程后重试。');
      result('FAILED', 'profile_locked');
    } else {
      log('ERROR', '执行异常：' + (e && e.stack ? e.stack : e));
      await dumpDebug(page, 'error');
      result('FAILED', e && e.message ? e.message : String(e));
    }
    await browser?.close().catch(() => {});
    return exit(1);
  }
}
function USE_PROFILE_GUARD(e) {
  return /user data|already in use|locked|singleton|processSingleton/i.test((e && e.message) || '');
}

main();
