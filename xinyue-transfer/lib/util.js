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

function normalizeShareId(input) {
  if (!input) return '';
  let value = String(input).trim();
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
  normalizeShareId,
  isBlank
};
