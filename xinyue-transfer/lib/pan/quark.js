'use strict';

const { PanError, sleep, buildUrl, requestJson, normalizeShareId } = require('../util');

const BASE = 'https://drive-pc.quark.cn/1/clouddrive';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function headers(ctx) {
  return {
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    'content-type': 'application/json;charset=UTF-8',
    'sec-ch-ua': '"Chromium";v="122", "Not(A:Brand";v="24", "Google Chrome";v="122"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-site',
    Referer: 'https://pan.quark.cn/',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'user-agent': UA,
    cookie: ctx.cookie || ''
  };
}

async function call(ctx, path, { method = 'GET', query = {}, body } = {}) {
  const url = buildUrl(BASE + path, query);
  const options = { method, headers: headers(ctx) };
  if (method === 'POST') options.body = JSON.stringify(body || {});
  return requestJson(url, options);
}

function errorMessage(res, fallback) {
  const message = res && res.message;
  if (message === 'require login [guest]') return '夸克未登录，请检查 Cookie';
  return message || fallback || '夸克接口请求失败';
}

async function removeBannedFiles(ctx, topFid) {
  const banned = String(ctx.banned || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (!banned.length || !topFid) return;

  const res = await call(ctx, '/file/sort', {
    query: {
      pr: 'ucpro',
      fr: 'pc',
      uc_param_str: '',
      pdir_fid: topFid,
      _page: 1,
      _size: 200,
      _fetch_total: 1,
      _fetch_sub_dirs: 0,
      _sort: 'file_type:asc,updated_at:desc'
    }
  });
  if (res.status !== 200 || !res.data || !Array.isArray(res.data.list)) return;

  const list = res.data.list;
  const deleted = list
    .filter((item) =>
      banned.some((keyword) => String(item.file_name || '').includes(keyword))
    )
    .map((item) => item.fid);
  if (!deleted.length) return;

  if (deleted.length === list.length) {
    await call(ctx, '/file/delete', {
      method: 'POST',
      query: { pr: 'ucpro', fr: 'pc', uc_param_str: '' },
      body: { action_type: 2, exclude_fids: [], filelist: [topFid] }
    });
    throw new PanError('资源内容为空');
  }

  await call(ctx, '/file/delete', {
    method: 'POST',
    query: { pr: 'ucpro', fr: 'pc', uc_param_str: '' },
    body: { action_type: 2, exclude_fids: [], filelist: deleted }
  });
}

async function waitTask(ctx, taskId, maxAttempts = 30, interval = 900) {
  for (let index = 0; index < maxAttempts; index++) {
    const res = await call(ctx, '/task', {
      query: {
        pr: 'ucpro',
        fr: 'pc',
        uc_param_str: '',
        task_id: taskId,
        retry_index: index
      }
    });
    if (res && res.message === 'capacity limit[{0}]') throw new PanError('容量不足');
    if (!res || res.status !== 200) throw new PanError(errorMessage(res, '转存任务查询失败'));
    if (res.data && Number(res.data.status) === 2) return res.data;
    await sleep(interval);
  }
  throw new PanError('转存任务处理超时，请稍后重试');
}

async function transfer(ctx) {
  if (!ctx.cookie) throw new PanError('未配置夸克 Cookie');
  const shareId = normalizeShareId(ctx.url);
  if (!shareId) throw new PanError('资源地址格式有误');

  let stoken = String(ctx.stoken || '').replace(/ /g, '+');
  let shareTitle = '';

  if (!stoken) {
    const tokenRes = await call(ctx, '/share/sharepage/token', {
      method: 'POST',
      body: { passcode: ctx.code || '', pwd_id: shareId }
    });
    if (!tokenRes || tokenRes.status !== 200) throw new PanError(errorMessage(tokenRes));
    const info = tokenRes.data || {};
    shareTitle = info.title || '';
    if (ctx.isType === 1) {
      return { title: shareTitle, share_url: ctx.url, stoken: info.stoken || '' };
    }
    stoken = String(info.stoken || '').replace(/ /g, '+');
  }

  const detailRes = await call(ctx, '/share/sharepage/detail', {
    query: {
      pr: 'ucpro',
      fr: 'pc',
      uc_param_str: '',
      pwd_id: shareId,
      stoken,
      pdir_fid: '0',
      force: '0',
      _page: '1',
      _size: '100',
      _fetch_banner: '1',
      _fetch_share: '1',
      _fetch_total: '1',
      _sort: 'file_type:asc,updated_at:desc'
    }
  });
  if (!detailRes || detailRes.status !== 200) throw new PanError(errorMessage(detailRes));

  const detail = detailRes.data || {};
  const list = Array.isArray(detail.list) ? detail.list : [];
  const title = (detail.share && detail.share.title) || shareTitle;
  const fidList = list.map((item) => item.fid);
  const fidTokenList = list.map((item) => item.share_fid_token);
  if (!fidList.length) throw new PanError('分享内容为空');

  const saveRes = await call(ctx, '/share/sharepage/save', {
    method: 'POST',
    query: { entry: 'update_share', pr: 'ucpro', fr: 'pc', uc_param_str: '' },
    body: {
      fid_list: fidList,
      fid_token_list: fidTokenList,
      to_pdir_fid: ctx.toDir || '0',
      pwd_id: shareId,
      stoken,
      pdir_fid: '0',
      scene: 'link'
    }
  });
  if (!saveRes || saveRes.status !== 200) throw new PanError(errorMessage(saveRes));

  const saved = await waitTask(ctx, saveRes.data && saveRes.data.task_id);
  const topFids =
    (saved.save_as && saved.save_as.save_as_top_fids) || [];

  await removeBannedFiles(ctx, topFids[0]);

  const shareFidList = [...topFids];
  if (ctx.adFid) shareFidList.push(ctx.adFid);

  const shareRes = await call(ctx, '/share', {
    method: 'POST',
    query: { pr: 'ucpro', fr: 'pc', uc_param_str: '' },
    body: {
      fid_list: shareFidList,
      expired_type: ctx.expiredType,
      title,
      url_type: 1
    }
  });
  if (!shareRes || shareRes.status !== 200) throw new PanError(errorMessage(shareRes));

  const shareTask = await waitTask(ctx, shareRes.data && shareRes.data.task_id);
  const passwordRes = await call(ctx, '/share/password', {
    method: 'POST',
    query: { pr: 'ucpro', fr: 'pc', uc_param_str: '' },
    body: { share_id: shareTask.share_id }
  });
  if (!passwordRes || passwordRes.status !== 200) throw new PanError(errorMessage(passwordRes));

  const share = passwordRes.data || {};
  const fid =
    Array.isArray(shareFidList) && shareFidList.length > 1
      ? shareFidList
      : (share.first_file && share.first_file.fid) || '';

  return {
    title: share.title || title,
    share_url: share.share_url || '',
    code: share.passcode || '',
    fid
  };
}

module.exports = { transfer };
