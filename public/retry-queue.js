(function () {
  var KEY_STORE = 'omnipay_admin_key';
  var $ = function (id) { return document.getElementById(id); };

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

  function when(ms) {
    if (!ms) return '-';
    return new Date(ms).toLocaleString('en-PH', { timeZone: 'Asia/Taipei', hour12: false });
  }

  function render(data) {
    var c = data.counts || {};
    $('out').classList.remove('hidden');
    $('refresh').classList.remove('hidden');
    var stats = $('stats');
    stats.textContent = '';
    stats.appendChild(stat('Waiting', c.pending || 0, c.pending ? 'warn' : ''));
    stats.appendChild(stat('Working', c.processing || 0));
    stats.appendChild(stat('Settled after retry', c.done || 0, 'good'));
    stats.appendChild(stat('Gave up', c.dead || 0, c.dead ? 'bad' : ''));
    stats.appendChild(stat('Needs review', c.review || 0, c.review ? 'bad' : ''));

    var jobs = data.jobs || [];
    var rows = $('rows');
    rows.textContent = '';
    $('table').classList.toggle('hidden', !jobs.length);
    $('empty').classList.toggle('hidden', !!jobs.length);
    jobs.forEach(function (j) {
      var tr = el('tr');
      var s = el('td');
      s.appendChild(el('span', j.status, 'tag ' + j.status));
      if (j.status === 'pending') s.appendChild(el('div', 'next try ' + when(j.nextAttemptAt), 'steps'));
      tr.appendChild(s);
      tr.appendChild(el('td', String(j.requestId || '').slice(0, 18)));
      tr.appendChild(el('td', j.mode || '-'));
      tr.appendChild(el('td', j.attempts + ' of ' + j.maxAttempts));
      var err = el('td', j.lastErrorCode || j.lastError || '-');
      var trail = (j.history || []).map(function (h) { return h.event; }).join(' > ');
      if (trail) err.appendChild(el('div', trail, 'steps'));
      tr.appendChild(err);
      var res = el('td');
      if (j.txHash && /^[0-9a-f]{64}$/i.test(j.txHash)) {
        var a = el('a', j.txHash.slice(0, 12) + '…');
        a.href = 'https://stellar.expert/explorer/testnet/tx/' + j.txHash;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        res.appendChild(a);
      } else {
        res.textContent = '-';
      }
      tr.appendChild(res);
      rows.appendChild(tr);
    });
  }

  function load() {
    var key = $('key').value.trim();
    if (!key) { $('error').textContent = 'Enter the admin key.'; return; }
    $('error').textContent = 'Loading…';
    fetch('/api/admin/retry-queue', { headers: { 'x-admin-key': key } })
      .then(function (res) {
        if (res.status === 401) throw new Error('Wrong admin key.');
        if (res.status === 503) throw new Error('The retry queue is switched off on this server.');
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
