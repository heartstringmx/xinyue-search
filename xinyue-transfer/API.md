# 网盘转存 API 使用文档

> 供自动化智能体/脚本调用。站点基于 xinyue-search 项目的 `netdisk` 转存逻辑实现，支持夸克、百度、阿里云盘、UC 四网盘分享链接的转存与重新分享。

## 1. 基本信息

| 项目 | 值 |
| --- | --- |
| 站点地址 | `https://37rvg6tvxfeqtol7dp3.traesite.cn` |
| 访问密钥 | `xy-53160966dec6` |
| 协议 | HTTPS |
| 请求方式 | `POST`，`Content-Type: application/json` |
| 字符编码 | UTF-8 |
| 单 IP 频率限制 | 120 次 / 分钟（可通过 `/api/health` 读取实时配置） |

> 注意：访问密钥等同账号凭证，请勿提交到公开仓库或日志。

## 2. 鉴权

除 `/api/health` 外，所有接口必须携带访问密钥，二选一：

1. 请求头（推荐）：`x-access-key: xy-53160966dec6`
2. 请求体字段：`"access_key": "xy-53160966dec6"`

鉴权失败返回 HTTP 401：

```json
{ "code": 401, "message": "缺少或错误的访问密钥" }
```

## 3. 响应结构

所有接口统一返回 JSON，HTTP 状态码通常为 200，业务状态以 `code` 字段判断：

```json
{ "code": 200, "message": "转存成功", "data": { } }
```

| code | 含义 | 处理建议 |
| --- | --- | --- |
| 200 | 成功 | 读取 `data` |
| 401 | 缺少/错误访问密钥 | 不要重试，检查密钥 |
| 429 | 请求过于频繁 | 等待 60 秒后重试 |
| 500 | 业务失败（网盘返回错误） | 按 `message` 判断，不要盲目重试 |

失败示例：

```json
{ "code": 500, "message": "夸克未登录，请检查 Cookie" }
```

## 4. 接口清单

| 方法 | 路径 | 说明 | 鉴权 |
| --- | --- | --- | --- |
| GET | `/api/health` | 服务状态、限流配置、环境变量凭证是否配置 | 否 |
| GET | `/api/auth` | 校验访问密钥 | 是 |
| POST | `/api/transfer` | 通用转存，自动识别网盘 | 是 |
| POST | `/api/quark/transfer` | 夸克网盘转存 | 是 |
| POST | `/api/baidu/transfer` | 百度网盘转存 | 是 |
| POST | `/api/aliyun/transfer` | 阿里云盘转存 | 是 |
| POST | `/api/uc/transfer` | UC 网盘转存 | 是 |
| POST | `/api/verify` | 仅校验链接有效性，不转存 | 是 |

### 4.1 GET /api/health

无需鉴权，可用于探活。

```json
{
  "code": 200,
  "message": "ok",
  "data": {
    "service": "xinyue-transfer-api",
    "version": "1.0.0",
    "pans": ["quark", "baidu", "aliyun", "uc"],
    "endpoints": ["POST /api/transfer", "..."],
    "env_configured": { "quark": false, "baidu": false, "aliyun": false, "uc": false },
    "auth_required": true,
    "rate_limit": { "window_ms": 60000, "max_requests": 120 }
  }
}
```

`env_configured` 只表示服务端环境变量是否注入凭证；当前站点未注入，凭证需在每个请求的 `config` 中传入（见第 6 节）。

### 4.2 GET /api/auth

用于校验密钥。成功返回 `{ "code": 200, "message": "ok", "data": { "auth_required": true } }`。

### 4.3 POST /api/transfer（通用）

自动根据链接域名识别网盘：`pan.quark.cn`、`pan.baidu.com`、`alipan.com` / `aliyundrive.com`、`drive.uc.cn` / `fast.uc.cn`。

请求体：

```json
{
  "url": "https://pan.baidu.com/s/1FCVSPfdokanJ2lkKRr2oEw?pwd=7777",
  "expired_type": 1,
  "isType": 0,
  "config": {
    "baidu_cookie": "你的百度 Cookie"
  }
}
```

### 4.4 POST /api/{quark|baidu|aliyun|uc}/transfer

按网盘调用，参数与通用接口一致。若传入的链接不属于该网盘，直接返回错误，不会转存。

### 4.5 POST /api/verify

只校验分享链接是否有效（`isType` 强制为 1），不转存、不分享。

- 夸克 / UC：返回 `title`、`share_url`、`stoken`（可回传到转存接口的 `stoken` 字段，跳过重复获取）
- 百度：返回 `title`（首个文件名）
- 阿里云盘：返回 `title`（分享名称）

## 5. 链接解析规则（鲁棒性）

`url` 字段支持多种粘贴形式，服务端会统一解析：

| 输入形式 | 解析结果 |
| --- | --- |
| `https://pan.baidu.com/s/1FCVSPfdokanJ2lkKRr2oEw?pwd=7777` | 分享 ID 为 `1FCVSPfdokanJ2lkKRr2oEw`，密码自动取 `7777` |
| `https://pan.baidu.com/s/1abc?pwd=7777#list/path=%2F` | 忽略 `#` 片段，密码 `7777` |
| `pan.baidu.com/s/1abc?pwd=7777`（无协议头） | 自动补全 `https://` |
| `https://pan.baidu.com/share/init?surl=1abc&pwd=7777`（旧版） | 兼容 `surl` 参数，密码 `7777` |
| `链接: https://pan.baidu.com/s/1abc?pwd=7777 提取码: 7777` | 自动提取链接与「提取码」 |
| `PAN.BAIDU.COM/s/1abc`（大写域名） | 域名识别不区分大小写 |

规则说明：

1. 整段分享文案会被解析，只取其中第一个 `http(s)` 链接。
2. 密码优先级：请求体 `code` > 链接中的 `pwd=` / `password=` / `passcode=` > 文案中的「提取码/密码」。
3. 链接末尾粘连的中文标点会被自动清理。
4. 百度分享 ID 会用于 `share/verify` 校验提取码，因此 `pwd` 参数与 `code` 传一份即可。

## 6. 请求参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `url` | string | 是 | 分享链接或整段分享文案，自动解析 |
| `code` | string | 否 | 提取码 / 分享密码；百度有密码时必填，链接含 `pwd=` 时可留空 |
| `expired_type` | number | 否 | `1` 正式资源（永久分享，默认），`2` 临时资源（使用临时目录） |
| `isType` | number | 否 | `1` 仅校验不转存；`0` 正常转存（默认） |
| `stoken` | string | 否 | 夸克/UC 校验接口返回的 stoken，复用可减少一次请求 |
| `ad_fid` | string | 否 | 夸克分享时附加的文件 fid（如广告文件） |
| `config` | object | 否 | 凭证与目录配置，覆盖服务端环境变量 |
| `access_key` | string | 否 | 访问密钥，与请求头二选一 |

### 6.1 config 字段

| 字段 | 必填网盘 | 说明 |
| --- | --- | --- |
| `quark_cookie` | 夸克 | 夸克网盘 Cookie 字符串 |
| `quark_dir` | 夸克 | 正式资源转存目录 fid，默认 `0`（根目录） |
| `quark_dir_time` | 夸克 | 临时资源转存目录 fid，默认 `0` |
| `uc_cookie` | UC | UC 网盘 Cookie |
| `uc_dir` | UC | 正式资源目录 fid，默认 `0` |
| `uc_dir_time` | UC | 临时资源目录 fid，默认 `0` |
| `baidu_cookie` | 百度 | 百度网盘 Cookie |
| `baidu_dir` | 百度 | 正式资源目录名（不带斜杠），默认 `默认转存文件` |
| `baidu_dir_time` | 百度 | 临时资源目录名，默认同 `baidu_dir` |
| `baidu_share_pwd` | 百度 | 新建分享的密码，默认 `6666` |
| `ali_refresh_token` | 阿里 | 阿里云盘 Refresh Token |
| `ali_dir` | 阿里 | 正式资源目录 file_id，默认 `root` |
| `ali_dir_time` | 阿里 | 临时资源目录 file_id，默认 `root` |
| `banned_keywords` | 否 | 逗号分隔的广告关键词，命中文件自动删除 |
| `ad_fid` | 否 | 同请求参数 `ad_fid` |

对应的服务端环境变量（若由服务端统一注入则请求可不传）：`QUARK_COOKIE`、`QUARK_DIR`、`QUARK_DIR_TIME`、`UC_COOKIE`、`UC_DIR`、`UC_DIR_TIME`、`BAIDU_COOKIE`、`BAIDU_DIR`、`BAIDU_DIR_TIME`、`BAIDU_SHARE_PWD`、`ALI_REFRESH_TOKEN`、`ALI_DRIVE_ID`、`ALI_DIR`、`ALI_DIR_TIME`、`BANNED_KEYWORDS`、`AD_FID`、`ACCESS_KEY`、`RATE_LIMIT_MAX`。

## 7. 成功响应示例

夸克（`data`）：

```json
{
  "pan": "quark",
  "pan_name": "夸克网盘",
  "title": "资源名称",
  "share_url": "https://pan.quark.cn/s/xxxxxxxx",
  "code": "提取码",
  "fid": "转存后的文件 fid 或 fid 数组"
}
```

百度：

```json
{
  "pan": "baidu",
  "pan_name": "百度网盘",
  "title": "资源名称",
  "share_url": "https://pan.baidu.com/s/1xxxxxxxx?pwd=6666",
  "code": "6666",
  "fid": ["/默认转存文件/资源名称"]
}
```

阿里云盘：

```json
{
  "pan": "aliyun",
  "pan_name": "阿里云盘",
  "title": "资源名称",
  "share_url": "https://www.alipan.com/s/xxxxxxxx",
  "code": "",
  "fid": ["file_id_1", "file_id_2"]
}
```

校验接口（`/api/verify`）的 `data` 只有 `title`、`share_url`、`stoken` 三个字段。

## 8. 调用示例

百度（链接自带 pwd，无需单独传 code）：

```bash
curl -X POST 'https://37rvg6tvxfeqtol7dp3.traesite.cn/api/baidu/transfer' \
  -H 'Content-Type: application/json' \
  -H 'x-access-key: xy-53160966dec6' \
  -d '{
    "url": "https://pan.baidu.com/s/1FCVSPfdokanJ2lkKRr2oEw?pwd=7777",
    "expired_type": 1,
    "config": {
      "baidu_cookie": "你的百度 Cookie",
      "baidu_dir": "我的资源",
      "baidu_share_pwd": "6666"
    }
  }'
```

通用转存：

```bash
curl -X POST 'https://37rvg6tvxfeqtol7dp3.traesite.cn/api/transfer' \
  -H 'Content-Type: application/json' \
  -H 'x-access-key: xy-53160966dec6' \
  -d '{
    "url": "https://pan.quark.cn/s/xxxxxxxx",
    "expired_type": 1,
    "config": { "quark_cookie": "你的夸克 Cookie" }
  }'
```

阿里云盘：

```bash
curl -X POST 'https://37rvg6tvxfeqtol7dp3.traesite.cn/api/aliyun/transfer' \
  -H 'Content-Type: application/json' \
  -H 'x-access-key: xy-53160966dec6' \
  -d '{
    "url": "https://www.alipan.com/s/xxxxxxxx",
    "config": { "ali_refresh_token": "你的 Refresh Token", "ali_dir": "root" }
  }'
```

校验链接：

```bash
curl -X POST 'https://37rvg6tvxfeqtol7dp3.traesite.cn/api/verify' \
  -H 'Content-Type: application/json' \
  -H 'x-access-key: xy-53160966dec6' \
  -d '{"url": "https://drive.uc.cn/s/xxxxxxxx", "config": {"uc_cookie": "你的 UC Cookie"}}'
```

## 9. 智能体调用建议（重要）

1. **超时设置**：单次转存可能需要 5～40 秒（转存后要等待任务完成并创建分享），HTTP 超时建议 ≥ 120 秒。
2. **并发控制**：单账号建议串行或最多 2～3 并发，避免触发网盘风控；批量 200 条时逐条处理并落库结果。
3. **不要对以下情况重试**：`401`（密钥错误）、`500` 中明确的业务错误（如 Cookie 失效、提取码错误、容量不足、链接失效）。仅网络超时/`429` 适合退避重试。
4. **去重**：转存前按原始 `url`（忽略查询参数）去重，避免同一资源重复转存占用空间。
5. **先校验再转存**：批量场景可先调用 `/api/verify` 过滤失效链接（夸克/UC 还能拿到 `stoken`，转存时回传可减少请求）。
6. **提取码处理**：百度链接中的 `pwd=` 会自动识别，无需手动拆解；若链接不带密码，再单独传 `code`。整段分享文案可直接作为 `url` 传入。
7. **目录选择**：`expired_type=1` 使用正式目录，`2` 使用临时目录；目录必须提前在网盘存在（百度会自动创建目录名）。
8. **结果落库**：保存返回的 `title`、`share_url`、`code`、`fid`，用于后续更新与失效检测；临时资源建议定期清理。
9. **凭证刷新**：阿里云盘 Refresh Token 可能被服务端刷新，若接口返回 `access_token` 获取失败，请更新 `ali_refresh_token`。
10. **日志安全**：不要把 `cookie`、`refresh_token`、`access_key` 写入日志或提交到仓库。

## 10. 常见错误对照

| 返回 message | 原因 / 处理 |
| --- | --- |
| `未配置夸克 Cookie` / `未配置 UC Cookie` / `未配置百度网盘 Cookie` | 请求 `config` 未传对应凭证 |
| `未配置阿里云盘 Refresh Token` | 同上 |
| `夸克未登录，请检查 Cookie` | Cookie 过期，重新获取 |
| `容量不足` | 网盘容量不足，清理后重试 |
| `资源内容为空` | 转存内容全部命中广告关键词被删除 |
| `链接不存在或提取码错误` | 百度提取码错误或链接失效 |
| `链接访问次数过多，请手动转存或稍后再试` | 百度风控，稍后再试 |
| `请求过于频繁，请稍后再试` | 触发 120 次/分钟限流，等待 60 秒 |
| `暂不支持该网盘地址` | 链接不属于四个支持的网盘 |
| `资源地址不能为空` | 未能从输入中提取到有效链接 |

## 11. 配置与变更

- 访问密钥、限流次数由部署环境变量控制：`ACCESS_KEY`、`RATE_LIMIT_MAX`。修改需重新部署。
- 站点公开访问，页面首次进入需输入访问密钥；密钥只保存在浏览器 localStorage，服务端不持久化。
- 转存凭证随请求体传输，服务端不存储。
- 阿里云盘接口对海外出口较敏感，如失败请检查服务器出口网络。
- 本服务仅供个人合法使用，请遵守各网盘服务条款。
