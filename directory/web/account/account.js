// The signed-in pages of digi.directory. The wallet is asked for exactly two things: which account, and one
// signature over a text message (personal_sign). Never a transaction, never an approval.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const api = async (method, path, body) => {
    const res = await fetch('/api/v1' + path, { method, credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error((json.error && json.error.message) || 'Something went wrong.'), { status: res.status });
    return json;
  };
  const say = (text) => { $('status').textContent = text || ''; };
  const el = (tag, props = {}, kids = []) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const NAMES = { 'claude-desktop': 'Claude desktop companion', 'claude-code': 'Claude Code plugin', 'opencode-desktop': 'OpenCode Desktop', 'opencode-terminal': 'OpenCode terminal' };
  const toHex = (text) => '0x' + Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, '0')).join('');

  // ---- wallets present in this browser (EIP-6963, with the old window.ethereum as a fallback) ----
  const wallets = new Map();
  function drawWallets() {
    const box = $('wallets'); box.replaceChildren();
    for (const [name, provider] of wallets) box.append(el('button', { textContent: 'Sign in with ' + name, onclick: (e) => signIn(provider, e.target) }));
    $('noWallet').hidden = wallets.size > 0;
  }
  window.addEventListener('eip6963:announceProvider', (e) => {
    if (e.detail && e.detail.provider) { wallets.delete('your wallet'); wallets.set(String(e.detail.info && e.detail.info.name || 'wallet').slice(0, 30), e.detail.provider); drawWallets(); }
  });
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  if (!wallets.size && window.ethereum) wallets.set('your wallet', window.ethereum);

  async function signIn(provider, button) {
    button.disabled = true; say('Waiting for your wallet...');
    try {
      const [address] = await provider.request({ method: 'eth_requestAccounts' });
      const { message } = await api('POST', '/auth/nonce', { address });
      const signature = await provider.request({ method: 'personal_sign', params: [toHex(message), address] });
      await api('POST', '/auth/verify', { message, signature });
      say(''); await load();
    } catch (e) {
      say(e && e.code === 4001 ? 'You cancelled in the wallet. Nothing happened.' : 'Sign-in failed. ' + (e && e.message || ''));
    } finally { button.disabled = false; }
  }

  // ---- signed in ----
  async function load() {
    let me;
    try { me = await api('GET', '/me'); } catch (e) {
      if (e.status !== 401) say('I could not reach digi.directory. Try again in a moment.');
      $('signedIn').hidden = true; $('who').hidden = true; $('signedOut').hidden = false; drawWallets(); return;
    }
    $('signedOut').hidden = true; $('signedIn').hidden = false; $('who').hidden = false;
    const a = me.addresses[0]; $('addr').textContent = a.slice(0, 6) + '...' + a.slice(-4);
    await Promise.all([loadDigis(), loadPasses()]);
    // the testnet spawn page is linked only while the service has it switched on
    api('GET', '/site').then((s) => { $('spawnLink').hidden = !s.spawn_page; }, () => {});
    if (location.hash === '#pair') $('code').focus();
  }
  // The digi itself, drawn from its seed by the same generator every companion uses (digi.js, built from src/).
  // A token from a generator version this page does not carry is listed without a picture rather than drawn wrong.
  function portrait(d) {
    try {
      if (typeof makeDigi !== 'function' || d.generator_version !== GEN_VERSION) return null;
      const digi = makeDigi(Number(d.seed) >>> 0);
      const canvas = el('canvas', { className: 'portrait', width: 144, height: 144 });
      canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', digi.name + ', a screen-headed entity with the face ' + digi.faceText);
      const draw = () => { const c = canvas.getContext('2d'); c.clearRect(0, 0, 144, 144); paint(c, digi, { cell: 6, ox: 0, oy: 0, ab: 0 }); };
      draw(); if (document.fonts && document.fonts.load) document.fonts.load('32px DotGothic16', digi.faceText).then(draw, () => {});
      return { canvas, name: digi.name, kind: RARITY[digi.rar] + ' ' + digi.type + ' type' };
    } catch { return null; }
  }
  async function loadDigis() {
    const { digis, stale } = await api('GET', '/me/digis');
    $('stale').hidden = !stale; $('noDigis').hidden = digis.length > 0;
    $('digis').replaceChildren(...digis.map((d) => {
      const seedHex = Number(d.seed).toString(16).padStart(8, '0');
      const stages = el('ul', { className: 'stages' }, Object.entries(d.growth).map(([p, g]) =>
        el('li', {}, [NAMES[p] || p, ': ', el('b', { textContent: g.stage }), ' (' + g.total.toLocaleString('en') + ' tokens)'])));
      const digi = portrait(d);
      const title = 'digi #' + d.token_id + (digi ? ' ' + digi.name : '');
      return el('li', {}, [el('div', { className: 'who' }, [...(digi ? [digi.canvas] : []), el('div', {}, [el('div', { className: 'name', textContent: title }),
        ...(digi ? [el('div', { className: 'small', textContent: digi.kind })] : []), stages])]),
        el('a', { className: 'home', href: '/#digi-' + seedHex, textContent: 'See it' })]);
    }));
  }
  async function loadPasses() {
    const { passes } = await api('GET', '/passes');
    $('noPasses').hidden = passes.length > 0;
    $('passes').replaceChildren(...passes.map((p) => el('li', {}, [
      el('div', {}, [el('div', { className: 'name', textContent: (NAMES[p.platform] || p.platform) + ' on ' + p.install_name }),
        el('div', { className: 'small', textContent: 'Approved ' + new Date(p.created_at * 1000).toLocaleDateString() + ', last seen ' + new Date(p.last_used_at * 1000).toLocaleDateString() })]),
      el('button', { className: 'quiet', textContent: 'Remove', onclick: async (e) => { e.target.disabled = true; try { await api('POST', '/passes/revoke', { pass_id: p.id }); } catch (err) { say(err.message); } await loadPasses(); } }),
    ])));
  }

  // ---- approve a platform ----
  let pending = null;
  $('codeForm').addEventListener('submit', async (e) => {
    e.preventDefault(); say(''); $('confirm').hidden = true;
    try {
      pending = await api('GET', '/pair/lookup?code=' + encodeURIComponent($('code').value));
      $('cPlatform').textContent = NAMES[pending.platform] || pending.platform; $('cInstall').textContent = pending.install_name;
      $('confirm').hidden = false; $('approve').focus();
    } catch (err) { say(err.message); }
  });
  const decide = (what) => async () => {
    if (!pending) return;
    try { await api('POST', '/pair/' + what, { user_code: pending.user_code }); say(what === 'approve' ? 'Approved. Your companion will pick it up in a few seconds.' : 'Refused.'); }
    catch (err) { say(err.message); }
    pending = null; $('confirm').hidden = true; $('code').value = ''; await loadPasses();
  };
  $('approve').addEventListener('click', decide('approve'));
  $('deny').addEventListener('click', decide('deny'));
  $('out').addEventListener('click', async () => { try { await api('POST', '/auth/logout', {}); } catch {} await load(); });

  load();
})();
