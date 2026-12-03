import { mountLadybug } from "./ladybug.js";

let host, canvas, label, piece, shown = false, hideTimer;

function setup() {
  host = document.createElement("div");
  host.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none;visibility:hidden;";
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `
    <style>
      canvas{position:fixed;inset:0;width:100%;height:100%;display:block;pointer-events:none}
      .msg{position:fixed;right:16px;bottom:16px;max-width:360px;padding:10px 14px;border-radius:12px;
           background:#121211;color:#fff;font:500 13px/1.4 system-ui,sans-serif;pointer-events:auto;
           box-shadow:0 8px 30px rgba(0,0,0,.3)}
      .msg b{color:#f0c419}
      .msg button{all:unset;cursor:pointer;float:right;margin-left:10px;opacity:.6}
    </style>
    <canvas></canvas>
    <div class="msg"><button title="Close">✕</button><b>🐞 Bug aaya:</b> <span></span></div>`;
  canvas = root.querySelector("canvas");
  label = root.querySelector(".msg span");
  root.querySelector("button").onclick = hide;
  (document.documentElement || document).append(host);

  piece = mountLadybug(canvas, { moving: () => shown && !document.hidden, onScreen: () => shown });

  // canvas normally clicks ko page tak jaane deta hai; bug ke upar aaye to hi pakadta hai
  addEventListener("pointermove", (e) => {
    if (!shown) return;
    canvas.style.pointerEvents = piece.busy() || piece.isNear(e.clientX, e.clientY) ? "auto" : "none";
  }, true);
}

function show(msg) {
  if (!host) setup();
  label.textContent = msg;
  if (!shown) {
    shown = true;
    host.style.visibility = "visible";
    dispatchEvent(new Event("resize")); // size sahi set ho
  }
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hide, 15000);
}

function hide() {
  shown = false;
  if (host) host.style.visibility = "hidden";
}

addEventListener("__ladybug_error", (e) => {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => show(e.detail), { once: true });
  } else show(e.detail);
});
