// 简易验证码查询网站 + API 代理
// 运行：node web/server.js  然后打开 http://localhost:3000
// 代理解决浏览器跨域(CORS)问题：前端请求 /proxy?url=...，由服务器转发到 api.sms8.net

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = process.env.PORT || 3000;
const HTML = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');

// 只允许代理这些接码平台域名，避免被当成开放代理
const ALLOWED_HOSTS = ['api.sms8.net', 'api.sms.cc', 'api.cc'];

function fetchUpstream(target, res) {
  let u;
  try {
    u = new URL(target);
  } catch {
    res.writeHead(400, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: 'bad url' }));
  }
  if (!ALLOWED_HOSTS.includes(u.hostname)) {
    res.writeHead(403, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: 'host not allowed: ' + u.hostname }));
  }
  const lib = u.protocol === 'http:' ? http : https;
  const req = lib.get(target, (up) => {
    let body = '';
    up.on('data', (c) => (body += c));
    up.on('end', () => {
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(body);
    });
  });
  req.on('error', (e) => {
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'upstream error: ' + e.message }));
  });
  req.setTimeout(15000, () => {
    req.destroy();
    res.writeHead(504, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'timeout' }));
  });
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');

  if (u.pathname === '/proxy') {
    const target = u.searchParams.get('url');
    if (!target) {
      res.writeHead(400, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'missing url' }));
    }
    return fetchUpstream(target, res);
  }

  if (u.pathname === '/' || u.pathname === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(HTML);
  }

  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found');
});

server.listen(PORT, () => {
  console.log(`✅ 验证码查询网站已启动： http://localhost:${PORT}`);
});
