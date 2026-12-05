#!/usr/bin/env node
'use strict';

// 京东登录助手（一次性）
// 用系统 Chrome 打开京东京豆页，你在浏览器里登录一次（含滑块/验证码），
// 登录态由 Chrome 持久化保存到 <技能目录>/chrome-profile，之后 checkin.mjs 直接复用，
// 无需每日重新登录（与「正常 Chrome 一直登录」同机制）。

import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PROFILE_DIR = process.env.PROFILE_DIR || path.join(ROOT, 'chrome-profile');
const LOGIN_PAGE = 'https://bean.jd.com/myJingBean/list';

// 有头启动（需人工操作）；系统 Chrome → 自带 Chromium 回退
async function launch() {
  const channel = process.env.BROWSER_CHANNEL ?? 'chrome';
  const args = ['--disable-blink-features=AutomationControlled'];
  try {
    const ctx = await chromium.launchPersistentContext(PROFILE_DIR, { headless: false, channel, args, locale: 'zh-CN' });
    return { browser: ctx.browser(), context: ctx };
  } catch (e) {
    console.log(`系统 Chrome 启动失败，回退自带 Chromium：${e.message}`);
  }
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, { headless: false, args, locale: 'zh-CN' });
  return { browser: ctx.browser(), context: ctx };
}

// 是否已登录：以页面实际呈现为准。
// 已登录强特征：出现「我的京豆 / 签到领金豆 / 京豆明细」等模块文案。
// 未登录特征：URL 在 passport.jd.com，或页面出现登录引导且缺失已登录模块。
async function looksLoggedIn(page) {
  const url = page.url();
  if (/passport\.jd\.com|login\.jd\.com|reg\.jd\.com/.test(url || '')) return false;
  try {
    const txt = await page.evaluate(() => document.body.innerText);
    const loggedCue = /我的京豆|签到领金豆|豆说明|京豆明细|我的京豆|退出登录/.test(txt || '');
    if (loggedCue) return true;
    const loginCue = /你好，请登录|请登录|立即登录|账号登录|扫码登录|登录\/注册/.test(txt || '');
    if (loginCue) return false;
  } catch (_) { /* 页面切换中，忽略本次 */ }
  return false;
}

async function main() {
  console.log('== 京东京豆登录助手 ==');
  console.log(`即将打开 Chrome 京东京豆页（原生持久化 profile：${PROFILE_DIR}）。`);
  console.log('请在浏览器中登录京东（含滑块/验证码）。登录成功后本助手会自动关闭；');
  console.log('登录态由 Chrome 持久化保存，之后每日签到自动复用，无需再手动导出。\n');

  const { browser, context } = await launch();
  let saved = false;
  let closed = false;

  browser.on('disconnected', () => {
    closed = true;
    if (!saved) {
      console.log('\n浏览器已关闭且尚未确认登录。若未完成登录，请重新运行：node login.mjs');
      process.exit(1);
    }
  });

  const page = await context.newPage();

  async function doSave() {
    if (saved) return;
    saved = true;
    console.log('\n已确认登录态，profile 已持久化（无需导出 cookies.json）。');
    console.log('以后每日签到会自动复用，无需再手动导出。');
    try { process.stdin.removeListener('data', onKey); } catch (_) {}
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
    process.exit(0);
  }

  const onKey = () => { if (!saved) doSave(); };
  process.stdin.resume();
  process.stdin.on('data', onKey);

  await page.goto(LOGIN_PAGE, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(e => {
    console.log('打开页面失败：' + e.message);
  });

  // 轮询检测登录态（最多 10 分钟）
  const POLL = 2000;
  const MAX_WAIT = 10 * 60 * 1000;
  const start = Date.now();
  while (!saved && !closed && Date.now() - start < MAX_WAIT) {
    await page.waitForTimeout(POLL);
    if (closed) break;
    try {
      if (await looksLoggedIn(page)) {
        console.log('检测到登录态，正在保存…');
        await doSave();
        break;
      }
    } catch (_) { /* 忽略瞬时错误，继续轮询 */ }
  }

  if (!saved && !closed) {
    console.log('\n超时未自动检测到登录态。请确认已登录，或直接按 Enter 手动保存；也可关闭浏览器退出后重试。');
    await new Promise(() => {});
  }
}

main().catch(e => { console.error(e); process.exit(1); });
