(function () {
  var KEY_STORE = 'omnipay_admin_key';
  var $ = function (id) { return document.getElementById(id); };
  var LABELS = { mismatch: 'Mismatch', missing_on_chain: 'Missing on chain', orphan_chain_event: 'Chain only', status_mismatch: 'Status mismatch' };

  function el(tag, text, cls) {
    var n = document.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }

  function stat(label, value, cls) {
    var d = el('div', null, 'stat' + (cls ? ' ' + cls : ''));
    d.appendChild(el('b', String(value)));
    d.appendChild(el('span', label));
    return d;
  }

  function detailText(r) {
    var d = r.details || {};
    var parts = [];
    if (d.amount && typeof d.amount === 'object') parts.push('amount relay ' + d.amount.relay + ' / chain ' + d.amount.chain);
    else if (d.amount) parts.push('amount ' + d.amount);
    if (d.recipient) parts.push('recipient differs');
    if (d.sender) parts.push('sender differs');
    if (d.ledger) parts.push('ledger ' + d.ledger);
    return parts.join('; ');
  }

  function render(data) {
    var run = data.run;
    var flagged = data.flagged || [];
    $('out').classList.remove('hidden');
    $('refresh').classList.remove('hidden');
    var stats = $('stats');
    stats.textContent = '';
    if (run && run.summary) {
      var s = run.summary;
      stats.appendChild(stat('Checked', s.checked));
      stats.appendChild(stat('Matched', s.matched + (s.matchedPercent === null ? '' : ' (' + s.matchedPercent + '%)'), 'good'));
      stats.appendChild(stat('Mismatch', s.mismatch, s.mismatch ? 'bad' : ''));
      stats.appendChild(stat('Missing on chain', s.missingOnChain, s.missingOnChain ? 'bad' : ''));
      stats.appendChild(stat('Chain only', s.orphanChainEvents, s.orphanChainEvents ? 'bad' : ''));
      stats.appendChild(stat('Not checked', s.notChecked));
      var when = new Date(run.at).toLocaleString('en-PH', { timeZone: 'Asia/Taipei', hour12: false });
      var from = run.coverageFromMs ? new Date(run.coverageFromMs).toLocaleString('en-PH', { timeZone: 'Asia/Taipei', hour12: false }) : 'unknown';
      $('meta').textContent = 'Last run: ' + when + ' (UTC+8). Chain events indexed: ' + (run.indexed ? run.indexed.fetched : '?') + '. Checked from: ' + from + '. Payments older than that are not judged.';
    } else {
      $('meta').textContent = 'No run saved yet. Run: node scripts/run-indexer.js';
    }
    var banner = $('banner');
    if (flagged.length) {
      banner.className = 'banner bad';
      banner.textContent = flagged.length + ' item' + (flagged.length === 1 ? '' : 's') + ' flagged.';
    } else {
      banner.className = 'banner good';
      banner.textContent = 'All checked payments match the chain.';
    }
    var rows = $('rows');
    rows.textContent = '';
    $('table').classList.toggle('hidden', !flagged.length);
    $('empty').classList.toggle('hidden', !!flagged.length);
    flagged.forEach(function (r) {
      var tr = el('tr');
      var td = el('td');
      td.appendChild(el('span', LABELS[r.status] || r.status, 'tag ' + r.status));
      tr.appendChild(td);
      var tx = el('td');
      if (r.txHash && /^[0-9a-f]{64}$/i.test(r.txHash)) {
        var a = el('a', r.txHash.slice(0, 12) + '…');
        a.href = 'https://stellar.expert/explorer/testnet/tx/' + r.txHash;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        tx.appendChild(a);
      } else {
        tx.textContent = r.txHash || '-';
      }
      tr.appendChild(tx);
      tr.appendChild(el('td', r.channel || '-'));
      tr.appendChild(el('td', (r.reasons || []).join(', ')));
      tr.appendChild(el('td', detailText(r)));
      rows.appendChild(tr);
    });
  }

  function load() {
    var key = $('key').value.trim();
    if (!key) { $('error').textContent = 'Enter the admin key.'; return; }
    $('error').textContent = 'Loading…';
    fetch('/api/admin/reconciliation', { headers: { 'x-admin-key': key } })
      .then(function (res) {
        if (res.status === 401) throw new Error('Wrong admin key.');
        if (!res.ok) throw new Error('Request failed (' + res.status + ').');
        return res.json();
      })
      .then(function (data) {
        try { sessionStorage.setItem(KEY_STORE, key); } catch (e) {}
        $('error').textContent = '';
        render(data);
      })
      .catch(function (err) {
        try { sessionStorage.removeItem(KEY_STORE); } catch (e) {}
        $('error').textContent = err.message;
      });
  }

  $('load').addEventListener('click', load);
  $('refresh').addEventListener('click', load);
  $('key').addEventListener('keydown', function (e) { if (e.key === 'Enter') load(); });
  try {
    var saved = sessionStorage.getItem(KEY_STORE);
    if (saved) { $('key').value = saved; load(); }
  } catch (e) {}
})();
