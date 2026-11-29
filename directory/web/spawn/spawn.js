// The spawn page. Testnet only in this release candidate: the service switches it on with SPAWN_PAGE=1 and never
// on mainnet. The wallet is asked for three things and nothing else: which account, which chain, and the spawn
// transaction itself (plus the delivery, only if the owner presses that button). No signature, no approval.
// Everything is read from the chain through the owner's own wallet. The service holds no key and sends nothing.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, kids = []) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const say = (text) => { $('status').textContent = text || ''; };
  const show = (id) => { for (const s of ['closed', 'connect', 'order', 'waiting', 'done']) $(s).hidden = s !== id; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // The contract's interface: the first 4 bytes of keccak256 of each signature. directory/test/spawn.test.js
  // checks every one of these against contracts/abi/Digi.json.
  const SEL = {
    spawn: '7ec0c82d', deliver: '3bd5d173', open: 'fcfff16f', price: 'a035b1fe', MAX_SUPPLY: '32cb6b0c', MAX_PER_TX: 'f43a22dc',
    totalSupply: '18160ddd', pending: 'e20ccec3', lastDelivered: '3e018ba2', orderOf: 'c7e85f94', GENERATOR_VERSION: '59052496',
  };
  const ERRORS = {
    '30aa6423': 'Spawning is closed right now.', '888e58a8': 'That is more than one order can hold.',
    '0dd32d1c': 'The price changed. Reload the page and try again.', '52df9fe5': 'Sold out. There are not that many left.',
  };
  const TOPIC = {
    Ordered: '0xcd344c0ccf6f9511aa79bbab804a856ba9ddb63d6875042569898465cf457d94',
    Spawned: '0x4d1f67ffc14e11474863968424ceb15588a03dd4ea497bdb4c0321e384aba711',
  };
  const CHAINS = { 11155111: 'Sepolia', 17000: 'Holesky', 31337: 'a local test chain' };
  const word = (n) => BigInt(n).toString(16).padStart(64, '0');
  const hexq = (n) => '0x' + BigInt(n).toString(16);
  const words = (data) => { const s = data.slice(2), out = []; for (let i = 0; i + 64 <= s.length; i += 64) out.push(BigInt('0x' + s.slice(i, i + 64))); return out; };
  const eth = (wei) => { const s = wei.toString().padStart(19, '0'), whole = s.slice(0, -18), frac = s.slice(-18).replace(/0+$/, ''); return whole + (frac ? '.' + frac : '') + ' ETH'; };

  let site = null, provider = null, me = null, info = null, busy = false;
  const KEY = () => 'digi.spawn.' + site.chain_id + '.' + site.contract + '.' + me;
  const rpc = (method, params = []) => provider.request({ method, params });
  const read = async (name, args = '', block = 'latest') => words(await rpc('eth_call', [{ to: site.contract, data: '0x' + SEL[name] + args }, block]));
  const reason = (e) => {
    if (e && e.code === 4001) return 'You cancelled in the wallet. Nothing happened.';
    const blob = JSON.stringify([e && e.data, e && e.error, e && e.message]) || '';
    for (const sel in ERRORS) if (blob.includes(sel)) return ERRORS[sel];
    if (/insufficient funds/i.test(blob)) return 'That wallet does not have enough test ether for this.';
    return 'That did not go through. ' + String((e && e.message) || '').slice(0, 160);
  };
  async function receipt(hash) {
    for (;;) { const r = await rpc('eth_getTransactionReceipt', [hash]); if (r && r.blockNumber) return r; await sleep(2000); }
  }

  // ---- wallets present in this browser (EIP-6963, with the old window.ethereum as a fallback) ----
  const wallets = new Map();
  function drawWallets() {
    const box = $('wallets'); box.replaceChildren();
    for (const [name, p] of wallets) box.append(el('button', { textContent: 'Connect ' + name, onclick: (e) => connect(p, e.target) }));
    $('noWallet').hidden = wallets.size > 0;
  }
  window.addEventListener('eip6963:announceProvider', (e) => {
    if (e.detail && e.detail.provider) { wallets.delete('your wallet'); wallets.set(String((e.detail.info && e.detail.info.name) || 'wallet').slice(0, 30), e.detail.provider); if (site && site.spawn_page) drawWallets(); }
  });

  async function connect(p, button) {
    button.disabled = true; say('Waiting for your wallet...');
    try {
      provider = p;
      const [address] = await rpc('eth_requestAccounts');
      if (Number(BigInt(await rpc('eth_chainId'))) !== site.chain_id) {
        try { await rpc('wallet_switchEthereumChain', [{ chainId: hexq(site.chain_id) }]); } catch { /* checked below */ }
        if (Number(BigInt(await rpc('eth_chainId'))) !== site.chain_id) { say('Switch your wallet to ' + (CHAINS[site.chain_id] || 'chain ' + site.chain_id) + ' and try again.'); return; }
      }
      const code = await rpc('eth_getCode', [site.contract, 'latest']);
      if (!code || code === '0x') { say('I cannot find the digi contract on this chain. Nothing was sent.'); return; }
      me = address.toLowerCase();
      $('addr').textContent = address.slice(0, 6) + '...' + address.slice(-4); $('who').hidden = false;
      say('');
      const saved = load();
      if (saved) await follow(saved); else await openOrder();
    } catch (e) { say(reason(e)); } finally { button.disabled = false; }
  }
  const load = () => { try { const o = JSON.parse(localStorage.getItem(KEY()) || 'null'); return o && /^\d+$/.test(o.id) && /^\d+$/.test(o.block) && Number.isInteger(o.qty) && Number.isInteger(o.skip) ? o : null; } catch { return null; } };
  const save = (o) => { try { if (o) localStorage.setItem(KEY(), JSON.stringify(o)); else localStorage.removeItem(KEY()); } catch { /* private mode: the order is still on chain */ } };

  // ---- step 1: the order ----
  async function openOrder() {
    const [[open], [price], [max], [supply], [pending], [perTx], [version]] = await Promise.all(
      ['open', 'price', 'MAX_SUPPLY', 'totalSupply', 'pending', 'MAX_PER_TX', 'GENERATOR_VERSION'].map((n) => read(n)));
    const left = max - supply - pending, most = left < perTx ? left : perTx;
    info = { price, most, version: Number(version) };
    $('price').textContent = eth(price) + ' each';
    $('left').textContent = left + ' of ' + max;
    $('contract').textContent = site.contract;
    const shut = !open ? 'Spawning is closed right now.' : left === 0n ? 'Sold out.' : info.version !== GEN_VERSION ? 'This page cannot draw digis from generator version ' + info.version + ', so it will not spawn them.' : '';
    $('shut').textContent = shut; $('shut').hidden = !shut; $('form').hidden = !!shut;
    $('qty').max = String(most); $('qty').value = '1'; total();
    show('order');
  }
  const qty = () => { const n = Number($('qty').value); return Number.isInteger(n) && n >= 1 && info && BigInt(n) <= info.most ? n : 0; };
  function total() { const n = qty(); $('total').textContent = n ? 'Total: ' + eth(info.price * BigInt(n)) + ', plus gas.' : info ? 'Pick 1 to ' + info.most + '.' : ''; }
  $('qty').addEventListener('input', total);
  $('form').addEventListener('submit', async (e) => {
    e.preventDefault(); const n = qty(); if (!n || busy) return;
    busy = true; $('go').disabled = true;
    try {
      const tx = { from: me, to: site.contract, value: hexq(info.price * BigInt(n)), data: '0x' + SEL.spawn + word(n) };
      say('Checking...'); await rpc('eth_call', [tx, 'latest']); // a dry run first, so a refusal costs nothing
      say('Confirm the order in your wallet.');
      const hash = await rpc('eth_sendTransaction', [tx]);
      say('Order sent. Waiting for it to land...');
      const r = await receipt(hash);
      if (r.status !== '0x1') { say('The order failed on chain. You were not charged for a digi.'); return; }
      const log = r.logs.find((l) => l.address.toLowerCase() === site.contract && l.topics[0] === TOPIC.Ordered);
      if (!log) { say('The order landed but I cannot read it back. Check your wallet history.'); return; }
      const id = BigInt(log.topics[1]), [, ready] = words(log.data);
      // digis owed to this wallet by its earlier orders arrive first. Count them, as of the order's own block
      const [last] = await read('lastDelivered', '', r.blockNumber); let skip = 0;
      for (let i = last + 1n; i < id && id - i <= 200n; i++) { const o = words(await rpc('eth_call', [{ to: site.contract, data: '0x' + SEL.orderOf + word(i) }, r.blockNumber])); if (('0x' + o[0].toString(16).padStart(40, '0')) === me) skip += Number(o[1]); }
      const order = { id: id.toString(), block: BigInt(r.blockNumber).toString(), ready: ready.toString(), qty: n, skip };
      save(order); say(''); await follow(order);
    } catch (err) { say(reason(err)); } finally { busy = false; $('go').disabled = false; }
  });

  // ---- step 2: the delivery ----
  let following = 0;
  async function follow(order) {
    const mine = ++following;
    $('orderId').textContent = '#' + order.id; show('waiting'); $('self').hidden = true;
    for (;;) {
      if (mine !== following) return;
      try {
        const [last] = await read('lastDelivered'), block = BigInt(await rpc('eth_blockNumber'));
        if (last >= BigInt(order.id)) { await delivered(order); return; }
        const [, , ready] = await read('orderOf', word(order.id)); // moves if the order had to be rescheduled
        const can = block > ready;
        $('waitText').textContent = can ? 'Paid and ready. Waiting for the delivery.' : 'Paid. It can be delivered after block ' + ready + '. The chain is at block ' + block + '.';
        $('self').hidden = !can;
        $('deliver').dataset.count = String(BigInt(order.id) - last > 20n ? 20n : BigInt(order.id) - last);
      } catch { $('waitText').textContent = 'I lost the connection to your wallet. Still trying...'; }
      await sleep(3000);
    }
  }
  $('deliver').addEventListener('click', async () => {
    if (busy) return; busy = true; $('deliver').disabled = true;
    try {
      const tx = { from: me, to: site.contract, data: '0x' + SEL.deliver + word($('deliver').dataset.count || 1) };
      say('Confirm the delivery in your wallet.');
      const r = await receipt(await rpc('eth_sendTransaction', [tx]));
      say(r.status === '0x1' ? '' : 'The delivery failed on chain. Try again in a moment.');
    } catch (err) { say(reason(err)); } finally { busy = false; $('deliver').disabled = false; }
  });
  async function delivered(order) {
    const logs = await rpc('eth_getLogs', [{ address: site.contract, fromBlock: hexq(order.block), toBlock: 'latest', topics: [TOPIC.Spawned, null, '0x' + '0'.repeat(24) + me.slice(2)] }]);
    const sorted = logs.filter((l) => !l.removed).sort((a, b) => Number(BigInt(a.blockNumber) - BigInt(b.blockNumber)) || Number(BigInt(a.logIndex) - BigInt(b.logIndex)));
    const ours = sorted.slice(order.skip, order.skip + order.qty);
    $('digis').replaceChildren(...ours.map((l) => card(BigInt(l.topics[1]).toString(), Number(words(l.data)[0]))));
    if (!ours.length) $('digis').append(el('li', { textContent: 'Delivered. I could not read the tokens back, so look in your wallet or sign in to see them.' }));
    save(null); say(''); show('done');
  }
  // one spawned digi, drawn from its seed by the same generator every companion uses
  function card(tokenId, seed) {
    const d = makeDigi(seed >>> 0), hex = d.hex;
    const canvas = el('canvas', { className: 'portrait', width: 144, height: 144 });
    canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', d.name + ', a screen-headed entity with the face ' + d.faceText);
    const draw = () => { const c = canvas.getContext('2d'); c.clearRect(0, 0, 144, 144); paint(c, d, { cell: 6, ox: 0, oy: 0, ab: 0 }); };
    draw(); if (document.fonts && document.fonts.load) document.fonts.load('32px DotGothic16', d.faceText).then(draw, () => {});
    return el('li', {}, [el('div', { className: 'who' }, [canvas, el('div', {}, [el('div', { className: 'name', textContent: 'digi #' + tokenId + ' ' + d.name }),
      el('div', { className: 'small', textContent: RARITY[d.rar] + ' ' + d.type + ' type, seed ' + hex })])]), el('a', { className: 'home', href: '../#digi-' + hex, textContent: 'See it' })]);
  }
  $('again').addEventListener('click', () => { openOrder().catch((e) => say(reason(e))); });

  // ---- start ----
  (async () => {
    try {
      const res = await fetch('../api/v1/site', { credentials: 'omit' });
      site = res.ok ? await res.json() : null;
    } catch { site = null; }
    if (!site || !site.spawn_page || !/^0x[0-9a-f]{40}$/.test(site.contract) || site.chain_id === 1) { show('closed'); return; }
    $('chainName').textContent = CHAINS[site.chain_id] || 'chain ' + site.chain_id; $('testnet').hidden = false;
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    if (!wallets.size && window.ethereum) wallets.set('your wallet', window.ethereum);
    drawWallets(); show('connect');
  })();
})();
