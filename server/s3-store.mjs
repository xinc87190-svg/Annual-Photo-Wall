import { createHash, createHmac } from 'node:crypto'

const sha256Hex = (data) => createHash('sha256').update(data).digest('hex')
const hmac = (key, data) => createHmac('sha256', key).update(data).digest()

function encodeSegment(part) {
  return encodeURIComponent(part).replace(
    /[!'()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
  )
}

// 标准 AWS Signature V4（S3），腾讯云 COS、阿里云 OSS、七牛云 Kodo、MinIO 等均兼容。
export function signV4({
  method,
  host,
  path,
  query = '',
  headers = {},
  payloadHash,
  region,
  service = 's3',
  accessKeyId,
  secretAccessKey,
  date = new Date(),
}) {
  const amzDate = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
  const dateStamp = amzDate.slice(0, 8)
  const all = { host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate }
  for (const [name, value] of Object.entries(headers)) all[name.toLowerCase()] = String(value).trim()
  const names = Object.keys(all).sort()
  const canonicalHeaders = names.map((name) => name + ':' + all[name] + '\n').join('')
  const signedHeaders = names.join(';')
  const canonicalRequest = [
    method.toUpperCase(),
    path,
    query,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n')
  const scope = dateStamp + '/' + region + '/' + service + '/aws4_request'
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    sha256Hex(canonicalRequest),
  ].join('\n')
  const signingKey = hmac(
    hmac(hmac(hmac('AWS4' + secretAccessKey, dateStamp), region), service),
    'aws4_request',
  )
  const signature = hmac(signingKey, stringToSign).toString('hex')
  return {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    authorization:
      'AWS4-HMAC-SHA256 Credential=' +
      accessKeyId +
      '/' +
      scope +
      ',SignedHeaders=' +
      signedHeaders +
      ',Signature=' +
      signature,
  }
}

export function createS3Store({
  endpoint,
  region,
  bucket,
  accessKeyId,
  secretAccessKey,
  prefix = '',
  pathStyle,
}) {
  const base = new URL(/^https?:\/\//i.test(endpoint) ? endpoint : 'https://' + endpoint)
  const bare = base.hostname.replace(/^\[|\]$/g, '')
  const isIp = /^[\d.]+$/.test(bare) || bare.includes(':') || bare === 'localhost'
  const usePathStyle = pathStyle ?? isIp
  const host = usePathStyle ? base.host : bucket + '.' + base.host
  const basePath = base.pathname.replace(/\/+$/, '')
  const keyPrefix = prefix ? prefix.replace(/^\/+/, '').replace(/\/?$/, '/') : ''

  async function request(method, key, body, contentType) {
    const encoded = (keyPrefix + key).split('/').map(encodeSegment).join('/')
    const path = basePath + (usePathStyle ? '/' + bucket + '/' + encoded : '/' + encoded)
    const url = base.protocol + '//' + host + path
    const payload = body ?? new Uint8Array(0)
    const payloadHash = sha256Hex(payload)
    const signed = signV4({
      method,
      host,
      path,
      payloadHash,
      region,
      accessKeyId,
      secretAccessKey,
    })
    const headers = { ...signed }
    if (contentType) headers['content-type'] = contentType
    return fetch(url, {
      method,
      headers,
      body: method === 'PUT' ? payload : undefined,
      signal: AbortSignal.timeout(30000),
    })
  }

  async function failure(action, response) {
    const detail = (await response.text().catch(() => '')).slice(0, 200)
    return Error('S3 ' + action + '失败（HTTP ' + response.status + '）' + (detail ? '：' + detail : ''))
  }

  return {
    async get(key) {
      const response = await request('GET', key)
      if (response.status === 404) return null
      if (!response.ok) throw await failure('读取', response)
      return new Uint8Array(await response.arrayBuffer())
    },
    async put(key, bytes, contentType = 'application/octet-stream') {
      const response = await request('PUT', key, bytes, contentType)
      if (!response.ok) throw await failure('写入', response)
    },
    async delete(key) {
      const response = await request('DELETE', key)
      if (!response.ok && response.status !== 404) throw await failure('删除', response)
    },
    async deleteMany(keys) {
      for (const key of keys) {
        const response = await request('DELETE', key)
        if (!response.ok && response.status !== 404) throw await failure('删除', response)
      }
    },
  }
}
