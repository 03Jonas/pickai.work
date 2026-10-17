/**
 * pickai.work · 云接入 · 腾讯云 API 3.0 签名与调用（TC3-HMAC-SHA256）
 *
 * ⚠️ **term-server 零依赖、自包含**：本文件只用 node 内置模块，**禁止** require 任何三方包
 *    （腾讯云 SDK 一律不引；签名自己实现，约百行）。
 * 适用面：腾讯云**全系**（轻量 lighthouse / CVM vpc / 任意产品）—— 换 service、host、version 即可。
 *
 * 签名口径严格对齐官方文档，特别是两个必踩的坑：
 *   ① `Date` 必须是**时间戳换算出的 UTC 日期**（用本地时区 → 凌晨调用必失败）；
 *   ② 参与签名的头用最小集 `content-type;host;x-tc-action`，且**签名与实际发送必须逐字节一致**。
 *
 * 自检：`node term-server/cloud/tc3.cjs --selftest`
 *   （用官方文档示例的中间值对拍：hashedPayload 与 hashedCanonicalRequest 必须完全一致）
 */

const crypto = require('node:crypto');
const https = require('node:https');

const ALGO = 'TC3-HMAC-SHA256';
const DEFAULT_CONTENT_TYPE = 'application/json; charset=utf-8';

function sha256Hex(s) {
  return crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');
}

function hmac256(key, data) {
  return crypto.createHmac('sha256', key).update(String(data), 'utf8').digest();
}

/** 步骤 1 · 规范请求串（CanonicalRequest） */
function canonicalRequestOf({ host, action, payload, contentType = DEFAULT_CONTENT_TYPE }) {
  const hashedPayload = sha256Hex(payload);
  const canonicalHeaders = `content-type:${contentType}\nhost:${host}\nx-tc-action:${String(action).toLowerCase()}\n`;
  const signedHeaders = 'content-type;host;x-tc-action';
  const canonicalRequest = ['POST', '/', '', canonicalHeaders, signedHeaders, hashedPayload].join('\n');
  return { canonicalRequest, signedHeaders, hashedPayload };
}

/** 步骤 2-4 · 待签名串 → 派生密钥 → 签名 → Authorization */
function authorizationOf({ secretId, secretKey, service, host, action, payload, timestamp, contentType = DEFAULT_CONTENT_TYPE }) {
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10); // ⚠️ UTC 日期
  const credentialScope = `${date}/${service}/tc3_request`;
  const { canonicalRequest, signedHeaders } = canonicalRequestOf({ host, action, payload, contentType });
  const stringToSign = [ALGO, timestamp, credentialScope, sha256Hex(canonicalRequest)].join('\n');
  const kDate = hmac256(`TC3${secretKey}`, date);
  const kService = hmac256(kDate, service);
  const kSigning = hmac256(kService, 'tc3_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');
  return {
    date,
    credentialScope,
    canonicalRequest,
    stringToSign,
    signature,
    authorization: `${ALGO} Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

/**
 * 发起一次 API 调用（HTTPS POST + JSON）。
 * @returns {Promise<{ok:boolean, status:number, response?:object, error?:string, code?:string, requestId?:string}>}
 *   ⚠️ 腾讯云的**业务错误**是 HTTP 200 + `Response.Error` —— 这里统一拍平成 ok:false，调用方不必判断两种形态。
 */
function call({ secretId, secretKey, service, host, action, version, region, payload = '{}', timeoutMs = 10000 }) {
  const timestamp = Math.floor(Date.now() / 1000);
  const contentType = DEFAULT_CONTENT_TYPE;
  const { authorization } = authorizationOf({
    secretId, secretKey, service, host, action, payload, timestamp, contentType,
  });
  const headers = {
    Authorization: authorization,
    'Content-Type': contentType,
    Host: host,
    'X-TC-Action': action,
    'X-TC-Version': version,
    'X-TC-Timestamp': String(timestamp),
  };
  if (region) headers['X-TC-Region'] = region;

  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    let req;
    try {
      req = https.request({ method: 'POST', host, path: '/', headers, timeout: timeoutMs }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { body += c; });
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(body); } catch { /* 非 JSON（如网关报错） */ }
          if (!json || !json.Response) {
            return done({ ok: false, status: res.statusCode, error: `响应不是合法 JSON（HTTP ${res.statusCode}）：${body.slice(0, 200)}` });
          }
          const r = json.Response;
          if (r.Error) {
            return done({ ok: false, status: res.statusCode, code: r.Error.Code, error: r.Error.Message, requestId: r.RequestId });
          }
          return done({ ok: true, status: res.statusCode, response: r, requestId: r.RequestId });
        });
      });
    } catch (e) {
      return done({ ok: false, status: 0, error: `请求构造失败：${String((e && e.message) || e)}` });
    }
    req.on('timeout', () => { req.destroy(new Error(`请求超时（${timeoutMs}ms）`)); });
    req.on('error', (e) => done({ ok: false, status: 0, error: String((e && e.message) || e) }));
    req.write(payload);
    req.end();
    return undefined;
  });
}

module.exports = { ALGO, sha256Hex, canonicalRequestOf, authorizationOf, call };

// ---------------------------------------------------------------------------
// 自检：用**官方文档示例**（CVM DescribeInstances）对拍中间值。
// 文档未给 SecretKey 明文，故只能校验到 HashedCanonicalRequest —— 但那正是最容易拼错的部分。
// ---------------------------------------------------------------------------
if (require.main === module && process.argv.includes('--selftest')) {
  const assert = require('node:assert');
  const host = 'cvm.tencentcloudapi.com';
  const action = 'DescribeInstances';
  // ⚠️ 文档示例里的 `\u672a\u547d\u540d` 是 **JSON 的字面转义写法**（不是中文「未命名」）——
  //    必须写成 `\\u` 才逐字节对齐，否则哈希对不上（实测踩过这个坑）。
  const payload = '{"Limit": 1, "Filters": [{"Values": ["\\u672a\\u547d\\u540d"], "Name": "instance-name"}]}';
  const { canonicalRequest, hashedPayload, signedHeaders } = canonicalRequestOf({ host, action, payload });
  assert.strictEqual(hashedPayload, '35e9c5b0e3ae67532d3c9f17ead6c90222632e5b1ff7f6e89887f1398934f064', 'hashedPayload 应与文档一致');
  console.log('✅ hashedPayload 与官方文档一致');
  assert.strictEqual(signedHeaders, 'content-type;host;x-tc-action', 'signedHeaders 应与文档一致');
  assert.strictEqual(sha256Hex(canonicalRequest), '7019a55be8395899b900fb5564e4200d984910f34794a27cb3fb7d10ff6a1e84', 'hashedCanonicalRequest 应与文档一致');
  console.log('✅ hashedCanonicalRequest 与官方文档一致（规范请求串拼接正确）');
  // 派生密钥链（用文档给定的 SecretKey 形态无法复现，改为校验链条可跑通且形状正确）
  const a = authorizationOf({
    secretId: 'AKIDexample', secretKey: 'examplekey', service: 'cvm', host, action, payload, timestamp: 1551113065,
  });
  assert.match(a.authorization, /^TC3-HMAC-SHA256 Credential=AKIDexample\/2019-02-25\/cvm\/tc3_request, SignedHeaders=content-type;host;x-tc-action, Signature=[0-9a-f]{64}$/);
  assert.strictEqual(a.date, '2019-02-25', 'Date 必须取 UTC 日期（示例时间戳在东八区是 02-26，UTC 是 02-25）');
  console.log('✅ Date 为 UTC 日期、Authorization 形状正确');
  console.log('\n🎉 tc3 自检通过');
}
