'use strict';

const STORAGE_KEY = 'xinyue-transfer-config';
const ACCESS_KEY_STORAGE = 'xinyue-transfer-access-key';

const DEFAULT_CONFIG = {
  quark_cookie: '',
  quark_dir: '0',
  quark_dir_time: '0',
  uc_cookie: '',
  uc_dir: '0',
  uc_dir_time: '0',
  baidu_cookie: '',
  baidu_dir: '默认转存文件',
  baidu_dir_time: '默认转存文件',
  baidu_share_pwd: '6666',
  ali_refresh_token: '',
  ali_dir: 'root',
  ali_dir_time: 'root',
  ad_fid: '',
  banned_keywords: ''
};

const PANS = [
  {
    key: 'generic',
    name: '通用转存',
    mark: '通',
    endpoint: '/api/transfer',
    colors: ['#0ea5e9', '#0284c7'],
    desc: '粘贴任意支持的网盘分享链接或整段文案，自动识别并完成转存。',
    placeholder: '支持 pan.quark.cn / pan.baidu.com / alipan.com / drive.uc.cn'
  },
  {
    key: 'quark',
    name: '夸克网盘',
    mark: '夸',
    endpoint: '/api/quark/transfer',
    colors: ['#6366f1', '#4f46e5'],
    desc: '转存到夸克并生成新的分享链接，可按关键词自动清理广告文件。',
    placeholder: 'https://pan.quark.cn/s/xxxxxxxx'
  },
  {
    key: 'baidu',
    name: '百度网盘',
    mark: '百',
    endpoint: '/api/baidu/transfer',
    colors: ['#2563eb', '#1d4ed8'],
    desc: '自动识别链接中的 pwd 提取码，创建目录并重新分享。',
    placeholder: 'https://pan.baidu.com/s/1xxxxxxxx?pwd=7777'
  },
  {
    key: 'aliyun',
    name: '阿里云盘',
    mark: '阿',
    endpoint: '/api/aliyun/transfer',
    colors: ['#f97316', '#ea580c'],
    desc: '通过 Refresh Token 换取登录态，批量复制文件并创建分享。',
    placeholder: 'https://www.alipan.com/s/xxxxxxxx'
  },
  {
    key: 'uc',
    name: 'UC 网盘',
    mark: 'U',
    endpoint: '/api/uc/transfer',
    colors: ['#ea580c', '#c2410c'],
    desc: '转存 UC 网盘分享内容并重新生成分享链接。',
    placeholder: 'https://drive.uc.cn/s/xxxxxxxx'
  }
];

let envConfigured = { quark: false, baidu: false, aliyun: false, uc: false };
let authRequired = false;

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loadConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return { ...DEFAULT_CONFIG, ...(raw ? JSON.parse(raw) : {}) };
  } catch (error) {
    return { ...DEFAULT_CONFIG };
  }
}

function persistConfig(config) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
}

function getAccessKey() {
  return localStorage.getItem(ACCESS_KEY_STORAGE) || '';
}

function setAccessKey(key) {
  if (key) localStorage.setItem(ACCESS_KEY_STORAGE, key);
  else localStorage.removeItem(ACCESS_KEY_STORAGE);
}

function authHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  const key = getAccessKey();
  if (key) headers['x-access-key'] = key;
  return headers;
}

function showAuthGate(message) {
  const gate = document.getElementById('authGate');
  const input = document.getElementById('authKeyInput');
  document.getElementById('authError').textContent = message || '';
  input.value = getAccessKey();
  gate.hidden = false;
  input.focus();
}

function hideAuthGate() {
  document.getElementById('authGate').hidden = true;
}

function validateAccessKey() {
  if (!authRequired) return Promise.resolve(true);
  const key = getAccessKey();
  if (!key) {
    showAuthGate('请输入访问密钥');
    return Promise.resolve(false);
  }
  return fetch('/api/auth', { headers: { 'x-access-key': key } })
    .then((response) => response.json())
    .then((data) => {
      if (Number(data.code) === 200) {
        hideAuthGate();
        return true;
      }
      showAuthGate(data.message || '访问密钥错误');
      return false;
    })
    .catch(() => {
      showAuthGate('验证失败，请稍后重试');
      return false;
    });
}

function renderCards() {
  const grid = document.getElementById('panGrid');
  grid.innerHTML = PANS.map(
    (pan) => `
    <article class="card" data-key="${pan.key}">
      <div class="card-head">
        <span class="pan-mark" style="background: linear-gradient(135deg, ${pan.colors[0]}, ${pan.colors[1]})">${pan.mark}</span>
        <div class="card-title">
          <strong>${pan.name}</strong>
          <code>${pan.endpoint}</code>
        </div>
      </div>
      <p class="card-desc">${pan.desc}</p>
      <form class="form">
        <label class="field">
          <span>分享链接 / 分享文案</span>
          <input name="url" placeholder="${pan.placeholder}" autocomplete="off" />
        </label>
        <div class="form-row">
          <label class="field">
            <span>提取码 / 密码</span>
            <input name="code" placeholder="链接含 pwd= 可留空" autocomplete="off" />
          </label>
          <label class="field">
            <span>资源类型</span>
            <select name="expired_type">
              <option value="1">正式资源（永久）</option>
              <option value="2">临时资源</option>
            </select>
          </label>
        </div>
        <div class="card-actions">
          <label class="checkbox"><input type="checkbox" name="verify" /> 仅校验链接</label>
          <button class="btn btn-primary" type="submit">开始转存</button>
        </div>
      </form>
      <div class="result">
        <div class="result-head">
          <span class="result-status ok">200</span>
          <span class="result-meta"></span>
          <button class="btn btn-mini copy-result" type="button">复制</button>
        </div>
        <pre></pre>
      </div>
    </article>`
  ).join('');
}

function showResult(card, payload, elapsed) {
  const box = card.querySelector('.result');
  const status = box.querySelector('.result-status');
  const meta = box.querySelector('.result-meta');
  const pre = box.querySelector('pre');
  const ok = Number(payload.code) === 200;

  status.textContent = ok ? '成功 200' : `失败 ${payload.code || 500}`;
  status.className = `result-status ${ok ? 'ok' : 'fail'}`;
  meta.textContent = `耗时 ${(elapsed / 1000).toFixed(2)}s`;
  pre.textContent = JSON.stringify(payload, null, 2);
  box.classList.add('show');
}

function showPending(card) {
  const box = card.querySelector('.result');
  const status = box.querySelector('.result-status');
  status.textContent = '处理中';
  status.className = 'result-status ok';
  box.querySelector('.result-meta').textContent = '转存可能需要数秒到数十秒';
  box.querySelector('pre').textContent = '正在请求网盘接口…';
  box.classList.add('show');
}

function handleSubmit(event) {
  event.preventDefault();
  const form = event.target;
  const card = form.closest('.card');
  const pan = PANS.find((item) => item.key === card.dataset.key);
  const button = form.querySelector('button[type="submit"]');
  const formData = new FormData(form);

  const payload = {
    url: String(formData.get('url') || '').trim(),
    code: String(formData.get('code') || '').trim(),
    expired_type: Number(formData.get('expired_type')) || 1,
    isType: form.querySelector('[name="verify"]').checked ? 1 : 0,
    config: loadConfig()
  };

  if (!payload.url) {
    showResult(card, { code: 400, message: '请填写分享链接' }, 0);
    form.querySelector('[name="url"]').focus();
    return;
  }

  showPending(card);
  button.classList.add('loading');
  button.textContent = '处理中…';
  const startedAt = Date.now();

  fetch(pan.endpoint, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload)
  })
    .then((response) => response.json())
    .then((data) => {
      if (Number(data.code) === 401) {
        showAuthGate(data.message || '访问密钥错误');
      }
      showResult(card, data, Date.now() - startedAt);
    })
    .catch((error) =>
      showResult(card, { code: 500, message: `请求失败：${error.message}` }, Date.now() - startedAt)
    )
    .finally(() => {
      button.classList.remove('loading');
      button.textContent = '开始转存';
    });
}

function updateChips() {
  const config = loadConfig();
  const has = {
    quark: envConfigured.quark || Boolean(config.quark_cookie),
    baidu: envConfigured.baidu || Boolean(config.baidu_cookie),
    aliyun: envConfigured.aliyun || Boolean(config.ali_refresh_token),
    uc: envConfigured.uc || Boolean(config.uc_cookie)
  };
  const labels = { quark: '夸克', baidu: '百度', aliyun: '阿里', uc: 'UC' };
  document.querySelectorAll('.chip[data-pan]').forEach((chip) => {
    const pan = chip.dataset.pan;
    chip.textContent = `${labels[pan]} · ${has[pan] ? '已配置' : '未配置'}`;
    chip.classList.toggle('is-set', Boolean(has[pan]));
  });
}

function openSettings() {
  const config = loadConfig();
  document.querySelectorAll('[data-config]').forEach((input) => {
    input.value = config[input.dataset.config] || '';
  });
  document.getElementById('settingsAccessKey').value = getAccessKey();
  document.getElementById('settingsModal').hidden = false;
}

function closeSettings() {
  document.getElementById('settingsModal').hidden = true;
}

function saveSettings() {
  const config = { ...DEFAULT_CONFIG };
  document.querySelectorAll('[data-config]').forEach((input) => {
    config[input.dataset.config] = input.value.trim();
  });
  persistConfig(config);
  setAccessKey(document.getElementById('settingsAccessKey').value.trim());
  updateChips();
  closeSettings();
  if (authRequired) validateAccessKey();
}

function resetSettings() {
  persistConfig({ ...DEFAULT_CONFIG });
  document.querySelectorAll('[data-config]').forEach((input) => {
    input.value = DEFAULT_CONFIG[input.dataset.config] || '';
  });
  setAccessKey('');
  document.getElementById('settingsAccessKey').value = '';
  updateChips();
  if (authRequired) showAuthGate('请输入访问密钥');
}

function updateCurlSample() {
  const sample = `curl -X POST '${location.origin}/api/transfer' \\
  -H 'Content-Type: application/json' \\
  -H 'x-access-key: 你的访问密钥' \\
  -d '{
    "url": "https://pan.baidu.com/s/1FCVSPfdokanJ2lkKRr2oEw?pwd=7777",
    "expired_type": 1,
    "isType": 0,
    "config": {
      "baidu_cookie": "你的百度 Cookie"
    }
  }'`;
  document.getElementById('curlSample').textContent = sample;
}

function checkHealth() {
  fetch('/api/health')
    .then((response) => response.json())
    .then((data) => {
      if (data && data.code === 200) {
        const info = data.data || {};
        envConfigured = info.env_configured || envConfigured;
        authRequired = Boolean(info.auth_required);
        document.getElementById('healthText').textContent = '服务正常 · 支持 4 个网盘';
        if (authRequired) validateAccessKey();
        else hideAuthGate();
      }
    })
    .catch(() => {
      document.getElementById('healthText').textContent = '接口状态异常';
    })
    .finally(updateChips);
}

function bindEvents() {
  document.getElementById('panGrid').addEventListener('submit', handleSubmit);

  document.getElementById('panGrid').addEventListener('click', (event) => {
    const button = event.target.closest('.copy-result');
    if (!button) return;
    const text = button.closest('.result').querySelector('pre').textContent;
    navigator.clipboard.writeText(text).then(() => {
      button.textContent = '已复制';
      setTimeout(() => (button.textContent = '复制'), 1200);
    });
  });

  document.getElementById('openSettings').addEventListener('click', openSettings);
  document.getElementById('heroSettings').addEventListener('click', openSettings);
  document.getElementById('closeSettings').addEventListener('click', closeSettings);
  document.getElementById('saveConfig').addEventListener('click', saveSettings);
  document.getElementById('resetConfig').addEventListener('click', resetSettings);
  document.getElementById('settingsModal').addEventListener('click', (event) => {
    if (event.target.id === 'settingsModal') closeSettings();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeSettings();
  });

  document.getElementById('copyCurl').addEventListener('click', () => {
    const text = document.getElementById('curlSample').textContent;
    navigator.clipboard.writeText(text).then(() => {
      const button = document.getElementById('copyCurl');
      button.textContent = '已复制';
      setTimeout(() => (button.textContent = '复制'), 1200);
    });
  });

  const submitKey = () => {
    const key = document.getElementById('authKeyInput').value.trim();
    if (!key) {
      document.getElementById('authError').textContent = '请输入访问密钥';
      return;
    }
    setAccessKey(key);
    validateAccessKey().then((ok) => {
      if (ok) hideAuthGate();
    });
  };
  document.getElementById('authSubmit').addEventListener('click', submitKey);
  document.getElementById('authKeyInput').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') submitKey();
  });
}

renderCards();
bindEvents();
updateCurlSample();
updateChips();
checkHealth();
