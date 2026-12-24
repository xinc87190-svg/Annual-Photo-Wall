const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )

const logo =
  '<svg viewBox="0 0 44 44" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="4" y="7" width="32" height="32" rx="4" transform="rotate(-11 20 23)" opacity=".75"/><rect x="10" y="7" width="31" height="32" rx="4" fill="#fcf2dc" stroke="#fcf2dc"/><path d="M13.5 30V11h24v19z" stroke="none" fill="#a75330"/><circle cx="30.5" cy="17" r="3.2" stroke="none" fill="#ffd390"/><path d="M13.5 27l7-7 8 6 5-3 4 3v4h-24z" stroke="none" fill="#fcf2dc"/></svg>'

export function loginPage({ next = '/edit', error = '' } = {}) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#ead9bd">
<link rel="icon" href="data:,">
<meta name="robots" content="noindex, nofollow">
<title>管理页登录 · 年度回忆</title>
<style>
:root{color:#3c3027;font:14px/1.5 'Microsoft YaHei UI','PingFang SC','Noto Sans CJK SC',sans-serif}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:24px;background:radial-gradient(120% 90% at 50% 0%,#f7ecd7 0%,#ead9bd 55%,#dcc5a2 100%)}
main{width:min(430px,100%);padding:38px 36px 30px;border-radius:28px;background:#fffbf2;box-shadow:0 24px 70px #4d331f38,inset 0 2px 0 #ffffffaa}
.brand{display:flex;align-items:center;gap:12px;color:#6f3d23}
.brand svg{width:46px;height:46px;flex:none}
.brand b{font-family:'Songti SC','STSong','Noto Serif CJK SC','SimSun',serif;font-size:23px;letter-spacing:.08em}
h1{margin:22px 0 6px;font-family:'Songti SC','STSong','Noto Serif CJK SC','SimSun',serif;font-size:30px;letter-spacing:.05em}
.lead{margin:0 0 20px;color:#7c614c;font-size:14px;line-height:1.7}
.error{margin:0 0 16px;padding:10px 14px;border-radius:12px;background:#fbe9e1;color:#983b17;font-size:14px}
label{display:block;margin-bottom:7px;font-size:13px;color:#7c614c;letter-spacing:.04em}
input[type=password]{width:100%;height:48px;padding:0 15px;border:1px solid #d9bf9e;border-radius:14px;background:#fffdf8;font:inherit;font-size:16px;letter-spacing:.04em;color:#3c3027;outline:none}
input[type=password]:focus{border-color:#c98552;box-shadow:0 0 0 3px #e3a66555}
button{width:100%;height:48px;margin-top:14px;border:0;border-radius:24px;background:linear-gradient(180deg,#b9663c,#a4542f);color:#fff;font:inherit;font-size:16px;letter-spacing:.12em;cursor:pointer;transition:filter .18s,transform .18s}
button:hover{filter:brightness(1.06)}
button:active{transform:scale(.985)}
button:focus-visible{outline:3px solid #e3a665;outline-offset:3px}
.hint{margin:18px 0 0;font-size:13px;color:#8a6a52;line-height:1.7}
.hint summary{cursor:pointer}
.hint p{margin:8px 0 0}
code{padding:1px 5px;border-radius:5px;background:#f3eadc;font-family:Consolas,'SFMono-Regular',Menlo,monospace;font-size:12px;color:#6f3d23;word-break:break-all}
.back{display:inline-block;margin-top:20px;color:#8a6a52;font-size:13px;text-decoration:none}
.back:hover{color:#a4542f}
</style>
</head>
<body>
<main>
  <div class="brand">${logo}<b>年度回忆</b></div>
  <h1>进入管理页</h1>
  <p class="lead">只有展厅主人可以修改和发布线上展厅。请输入管理员口令，或回到运行服务器的那台设备上用 localhost 打开。</p>
  ${error ? `<p class="error" role="alert">${escape(error)}</p>` : ''}
  <form method="post" action="/api/login">
    <input type="hidden" name="next" value="${escape(next)}">
    <label for="password">管理员口令</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required autofocus placeholder="例如 k7m2-p9qx-4axd">
    <button id="loginButton" type="submit">登录管理页</button>
  </form>
  <details class="hint">
    <summary>口令在哪里？</summary>
    <p>首次启动服务器时自动生成，保存在运行服务器的设备上的 <code>data/admin-password.txt</code>，也可以在启动前用环境变量 <code>GALLERY_ADMIN_PASSWORD</code> 指定。</p>
    <p>在运行服务器的同一台设备上，用 <code>http://localhost:端口/edit</code> 打开可免口令直接进入。</p>
  </details>
  <a class="back" href="/">← 返回访客展厅</a>
</main>
</body>
</html>`
}
