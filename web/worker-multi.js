// Cloudflare Worker —— 多号码验证码管理后台
// 特点：后台粘贴 API 链接即自动生成号码卡片；API 网址/token 只存服务器端，访客看不到。
//
// 【部署前必做两步】
// 1) 创建 KV：Cloudflare 后台 → Storage & Databases → KV → Create namespace（随便起名，如 SMS_LINKS）
//    然后在本 Worker → Settings → Bindings → Add → KV namespace
//    变量名(Variable name) 必须填：LINKS   选刚建的 namespace
// 2) 设访问口令：本 Worker → Settings → Variables and Secrets → Add
//    名称填 ACCESS_KEY，值填你自己定的口令（比如 mochi888）。不设则任何人可访问。
//
// 用法：打开 https://你的子域名/?key=你的口令  → 粘贴链接即可。口令会记在浏览器里，下次直接打开即可。

const UPSTREAM_DEFAULT = "https://api.sms8.net/api/record"; // 只填 token 时用这个拼接

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const key = url.searchParams.get("key") || request.headers.get("x-key") || "";
    const ACCESS_KEY = (env && env.ACCESS_KEY) || "";
    const authed = !ACCESS_KEY || key === ACCESS_KEY;

    if (!env || !env.LINKS) return html(SETUP_PAGE);

    // 取某个号码的验证码（服务器端请求，url/token 不外泄）
    if (url.pathname.startsWith("/api/")) {
      if (!authed) return json({ error: "unauthorized" }, 401);
      const id = url.pathname.slice(5);
      const raw = await env.LINKS.get(id);
      if (!raw) return json({ error: "not found" }, 404);
      const item = JSON.parse(raw);
      try {
        const r = await fetch(resolveUrl(item.url), { cf: { cacheTtl: 0 } });
        return new Response(await r.text(), {
          headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
        });
      } catch (e) {
        return json({ error: "upstream: " + e.message }, 502);
      }
    }

    // 号码列表（只返回编号和备注，绝不返回真实 url）
    if (url.pathname === "/list") {
      if (!authed) return json({ error: "unauthorized" }, 401);
      const res = await env.LINKS.list();
      const items = [];
      for (const k of res.keys) {
        const raw = await env.LINKS.get(k.name);
        if (raw) { const o = JSON.parse(raw); items.push({ id: k.name, label: o.label, phone: o.phone || "", expire: o.expire || "", expired: isExpired(o.expire) }); }
      }
      items.sort((a, b) => a.label.localeCompare(b.label, "zh"));
      return json({ items });
    }

    // ===== 顾客端（公开，只返回验证码，绝不含原始 url/token）=====
    // 顾客取码接口
    if (url.pathname.startsWith("/c/")) {
      const id = url.pathname.slice(3);
      const raw = await env.LINKS.get(id);
      if (!raw) return json({ error: "not found" }, 404);
      const item = JSON.parse(raw);
      if (isExpired(item.expire)) return json({ expired: true });
      try {
        const r = await fetch(resolveUrl(item.url), { cf: { cacheTtl: 0 } });
        const j = await r.json();
        const d = (j && j.data) || {};
        // 只透出验证码相关字段，不含任何 url/token
        return json({ code: j && j.code, msg: j && j.msg, data: { code: d.code || "", code_time: d.code_time || "", expired_date: d.expired_date || "" } });
      } catch (e) {
        return json({ error: "upstream" }, 502);
      }
    }
    // 顾客查看页（单个号码）
    if (url.pathname.startsWith("/v/")) {
      const id = url.pathname.slice(3);
      const raw = await env.LINKS.get(id);
      if (!raw) return html("<!DOCTYPE html><meta charset=utf-8><body style='font-family:sans-serif;text-align:center;margin-top:60px;color:#666'>链接无效或已失效</body>", 404);
      const item = JSON.parse(raw);
      return html(viewPage(id, item.label, item.phone || "", item.expire || ""));
    }

    // 添加一个链接
    if (url.pathname === "/add" && request.method === "POST") {
      if (!authed) return json({ error: "unauthorized" }, 401);
      const form = await request.formData();
      const label = (form.get("label") || "").toString().trim();
      let phone = (form.get("phone") || "").toString().trim();
      let link = (form.get("url") || "").toString().trim();
      const expire = (form.get("expire") || "").toString().trim(); // YYYY-MM-DD，到期后顾客链接失效；空=永久
      if (!link) return json({ error: "链接不能为空" }, 400);
      // sms8 链接格式：+447402047169----https://api.sms8.net/...  自动拆出号码和链接
      if (link.includes("----")) {
        const parts = link.split("----");
        if (!phone) phone = parts[0].trim();
        link = parts.slice(1).join("----").trim();
      }
      const id = crypto.randomUUID().replace(/-/g, "").slice(0, 10);
      await env.LINKS.put(id, JSON.stringify({ label: label || ("号码" + id), phone, url: link, expire, created: Date.now() }));
      return json({ ok: true, id });
    }

    // 删除一个链接
    if (url.pathname === "/del" && request.method === "POST") {
      if (!authed) return json({ error: "unauthorized" }, 401);
      const form = await request.formData();
      const id = (form.get("id") || "").toString();
      await env.LINKS.delete(id);
      return json({ ok: true });
    }

    return html(PAGE);
  },
};

// 到期判断：expire 为 YYYY-MM-DD，当天结束前有效；空=永久
function isExpired(expire) {
  if (!expire) return false;
  const end = Date.parse(expire + "T23:59:59Z");
  if (isNaN(end)) return false;
  return Date.now() > end;
}
function resolveUrl(input) {
  input = (input || "").trim();
  if (!/^https?:\/\//i.test(input) && !input.includes("?")) {
    return UPSTREAM_DEFAULT + "?token=" + encodeURIComponent(input);
  }
  return input;
}
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}
function html(s, status = 200) {
  return new Response(s, { status, headers: { "content-type": "text/html; charset=utf-8" } });
}

// 顾客查看页：只显示一个号码的验证码，不含任何 url/token
function viewPage(id, label, phone, expire) {
  const esc0 = s => String(s || "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const safeLabel = esc0(label);
  const safePhone = esc0(phone);
  const safeExpire = esc0(expire);
  return `<!DOCTYPE html>
<html lang="zh-CN"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
<title>验证码</title>
<style>
  :root{--bg:#0f1115;--card:#1a1d24;--line:#2d323c;--text:#e8eaed;--muted:#9aa0ab;--green:#27c96b;--red:#ff5c6c;--amber:#ffb02e}
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
  body{margin:0;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI",Roboto,sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:30px 20px;width:100%;max-width:420px;text-align:center}
  .label{font-size:15px;color:var(--muted);margin-bottom:4px}
  .phone{font-size:22px;font-weight:700;letter-spacing:1px;margin:2px 0 4px;cursor:pointer}
  .phone.copied{color:var(--green)}
  .tip{font-size:12px;color:var(--muted);margin-bottom:20px}
  .code{font-size:52px;font-weight:700;letter-spacing:5px;font-variant-numeric:tabular-nums;word-break:break-all;line-height:1.2;padding:8px 0;cursor:pointer}
  .code.empty{font-size:20px;color:var(--muted);letter-spacing:0;font-weight:500;cursor:default}
  .code.copied{color:var(--green)}
  .pill{display:inline-block;margin-top:10px;padding:4px 12px;border-radius:999px;font-size:13px;font-weight:600}
  .pill.ok{background:rgba(39,201,107,.15);color:var(--green)}
  .pill.wait{background:rgba(255,176,46,.15);color:var(--amber)}
  .pill.err{background:rgba(255,92,108,.15);color:var(--red)}
  .meta{margin-top:16px;font-size:13px;color:var(--muted);line-height:1.7}
</style></head>
<body>
<div class="card">
  <div class="label">${safeLabel}</div>
  ${safePhone ? `<div class="phone" id="phone" title="点击复制号码">${safePhone}</div>` : ""}
  <div class="tip">页面自动刷新 · 点号码/验证码可复制</div>
  <div id="code" class="code empty">加载中…</div>
  <div><span id="pill" class="pill wait">等待中</span></div>
  <div id="meta" class="meta"></div>
</div>
<script>
(function(){
  var ID=${JSON.stringify(id)};
  var EXPIRE=${JSON.stringify(expire || "")};
  var codeEl=document.getElementById('code'),pillEl=document.getElementById('pill'),metaEl=document.getElementById('meta');
  var tmr=null;
  function esc(s){return String(s).replace(/[&<>]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;'}[c]})}
  function showExpired(){
    if(tmr)clearInterval(tmr);
    codeEl.textContent='链接已到期';codeEl.className='code empty';
    pillEl.textContent='已失效';pillEl.className='pill err';
    metaEl.innerHTML=EXPIRE?('有效期至 '+esc(EXPIRE)+'，已过期'):'';
  }
  async function q(){
    try{
      var r=await fetch('/c/'+ID,{cache:'no-store'}); var j=await r.json();
      if(j.expired){showExpired();return}
      if(j.error){pillEl.textContent='暂时无法获取';pillEl.className='pill err';return}
      var d=j.data||{},c=d.code||'';
      if(c){codeEl.textContent=c;codeEl.className='code';pillEl.textContent='已收到验证码';pillEl.className='pill ok';}
      else{codeEl.textContent='等待验证码…';codeEl.className='code empty';pillEl.textContent='等待中';pillEl.className='pill wait';}
      var h='';
      if(d.code_time)h+='收码时间：'+esc(d.code_time)+'<br>';
      if(EXPIRE)h+='有效期至：'+esc(EXPIRE)+'<br>';
      h+='更新于 '+new Date().toLocaleTimeString();
      metaEl.innerHTML=h;
    }catch(e){pillEl.textContent='网络错误';pillEl.className='pill err';}
  }
  codeEl.addEventListener('click',function(){
    if(codeEl.className.indexOf('empty')>-1)return;
    var t=codeEl.textContent;navigator.clipboard&&navigator.clipboard.writeText(t);
    codeEl.textContent='已复制 ✓';codeEl.classList.add('copied');
    setTimeout(function(){codeEl.textContent=t;codeEl.classList.remove('copied')},800);
  });
  var phoneEl=document.getElementById('phone');
  if(phoneEl)phoneEl.addEventListener('click',function(){
    var t=phoneEl.textContent;navigator.clipboard&&navigator.clipboard.writeText(t);
    phoneEl.textContent='已复制 ✓';phoneEl.classList.add('copied');
    setTimeout(function(){phoneEl.textContent=t;phoneEl.classList.remove('copied')},800);
  });
  q();tmr=setInterval(q,5000);
})();
</script>
</body></html>`;
}

const SETUP_PAGE = '<!DOCTYPE html><meta charset="utf-8"><body style="font-family:-apple-system,sans-serif;max-width:560px;margin:40px auto;padding:0 16px;line-height:1.7;color:#222">'
  + '<h2>⚙️ 还差一步：绑定 KV 存储</h2>'
  + '<p>这个后台需要一个 KV 数据库来保存你的链接。请在 Cloudflare：</p>'
  + '<ol><li><b>Storage &amp; Databases → KV</b> → Create namespace（名字随意，比如 SMS_LINKS）</li>'
  + '<li>回到本 Worker → <b>Settings → Bindings → Add → KV namespace</b></li>'
  + '<li>变量名(Variable name) 填 <code>LINKS</code>，选刚建的 namespace，保存并重新部署</li></ol>'
  + '<p>完成后刷新本页即可使用。</p></body>';

const PAGE = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
<title>验证码后台</title>
<style>
  :root{--bg:#0f1115;--card:#1a1d24;--card2:#22262f;--line:#2d323c;--text:#e8eaed;--muted:#9aa0ab;--accent:#7c5cff;--green:#27c96b;--red:#ff5c6c;--amber:#ffb02e}
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
  html,body{margin:0;padding:0}
  body{background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI",Roboto,sans-serif;min-height:100vh;padding:14px;font-size:16px}
  .wrap{max-width:520px;margin:0 auto}
  .top{display:flex;align-items:center;justify-content:space-between;margin:6px 0 14px}
  h1{font-size:19px;margin:0;font-weight:600}
  .btn{border:none;border-radius:10px;padding:10px 14px;font-size:14px;font-weight:600;color:#fff;background:var(--accent);cursor:pointer}
  .btn:active{opacity:.85}
  .btn.ghost{background:var(--card2);border:1px solid var(--line);color:var(--text)}
  .btn.sm{padding:7px 11px;font-size:13px}
  .btn.danger{background:transparent;color:var(--red);border:1px solid var(--line)}
  .card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px;margin-bottom:12px}
  .num-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}
  .num-label{font-size:15px;font-weight:600}
  .num-phone{font-size:15px;font-weight:600;color:var(--accent);letter-spacing:.5px;margin:2px 0 4px}
  .code{font-size:34px;font-weight:700;letter-spacing:3px;font-variant-numeric:tabular-nums;word-break:break-all;line-height:1.2;text-align:center;padding:6px 0}
  .code.empty{font-size:16px;color:var(--muted);letter-spacing:0;font-weight:500}
  .code.copied{color:var(--green)}
  .sub{display:flex;align-items:center;justify-content:space-between;margin-top:6px;font-size:12px;color:var(--muted)}
  .linkrow{display:flex;align-items:center;gap:8px;margin-top:10px;padding-top:10px;border-top:1px solid var(--line)}
  .lk{flex:1;font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .exprow{margin-top:8px}
  .exp{font-size:12px;color:var(--muted)}
  .exp.over{color:var(--red);font-weight:600}
  .pill{display:inline-block;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600}
  .pill.ok{background:rgba(39,201,107,.15);color:var(--green)}
  .pill.wait{background:rgba(255,176,46,.15);color:var(--amber)}
  .pill.err{background:rgba(255,92,108,.15);color:var(--red)}
  label{display:block;font-size:13px;color:var(--muted);margin:10px 0 5px}
  input{width:100%;background:var(--card2);border:1px solid var(--line);color:var(--text);border-radius:10px;padding:11px;font-size:15px;font-family:inherit}
  .muted{color:var(--muted);font-size:13px;text-align:center;padding:20px}
  .hide{display:none}
  .addbox{margin-top:4px}
</style>
</head>
<body>
<div class="wrap">
  <div class="top">
    <h1>📩 验证码后台</h1>
    <button id="toggleAdd" class="btn sm">+ 添加链接</button>
  </div>

  <div id="addbox" class="card addbox hide">
    <label>备注（方便你区分，比如 "英国号1"）</label>
    <input id="f-label" placeholder="备注名（选填）">
    <label>手机号（选填，粘带 ---- 的链接会自动识别）</label>
    <input id="f-phone" placeholder="+447402047169">
    <label>有效期至（选填，到期后顾客链接自动失效；不填=永久）</label>
    <input type="date" id="f-expire">
    <label>API 链接（粘贴完整链接，或只填 token）</label>
    <input id="f-url" placeholder="+44...----https://api.sms8.net/...  或直接粘链接">
    <div style="display:flex;gap:10px;margin-top:12px">
      <button id="save" class="btn">保存</button>
      <button id="cancel" class="btn ghost">取消</button>
    </div>
    <div style="font-size:12px;color:var(--muted);margin-top:8px">保存后链接存在服务器端，访客看不到真实网址。</div>
  </div>

  <div id="list"></div>
  <div id="empty" class="muted hide">还没有号码，点右上角「+ 添加链接」。</div>
</div>

<script>
(function(){
  var qs=new URLSearchParams(location.search);
  var KEY=qs.get('key')||localStorage.getItem('accessKey')||'';
  if(qs.get('key')) localStorage.setItem('accessKey',KEY);

  function api(path){ return path+(path.indexOf('?')>-1?'&':'?')+'key='+encodeURIComponent(KEY); }
  function esc(s){return String(s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}

  var listEl=document.getElementById('list');
  var emptyEl=document.getElementById('empty');
  var timers={};

  async function loadList(){
    var r,j;
    try{ r=await fetch(api('/list'),{cache:'no-store'}); }catch(e){ listEl.innerHTML='<div class="muted">网络错误</div>'; return; }
    if(r.status===401){ askKey(); return; }
    j=await r.json();
    render(j.items||[]);
  }

  function askKey(){
    var k=prompt('请输入访问口令：');
    if(k){ KEY=k; localStorage.setItem('accessKey',k); loadList(); }
    else listEl.innerHTML='<div class="muted">需要口令才能访问。</div>';
  }

  function render(items){
    Object.keys(timers).forEach(function(id){clearInterval(timers[id])}); timers={};
    listEl.innerHTML='';
    emptyEl.classList.toggle('hide', items.length>0);
    items.forEach(function(it){
      var card=document.createElement('div'); card.className='card';
      var expTag = it.expire ? ('<span class="exp'+(it.expired?' over':'')+'">'+(it.expired?'已到期 ':'有效期至 ')+esc(it.expire)+'</span>') : '';
      card.innerHTML=
        '<div class="num-head"><span class="num-label">'+esc(it.label)+'</span>'+
        '<button class="btn danger sm" data-del="'+it.id+'">删除</button></div>'+
        (it.phone?'<div class="num-phone">'+esc(it.phone)+'</div>':'')+
        '<div class="code empty" id="code-'+it.id+'">…</div>'+
        '<div class="sub"><span class="pill wait" id="pill-'+it.id+'">查询中</span>'+
        '<span id="meta-'+it.id+'"></span></div>'+
        '<div class="linkrow"><span class="lk" id="lk-'+it.id+'">'+location.origin+'/v/'+it.id+'</span>'+
        '<button class="btn ghost sm" data-copy="'+it.id+'">复制顾客链接</button></div>'+
        (expTag?'<div class="exprow">'+expTag+'</div>':'');
      listEl.appendChild(card);
      if(it.expired){
        var ce=card.querySelector('#code-'+it.id),pe=card.querySelector('#pill-'+it.id);
        ce.textContent='链接已到期';pe.textContent='已失效';pe.className='pill err';
        return; // 到期的不再轮询
      }
      poll(it.id);
      timers[it.id]=setInterval(function(){poll(it.id)},5000);
    });
    listEl.querySelectorAll('[data-del]').forEach(function(b){
      b.addEventListener('click',function(){ del(b.getAttribute('data-del')); });
    });
    listEl.querySelectorAll('[data-copy]').forEach(function(b){
      b.addEventListener('click',function(){
        var id=b.getAttribute('data-copy');
        var link=location.origin+'/v/'+id;
        navigator.clipboard&&navigator.clipboard.writeText(link);
        var old=b.textContent; b.textContent='已复制 ✓';
        setTimeout(function(){b.textContent=old},900);
      });
    });
    listEl.querySelectorAll('.code').forEach(function(c){
      c.addEventListener('click',function(){
        if(c.className.indexOf('empty')>-1)return;
        var t=c.textContent; navigator.clipboard&&navigator.clipboard.writeText(t);
        c.textContent='已复制 ✓'; c.classList.add('copied');
        setTimeout(function(){c.textContent=t;c.classList.remove('copied')},800);
      });
    });
  }

  async function poll(id){
    var codeEl=document.getElementById('code-'+id),pillEl=document.getElementById('pill-'+id),metaEl=document.getElementById('meta-'+id);
    if(!codeEl)return;
    try{
      var r=await fetch(api('/api/'+id),{cache:'no-store'}); var j=await r.json();
      if(j.error){pillEl.textContent='错误';pillEl.className='pill err';return}
      var d=j.data||{},c=d.code||'';
      if(c){codeEl.textContent=c;codeEl.className='code';pillEl.textContent='已收到';pillEl.className='pill ok';}
      else{codeEl.textContent='暂无验证码';codeEl.className='code empty';pillEl.textContent='等待中';pillEl.className='pill wait';}
      metaEl.textContent=(d.code_time?('收码 '+d.code_time):'')||('更新 '+new Date().toLocaleTimeString());
    }catch(e){pillEl.textContent='失败';pillEl.className='pill err';}
  }

  async function del(id){
    if(!confirm('确定删除这个号码？'))return;
    var fd=new FormData(); fd.append('id',id);
    await fetch(api('/del'),{method:'POST',body:fd});
    loadList();
  }

  // 添加表单
  var addbox=document.getElementById('addbox');
  document.getElementById('toggleAdd').addEventListener('click',function(){addbox.classList.toggle('hide')});
  document.getElementById('cancel').addEventListener('click',function(){addbox.classList.add('hide')});
  document.getElementById('save').addEventListener('click',async function(){
    var label=document.getElementById('f-label').value;
    var phone=document.getElementById('f-phone').value.trim();
    var expire=document.getElementById('f-expire').value;
    var urlv=document.getElementById('f-url').value.trim();
    if(!urlv){alert('请粘贴 API 链接或 token');return}
    var fd=new FormData(); fd.append('label',label); fd.append('phone',phone); fd.append('expire',expire); fd.append('url',urlv);
    var r=await fetch(api('/add'),{method:'POST',body:fd});
    var j=await r.json();
    if(j.ok){document.getElementById('f-label').value='';document.getElementById('f-phone').value='';document.getElementById('f-expire').value='';document.getElementById('f-url').value='';addbox.classList.add('hide');loadList();}
    else alert(j.error||'保存失败');
  });

  loadList();
})();
</script>
</body>
</html>`;
