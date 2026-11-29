// The spawn page. This is the one page on digi.directory that asks a wallet for a transaction, and only when the
// buyer presses the button: spawn(quantity) on the digi contract, paying price * quantity. Sign-in never does.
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
  const word = (n) => BigInt(n).toString(16).padStart(64, '0');
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const eth = (wei) => { const s = BigInt(wei).toString().padStart(19, '0'); return (s.slice(0, -18) + '.' + s.slice(-18)).replace(/\.?0+$/, ''); };
  const days = (sec) => sec >= 172800 ? Math.round(sec / 86400) + ' days' : sec >= 7200 ? Math.round(sec / 3600) + ' hours' : Math.max(1, Math.round(sec / 60)) + ' minutes';
  const qty = () => Math.max(1, Math.min(Number($('qty').value) || 1, info.max_per_tx, info.remaining));
  let info = null, busy = false;

  const wallets = new Map();
  function drawWallets() {
    const box = $('wallets'); box.replaceChildren();
    for (const [name, provider] of wallets) box.append(Object.assign(document.createElement('button'), { textContent: 'Spawn with ' + name, onclick: () => walletSpawn(provider) }));
    $('noWallet').hidden = wallets.size > 0;
  }
  window.addEventListener('eip6963:announceProvider', (e) => {
    if (e.detail && e.detail.provider) { wallets.delete('your wallet'); wallets.set(String(e.detail.info && e.detail.info.name || 'wallet').slice(0, 30), e.detail.provider); drawWallets(); }
  });
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  if (!wallets.size && window.ethereum) wallets.set('your wallet', window.ethereum);

  function progress(step, note, done) {
    $('progress').hidden = false; $('step').textContent = step; $('stepNote').textContent = note || ''; $('done').hidden = !done;
  }

  async function walletSpawn(provider) {
    if (busy) return; busy = true; say('');
    try {
      const [from] = await provider.request({ method: 'eth_requestAccounts' });
      const want = '0x' + info.chain_id.toString(16);
      if (BigInt(await provider.request({ method: 'eth_chainId' })) !== BigInt(info.chain_id)) {
        await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: want }] });
      }
      info = await api('GET', '/spawn/info'); // the price, read again right before sending
      if (!info.open || info.remaining < 1) { await load(); return; }
      const n = qty();
      const balanceOf = () => provider.request({ method: 'eth_call', params: [{ to: info.contract, data: info.call.balance_of + word(from) }, 'latest'] }).then(BigInt);
      const before = await balanceOf();
      progress('Check your wallet.', 'You are paying ' + eth(BigInt(info.price_wei) * BigInt(n)) + ' ETH for ' + n + (n === 1 ? ' digi' : ' digis') + '. No refund, no cancel.');
      const hash = await provider.request({ method: 'eth_sendTransaction', params: [{ from, to: info.contract, data: info.call.spawn + word(n), value: '0x' + (BigInt(info.price_wei) * BigInt(n)).toString(16) }] });
      progress('Sent. Waiting for Ethereum to confirm your payment.', 'Keep this page open, or come back later. Nothing more to sign.');
      let receipt = null;
      while (!receipt) { await sleep(3000); receipt = await provider.request({ method: 'eth_getTransactionReceipt', params: [hash] }).catch(() => null); }
      if (BigInt(receipt.status) !== 1n) { progress('The transaction failed and nothing was charged except gas.', 'The price or the supply probably changed. Try again.'); return; }
      progress('Paid. Your digi is being delivered.', 'This takes about half a minute.');
      for (let i = 0; i < 200; i++) {
        if (await balanceOf().catch(() => before) >= before + BigInt(n)) { progress(n === 1 ? 'Your digi is here.' : 'Your digis are here.', '', true); return; }
        await sleep(3000);
      }
      progress('Paid. Delivery is taking longer than usual.', 'Your order is safe on chain and will be delivered. Check My digis in a few minutes.', true);
    } catch (e) {
      $('progress').hidden = true;
      say(e && e.code === 4001 ? 'You cancelled in the wallet. Nothing happened.' : 'That did not go through. ' + (e && e.message || ''));
    } finally { busy = false; }
  }

  $('card').addEventListener('click', async () => {
    if (busy) return; busy = true; $('card').disabled = true; say('');
    try { location.href = (await api('POST', '/checkout', { quantity: qty() })).url; }
    catch (e) { say(e.message); $('card').disabled = false; busy = false; }
  });

  async function load() {
    try { info = await api('GET', '/spawn/info'); } catch (e) { say(e.message); return; }
    $('closed').hidden = info.open || info.remaining < 1; $('soldOut').hidden = info.remaining > 0;
    $('shop').hidden = !info.open || info.remaining < 1;
    if ($('shop').hidden) return;
    $('left').textContent = info.remaining.toLocaleString('en');
    $('qty').max = Math.min(info.max_per_tx, info.remaining);
    const price = () => { $('priceLine').textContent = eth(BigInt(info.price_wei) * BigInt(qty())) + ' ETH' + (info.card.available ? ', or ' + (info.card.unit_amount * Math.min(qty(), info.card.max_quantity) / 100).toFixed(2) + ' ' + info.card.currency.toUpperCase() + ' by card' : '') + '.'; };
    $('qty').oninput = price; price();
    drawWallets();
    $('cardBox').hidden = !info.card.available;
    if (info.card.available) {
      $('hold').textContent = days(info.card.hold_seconds); $('testMode').hidden = !info.card.test_mode;
      const signedIn = await api('GET', '/me').then(() => true, () => false);
      $('needSignIn').hidden = signedIn; $('card').hidden = !signedIn;
    }
  }
  $('qtyForm').addEventListener('submit', (e) => e.preventDefault());
  load();
})();
