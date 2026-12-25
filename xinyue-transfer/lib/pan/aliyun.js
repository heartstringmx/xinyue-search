'use strict';

const { PanError, requestJson, normalizeShareId } = require('../util');

const BASE = 'https://api.aliyundrive.com';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0';

const tokenCache = new Map();

function baseHeaders() {
  return {
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8,en-GB;q=0.7,en-US;q=0.6',
    'Content-Type': 'application/json',
    Origin: 'https://www.alipan.com',
    Referer: 'https://www.alipan.com/',
    'Sec-Ch-Ua': '"Chromium";v="122", "Not(A:Brand";v="24", "Google Chrome";v="122"',
    'Sec-Ch-Ua-Mobile': '?0',
    'Sec-Ch-Ua-Platform': '"Windows"',
    'Sec-Fetch-Dest': 'empty',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Site': 'same-site',
    'User-Agent': UA,
    'X-Canary': 'client=web,app=share,version=v2.3.1'
  };
}

async function getAccessToken(ctx) {
  const refreshToken = String((ctx.config && ctx.config.ali_refresh_token) || '').trim();
  if (!refreshToken) throw new PanError('未配置阿里云盘 Refresh Token');

  const cached = tokenCache.get(refreshToken);
  if (cached && cached.expiresAt > Date.now()) return cached;

  const res = await requestJson(`${BASE}/token/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: refreshToken })
  });
  if (!res.access_token) {
    throw new PanError(res.message || '登录状态异常，获取 access_token 失败');
  }

  const token = {
    accessToken: res.access_token,
    driveId: res.default_drive_id || process.env.ALI_DRIVE_ID || '',
    expiresAt: Date.now() + Math.max(Number(res.expires_in) || 3600, 120) * 1000 - 60000
  };
  tokenCache.set(refreshToken, token);
  return token;
}

async function call(ctx, path, { token, body, extraHeaders = {} } = {}) {
  const headers = { ...baseHeaders(), ...extraHeaders };
  if (token) headers.Authorization = `Bearer ${token.accessToken}`;
  return requestJson(BASE + path, {
    method: 'POST',
    headers,
    body: JSON.stringify(body || {})
  });
}

async function transfer(ctx) {
  const token = await getAccessToken(ctx);
  if (!token.driveId) throw new PanError('未获取到阿里云盘 drive_id，请配置 ALI_DRIVE_ID');

  const shareId = normalizeShareId(ctx.url);
  if (!shareId) throw new PanError('资源地址格式有误');

  const shareBody = { share_id: shareId };
  if (ctx.code) shareBody.share_pwd = ctx.code;

  const info = await call(ctx, '/adrive/v3/share_link/get_share_by_anonymous', {
    body: shareBody
  });
  if (!info.file_infos) throw new PanError(info.message || '获取分享信息失败');

  if (ctx.isType === 1) {
    return { title: info.share_name || '', share_url: ctx.url, stoken: '' };
  }

  const tokenRes = await call(ctx, '/v2/share_link/get_share_token', {
    token,
    body: shareBody
  });
  if (!tokenRes.share_token) throw new PanError(tokenRes.message || '获取分享 token 失败');

  const toDir = ctx.toDir || 'root';
  const requests = info.file_infos.map((item, index) => ({
    body: {
      auto_rename: true,
      file_id: item.file_id,
      share_id: shareId,
      to_drive_id: token.driveId,
      to_parent_file_id: toDir
    },
    headers: { 'Content-Type': 'application/json' },
    id: String(index),
    method: 'POST',
    url: '/file/copy'
  }));

  const batch = await call(ctx, '/adrive/v4/batch', {
    token,
    extraHeaders: { 'X-Share-Token': tokenRes.share_token },
    body: { requests, resource: 'file' }
  });
  if (!batch.responses) throw new PanError(batch.message || '转存请求失败');

  const fileIds = [];
  for (const response of batch.responses) {
    const body = response.body || {};
    if (body.code) throw new PanError(body.message || '转存失败');
    if (body.file_id) fileIds.push(body.file_id);
  }
  if (!fileIds.length) throw new PanError('转存失败，未获取到文件信息');

  const share = await call(ctx, '/adrive/v2/share_link/create', {
    token,
    body: {
      drive_id: token.driveId,
      expiration: '',
      share_pwd: '',
      file_id_list: fileIds
    }
  });
  if (!share.share_url) throw new PanError(share.message || '创建分享失败');

  return {
    title: share.share_title || info.share_name || '',
    share_url: share.share_url,
    code: share.share_pwd || '',
    fid: fileIds
  };
}

module.exports = { transfer };
