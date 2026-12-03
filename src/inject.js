const send = (msg) =>
  window.dispatchEvent(new CustomEvent("__ladybug_error", { detail: String(msg).slice(0, 200) }));

// sirf JS errors (img/script load fail ka shor nahi)
addEventListener("error", (e) => { if (e.target === window) send(e.message || "Error"); }, true);
addEventListener("unhandledrejection", (e) => send(e.reason?.message || e.reason || "Unhandled promise rejection"));

// console.error bhi trigger kare (optional, nahi chahiye to hata do)
const orig = console.error;
console.error = function (...args) { send(args.map(String).join(" ")); return orig.apply(this, args); };
