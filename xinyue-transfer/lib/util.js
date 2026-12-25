'use strict';

class PanError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'PanError';
    this.code = code || 500;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildUrl(base, query = {}) {
  const entries = Object.entries(query).filter(([, v]) => v !== undefined && v !== null);
  if (!entries.length) return base;
  const qs = entries
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  return base + (base.includes('?') ? '&' : '?') + qs;
}

async function requestRaw(url, options = {}) {
  const { method = 'GET', headers = {}, body, timeout = 30000, retries = 2 } = options;
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, {
        method,
        headers,
        body,
        redirect: 'follow',
        signal: AbortSignal.timeout(timeout)
      });
      const text = await response.text();
      return { status: response.status, text };
    } catch (error) {
      lastError = error;
      if (attempt < retries) await sleep(700);
    }
  }
  throw new PanError('接口请求异常，请稍后重试', 502);
}

async function requestJson(url, options = {}) {
  const { text } = await requestRaw(url, options);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new PanError('上游接口返回异常', 502);
  }
}

async function requestText(url, options = {}) {
  const { text } = await requestRaw(url, options);
  return text;
}

/**
 * 兼容用户粘贴的整段分享文案：
 *  - 自动提取其中的 http(s) 链接
 *  - 自动补全缺失的协议头
 *  - 自动从 ?pwd= / ?password= / 「提取码: xxxx」中提取密码
 */
function normalizeInputUrl(input) {
  const text = String(input || '').trim();
  if (!text) return { url: '', code: '' };

  let code = '';
  const codeMatch = text.match(/(?:提取码|访问码|提取密码|分享密码|密码)\s*[:：]?\s*([a-zA-Z0-9]{4,8})/);
  if (codeMatch) code = codeMatch[1];

  let url = '';
  const urlMatch = text.match(/https?:\/\/[^\s"'<>]+/i);
  if (urlMatch) {
    url = urlMatch[0];
  } else {
    const bareMatch = text.match(/(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s"'<>]*/i);
    if (bareMatch) url = `https://${bareMatch[0]}`;
  }
  if (!url) return { url: '', code };

  // 去掉链接末尾粘连的中文、标点
  url = url.replace(/[^\x21-\x7e]+$/g, '');
  url = url.replace(/[),.;!?'"]+$/g, '');

  try {
    const parsed = new URL(url);
    for (const key of ['pwd', 'password', 'passcode']) {
      const value = parsed.searchParams.get(key);
      if (value && /^[a-zA-Z0-9]{1,8}$/.test(value)) {
        code = value;
        break;
      }
    }
  } catch (error) {
    // 保持原样，交给各网盘模块继续解析
  }

  return { url, code };
}

/**
 * 从分享链接中取网盘分享 ID：
 *  - 新版 https://pan.quark.cn/s/abc、https://pan.baidu.com/s/1abc?pwd=7777
 *  - 旧版百度 https://pan.baidu.com/share/init?surl=1abc
 */
function normalizeShareId(input) {
  let value = String(input || '').trim();
  if (!value) return '';

  const surlMatch = value.match(/[?&]surl=([^&#/]+)/i);
  if (surlMatch && !/\/s\//i.test(value)) {
    try {
      return decodeURIComponent(surlMatch[1]);
    } catch (error) {
      return surlMatch[1];
    }
  }

  const marker = value.indexOf('/s/');
  if (marker >= 0) value = value.slice(marker + 3);
  value = value.split(/[?#]/)[0];
  return value.replace(/\/+$/, '');
}

function isBlank(value) {
  return value === undefined || value === null || String(value).trim() === '';
}

module.exports = {
  PanError,
  sleep,
  buildUrl,
  requestRaw,
  requestJson,
  requestText,
  normalizeInputUrl,
  normalizeShareId,
  isBlank
};
