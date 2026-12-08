// 抖音评论图片上传（ImageX），2026-12-09 接通「评论回图」。
// 链路：页面里 uploadAuth 拿授权（带抖音签名）→ 这里 ApplyImageUpload（AWS SigV4）→ PUT 字节 → CommitImageUpload 换 uri。
// 拆开的原因：ImageX 的域名在页面里发会被 CORS 挡，而抖音签名在 Node 里又拿不到，两边各干各擅长的。
import { createHash, createHmac } from 'node:crypto';

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

/** CRC32，十六进制补 8 位——ImageX 按 hex 校验，不是十进制。 */
export function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i += 1) {
    const c = (crc ^ bytes[i]) & 0xFF;
    crc = (crc >>> 8) ^ CRC_TABLE[c];
  }
  return ((crc ^ 0xFFFFFFFF) >>> 0).toString(16).padStart(8, '0');
}

export function sha256Hex(data) {
  return createHash('sha256').update(typeof data === 'string' ? Buffer.from(data, 'utf8') : data).digest('hex');
}
function hmacRaw(key, msg) {
  return createHmac('sha256', key).update(msg).digest();
}
export function hmacHex(key, msg) {
  return hmacRaw(key, msg).toString('hex');
}

/** 按字节头猜格式（image_formats 要小写）。 */
export function guessFormat(bytes) {
  if (!bytes || bytes.length < 4) return 'jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'png';
  if (bytes[0] === 0xFF && bytes[1] === 0xD8) return 'jpeg';
  if (bytes.subarray(0, 4).toString('latin1') === 'RIFF') return 'webp';
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return 'gif';
  return 'jpeg';
}

/** AWS 规范 URI 编码。 */
export function uriEncode(s) {
  return encodeURIComponent(String(s)).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

/** 查询串规范化：key 排序。 */
export function canonQuery(p) {
  return Object.keys(p).sort().map((k) => `${uriEncode(k)}=${uriEncode(p[k])}`).join('&');
}

/**
 * ImageX 的 AWS SigV4 签名。几个实测踩出来的点（别凭直觉改）：
 * region 固定 cn-north-1、service 固定 imagex；参与签名的头只有 x-amz-date 和 x-amz-security-token；
 * bodyHash 用真实 body 的 sha256；时间戳带 Z。
 */
export function signImageX(method, host, pathname, creds, params, bodyObj) {
  const amzDate = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[:-]/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const cq = canonQuery(params || {});
  const hdrs = { 'x-amz-date': amzDate, 'x-amz-security-token': creds.sessionToken };
  let body = null;
  if (bodyObj) {
    body = JSON.stringify(bodyObj);
    hdrs['X-Amz-Content-Sha256'] = sha256Hex(body);
  }
  const bodyHash = hdrs['X-Amz-Content-Sha256'] || sha256Hex(body || '');
  const lower = {};
  for (const h of Object.keys(hdrs)) lower[h.toLowerCase()] = hdrs[h];
  const names = Object.keys(lower).sort();
  const canonHeaders = names.map((n) => `${n}:${lower[n]}\n`).join('');
  const signedHeaders = names.join(';');
  const canonReq = [method, pathname, cq, canonHeaders, signedHeaders, bodyHash].join('\n');
  const scope = `${dateStamp}/cn-north-1/imagex/aws4_request`;
  const sts = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonReq)].join('\n');
  let k = hmacRaw(Buffer.from('AWS4' + creds.secretKey, 'utf8'), dateStamp);
  k = hmacRaw(k, 'cn-north-1');
  k = hmacRaw(k, 'imagex');
  k = hmacRaw(k, 'aws4_request');
  const sig = hmacHex(k, sts);
  const auth = `AWS4-HMAC-SHA256 Credential=${creds.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${sig}`;
  return { url: `https://${host}${pathname}${cq ? '?' + cq : ''}`, headers: Object.assign({ Authorization: auth }, hdrs), body };
}

/**
 * 上传一张图到 ImageX，换成评论接口要的 { uri, width, height, format }。
 * @param {{auth:object, bytes:Buffer, format?:string, storageUid?:string, fetchImpl?:Function}} opts
 */
export async function uploadImage({ auth, bytes, format = '', storageUid = '', fetchImpl = globalThis.fetch } = {}) {
  if (!auth || !auth.accessKey || !auth.secretKey || !auth.sessionToken || !auth.serviceId) {
    return { ok: false, error: '上传授权不完整' };
  }
  if (!bytes || !bytes.length) return { ok: false, error: '图片是空的' };
  const creds = { accessKey: auth.accessKey, secretKey: auth.secretKey, sessionToken: auth.sessionToken };
  const domain = auth.uploadDomain || 'imagex.bytedanceapi.com';
  const guessed = format || guessFormat(bytes);

  const invoke = async (action, method, extra) => {
    const signed = signImageX(method, domain, '/', creds, { Action: action, Version: '2018-08-01', ServiceId: auth.serviceId, ...(extra || {}) });
    const res = await fetchImpl(signed.url, { method, headers: signed.headers, body: signed.body || undefined, signal: AbortSignal.timeout(30_000) });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    if (!res.ok || !json) return { ok: false, error: `ImageX ${action} 失败：${text.slice(0, 200)}` };
    if (json.ResponseMetadata && json.ResponseMetadata.Error) {
      return { ok: false, error: `ImageX ${action} 拒绝：${JSON.stringify(json.ResponseMetadata.Error).slice(0, 200)}` };
    }
    return { ok: true, data: json };
  };

  const applied = await invoke('ApplyImageUpload', 'GET', { s: Math.random().toString(36).slice(2) });
  if (!applied.ok) return applied;
  const result = applied.data.Result || {};
  const addr = result.UploadAddress || {};
  const inner = result.InnerUploadAddress || {};
  const node = (inner.UploadNodes && inner.UploadNodes[0]) || {};
  const selected = Object.keys(node).length ? node : addr;
  const info = (selected.StoreInfos && selected.StoreInfos[0]) || {};
  const host = selected.UploadHost || (selected.UploadHosts && selected.UploadHosts[0]);
  if (!host || !info.StoreUri || !info.Auth) {
    return { ok: false, error: 'ImageX 没给上传地址：' + JSON.stringify(selected).slice(0, 200) };
  }

  const upRes = await fetchImpl(`https://${host}/${info.StoreUri}`, {
    method: 'PUT',
    headers: {
      Authorization: info.Auth,
      'Content-Type': 'application/octet-stream',
      'Content-CRC32': crc32(bytes),
      'Content-Disposition': 'attachment; filename="image"',
      'X-Storage-U': storageUid,
      Origin: 'https://www.douyin.com',
    },
    body: bytes,
    signal: AbortSignal.timeout(30_000),
  });
  const upText = await upRes.text();
  if (!upRes.ok) return { ok: false, error: `图片上传失败 HTTP ${upRes.status}：${upText.slice(0, 200)}` };
  if (/"success"\s*:\s*[1-9]/.test(upText)) return { ok: false, error: '图片上传被拒：' + upText.slice(0, 200) };

  const committed = await invoke('CommitImageUpload', 'POST', { SessionKey: selected.SessionKey });
  if (!committed.ok) return committed;
  const cr = committed.data.Result || {};
  const plugin = (cr.PluginResult && cr.PluginResult[0]) || cr;
  const width = Number(plugin.ImageWidth);
  const height = Number(plugin.ImageHeight);
  if (!width || !height) return { ok: false, error: 'ImageX 没给图片尺寸：' + JSON.stringify(plugin).slice(0, 200) };
  return {
    ok: true,
    uri: plugin.ImageUri || cr.Uri || '',
    width,
    height,
    format: String(plugin.ImageFormat || '').toLowerCase() || guessed,
  };
}
