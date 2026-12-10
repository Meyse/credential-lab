// Renders a share-response state (GET /api/response/<id>, or the redirect landing page). Shared by both pages.
(function () {
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter((k) => k !== null && k !== undefined)); return e; };
  const verdict = (pass) => pass === true ? el("span", { className: "verdict pass", textContent: "Pass" }) : pass === false ? el("span", { className: "verdict fail", textContent: "Fail" }) : el("span", { className: "verdict none", textContent: "Not checked" });
  const checkList = (checks) => el("ul", { className: "resp-checks" }, ...checks.map((c) => el("li", {}, verdict(c.pass), el("span", {}, c.name, c.detail ? el("span", { className: "why", textContent: c.detail }) : null))));
  const when = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  window.renderResponse = function (s) {
    if (!s || s.state === "waiting") return el("div", {}, el("p", { className: "resp-state", textContent: "Waiting for the response…" }), el("p", { className: "muted", textContent: "Scan the code with the phone and share. This updates by itself." }));
    if (s.state === "checking") return el("p", { className: "resp-state", textContent: "Response arrived. Checking…" });
    const enc = { decrypted: "Encrypted, and this tool decrypted it.", "not-encrypted": "Not encrypted.", "cannot-decrypt": "Encrypted. This tool cannot decrypt it, so the shared fields are not shown." }[s.encryption];
    return el("div", {},
      el("p", { className: `resp-state ${s.allPass ? "ok" : "bad"}`, textContent: `Received ${when(s.receivedAt)} by ${s.via === "post" ? "POST" : "redirect"}: ${s.allPass ? "all checks pass" : "some checks fail"}` }),
      el("p", { className: "resp-who" }, "Signed by ", el("strong", { textContent: s.signer?.name ?? "unknown identity" }), el("br"), el("span", { className: "addr", textContent: s.signer?.address ?? "no signature" })),
      el("p", { className: "muted", textContent: `${enc} ${s.bytes} bytes.` }),
      checkList(s.checks),
      ...s.credentials.map((c) => el("section", { className: "resp-cred" },
        el("h3", { textContent: c.title ?? "Shared credential" }),
        el("div", { className: "muted" }, "Issued by ", el("strong", { textContent: c.issuer.name ?? "unknown" }), " ", el("span", { className: "resp-mono", textContent: c.issuer.address })),
        el("div", { style: "height:10px" }),
        checkList(c.checks),
        el("dl", { className: "resp-fields" }, ...c.fields.flatMap((f) => [
          el("dt", { textContent: f.label, title: f.key }),
          el("dd", {}, f.image ? el("img", { src: f.image, alt: f.label }) : f.value ?? ""),
        ])))));
  };

  window.renderLanding = function ({ id, state, error }) {
    const head = document.getElementById("headline");
    head.textContent = error ? "Response not taken" : state && state.state === "received" ? "Response received" : "No response yet";
    document.getElementById("result").replaceChildren(...[
      error ? el("p", { className: "resp-error", textContent: error }) : null,
      el("p", { className: "resp-mono", textContent: `Request ${id}` }),
      state ? window.renderResponse(state) : null].filter(Boolean));
  };
})();
