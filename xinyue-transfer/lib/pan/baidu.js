'use strict';

const { PanError, buildUrl, requestJson, requestText, normalizeShareId } = require('../util');

const BASE = 'https://pan.baidu.com';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36';

const ERROR_CODES = {
  '-1': '链接错误，链接失效或缺少提取码或访问频繁风控',
  '-4': '无效登录。请退出账号在其他地方的登录',
  '-6': '请用浏览器无痕模式获取 Cookie 后再试',
  '-7': '转存失败，转存文件夹名有非法字符，不能包含 < > | * ? \\ :，请改正目录名后重试',
  '-8': '转存失败，目录中已有同名文件或文件夹存在',
  '-9': '链接不存在或提取码错误',
  '-10': '转存失败，容量不足',
  '-12': '链接错误，提取码错误',
  '-62': '链接访问次数过多，请手动转存或稍后再试',
  0: '转存成功',
  2: '转存失败，目标目录不存在',
  4: '转存失败，目录中存在同名文件',
  12: '转存失败，转存文件数超过限制',
  20: '转存失败，容量不足',
  105: '链接错误，所访问的页面不存在',
  115: '该文件禁止分享'
};

function errorMessage(code) {
  return ERROR_CODES[String(code)] || `未知错误（错误码：${code}）`;
}

function headers(ctx) {
  return {
    Connection: 'keep-alive',
    'Upgrade-Insecure-Requests': '1',
    'Sec-Fetch-Dest': 'document',
    Accept:
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.9',
    'Sec-Fetch-Site': 'same-site',
    'Sec-Fetch-Mode': 'navigate',
    Referer: 'https://pan.baidu.com',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8,en-US;q=0.7,en-GB;q=0.6,ru;q=0.5',
    'User-Agent': UA,
    Cookie: ctx.cookie || ''
  };
}

async function request(ctx, method, path, query = {}, data = null, retries = 2) {
  const url = buildUrl(BASE + path, query);
  const options = { method, headers: headers(ctx), retries };
  if (method === 'POST' && data) {
    options.body = new URLSearchParams(data).toString();
    options.headers = { ...options.headers, 'Content-Type': 'application/x-www-form-urlencoded' };
  }
  return requestJson(url, options);
}

async function getBdstoken(ctx) {
  const res = await request(ctx, 'GET', '/api/gettemplatevariable', {
    clienttype: '0',
    app_id: '38824127',
    web: '1',
    fields: '["bdstoken","token","uk","isdocuser","servertime"]'
  });
  if (res.errno !== 0) throw new PanError(errorMessage(res.errno));
  return (res.result && res.result.bdstoken) || '';
}

async function getDirList(ctx, path) {
  const res = await request(ctx, 'GET', '/api/list', {
    order: 'time',
    desc: '1',
    showempty: '0',
    web: '1',
    page: '1',
    num: '1000',
    dir: path,
    bdstoken: ctx.bdstoken
  });
  if (res.errno !== 0) return res.errno;
  return Array.isArray(res.list) ? res.list : [];
}

async function createDir(ctx, path) {
  const res = await request(
    ctx,
    'POST',
    '/api/create',
    { a: 'commit', bdstoken: ctx.bdstoken },
    { path, isdir: '1', block_list: '[]' }
  );
  return res.errno;
}

async function verifyPassCode(ctx, shareId, passCode) {
  // 百度新版分享 ID 形如 1FCVSPfdokanJ2lkKRr2oEw（23 位），
  // share/verify 接口需要的 surl 为去掉首位 1 的 22 位；旧链接仍兼容完整 ID。
  const candidates = [];
  if (shareId.length === 23 && shareId.startsWith('1')) candidates.push(shareId.slice(1));
  candidates.push(shareId);

  let lastErrno = null;
  for (const surl of [...new Set(candidates)]) {
    const res = await request(
      ctx,
      'POST',
      '/share/verify',
      {
        surl,
        bdstoken: ctx.bdstoken,
        t: Date.now(),
        channel: 'chunlei',
        web: '1',
        clienttype: '0'
      },
      { pwd: passCode, vcode: '', vcode_str: '' }
    );
    if (res.errno === 0) return res.randsk;
    if (res.errno === -9 || res.errno === -12) {
      throw new PanError('链接错误，提取码错误');
    }
    lastErrno = res.errno;
  }
  throw new PanError(errorMessage(lastErrno));
}

function withBdclnd(cookie, bdclnd) {
  const pairs = String(cookie || '')
    .split(';')
    .map((item) => item.trim())
    .filter(Boolean);
  const dict = new Map();
  pairs.forEach((pair) => {
    const index = pair.indexOf('=');
    if (index > 0) dict.set(pair.slice(0, index), pair.slice(index + 1));
  });
  dict.set('BDCLND', bdclnd);
  return [...dict.entries()].map(([key, value]) => `${key}=${value}`).join('; ');
}

function parseSharePage(html) {
  try {
    const collect = (pattern) => [...html.matchAll(pattern)].map((match) => match[1]);
    const shareIds = collect(/"shareid":(\d+?),"/g);
    const userIds = collect(/"share_uk":"(\d+?)","/g);
    const fsIds = collect(/"fs_id":(\d+?),"/g);
    const names = collect(/"server_filename":"(.+?)","/g);
    const isDirs = collect(/"isdir":(\d+?),"/g);

    if (!shareIds.length || !userIds.length || !fsIds.length || !names.length) return null;
    return {
      shareId: shareIds[0],
      userId: userIds[0],
      fsIds,
      fileNames: [...new Set(names)],
      isDirs
    };
  } catch (error) {
    return null;
  }
}

async function getTransferParams(ctx, linkUrl) {
  const html = await requestText(linkUrl, { headers: headers(ctx), timeout: 20000 });
  const parsed = parseSharePage(html);
  if (!parsed) {
    if (/请输入提取码|输入提取码/.test(html)) {
      throw new PanError('该百度分享需要提取码，请填写提取码，或在链接中保留 ?pwd=xxxx');
    }
    throw new PanError(errorMessage(-1));
  }
  return parsed;
}

async function transferFile(ctx, shareId, userId, fsIds, dirPath) {
  const res = await request(
    ctx,
    'POST',
    '/share/transfer',
    {
      shareid: shareId,
      from: userId,
      bdstoken: ctx.bdstoken,
      channel: 'chunlei',
      web: '1',
      clienttype: '0',
      ondup: 'newcopy'
    },
    { fsidlist: `[${fsIds.join(',')}]`, path: dirPath }
  );
  return res.errno;
}

async function createShare(ctx, fsIds, expiry, password) {
  const res = await request(
    ctx,
    'POST',
    '/share/set',
    {
      channel: 'chunlei',
      bdstoken: ctx.bdstoken,
      clienttype: '0',
      app_id: '250528',
      web: '1'
    },
    {
      period: expiry,
      pwd: password,
      eflag_disable: 'true',
      channel_list: '[]',
      schannel: '4',
      fid_list: `[${fsIds}]`
    }
  );
  if (res.errno !== 0) throw new PanError(errorMessage(res.errno));
  return res.link || '';
}

async function batchDelete(ctx, paths) {
  const clean = paths
    .filter((item) => item && item !== '/')
    .map((item) => (item.startsWith('/') ? item : `/${item}`));
  if (!clean.length) return { errno: -100 };
  const res = await request(
    ctx,
    'POST',
    '/api/filemanager',
    {
      async: '2',
      onnest: 'fail',
      opera: 'delete',
      bdstoken: ctx.bdstoken,
      newVerify: '1',
      clienttype: '0',
      app_id: '250528',
      web: '1'
    },
    { filelist: JSON.stringify(clean) }
  );
  return { errno: res.errno };
}

function containsBanned(ctx, filename) {
  const banned = String(ctx.banned || '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  if (!banned.length) return false;
  const lower = String(filename || '').toLowerCase();
  return banned.some((keyword) => lower.includes(keyword));
}

async function transfer(ctx) {
  if (!ctx.cookie) throw new PanError('未配置百度网盘 Cookie');
  const shareId = normalizeShareId(ctx.url);
  if (!shareId) throw new PanError('资源地址格式有误');

  ctx.bdstoken = await getBdstoken(ctx);
  if (!ctx.bdstoken) throw new PanError('获取 bdstoken 失败，请检查百度 Cookie');

  const linkUrl = `${BASE}/s/${shareId}`;
  const passCode = ctx.code || '';

  if (passCode) {
    const randsk = await verifyPassCode(ctx, shareId, passCode);
    ctx.cookie = withBdclnd(ctx.cookie, randsk);
  }

  const params = await getTransferParams(ctx, linkUrl);

  if (ctx.isType === 1) {
    return { title: params.fileNames[0] || '', share_url: ctx.url, stoken: '' };
  }

  const dirName = String(ctx.toDir || '默认转存文件')
    .trim()
    .replace(/^\/+|\/+$/g, '') || '默认转存文件';
  if (/[<>|*?\\:]/.test(dirName)) {
    throw new PanError('转存目录名有非法字符，不能包含：< > | * ? \\ :');
  }
  const dirPath = `/${dirName}`;

  const dirList = await getDirList(ctx, dirPath);
  if (!Array.isArray(dirList)) {
    const created = await createDir(ctx, dirPath);
    if (created !== 0) throw new PanError(errorMessage(created));
  }

  const transferErrno = await transferFile(ctx, params.shareId, params.userId, params.fsIds, dirPath);
  if (transferErrno !== 0) throw new PanError(errorMessage(transferErrno));

  const listAfter = await getDirList(ctx, dirPath);
  if (!Array.isArray(listAfter)) throw new PanError(errorMessage(listAfter));

  const targetFiles = [];
  const fsIdList = [];
  const filePaths = [];
  const adPaths = [];
  let allAds = true;

  for (const file of listAfter) {
    if (!params.fileNames.includes(file.server_filename)) continue;
    targetFiles.push(file);
    const filePath = `${dirPath}/${file.server_filename}`;
    filePaths.push(filePath);

    if (Number(file.isdir) === 1) {
      const subList = await getDirList(ctx, filePath);
      if (Array.isArray(subList)) {
        for (const sub of subList) {
          if (containsBanned(ctx, sub.server_filename)) {
            adPaths.push(`${filePath}/${sub.server_filename}`);
          } else {
            allAds = false;
          }
        }
      }
    } else if (containsBanned(ctx, file.server_filename)) {
      adPaths.push(filePath);
    } else {
      allAds = false;
    }

    fsIdList.push(file.fs_id);
  }

  if (!targetFiles.length) throw new PanError('分享失败，找不到刚转存的文件');

  if (allAds && targetFiles.length) {
    const result = await batchDelete(ctx, filePaths);
    if (result.errno === 0) {
      throw new PanError('资源内容为空或所有转存的文件都包含广告内容，已全部删除');
    }
  }

  if (adPaths.length) {
    const result = await batchDelete(ctx, adPaths);
    if (result.errno === 0) {
      for (const adPath of adPaths) {
        const index = filePaths.indexOf(adPath);
        if (index >= 0) {
          filePaths.splice(index, 1);
          fsIdList.splice(index, 1);
        }
      }
    }
  }

  if (!fsIdList.length) {
    throw new PanError('资源内容为空或所有转存的文件都包含广告内容，已全部删除');
  }

  const password = String(ctx.config.baidu_share_pwd || '6666').trim() || '6666';
  let shareLink = await createShare(ctx, fsIdList.join(','), 0, password);
  if (shareLink && !shareLink.startsWith('http')) {
    shareLink = BASE + (shareLink.startsWith('/') ? shareLink : `/${shareLink}`);
  }
  if (password) {
    shareLink += `${shareLink.includes('?') ? '&' : '?'}pwd=${password}`;
  }

  return {
    title: params.fileNames[0] || '',
    share_url: shareLink,
    code: password,
    fid: filePaths
  };
}

module.exports = { transfer };
