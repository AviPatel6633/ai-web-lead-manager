// Widget CSS. It lives inside a Shadow DOM, so the host site's CSS can't break
// it and ours can't leak out. --brand comes from the client's settings.
export const WIDGET_CSS = `
:host { all: initial; }
* { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
.launcher {
  position: fixed; right: 20px; bottom: 20px; z-index: 2147483000;
  display: flex; align-items: center; gap: 8px;
  background: var(--brand); color: #fff; border: 0; border-radius: 999px;
  padding: 12px 18px; font-size: 15px; font-weight: 600; cursor: pointer;
  box-shadow: 0 6px 24px rgba(0,0,0,.18);
}
.launcher:focus-visible, button:focus-visible, textarea:focus-visible { outline: 3px solid #fbbf24; outline-offset: 2px; }
.launcher svg { width: 20px; height: 20px; }
.panel {
  position: fixed; right: 20px; bottom: 84px; z-index: 2147483000;
  width: min(380px, calc(100vw - 24px)); height: min(600px, calc(100vh - 110px));
  display: flex; flex-direction: column; background: #fff; color: #111827;
  border-radius: 16px; overflow: hidden; box-shadow: 0 12px 48px rgba(0,0,0,.22);
}
.panel[hidden] { display: none; }
@media (max-width: 480px) {
  .panel { right: 0; bottom: 0; width: 100vw; height: 100dvh; border-radius: 0; }
  .launcher[aria-expanded="true"] { display: none; }
}
header { background: var(--brand); color: #fff; padding: 14px 16px; display: flex; align-items: center; gap: 10px; }
header .title { flex: 1; min-width: 0; }
header .name { font-weight: 700; font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
header .sub { font-size: 12px; opacity: .85; }
header button { background: transparent; border: 0; color: #fff; font-size: 22px; line-height: 1; cursor: pointer; padding: 4px 8px; }
.demo { background: #fef3c7; color: #92400e; font-size: 12px; padding: 6px 12px; text-align: center; }
.log { flex: 1; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 8px; background: #f9fafb; }
.msg { max-width: 85%; padding: 9px 12px; border-radius: 14px; font-size: 14px; line-height: 1.45; white-space: pre-wrap; word-wrap: break-word; }
.msg.assistant { background: #fff; border: 1px solid #e5e7eb; align-self: flex-start; border-bottom-left-radius: 4px; }
.msg.user { background: var(--brand); color: #fff; align-self: flex-end; border-bottom-right-radius: 4px; }
.msg.error { background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; align-self: stretch; max-width: 100%; }
.typing { display: inline-flex; gap: 4px; }
.typing span { width: 6px; height: 6px; border-radius: 50%; background: #9ca3af; animation: blink 1.2s infinite; }
.typing span:nth-child(2) { animation-delay: .2s; } .typing span:nth-child(3) { animation-delay: .4s; }
@keyframes blink { 0%, 80%, 100% { opacity: .3; } 40% { opacity: 1; } }
form { display: flex; gap: 8px; padding: 10px; border-top: 1px solid #e5e7eb; background: #fff; }
textarea { flex: 1; resize: none; border: 1px solid #d1d5db; border-radius: 10px; padding: 9px 10px; font-size: 14px; max-height: 120px; color: #111827; background: #fff; }
form button { background: var(--brand); color: #fff; border: 0; border-radius: 10px; padding: 0 14px; font-weight: 600; cursor: pointer; font-size: 14px; }
form button:disabled { opacity: .5; cursor: default; }
.privacy { font-size: 11px; color: #6b7280; padding: 0 12px 10px; background: #fff; }
.privacy a { color: inherit; }
.powered { font-size: 10px; color: #9ca3af; text-align: center; padding-bottom: 6px; background: #fff; }
`;
