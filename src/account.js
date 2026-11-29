// The account layer: everything a companion does with digi.directory, for every platform. A platform hands it a way
// to send a request, a place to keep a small piece of text and a clock, and calls beat() now and then.
//
// The rules it holds to, in one place:
// - With nobody signed in and no pairing under way, it sends nothing. send() is only ever reached through call(),
//   and call() refuses unless there is a pass or a pairing the owner started.
// - It talks to digi.directory's platform routes and nowhere else.
// - It sends the pairing's platform name, the pass, a digi's token id and token counts. Nothing else exists to send:
//   no chat text, prompt or file name ever reaches this file.
// - It never sees a wallet, a signature or a key. Signing in happens on digi.directory, in the owner's browser.
// - A free digi has no token id, so nothing it does can be counted: count() drops anything with no owned digi active.
const DIRECTORY = "https://digi.directory";
const PLATFORM_NAMES = {"claude-desktop":"Claude desktop app","claude-code":"Claude Code","opencode-desktop":"OpenCode Desktop","opencode-terminal":"OpenCode terminal"};
// a staging or local service can be named by the owner. Anything else falls back to digi.directory
const directoryBase = u => { u = String(u || "").replace(/\/+$/, ""); return /^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(u) ? u : DIRECTORY };
// what digi.directory says about one digi, checked before anything is drawn from it
function cleanOwned(x) {
  if (!x || typeof x !== "object") return null;
  const id = String(x.token_id), seed = Number(x.seed), gv = Number(x.generator_version), total = Number(x.total);
  if (!/^\d{1,78}$/.test(id) || !/^\d{1,10}$/.test(String(x.seed)) || !(seed >= 0 && seed <= 4294967295) || !Number.isInteger(gv)) return null;
  return {token_id: id, seed: seed >>> 0, generator_version: gv, stage: stageOf(x.stage), total: total >= 0 ? Math.floor(total) : 0};
}

// host: { platform, base?, send(method, url, headers, body) -> Promise<{status, text}>, load() -> text or a promise of it,
//         save(text), now() -> ms, changed?() }
function makeAccount(host) {
  const base = directoryBase(host.base), api = base + "/api/v1/platform/";
  const fresh = () => ({v: 1, at: 0, pass: null, digis: [], settings: null, active: null, syncedAt: 0, stale: false});
  let S = fresh(), loaded = false;
  // kept in memory only: a pairing under way, counts not yet reported, and the report being sent
  let pairing = null, tally = {}, sending = null, offline = false, note = "", lastReport = 0, quietUntil = 0, earlyBy = 300000 + Math.random() * 600000;
  let chain = Promise.resolve();
  // one request at a time: a renewal changes both codes, so two at once would cut the pass off
  const lock = fn => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p };
  const changed = () => { try { host.changed && host.changed() } catch (e) {} };

  async function reload() {
    let t = ""; try { t = await host.load() } catch (e) {}
    let o = null; try { o = t ? JSON.parse(t) : null } catch (e) {}
    if (o && o.v === 1 && (!loaded || (o.at || 0) > S.at)) {
      const p = o.pass && typeof o.pass.a === "string" && typeof o.pass.r === "string" ? {a: o.pass.a, r: o.pass.r, exp: +o.pass.exp || 0, rexp: +o.pass.rexp || 0} : null;
      S = {v: 1, at: +o.at || 0, pass: p, digis: p && Array.isArray(o.digis) ? o.digis.map(cleanOwned).filter(Boolean) : [], settings: p && o.settings && typeof o.settings === "object" ? o.settings : null,
        active: p && o.active != null ? String(o.active) : null, syncedAt: +o.syncedAt || 0, stale: !!o.stale};
    } else if (!o && loaded && S.pass) { /* the saved copy went away under us: keep what is in memory */ }
    loaded = true;
  }
  function keep() { S.at = Math.max(host.now(), S.at + 1); try { host.save(JSON.stringify(S)) } catch (e) {} }
  function forget(why) { S = fresh(); S.at = host.now(); tally = {}; sending = null; pairing = null; offline = false; note = why || ""; try { host.save(JSON.stringify(S)) } catch (e) {} changed() }

  // the only way out. Returns {status, json} or {status: 0} when digi.directory could not be reached
  async function call(method, path, body, bearer) {
    if (!S.pass && !pairing) return {status: 0, json: null, refused: true};
    const headers = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (bearer) headers.authorization = "Bearer " + bearer;
    try {
      const r = await host.send(method, api + path, headers, body === undefined ? undefined : JSON.stringify(body));
      let json = null; try { json = r.text ? JSON.parse(r.text) : null } catch (e) {}
      const status = +r.status || 0;
      if (status >= 500 || status === 0) { offline = true; return {status: 0, json: null} }
      offline = false;
      return {status, json, code: json && json.error && json.error.code};
    } catch (e) { offline = true; return {status: 0, json: null} }
  }
  const takePass = p => { if (!p || typeof p.access_token !== "string" || typeof p.refresh_token !== "string") return false;
    const now = host.now(); S.pass = {a: p.access_token, r: p.refresh_token, exp: now + (+p.expires_in || 3600) * 1000, rexp: now + (+p.refresh_expires_in || 2592000) * 1000}; keep(); return true };

  // renews the pass. The new pair is saved before it is used. Returns true when there is a pass to use
  async function renew(margin) {
    await reload();                                   // another window of the same platform may have renewed it already
    if (!S.pass) return false;
    if (S.pass.exp - host.now() > margin) return true;
    const r = await call("POST", "pass/refresh", {refresh_token: S.pass.r});
    if (r.status === 200 && r.json && takePass(r.json.pass)) return true;
    if (r.status === 401) { forget("digi.directory signed this platform out. Pair again to get your digi back."); return false }
    return false;                                     // unreachable or busy: keep the pass and the cached digi
  }
  // a call with the pass, renewed first when it is close to running out and once more if the server says it ran out
  async function authed(method, path, body) {
    if (!S.pass) return {status: 0, json: null, refused: true};
    if (S.pass.exp - host.now() < earlyBy) await renew(earlyBy);
    if (!S.pass) return {status: 401, json: null};
    let r = await call(method, path, body, S.pass.a);
    if (r.status === 401 && r.code === "pass_expired") { S.pass.exp = 0; keep(); if (await renew(60000)) r = await call(method, path, body, S.pass.a) }
    if (r.status === 401 && S.pass) forget("digi.directory signed this platform out. Pair again to get your digi back.");
    if (r.status === 429) quietUntil = host.now() + 60000;
    return r;
  }

  function takeDigis(j) {
    if (!j || !Array.isArray(j.digis)) return;
    S.digis = j.digis.map(cleanOwned).filter(Boolean);
    S.stale = !!j.stale;
    if (j.settings && typeof j.settings === "object") S.settings = j.settings;
    // a digi that was sold is simply missing: it goes, and so does anything counted for it
    if (!S.digis.some(d => d.token_id === S.active)) { const first = S.digis.find(d => d.generator_version === GEN_VERSION); S.active = first ? first.token_id : null }
    for (const id in tally) if (!S.digis.some(d => d.token_id === id)) delete tally[id];
    S.syncedAt = host.now(); keep(); changed();
  }
  const sync = () => lock(async () => {
    await reload();
    if (!S.pass) return "signed_out";
    const r = await authed("GET", "digis");
    if (r.status === 200) { takeDigis(r.json); return "ok" }
    return S.pass ? "offline" : "signed_out";
  });

  // sends what was counted for one digi. The same report id goes out again until it is answered, so a retry is never counted twice
  const flush = () => lock(async () => {
    if (!S.pass || host.now() < quietUntil) return;
    if (!sending) {
      const id = Object.keys(tally).find(k => tally[k] > 0); if (!id) return;
      sending = {report_id: "r" + host.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12), token_id: id, tokens: Math.min(1000000000, Math.floor(tally[id]))};
      delete tally[id];
    }
    lastReport = host.now();
    const r = await authed("POST", "activity", sending);
    if (r.status === 0) return;                       // unreachable: the same report waits for the next beat
    const sent = sending; sending = null;
    if (r.status === 200 && r.json) {
      const d = S.digis.find(x => x.token_id === sent.token_id);
      if (d) { const was = d.stage; d.stage = stageOf(r.json.stage); if (r.json.total >= 0) d.total = Math.floor(+r.json.total); if (r.json.settings) S.settings = r.json.settings; keep(); if (was !== d.stage) note = "grew:" + d.stage; changed() }
    } else if (r.status === 403 && S.pass) {            // not_your_digi: it left the account
      const g = await authed("GET", "digis"); if (g.status === 200) takeDigis(g.json);
    }
  });

  return {
    base,
    // read the saved state. Sends nothing
    async init() { await reload(); return this.view() },
    signedIn: () => !!S.pass,
    // the digi to show, as digi.directory gave it, or null for the free digi
    owned() { if (!S.pass) return null; const d = S.digis.find(x => x.token_id === S.active); return d && d.generator_version === GEN_VERSION ? d : null },
    view() {
      return {signedIn: !!S.pass, offline, stale: S.stale, digis: S.digis.slice(), active: S.active, settings: S.settings, syncedAt: S.syncedAt, note,
        pairing: pairing ? {user_code: pairing.user_code, uri: pairing.uri, until: pairing.until} : null};
    },
    takeNote() { const n = note; note = ""; return n },
    // the owner chose to sign in: this is the first request a companion ever makes
    pairStart: () => lock(async () => {
      if (S.pass) return {ok: false, why: "signed_in"};
      pairing = {device: "", user_code: "", uri: "", until: host.now() + 600000, interval: 5000, next: 0};
      const r = await call("POST", "pair/start", {platform: host.platform, install_name: PLATFORM_NAMES[host.platform] || "digi"});
      const j = r.json;
      if (r.status !== 200 || !j || typeof j.device_code !== "string" || typeof j.user_code !== "string") { pairing = null; changed(); return {ok: false, why: r.status === 0 ? "offline" : r.status === 429 ? "busy" : "refused"} }
      const uri = typeof j.verification_uri === "string" && j.verification_uri.startsWith(base + "/") ? j.verification_uri : base + "/account/#pair";
      pairing = {device: j.device_code, user_code: j.user_code.slice(0, 16), uri, until: host.now() + (+j.expires_in || 600) * 1000, interval: Math.max(2, +j.interval || 5) * 1000, next: host.now() + Math.max(2, +j.interval || 5) * 1000};
      changed();
      return {ok: true, user_code: pairing.user_code, uri};
    }),
    pairCancel() { pairing = null; changed() },
    // one look at whether the owner approved. "pending", "approved", "denied", "expired", "offline" or "idle"
    pairPoll: () => lock(async () => {
      if (!pairing || !pairing.device) return "idle";
      if (host.now() > pairing.until) { pairing = null; changed(); return "expired" }
      pairing.next = host.now() + pairing.interval;
      const r = await call("POST", "pair/poll", {device_code: pairing.device});
      if (!pairing) return "idle";
      if (r.status === 200 && r.json && r.json.status === "approved" && takePass(r.json.pass)) {
        pairing = null; note = ""; changed();
        const g = await authed("GET", "digis"); if (g.status === 200) takeDigis(g.json);
        return "approved";
      }
      if (r.status === 403) { pairing = null; changed(); return "denied" }
      if (r.status === 410 || r.status === 404) { pairing = null; changed(); return "expired" }
      if (r.status === 429) pairing.next = host.now() + pairing.interval * 2;
      return r.status === 0 ? "offline" : "pending";
    }),
    sync,
    // pick which of the owner's digis this platform shows
    choose(tokenId) { tokenId = String(tokenId); if (!S.pass || !S.digis.some(d => d.token_id === tokenId && d.generator_version === GEN_VERSION)) return false; S.active = tokenId; keep(); changed(); return true },
    // tokens used while the active digi was on screen. With a free digi on screen this does nothing at all
    count(tokens) { const d = this.owned(); tokens = Math.floor(+tokens); if (!d || !(tokens > 0)) return false; tally[d.token_id] = Math.min(1000000000, (tally[d.token_id] || 0) + tokens); return true },
    pending: () => Object.values(tally).reduce((a, b) => a + b, 0) + (sending ? sending.tokens : 0),
    // call every few seconds. It polls a pairing, reports about once a minute and looks at ownership every ten minutes
    async beat() {
      const now = host.now();
      if (pairing) { if (pairing.device && now >= pairing.next) return this.pairPoll(); return "pairing" }
      if (!S.pass) return "free";
      if ((sending || Object.keys(tally).length) && now - lastReport >= 60000) await flush();
      if (S.pass && now - S.syncedAt >= 600000 && now >= quietUntil) { quietUntil = now + 30000; await sync() }
      return S.pass ? "signed_in" : "free";
    },
    flush,
    // signs this platform out: tells digi.directory if it can, then forgets everything it held
    signOut: () => lock(async () => { if (S.pass) await call("POST", "pass/revoke", undefined, S.pass.a); forget(""); return true }),
  };
}
