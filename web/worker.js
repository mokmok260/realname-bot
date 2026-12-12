// Cloudflare Worker —— 验证码查询（token 锁死版）
// 部署后绑定子域名，例如 code.mochigm.com，和主站完全独立，不影响主站。
//
// 【设置 token 两种方式，二选一】
// 方式A(推荐)：在 Cloudflare Worker 后台 Settings → Variables 里加一个
//              变量名 SMS_TOKEN，值填你的 token（这样 token 不写进代码）。
// 方式B：直接把下面这行 DEFAULT_TOKEN 的值换成你的 token。
const DEFAULT_TOKEN = "在这里填你的token";

// 接码平台接口地址（一般不用改）
const UPSTREAM = "https://api.sms8.net/api/record";

export default {
  async fetch(request, env) {
    const token = (env && env.SMS_TOKEN) || DEFAULT_TOKEN;
    const url = new URL(request.url);

    // 前端调用这个接口，Worker 在服务器端去取验证码，token 不会暴露给浏览器
    if (url.pathname === "/api") {
      if (!token || token === "在这里填你的token") {
        return json({ error: "未设置 token" }, 500);
      }
      try {
        const upstream = UPSTREAM + "?token=" + encodeURIComponent(token);
        const r = await fetch(upstream, { cf: { cacheTtl: 0 } });
        const text = await r.text();
        return new Response(text, {
          headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
        });
      } catch (e) {
        return json({ error: "upstream: " + e.message }, 502);
      }
    }

    // 其余路径返回页面
    return new Response(PAGE, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
};

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

const PAGE = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
<title>验证码</title>
<style>
  :root{--bg:#0f1115;--card:#1a1d24;--card2:#22262f;--line:#2d323c;--text:#e8eaed;--muted:#9aa0ab;--accent:#7c5cff;--green:#27c96b;--red:#ff5c6c;--amber:#ffb02e}
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
  html,body{margin:0;padding:0}
  body{background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI",Roboto,sans-serif;min-height:100vh;padding:16px;font-size:16px}
  .wrap{max-width:480px;margin:0 auto}
  h1{font-size:20px;margin:8px 0 16px;font-weight:600}
  .card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px;margin-bottom:14px}
  .code-box{text-align:center;padding:28px 16px}
  .code-label{font-size:13px;color:var(--muted);margin-bottom:10px}
  .code{font-size:46px;font-weight:700;letter-spacing:4px;font-variant-numeric:tabular-nums;word-break:break-all;line-height:1.2}
  .code.empty{font-size:20px;color:var(--muted);letter-spacing:0;font-weight:500}
  .pill{display:inline-block;padding:4px 12px;border-radius:999px;font-size:13px;font-weight:600}
  .pill.ok{background:rgba(39,201,107,.15);color:var(--green)}
  .pill.wait{background:rgba(255,176,46,.15);color:var(--amber)}
  .pill.err{background:rgba(255,92,108,.15);color:var(--red)}
  .meta{margin-top:14px;font-size:13px;color:var(--muted);line-height:1.8;text-align:center}
  .meta b{color:var(--text);font-weight:500}
  .row{display:flex;gap:10px;margin-top:4px}
  button{flex:1;border:none;border-radius:10px;padding:13px;font-size:15px;font-weight:600;color:#fff;background:var(--accent);cursor:pointer}
  button:active{opacity:.85}
  button.on{background:var(--green)}
  button.ghost{background:var(--card2);border:1px solid var(--line);color:var(--text)}
  .copied{color:var(--green)}
</style>
</head>
<body>
<div class="wrap">
  <h1>📩 验证码</h1>
  <div class="card">
    <div class="code-box">
      <div class="code-label">当前验证码（点击复制）</div>
      <div id="code" class="code empty">加载中…</div>
    </div>
    <div style="text-align:center"><span id="pill" class="pill wait">等待中</span></div>
    <div id="meta" class="meta"></div>
  </div>
  <div class="card">
    <div class="row">
      <button id="once" class="ghost">查一次</button>
      <button id="auto" class="on">停止刷新 ●</button>
    </div>
  </div>
</div>
<script>
(function(){
  var codeEl=document.getElementById('code'),pillEl=document.getElementById('pill'),metaEl=document.getElementById('meta');
  var timer=null;
  function pill(t,c){pillEl.textContent=t;pillEl.className='pill '+c}
  function esc(s){return String(s).replace(/[&<>]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;'}[c]})}
  function showCode(c){if(c){codeEl.textContent=c;codeEl.className='code'}else{codeEl.textContent='暂无验证码';codeEl.className='code empty'}}
  async function query(){
    pill('查询中…','wait');
    try{
      var r=await fetch('/api',{cache:'no-store'});
      var j=await r.json();
      if(j.error){pill('错误','err');metaEl.textContent=j.error;showCode('');return}
      var d=j.data||{},c=d.code||'';
      showCode(c);
      if(c)pill('收到验证码','ok');else if(j.code===0)pill('暂无验证码','wait');else pill(j.msg||'异常','err');
      var h='';
      if(j.msg)h+='状态：<b>'+esc(j.msg)+'</b><br>';
      if(d.code_time)h+='收码时间：<b>'+esc(d.code_time)+'</b><br>';
      if(d.expired_date)h+='号码到期：<b>'+esc(d.expired_date)+'</b><br>';
      h+='更新于：<b>'+new Date().toLocaleTimeString()+'</b>';
      metaEl.innerHTML=h;
    }catch(e){pill('请求失败','err');metaEl.textContent=String(e.message||e);showCode('')}
  }
  function toggle(){
    var b=document.getElementById('auto');
    if(timer){clearInterval(timer);timer=null;b.classList.remove('on');b.textContent='自动刷新'}
    else{query();timer=setInterval(query,5000);b.classList.add('on');b.textContent='停止刷新 ●'}
  }
  document.getElementById('once').addEventListener('click',query);
  document.getElementById('auto').addEventListener('click',toggle);
  codeEl.addEventListener('click',function(){
    if(codeEl.className.indexOf('empty')>-1)return;
    var c=codeEl.textContent;navigator.clipboard&&navigator.clipboard.writeText(c);
    codeEl.textContent='已复制 ✓';codeEl.classList.add('copied');
    setTimeout(function(){codeEl.textContent=c;codeEl.classList.remove('copied')},800);
  });
  query();timer=setInterval(query,5000); // 打开自动刷新
})();
</script>
</body>
</html>`;
