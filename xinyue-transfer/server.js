'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PanError, isBlank } = require('./lib/util');
const { transfer, detectPan } = require('./lib/transfer');

const PORT = Number(process.env.PORT) || 8000;
const HOST = '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 256 * 1024;

const ACCESS_KEY = String(process.env.ACCESS_KEY || '').trim();
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_REQUESTS = Number(process.env.RATE_LIMIT_MAX) > 0 ? Number(process.env.RATE_LIMIT_MAX) : 120;
const rateBuckets = new Map();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

const ENV_KEYS = {
  quark_cookie: 'QUARK_COOKIE',
  uc_cookie: 'UC_COOKIE',
  baidu_cookie: 'BAIDU_COOKIE',
  ali_refresh_token: 'ALI_REFRESH_TOKEN',
  ad_fid: 'AD_FID',
  banned_keywords: 'BANNED_KEYWORDS',
  quark_dir: 'QUARK_DIR',
  quark_dir_time: 'QUARK_DIR_TIME',
  uc_dir: 'UC_DIR',
  uc_dir_time: 'UC_DIR_TIME',
  baidu_dir: 'BAIDU_DIR',
  baidu_dir_time: 'BAIDU_DIR_TIME',
  baidu_share_pwd: 'BAIDU_SHARE_PWD',
  ali_dir: 'ALI_DIR',
  ali_dir_time: 'ALI_DIR_TIME'
};

function envConfig() {
  const config = {};
  for (const [key, envName] of Object.entries(ENV_KEYS)) {
    config[key] = process.env[envName] || '';
  }
  return config;
}

function mergeConfig(overrides) {
  const config = envConfig();
  if (overrides && typeof overrides === 'object') {
    for (const [key, value] of Object.entries(overrides)) {
      if (isBlank(value)) continue;
      config[key] = String(value).trim();
    }
  }
  return config;
}

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) return String(forwarded).split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

function allowRequest(ip) {
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.start >= RATE_WINDOW_MS) {
    rateBuckets.set(ip, { start: now, count: 1 });
    if (rateBuckets.size > 5000) {
      for (const [key, value] of rateBuckets) {
        if (now - value.start >= RATE_WINDOW_MS) rateBuckets.delete(key);
      }
    }
    return true;
  }
  if (bucket.count >= RATE_MAX_REQUESTS) return false;
  bucket.count += 1;
  return true;
}

function isAccessKeyValid(provided) {
  if (!ACCESS_KEY) return true;
  const providedBuffer = Buffer.from(String(provided || ''));
  const expectedBuffer = Buffer.from(ACCESS_KEY);
  if (providedBuffer.length !== expectedBuffer.length) return false;
  return crypto.timingSafeEqual(providedBuffer, expectedBuffer);
}

function sendJson(res, payload, status = 200) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new PanError('请求内容过大', 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(new PanError('请求数据格式错误，请使用 JSON', 400));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(res, pathname) {
  const fileMap = {
    '/': 'index.html',
    '/index.html': 'index.html',
    '/styles.css': 'styles.css',
    '/app.js': 'app.js'
  };
  const fileName = fileMap[pathname];
  if (!fileName) return false;

  const filePath = path.join(PUBLIC_DIR, fileName);
  fs.readFile(filePath, (error, content) => {
    if (error) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('页面加载失败');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Content-Length': content.length,
      'Cache-Control': 'no-store'
    });
    res.end(content);
  });
  return true;
}

function healthPayload() {
  const config = envConfig();
  return {
    code: 200,
    message: 'ok',
    data: {
      service: 'xinyue-transfer-api',
      version: '1.0.0',
      pans: ['quark', 'baidu', 'aliyun', 'uc'],
      endpoints: [
        'POST /api/transfer',
        'POST /api/quark/transfer',
        'POST /api/baidu/transfer',
        'POST /api/aliyun/transfer',
        'POST /api/uc/transfer',
        'POST /api/verify'
      ],
      env_configured: {
        quark: Boolean(config.quark_cookie),
        baidu: Boolean(config.baidu_cookie),
        aliyun: Boolean(config.ali_refresh_token),
        uc: Boolean(config.uc_cookie)
      },
      auth_required: Boolean(ACCESS_KEY),
      rate_limit: {
        window_ms: RATE_WINDOW_MS,
        max_requests: RATE_MAX_REQUESTS
      }
    }
  };
}

async function handleApi(req, res, pathname) {
  if (req.method === 'GET' && pathname === '/api/health') {
    return sendJson(res, healthPayload());
  }

  if (!allowRequest(getClientIp(req))) {
    return sendJson(res, { code: 429, message: '请求过于频繁，请稍后再试' }, 429);
  }

  if (req.method === 'GET' && pathname === '/api/auth') {
    if (!isAccessKeyValid(req.headers['x-access-key'])) {
      return sendJson(res, { code: 401, message: '访问密钥错误' }, 401);
    }
    return sendJson(res, { code: 200, message: 'ok', data: { auth_required: true } });
  }

  const panRoutes = {
    '/api/transfer': null,
    '/api/quark/transfer': 'quark',
    '/api/baidu/transfer': 'baidu',
    '/api/aliyun/transfer': 'aliyun',
    '/api/uc/transfer': 'uc',
    '/api/verify': null
  };

  if (!(pathname in panRoutes)) {
    return sendJson(res, { code: 404, message: '接口不存在' }, 404);
  }
  if (req.method !== 'POST') {
    return sendJson(res, { code: 405, message: '请使用 POST 请求' }, 405);
  }

  let body;
  try {
    body = await readBody(req);
  } catch (error) {
    return sendJson(res, { code: error.code || 400, message: error.message }, 400);
  }

  if (!isAccessKeyValid(req.headers['x-access-key'] || (body && body.access_key))) {
    return sendJson(res, { code: 401, message: '缺少或错误的访问密钥' }, 401);
  }

  const panOverride = panRoutes[pathname];
  const isVerify = pathname === '/api/verify';
  const params = {
    ...body,
    isType: isVerify ? 1 : body.isType
  };

  if (!panOverride && !detectPan(params.url)) {
    return sendJson(res, {
      code: 500,
      message: '资源地址格式有误，仅支持夸克、百度、阿里云盘、UC 分享链接'
    });
  }

  try {
    const data = await transfer(params, mergeConfig(body.config), panOverride);
    return sendJson(res, {
      code: 200,
      message: isVerify ? '校验成功' : '转存成功',
      data
    });
  } catch (error) {
    if (error instanceof PanError) {
      return sendJson(res, { code: error.code || 500, message: error.message });
    }
    console.error('[transfer]', error);
    return sendJson(res, {
      code: 500,
      message: `服务器内部错误：${error && error.message ? error.message : '未知异常'}`
    });
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-access-key');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    handleApi(req, res, pathname).catch((error) => {
      console.error('[api]', error);
      if (!res.headersSent) sendJson(res, { code: 500, message: '服务器内部错误' });
    });
    return;
  }

  if (serveStatic(res, pathname)) return;

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
});

server.listen(PORT, HOST, () => {
  console.log(`xinyue-transfer-api listening on http://${HOST}:${PORT}`);
});
