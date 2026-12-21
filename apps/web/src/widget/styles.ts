// Widget CSS. It lives inside a Shadow DOM, so the host site's CSS can't break
// it and ours can't leak out. --brand comes from the client's settings and
// --on-brand is black or white, whichever reads better on it.
export const WIDGET_CSS = `
:host { all: initial; }
.wrap {
  --ink: #0f172a; --muted: #64748b; --line: #e2e8f0; --surface: #f8fafc;
  --brand-soft: color-mix(in srgb, var(--brand) 10%, #fff);
  --brand-line: color-mix(in srgb, var(--brand) 28%, #fff);
  --radius: 18px; --ease: cubic-bezier(.2, .8, .2, 1);
  font: 14px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  color: var(--ink); -webkit-font-smoothing: antialiased;
}
*, *::before, *::after { box-sizing: border-box; margin: 0; font: inherit; }
button { cursor: pointer; color: inherit; background: none; border: 0; padding: 0; }
:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
svg { display: block; }

/* Launcher */
.launcher {
  position: fixed; right: 20px; bottom: 20px; z-index: 2147483000;
  display: flex; align-items: center; gap: 10px; height: 56px; padding: 0 22px 0 18px;
  background: var(--brand); color: var(--on-brand); border-radius: 999px;
  font-size: 15px; font-weight: 600; letter-spacing: .01em;
  box-shadow: 0 10px 30px -6px color-mix(in srgb, var(--brand) 55%, transparent), 0 4px 10px rgba(15,23,42,.12);
  transition: transform .2s var(--ease), box-shadow .2s var(--ease), padding .25s var(--ease);
  animation: pop-in .45s var(--ease) both .3s;
}
.launcher:hover { transform: translateY(-2px); }
.launcher:active { transform: translateY(0) scale(.97); }
.launcher:focus-visible { outline-color: var(--ink); outline-offset: 3px; }
.launcher .icons { position: relative; width: 24px; height: 24px; }
.launcher .icons svg { position: absolute; inset: 0; width: 24px; height: 24px; transition: transform .25s var(--ease), opacity .2s; }
.launcher .i-close { opacity: 0; transform: rotate(-90deg) scale(.6); }
.launcher[aria-expanded="true"] { padding: 0 16px; }
.launcher[aria-expanded="true"] .label { display: none; }
.launcher[aria-expanded="true"] .i-chat { opacity: 0; transform: rotate(90deg) scale(.6); }
.launcher[aria-expanded="true"] .i-close { opacity: 1; transform: none; }
.launcher.unread::after {
  content: ""; position: absolute; top: 2px; right: 2px; width: 14px; height: 14px; border-radius: 50%;
  background: #ef4444; border: 2px solid #fff;
}

/* Teaser: the greeting peeking out before the chat is opened */
.teaser {
  position: fixed; right: 20px; bottom: 88px; z-index: 2147483000; width: min(300px, calc(100vw - 40px));
  display: flex; gap: 10px; align-items: flex-start; padding: 14px 14px 14px 12px; text-align: left;
  background: #fff; color: var(--ink); border-radius: 16px 16px 4px 16px;
  box-shadow: 0 12px 40px -8px rgba(15,23,42,.28), 0 0 0 1px rgba(15,23,42,.05);
  animation: rise .4s var(--ease) both;
}
.teaser[hidden] { display: none; }
.teaser .text { flex: 1; text-align: left; font-size: 14px; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.teaser .who { display: block; font-size: 12px; font-weight: 600; color: var(--muted); margin-bottom: 2px; }
.teaser .x { flex: none; width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; color: var(--muted); margin: -4px -4px 0 0; }
.teaser .x:hover { background: var(--surface); color: var(--ink); }
.teaser .x svg { width: 14px; height: 14px; }

/* Panel */
.panel {
  position: fixed; right: 20px; bottom: 92px; z-index: 2147483000;
  width: min(400px, calc(100vw - 32px)); height: min(640px, calc(100vh - 120px));
  display: flex; flex-direction: column; overflow: hidden;
  background: #fff; border-radius: var(--radius);
  box-shadow: 0 24px 64px -12px rgba(15,23,42,.35), 0 0 0 1px rgba(15,23,42,.06);
  transform-origin: bottom right; animation: open .28s var(--ease) both;
}
.panel[hidden] { display: none; }

.head {
  position: relative; display: flex; align-items: center; gap: 12px; padding: 16px 12px 16px 16px;
  background: linear-gradient(135deg, var(--brand), color-mix(in srgb, var(--brand) 78%, #000));
  color: var(--on-brand);
}
.avatar {
  position: relative; flex: none; width: 40px; height: 40px; border-radius: 50%;
  display: grid; place-items: center; font-weight: 700; font-size: 16px;
  background: color-mix(in srgb, var(--on-brand) 18%, transparent); color: var(--on-brand);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--on-brand) 30%, transparent);
}
.avatar .dot { position: absolute; right: -1px; bottom: -1px; width: 12px; height: 12px; border-radius: 50%; background: #22c55e; border: 2px solid var(--brand); }
.head .title { flex: 1; min-width: 0; }
.head .name { font-weight: 700; font-size: 16px; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.head .sub { font-size: 12.5px; opacity: .85; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.icon-btn { flex: none; width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; color: var(--on-brand); opacity: .85; transition: background .15s, opacity .15s; }
.icon-btn:hover { opacity: 1; background: color-mix(in srgb, var(--on-brand) 14%, transparent); }
.icon-btn:disabled { opacity: .35; cursor: default; background: none; }
.icon-btn svg { width: 20px; height: 20px; }
.head .icon-btn:focus-visible { outline-color: var(--on-brand); }

.demo { flex: none; background: #fffbeb; color: #92400e; font-size: 12px; padding: 6px 12px; text-align: center; border-bottom: 1px solid #fde68a; }

/* Conversation */
.log {
  flex: 1; overflow-y: auto; overscroll-behavior: contain; scroll-behavior: smooth;
  padding: 18px 14px 8px; display: flex; flex-direction: column; gap: 4px; background: var(--surface);
}
.log::-webkit-scrollbar { width: 8px; }
.log::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 8px; border: 2px solid var(--surface); }
.intro { text-align: center; color: var(--muted); font-size: 12px; margin: 0 0 10px; }
.row { display: flex; align-items: flex-end; gap: 8px; animation: rise .3s var(--ease) both; }
* + .row:not(.follow) { margin-top: 10px; }
.row.user { justify-content: flex-end; }
.row .avatar { width: 28px; height: 28px; font-size: 12px; background: var(--brand); color: var(--on-brand); box-shadow: none; }
.row.follow .avatar { visibility: hidden; }
.msg { max-width: 80%; padding: 10px 14px; border-radius: 18px; font-size: 14.5px; line-height: 1.5; overflow-wrap: anywhere; }
.msg.assistant { background: #fff; color: var(--ink); border-bottom-left-radius: 6px; box-shadow: 0 1px 2px rgba(15,23,42,.06), 0 0 0 1px rgba(15,23,42,.05); }
.row.follow .msg.assistant { border-top-left-radius: 6px; }
.msg.user { background: var(--brand); color: var(--on-brand); border-bottom-right-radius: 6px; white-space: pre-wrap; }
.msg.error { max-width: 100%; flex: 1; background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; border-radius: 12px; font-size: 13.5px; }
.msg p + p, .msg p + ul, .msg p + ol, .msg ul + p, .msg ol + p { margin-top: 8px; }
.msg ul, .msg ol { padding-left: 20px; }
.msg li + li { margin-top: 2px; }
.msg strong { font-weight: 650; }
.msg a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
.msg.assistant a { color: color-mix(in srgb, var(--brand) 85%, #000); }

.typing { display: inline-flex; gap: 4px; padding: 4px 0; }
.typing span { width: 7px; height: 7px; border-radius: 50%; background: #94a3b8; animation: bounce 1.2s infinite var(--ease); }
.typing span:nth-child(2) { animation-delay: .15s; }
.typing span:nth-child(3) { animation-delay: .3s; }

.chips { display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 0 4px 36px; animation: rise .35s var(--ease) both .1s; }
.chip {
  padding: 8px 14px; border-radius: 999px; font-size: 13.5px; font-weight: 500; line-height: 1.3; text-align: left;
  background: #fff; color: color-mix(in srgb, var(--brand) 88%, #000); border: 1px solid var(--brand-line);
  transition: background .15s, transform .15s var(--ease);
}
.chip:hover { background: var(--brand-soft); transform: translateY(-1px); }

/* Composer */
.composer { flex: none; padding: 10px 12px 8px; background: #fff; border-top: 1px solid var(--line); }
.field {
  display: flex; align-items: flex-end; gap: 6px; padding: 6px 6px 6px 14px; border-radius: 22px;
  background: var(--surface); border: 1px solid var(--line); transition: border-color .15s, box-shadow .15s, background .15s;
}
.field:focus-within { background: #fff; border-color: var(--brand-line); box-shadow: 0 0 0 4px var(--brand-soft); }
textarea {
  flex: 1; resize: none; border: 0; outline: 0; background: transparent; color: var(--ink);
  font-size: 14.5px; line-height: 20px; padding: 8px 0; height: 36px; max-height: 120px;
}
textarea:focus-visible { outline: none; }
textarea::placeholder { color: #94a3b8; }
.send {
  flex: none; width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center;
  background: var(--brand); color: var(--on-brand); transition: transform .15s var(--ease), opacity .15s;
}
.send svg { width: 18px; height: 18px; }
.send:hover:not(:disabled) { transform: scale(1.06); }
.send:disabled { opacity: .35; cursor: default; }
.attach {
  flex: none; width: 32px; height: 36px; margin-left: -8px; display: grid; place-items: center;
  color: var(--muted); border-radius: 50%; transition: color .15s;
}
.attach svg { width: 18px; height: 18px; }
.attach:hover:not(:disabled) { color: var(--brand); }
.attach:disabled { opacity: .35; cursor: default; }
.count { font-size: 11px; color: var(--muted); text-align: right; padding: 4px 6px 0; }
.count[hidden] { display: none; }

.foot { flex: none; padding: 2px 16px 10px; background: #fff; font-size: 11px; line-height: 1.45; color: var(--muted); text-align: center; }
.privacy a { color: inherit; text-decoration: underline; }
.powered { margin-top: 4px; color: #94a3b8; letter-spacing: .02em; }
.powered b { font-weight: 600; color: var(--muted); }

@keyframes open { from { opacity: 0; transform: translateY(12px) scale(.96); } to { opacity: 1; transform: none; } }
@keyframes rise { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@keyframes pop-in { from { opacity: 0; transform: scale(.6); } to { opacity: 1; transform: none; } }
@keyframes bounce { 0%, 60%, 100% { transform: none; opacity: .5; } 30% { transform: translateY(-4px); opacity: 1; } }

@media (max-width: 480px) {
  .panel { right: 0; bottom: 0; width: 100vw; height: 100dvh; border-radius: 0; transform-origin: bottom center; }
  .head { padding-top: max(16px, env(safe-area-inset-top)); }
  .foot { padding-bottom: max(10px, env(safe-area-inset-bottom)); }
  .launcher { right: 16px; bottom: 16px; }
  .launcher[aria-expanded="true"] { display: none; }
  .teaser { right: 16px; bottom: 84px; }
  /* 16px stops iOS zooming into the page when the box gets focus. */
  textarea { font-size: 16px; }
  .msg { max-width: 86%; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: .01ms !important; animation-delay: 0s !important; transition-duration: .01ms !important; scroll-behavior: auto !important; }
}
`;
