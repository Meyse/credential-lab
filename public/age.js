// The age check demo site. Talks to this server only: POST /api/age/session, GET /api/age/state/<id>.
(() => {
  const $ = (id) => document.getElementById(id);
  const steps = ["gate", "scan", "done", "refused"];
  let pollTimer = null;
  let session = null;

  function show(name, focusId) {
    steps.forEach((s) => { $(s).hidden = s !== name; });
    const target = focusId && $(focusId);
    if (target) target.focus({ preventScroll: true });
  }
  const stop = () => { clearInterval(pollTimer); pollTimer = null; session = null; };

  function unlock() {
    document.body.classList.remove("locked");
    $("site").removeAttribute("inert");
    $("pill").hidden = false;
  }

  function refuse(why) {
    stop();
    $("refused-text").textContent = why === "under21" ? "Your HumanPass does not show 21 or older."
      : why === "error" ? "The check did not start. Try again."
      : "We could not verify your HumanPass. Try again.";
    show("refused", "refused-title");
  }

  async function poll(id) {
    try {
      const r = await fetch(`/api/age/state/${id}`, { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      const o = await r.json();
      if (!session || session.id !== id) return;
      if (o.state === "checking") $("status-text").textContent = "Checking your HumanPass";
      else if (o.state === "approved") {
        stop(); show("done", "done-title");
        setTimeout(unlock, 3500);
      } else if (o.state === "refused") refuse(o.why);
    } catch { /* the server may be busy: the next poll tries again */ }
  }

  async function begin() {
    stop();
    $("start").disabled = true;
    try {
      const r = await fetch("/api/age/session", { method: "POST" });
      if (!r.ok) throw new Error(String(r.status));
      session = await r.json();
    } catch { $("start").disabled = false; return refuse("error"); }
    $("start").disabled = false;
    $("qr").src = session.qr;
    $("open").href = session.deeplink;
    $("status-text").textContent = "Waiting for your wallet";
    $("copy").textContent = "Copy request";
    show("scan", "scan-title");
    const id = session.id;
    pollTimer = setInterval(() => poll(id), 1000);
  }

  $("start").onclick = begin;
  $("retry").onclick = begin;
  $("back").onclick = () => { stop(); show("gate"); $("start").focus(); };
  $("copy").onclick = async () => {
    try { await navigator.clipboard.writeText(session.deeplink); $("copy").textContent = "Copied"; }
    catch { const t = document.createElement("textarea"); t.value = session.deeplink; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove(); $("copy").textContent = "Copied"; }
  };
  // "Upload an ID document" is the slow alternative; this demo does not offer it.
  $("upload").onclick = () => {};
})();
