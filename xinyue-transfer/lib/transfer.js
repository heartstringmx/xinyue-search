'use strict';

const { PanError, normalizeInputUrl } = require('./util');
const quark = require('./pan/quark');
const uc = require('./pan/uc');
const baidu = require('./pan/baidu');
const aliyun = require('./pan/aliyun');

const PAN_NAMES = {
  quark: '夸克网盘',
  baidu: '百度网盘',
  aliyun: '阿里云盘',
  uc: 'UC 网盘'
};

const DOMAINS = [
  { host: 'pan.quark.cn', pan: 'quark' },
  { host: 'www.alipan.com', pan: 'aliyun' },
  { host: 'www.aliyundrive.com', pan: 'aliyun' },
  { host: 'alipan.com', pan: 'aliyun' },
  { host: 'aliyundrive.com', pan: 'aliyun' },
  { host: 'pan.baidu.com', pan: 'baidu' },
  { host: 'drive.uc.cn', pan: 'uc' },
  { host: 'fast.uc.cn', pan: 'uc' }
];

function detectPan(url) {
  const value = String(url || '').toLowerCase();
  const match = DOMAINS.find((item) => value.includes(item.host));
  return match ? match.pan : null;
}

function resolveDir(config, pan, expiredType) {
  if (pan === 'quark') {
    return expiredType === 2 ? config.quark_dir_time || '0' : config.quark_dir || '0';
  }
  if (pan === 'uc') {
    return expiredType === 2 ? config.uc_dir_time || '0' : config.uc_dir || '0';
  }
  if (pan === 'baidu') {
    return expiredType === 2
      ? config.baidu_dir_time || config.baidu_dir || '默认转存文件'
      : config.baidu_dir || '默认转存文件';
  }
  return expiredType === 2 ? config.ali_dir_time || config.ali_dir || 'root' : config.ali_dir || 'root';
}

async function transfer(params = {}, config = {}, panOverride = null) {
  const parsed = normalizeInputUrl(params.url);
  const url = parsed.url;
  if (!url) throw new PanError('资源地址不能为空');

  const pan = panOverride || detectPan(url);
  if (!pan) {
    throw new PanError('暂不支持该网盘地址，仅支持夸克、百度、阿里云盘、UC');
  }
  if (panOverride && detectPan(url) && detectPan(url) !== panOverride) {
    throw new PanError(`当前接口仅支持${PAN_NAMES[panOverride]}链接`);
  }

  const expiredType = Number(params.expired_type) === 2 ? 2 : 1;
  const isType = Number(params.isType) === 1 ? 1 : 0;

  const ctx = {
    url,
    code: String(params.code || '').trim() || parsed.code,
    stoken: String(params.stoken || '').trim(),
    expiredType,
    isType,
    adFid: String(params.ad_fid || config.ad_fid || '').trim(),
    banned: String(config.banned_keywords || '').trim(),
    toDir: String(resolveDir(config, pan, expiredType)).trim() || (pan === 'aliyun' ? 'root' : '0'),
    cookie: '',
    config
  };

  if (pan === 'quark') {
    ctx.cookie = String(config.quark_cookie || '').trim();
    return { pan, pan_name: PAN_NAMES[pan], ...(await quark.transfer(ctx)) };
  }
  if (pan === 'uc') {
    ctx.cookie = String(config.uc_cookie || '').trim();
    return { pan, pan_name: PAN_NAMES[pan], ...(await uc.transfer(ctx)) };
  }
  if (pan === 'baidu') {
    ctx.cookie = String(config.baidu_cookie || '').trim();
    return { pan, pan_name: PAN_NAMES[pan], ...(await baidu.transfer(ctx)) };
  }
  return { pan, pan_name: PAN_NAMES[pan], ...(await aliyun.transfer(ctx)) };
}

module.exports = { transfer, detectPan, PAN_NAMES };
