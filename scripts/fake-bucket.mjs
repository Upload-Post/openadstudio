// A bucket on this computer, for the tests of server/storage.mjs and server/files.mjs: it speaks S3 and is as strict as one.
// Every request has to be signed (signature version 4, worked out here on its own, from what came over the wire, so that a
// mistake of storage.mjs is not made twice), an address stops working when it says, and what is sent through one has to be
// of the type and the length that were signed. It keeps everything in memory and is reached only from here.
//
//   import { startBucket } from '../scripts/fake-bucket.mjs';
//   const bucket = await startBucket();
//   Object.assign(process.env, bucket.env);              // OPENADSTUDIO_STORAGE=r2 and the OPENADSTUDIO_R2_* ones
//   bucket.objects.get('people/…')                       // { body, type, at }
//   bucket.fail({ method: 'PUT', status: 503, times: 2 }) // or { drop: true }, { deaf: true }, { hang: true }, { inside: true }: a copy that fails after it began to answer
//   await bucket.close();
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import http from 'node:http';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const mac = (key, value) => createHmac('sha256', key).update(value).digest();
const escaped = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]);
/** S3's own encoding: a byte that is not a letter, a digit or one of "-._~" goes as %XX. */
const percent = (text) => [...Buffer.from(text, 'utf8')].map((byte) => (/[A-Za-z0-9\-._~]/.test(String.fromCharCode(byte)) ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`)).join('');
const timeOf = (stamp) => Date.UTC(+stamp.slice(0, 4), +stamp.slice(4, 6) - 1, +stamp.slice(6, 8), +stamp.slice(9, 11), +stamp.slice(11, 13), +stamp.slice(13, 15));

/** Why a request may not come in, as `[status, code, message]`, or null when its signature is right. */
function refused(req, { keyId, secret, region, now }) {
  const [rawPath, rawQuery = ''] = req.url.split('?');
  const pairs = rawQuery ? rawQuery.split('&').map((pair) => [pair.slice(0, pair.includes('=') ? pair.indexOf('=') : undefined), pair.includes('=') ? pair.slice(pair.indexOf('=') + 1) : '']) : [];
  const query = Object.fromEntries(pairs.map(([name, value]) => [decodeURIComponent(name), decodeURIComponent(value)]));
  const inLink = 'X-Amz-Signature' in query;
  let credential;
  let names;
  let given;
  let stamp;
  if (inLink) [credential, names, given, stamp] = [query['X-Amz-Credential'], query['X-Amz-SignedHeaders'], query['X-Amz-Signature'], query['X-Amz-Date']];
  else [, credential, names, given, stamp] = [...(/^AWS4-HMAC-SHA256 Credential=([^,\s]+), ?SignedHeaders=([^,\s]+), ?Signature=([0-9a-f]{64})$/.exec(req.headers.authorization ?? '') ?? [null, null, null, null]), req.headers['x-amz-date']];
  if (!credential || !names || !given || !/^\d{8}T\d{6}Z$/.test(stamp ?? '')) return [403, 'AccessDenied', 'The request is not signed.'];
  const [id, day, where, service, last] = credential.split('/');
  if (id !== keyId) return [403, 'InvalidAccessKeyId', 'The key is not known.'];
  if (day !== stamp.slice(0, 8) || where !== region || service !== 's3' || last !== 'aws4_request') return [400, 'AuthorizationHeaderMalformed', 'The credential is for another day, region or service.'];
  const age = now() - timeOf(stamp);
  if (inLink) {
    const lasts = Number(query['X-Amz-Expires']);
    if (query['X-Amz-Algorithm'] !== 'AWS4-HMAC-SHA256' || !Number.isInteger(lasts) || lasts < 1 || lasts > 604_800) return [400, 'AuthorizationQueryParametersError', 'X-Amz-Expires must be between 1 and 604800 seconds.'];
    if (age > lasts * 1000) return [403, 'AccessDenied', 'Request has expired'];
    if (age < -15 * 60_000) return [403, 'AccessDenied', 'Request is not valid yet'];
  } else if (Math.abs(age) > 15 * 60_000) return [403, 'RequestTimeTooSkewed', 'The time of the request is too far from the time here.'];
  const signed = names.split(';');
  if (!signed.includes('host')) return [403, 'AccessDenied', 'The host has to be signed.'];
  const loose = Object.keys(req.headers).filter((name) => name.startsWith('x-amz-') && !signed.includes(name));
  if (loose.length) return [403, 'AccessDenied', `There were headers present in the request which were not signed: ${loose.join(', ')}`];
  // Stricter than S3 on purpose: whoever is given an address to send a file to may send that file and no other.
  if (inLink && req.method === 'PUT' && !['content-type', 'content-length'].every((name) => signed.includes(name))) return [403, 'AccessDenied', 'An address to send a file to has to sign its type and its length.'];
  const canonical = [
    req.method,
    rawPath.split('/').map((part) => percent(decodeURIComponent(part))).join('/'),
    pairs
      .filter(([name]) => name !== 'X-Amz-Signature')
      .map(([name, value]) => `${percent(decodeURIComponent(name))}=${percent(decodeURIComponent(value))}`)
      .sort()
      .join('&'),
    ...signed.map((name) => `${name}:${String(req.headers[name] ?? '').trim().replace(/\s+/g, ' ')}`),
    '',
    names,
    inLink ? 'UNSIGNED-PAYLOAD' : req.headers['x-amz-content-sha256'],
  ].join('\n');
  const text = ['AWS4-HMAC-SHA256', stamp, `${day}/${region}/s3/aws4_request`, hash(canonical)].join('\n');
  const right = mac(mac(mac(mac(mac(`AWS4${secret}`, day), region), 's3'), 'aws4_request'), text);
  const got = Buffer.from(given, 'hex');
  return got.length === right.length && timingSafeEqual(got, right) ? null : [403, 'SignatureDoesNotMatch', 'The request signature we calculated does not match the signature you provided.'];
}

export async function startBucket({ port = 0, name = 'openads-test', keyId = 'test-key-id', secret = 'test-secret', region = 'auto', page = 1000, now = () => Date.now() } = {}) {
  const objects = new Map();
  /** What was asked, refused or not: `[{ method, key, status, range }]`. */
  const asked = [];
  let faults = [];

  const answer = (res, status, body = '', headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/xml', 'content-length': Buffer.byteLength(body), ...headers });
    res.end(body);
  };
  const say = (res, status, code, message) => answer(res, status, `<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code><Message>${escaped(message)}</Message></Error>`);

  async function serve(req, res, note) {
    const wrong = refused(req, { keyId, secret, region, now });
    if (wrong) return say(res, ...wrong);
    const url = new URL(req.url, 'http://bucket');
    const [, bucket, ...rest] = url.pathname.split('/');
    if (decodeURIComponent(bucket) !== name) return say(res, 404, 'NoSuchBucket', 'The specified bucket does not exist');
    const key = rest.map(decodeURIComponent).join('/');
    note.key = key;
    const at = faults.findIndex((fault) => !fault.method || fault.method === req.method);
    const fault = at < 0 ? null : faults[at];
    if (fault && (fault.times = (fault.times ?? 1) - 1) <= 0) faults.splice(at, 1);
    if (fault?.hang) return undefined;
    if (fault?.drop) return req.socket.destroy();
    if (fault?.status) return req.resume().once('end', () => say(res, fault.status, fault.code ?? 'InternalError', 'We encountered an internal error. Please try again.'));

    if (!key) {
      const prefix = url.searchParams.get('prefix') ?? '';
      const all = [...objects].filter(([one]) => one.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1));
      const from = Number(Buffer.from(url.searchParams.get('continuation-token') ?? '', 'base64url').toString() || 0);
      const more = from + page < all.length;
      return answer(res, 200, `<?xml version="1.0" encoding="UTF-8"?>\n<ListBucketResult><Name>${name}</Name><Prefix>${escaped(prefix)}</Prefix><IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${Buffer.from(String(from + page)).toString('base64url')}</NextContinuationToken>` : ''}${all.slice(from, from + page).map(([one, object]) => `<Contents><Key>${escaped(one)}</Key><LastModified>${object.at.toISOString()}</LastModified><Size>${object.body.length}</Size></Contents>`).join('')}</ListBucketResult>`);
    }
    const object = objects.get(key);
    if (req.method === 'PUT' && req.headers['x-amz-copy-source']) {
      const from = decodeURIComponent(req.headers['x-amz-copy-source']).replace(/^\//, '');
      const source = from.startsWith(`${name}/`) ? objects.get(from.slice(name.length + 1)) : null;
      if (fault?.inside) return answer(res, 200, '<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>InternalError</Code><Message>We encountered an internal error. Please try again.</Message></Error>');
      if (!source) return say(res, 404, 'NoSuchKey', 'The specified key does not exist.');
      objects.set(key, { ...source, at: new Date(now()) });
      return answer(res, 200, '<?xml version="1.0" encoding="UTF-8"?>\n<CopyObjectResult><ETag>&quot;x&quot;</ETag></CopyObjectResult>');
    }
    if (req.method === 'PUT') {
      if (!/^\d+$/.test(req.headers['content-length'] ?? '')) return say(res, 411, 'MissingContentLength', 'You must provide the Content-Length HTTP header.');
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const said = req.headers['x-amz-content-sha256'];
      if (said && said !== 'UNSIGNED-PAYLOAD' && said !== hash(body)) return say(res, 400, 'XAmzContentSHA256Mismatch', "The provided 'x-amz-content-sha256' header does not match what was computed.");
      objects.set(key, { body, type: req.headers['content-type'] ?? 'binary/octet-stream', at: new Date(now()) });
      if (fault?.deaf) return req.socket.destroy();
      return answer(res, 200, '', { etag: `"${hash(body).slice(0, 32)}"` });
    }
    if (req.method === 'DELETE') {
      objects.delete(key);
      res.writeHead(204);
      return res.end();
    }
    if (!object) return req.method === 'HEAD' ? res.writeHead(404).end() : say(res, 404, 'NoSuchKey', 'The specified key does not exist.');
    const size = object.body.length;
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    let [from, to] = [0, size - 1];
    if (range && (range[1] || range[2])) {
      from = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      to = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (from >= size || from > to) return answer(res, 416, '', { 'content-range': `bytes */${size}` });
    }
    const body = object.body.subarray(from, to + 1);
    const disposition = url.searchParams.get('response-content-disposition');
    const cached = url.searchParams.get('response-cache-control');
    res.writeHead(range ? 206 : 200, { 'content-type': url.searchParams.get('response-content-type') ?? object.type, 'content-length': body.length, 'accept-ranges': 'bytes', 'last-modified': object.at.toUTCString(), ...(range ? { 'content-range': `bytes ${from}-${to}/${size}` } : {}), ...(disposition ? { 'content-disposition': disposition } : {}), ...(cached ? { 'cache-control': cached } : {}) });
    if (req.method === 'HEAD') return res.end();
    if (fault?.half) return res.write(body.subarray(0, Math.floor(body.length / 2)), () => res.destroy());
    return res.end(body);
  }

  const server = http.createServer((req, res) => {
    const note = { method: req.method, key: null, status: null, range: req.headers.range ?? null };
    asked.push(note);
    res.once('finish', () => (note.status = res.statusCode));
    serve(req, res, note).catch(() => res.destroy());
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url,
    objects,
    asked,
    settings: { endpoint: url, bucket: name, keyId, secret, region },
    env: { OPENADSTUDIO_STORAGE: 'r2', OPENADSTUDIO_R2_ENDPOINT: url, OPENADSTUDIO_R2_BUCKET: name, OPENADSTUDIO_R2_KEY_ID: keyId, OPENADSTUDIO_R2_SECRET: secret, OPENADSTUDIO_R2_REGION: region },
    /** What goes wrong with the next `times` requests (one, unless said) of that `method`. */
    fail: (fault) => void faults.push({ ...fault }),
    clear: () => void (faults = []),
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
