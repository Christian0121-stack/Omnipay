var firebaseConfig = {
  apiKey: "AIzaSyCPcCEaPTTG4mCWZq3mz4W7CkRJ3fipaqw",
  authDomain: "omnipay-96b87.firebaseapp.com",
  projectId: "omnipay-96b87",
  storageBucket: "omnipay-96b87.firebasestorage.app",
  messagingSenderId: "1041180202236",
  appId: "1:1041180202236:web:187a757e0852ff35a4f379",
  measurementId: "G-6S5F8MT69H"
};

var fbApp, auth, db;
var API_BASE = (window.location.protocol === 'file:' || !window.location.host) ? 'http://localhost:3000' : '';
var USERS_COLLECTION = 'users';
var USERNAME_LOOKUP_COLLECTION = 'usernames';
var SMS_RELAY_NUMBER = '09612490625';
try {
  fbApp = firebase.initializeApp(firebaseConfig);
  auth  = firebase.auth();
  db    = firebase.firestore();
  db.enablePersistence({ synchronizeTabs: true }).catch(function(){});
} catch(e) { console.warn('Firebase init error:', e); }

function makeHexSalt(bytes) {
  var output = '';
  var values = new Uint8Array(bytes);
  if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
    window.crypto.getRandomValues(values);
  } else {
    for (var i = 0; i < values.length; i++) values[i] = Math.floor(Math.random() * 256);
  }
  for (var j = 0; j < values.length; j++) output += values[j].toString(16).padStart(2, '0');
  return output;
}

async function sha256Hex(value) {
  if (!window.crypto || !window.crypto.subtle || !window.TextEncoder) {
    throw new Error('Secure browser cryptography is unavailable. Open OmniPay over HTTPS and try again.');
  }
  var bytes = new TextEncoder().encode(String(value));
  var digest = await window.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map(function(byte) {
    return byte.toString(16).padStart(2, '0');
  }).join('');
}

async function createSecretRecord(value) {
  var salt = randomBytes(16);
  var derivedBytes = await deriveSecretBytes(value, salt, SECRET_HASH_ITERATIONS);
  var probe = await window.crypto.subtle.sign(
    'HMAC',
    await window.crypto.subtle.importKey(
      'raw',
      derivedBytes,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    ),
    new TextEncoder().encode('OmniPay secret record')
  );
  return {
    hash: SECRET_HASH_PREFIX + SECRET_HASH_ITERATIONS + '$' + bytesToHex(new Uint8Array(probe)),
    salt: bytesToHex(salt)
  };
}

async function verifySecret(value, hash, salt) {
  if (!hash || !salt) return false;
  if (String(hash).indexOf(SECRET_HASH_PREFIX) === 0) {
    var parts = String(hash).split('$');
    var iterations = parseInt(parts[1], 10);
    var expected = parts[2] || '';
    if (!iterations || !expected || !/^[0-9a-f]+$/i.test(expected)) return false;
    if (!window.crypto || !window.crypto.subtle) return false;
    var saltBytes = hexToBytes(salt);
    var rawKey = await deriveSecretBytes(value, saltBytes, iterations);
    var hmacKey = await window.crypto.subtle.importKey(
      'raw',
      rawKey,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    var actual = bytesToHex(new Uint8Array(await window.crypto.subtle.sign(
      'HMAC',
      hmacKey,
      new TextEncoder().encode('OmniPay secret record')
    )));
    return actual === expected;
  }
  return (await sha256Hex(salt + ':' + value)) === hash;
}

function setFbStatus(type, msg) {
  var el = document.getElementById('fbStatus');
  if (!el) return;
  el.className = 'fb-status ' + type;
  el.textContent = msg;
}

async function usernameExistsInFirestore(username) {
  return false;
}

async function nameExistsInFirestore(fullName) {
  return false;
}

async function getUserProfileByUsername(username) {
  if (!auth || !auth.currentUser || !db) return null;
  try {
    var doc = await db.collection(USERS_COLLECTION).doc(auth.currentUser.uid).get();
    return doc.exists ? doc.data() : null;
  } catch(e) { return null; }
}

async function getUserProfileByEmail(email) {
  return null;
}

var LAST_FIRESTORE_ERROR = null;

var SECRET_HASH_PREFIX = 'pbkdf2-sha256$';
var SECRET_HASH_ITERATIONS = 150000;

function safeText(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function randomBytes(bytes) {
  var values = new Uint8Array(bytes);
  if (!window.crypto || typeof window.crypto.getRandomValues !== 'function') {
    throw new Error('Secure browser randomness is unavailable. Open OmniPay over HTTPS and try again.');
  }
  window.crypto.getRandomValues(values);
  return values;
}

function bytesToHex(bytes) {
  return Array.from(bytes).map(function(byte) {
    return byte.toString(16).padStart(2, '0');
  }).join('');
}

function hexToBytes(hex) {
  var clean = String(hex || '');
  if (!/^[0-9a-f]+$/i.test(clean) || clean.length % 2 !== 0) return new Uint8Array(0);
  var bytes = new Uint8Array(clean.length / 2);
  for (var i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.substring(i * 2, i * 2 + 2), 16);
  return bytes;
}

var PAYLOAD_VERSION = 'OMNIPAY-v1';

function buildSignedPayloadString(senderId, recipientId, amtStr, timestamp, nonce, requestId) {
  var fields = [senderId, recipientId, amtStr, timestamp, nonce, requestId];
  for (var i = 0; i < fields.length; i++) {
    if (String(fields[i]).indexOf('|') !== -1) {
      throw new Error('Recipient contains an unsupported character.');
    }
  }
  return [PAYLOAD_VERSION].concat(fields).join('|');
}

function bytesToBase64(bytes) {
  var binary = '';
  for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(value) {
  var binary = atob(String(value || ''));
  var bytes = new Uint8Array(binary.length);
  for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function deriveSecretKey(password, salt) {
  if (!window.crypto || !window.crypto.subtle || !window.TextEncoder) {
    throw new Error('Secure browser cryptography is unavailable. Open OmniPay over HTTPS and try again.');
  }
  var material = await window.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(password)),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return window.crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt, iterations: SECRET_HASH_ITERATIONS, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function deriveSecretBytes(password, salt, iterations) {
  if (!window.crypto || !window.crypto.subtle || !window.TextEncoder) {
    throw new Error('Secure browser cryptography is unavailable. Open OmniPay over HTTPS and try again.');
  }
  var material = await window.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(password)),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  var bits = await window.crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt, iterations: iterations || SECRET_HASH_ITERATIONS, hash: 'SHA-256' },
    material,
    256
  );
  return new Uint8Array(bits);
}

async function encryptWalletSecret(secret, password) {
  var salt = randomBytes(16);
  var iv = randomBytes(12);
  var key = await deriveSecretKey(password, salt);
  var encrypted = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv },
    key,
    new TextEncoder().encode(String(secret))
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    salt: bytesToHex(salt),
    iv: bytesToBase64(iv)
  };
}

async function decryptWalletSecret(ciphertext, saltHex, ivBase64, password) {
  if (!ciphertext || !saltHex || !ivBase64 || !password) return '';
  try {
    var key = await deriveSecretKey(password, hexToBytes(saltHex));
    var decrypted = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(ivBase64) },
      key,
      base64ToBytes(ciphertext)
    );
    return new TextDecoder().decode(decrypted);
  } catch (e) {
    return '';
  }
}

async function saveUserProfile(uid, data) {
  if (!db) { LAST_FIRESTORE_ERROR = { code:'firestore/no-db', message:'Firestore not initialized' }; return false; }
  if (!auth || !auth.currentUser || auth.currentUser.uid !== uid) {
    LAST_FIRESTORE_ERROR = { code:'auth/not-authenticated', message:'Authenticated user is required' };
    return false;
  }
  try {
    await db.collection(USERS_COLLECTION).doc(uid).set(Object.assign({}, data, {
      uid: uid,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }));
    LAST_FIRESTORE_ERROR = null;
    return true;
  } catch(e) {
    console.warn('Firestore save error:', e);
    LAST_FIRESTORE_ERROR = { code: e.code || 'unknown', message: e.message || String(e) };
    return false;
  }
}

async function updateUserProfile(uid, fields) {
  if (!db) { LAST_FIRESTORE_ERROR = { code:'firestore/no-db', message:'Firestore not initialized' }; return false; }
  if (!auth || !auth.currentUser || auth.currentUser.uid !== uid) {
    LAST_FIRESTORE_ERROR = { code:'auth/not-authenticated', message:'Authenticated user is required' };
    return false;
  }
  try {
    await db.collection(USERS_COLLECTION).doc(uid).update(Object.assign({}, fields, {
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }));
    LAST_FIRESTORE_ERROR = null;
    return true;
  } catch(e) {
    console.warn('Firestore update error:', e);
    LAST_FIRESTORE_ERROR = { code: e.code || 'unknown', message: e.message || String(e) };
    return false;
  }
}

function generateStellarKeypairReal() {
  if (typeof StellarSdk !== 'undefined' && StellarSdk.Keypair) {
    try {
      var kp = StellarSdk.Keypair.random();
      return { publicKey: kp.publicKey(), secretKey: kp.secret() };
    } catch(e) {}
  }
  var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  var pub = 'G', sec = 'S';
  for (var i = 0; i < 55; i++) { pub += chars[Math.floor(Math.random()*chars.length)]; sec += chars[Math.floor(Math.random()*chars.length)]; }
  return { publicKey: pub, secretKey: sec };
}
function generateStellarPublicKey() { return generateStellarKeypairReal().publicKey; }
function generateStellarSecretKey() { return generateStellarKeypairReal().secretKey; }
function generateContractAddress() {
  var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  var key = 'C';
  for (var i = 0; i < 55; i++) key += chars[Math.floor(Math.random() * chars.length)];
  return key;
}

function normalizeStellarPublicKey(value) {
  return String(value || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, '')
    .trim()
    .toUpperCase();
}

function stellarAddressError(value) {
  var address = normalizeStellarPublicKey(value);
  if (!address) return 'Enter a Stellar public address.';
  if (address.charAt(0) !== 'G') return 'A Stellar public address must start with G.';
  if (address.length !== 56) return 'A Stellar public address must contain exactly 56 characters.';
  if (!/^G[A-Z2-7]{55}$/.test(address)) return 'Use only valid Stellar Base32 characters (A–Z and 2–7).';
  if (typeof StellarSdk !== 'undefined' && StellarSdk.StrKey &&
      typeof StellarSdk.StrKey.isValidEd25519PublicKey === 'function' &&
      !StellarSdk.StrKey.isValidEd25519PublicKey(address)) {
    return 'The address checksum is invalid. Copy the complete address again.';
  }
  return 'The Stellar address is invalid. Copy the complete address again.';
}

function isValidStellarPublicKey(value) {
  var address = normalizeStellarPublicKey(value);
  if (!/^G[A-Z2-7]{55}$/.test(address)) return false;

  if (typeof StellarSdk !== 'undefined') {
    try {
      if (StellarSdk.StrKey && typeof StellarSdk.StrKey.isValidEd25519PublicKey === 'function') {
        return StellarSdk.StrKey.isValidEd25519PublicKey(address);
      }
      if (StellarSdk.Keypair && typeof StellarSdk.Keypair.fromPublicKey === 'function') {
        StellarSdk.Keypair.fromPublicKey(address);
        return true;
      }
    } catch (e) {
      return false;
    }
  }

  return true;
}

async function fundTestnetAccount(publicKey) {
  var response = await fetch('https://friendbot.stellar.org/?addr=' + encodeURIComponent(publicKey));
  if (!response.ok) {
    var details = await response.text().catch(function(){ return ''; });
    throw new Error('Friendbot could not fund the sender (HTTP ' + response.status + ')' + (details ? ': ' + details.substring(0, 120) : ''));
  }
  await response.json().catch(function(){ return {}; });
  return true;
}

async function stellarAccountExists(publicKey) {
  var response = await fetch(STELLAR_HORIZON_TESTNET + '/accounts/' + encodeURIComponent(publicKey));
  if (response.status === 404) return false;
  if (!response.ok) throw new Error('Horizon could not verify the recipient (HTTP ' + response.status + ')');
  return true;
}

var PENDING_USER = null;

var STATE = {
  isLoggedIn: false,
  uid: null,
  user: { username: '', name: '', phone: '', email: '', type: 'personal' },
  balance: 2500,
  vaultLocked: 0,
  vaultUsesTotal: 1,
  vaultUsesRemaining: 1,
  trustScore: 5,
  isOnline: true,
  offlineMode: true,
  autoSync: true,
  monoCounter: 0,
  pendingTxCount: 0,
  goodTxCount: 0,
  transferMethod: 'QR',
  noncePool: [1,2,3,4,5,6,7,8,9,10],
  usedNonces: [],
  syncedNonces: [],
  nonceLog: [],
  memberSince: '',
  wallet: {
    publicKey: '',
    secretKey: '',
    xlmBalance: 10000,
    contractAddress: ''
  },
  wallets: [],            // [{publicKey, label, xlmBalance, addedAt}]
  activeWalletIndex: 0,
  transactions: [],
  fraudAlerts: [],
  _balanceGraceUntil: 0   // while Date.now() < this, ignore a live-fetched balance that is HIGHER than what we already know (protects against Horizon's brief read-after-write lag right after a send)
};

var NET = {
  detected: (typeof navigator.onLine === 'boolean') ? navigator.onLine : true,
  forceOffline: false,
  failures: 0,
  checking: false,
  timer: null,
  ready: false
};

function isEffectivelyOnline() {
  return NET.detected && !NET.forceOffline;
}

function renderConnectivityUI() {
  var online = isEffectivelyOnline();
  STATE.isOnline    = online;
  STATE.offlineMode = !online;

  var statusEl    = document.getElementById('connectStatus');
  var payStatus   = document.getElementById('payStatusBadge');
  var payLabel    = document.getElementById('payModeLabel');
  var heroPending = document.getElementById('heroPending');

  if (statusEl) {
    statusEl.className = 'status-badge ' + (online ? 'online' : 'offline');
    statusEl.innerHTML = '<span class="status-dot ' + (online ? 'online' : 'offline') + '"></span>' +
      (online ? 'Online · Stellar Testnet' : 'Offline · SMS Pay available');
  }
  if (payStatus) {
    payStatus.className = 'status-badge ' + (online ? 'online' : 'offline');
    payStatus.innerHTML = '<span class="status-dot ' + (online ? 'online' : 'offline') + '"></span>' + (online ? 'Online' : 'Offline');
  }
  if (payLabel)    payLabel.textContent = online ? 'Online Mode · Instant Settlement' : 'Offline Mode · Pay by SMS';
  if (heroPending) heroPending.textContent = online ? 'Online' : 'Offline';
  applyPayTabAvailability();
}

function applyPayTabAvailability() {
  var online = isEffectivelyOnline();
  var smsTab = null;
  document.querySelectorAll('.pay-tab[data-pay-tab]').forEach(function(t) {
    if (t.getAttribute('data-pay-tab') === 'sms') { smsTab = t; return; }
    t.disabled = !online;
    t.setAttribute('aria-disabled', online ? 'false' : 'true');
    t.title = online ? '' : 'Unavailable offline. Use SMS Pay.';
  });
  var hint = document.getElementById('payOfflineHint');
  if (hint) hint.classList.toggle('show', !online);
  if (!online && smsTab) {
    var smsPanel = document.getElementById('panel-sms');
    var smsReady = smsTab.classList.contains('active') && smsPanel && smsPanel.classList.contains('active');
    if (!smsReady) {
      try { stopCamera(); } catch (e) {}
      switchPayTab('sms', smsTab);
    }
  }
}

function applyConnectivity(announce) {
  var before = STATE.isOnline;
  renderConnectivityUI();
  if (announce && before !== STATE.isOnline) {
    if (STATE.isOnline) showAlert('success', '🟢 Back online');
    else showAlert('yellow', '📴 You are offline · use SMS Pay to send without internet');
  }
}

async function probeConnectivity() {
  if (typeof navigator.onLine === 'boolean' && !navigator.onLine) return false;
  var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
  var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 5000) : null;
  try {
    await fetch(STELLAR_HORIZON_TESTNET + '/?_=' + Date.now(), {
      method: 'GET', mode: 'no-cors', cache: 'no-store',
      signal: ctrl ? ctrl.signal : undefined
    });
    return true;
  } catch (e) {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function checkConnectivity(announce) {
  if (NET.checking) return;
  NET.checking = true;
  try {
    var ok = await probeConnectivity();
    if (!ok && navigator.onLine !== false && NET.detected) {
      NET.failures++;
      if (NET.failures < 2) {
        NET.checking = false;
        setTimeout(function () { checkConnectivity(announce); }, 1500);
        return;
      }
    }
    if (ok) NET.failures = 0;
    NET.detected = ok;
    applyConnectivity(announce);
  } finally {
    NET.checking = false;
  }
}

function initConnectivity() {
  if (NET.ready) return;
  NET.ready = true;
  applyConnectivity(false);
  window.addEventListener('offline', function () {
    NET.detected = false;
    NET.failures = 0;
    applyConnectivity(true);
  });
  window.addEventListener('online', function () {
    NET.failures = 0;
    checkConnectivity(true);
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) checkConnectivity(true);
  });
  if (navigator.connection && navigator.connection.addEventListener) {
    navigator.connection.addEventListener('change', function () { checkConnectivity(true); });
  }
  NET.timer = setInterval(function () {
    if (!document.hidden) checkConnectivity(true);
  }, 10000);
  checkConnectivity(false);
}

function getTrustTier(score) {
  if (score <= 25) return { tier:'New',      pct:30, uses:1,  icon:'⚪', color:'#64748B', bg:'rgba(100,116,139,0.2)' };
  if (score <= 50) return { tier:'Building', pct:50, uses:2,  icon:'🟡', color:'#F59E0B', bg:'rgba(245,158,11,0.2)' };
  if (score <= 75) return { tier:'Trusted',  pct:65, uses:4,  icon:'🟠', color:'#D97706', bg:'rgba(217,119,6,0.2)' };
  return               { tier:'VIP',      pct:80, uses:99, icon:'🟢', color:'#10B981', bg:'rgba(16,185,129,0.2)' };
}

function showLoading(show, msg) {
  var el = document.getElementById('loadingOverlay');
  var txt = document.getElementById('loadingText');
  if (show) { el.classList.add('show'); if (msg && txt) txt.textContent = msg; }
  else       { el.classList.remove('show'); }
}

function goTo(screenId) {
  var activeScreen = document.querySelector('.screen.active');
  var fromId = activeScreen ? activeScreen.id : '';
  if (fromId === 'login' && screenId === 'register') clearLoginForm();
  if (fromId === 'register' && screenId === 'login') resetRegisterForm();
  document.querySelectorAll('.screen').forEach(function(s){ s.classList.remove('active'); });
  var el = document.getElementById(screenId);
  if (el) el.classList.add('active');
}

function navTo(screenId) {
  if (screenId !== 'pay') { try { stopCamera(); } catch(e) {} }
  goTo(screenId);
  if (screenId !== 'profile') { resetSummaryReveal(); lockProfileEdit(); resetSettingsTab(); }
  if (screenId !== 'home') resetHomeBalance();
  document.querySelectorAll('.nav-item').forEach(function(n){ n.classList.remove('active'); });
  var nav = document.getElementById('nav-' + screenId);
  if (nav) nav.classList.add('active');
  if (screenId === 'home')    renderHome();
  if (screenId === 'vault')   renderVault();
  if (screenId === 'history') { renderHistory(); loadMonitoringData(true); _startMonitorAutoRefresh(); }
  else                        { _stopMonitorAutoRefresh(); }
  if (screenId === 'profile') renderProfile();

  if (screenId === 'pay') { renderConnectivityUI(); checkConnectivity(true); syncSpendableBalance(); _startSendConvAutoRefresh(); }
  else                    { _stopSendConvAutoRefresh(); }
  syncContacts(false);
}

function resetSettingsTab() {
  var btns = document.querySelectorAll('.settings-tab-btn');
  if (!btns.length) return;
  btns.forEach(function(b){ b.classList.remove('active'); });
  document.querySelectorAll('.settings-panel').forEach(function(p){ p.classList.remove('active'); });
  btns[0].classList.add('active');
  var summary = document.getElementById('spanel-summary');
  if (summary) summary.classList.add('active');
  var row = document.querySelector('.settings-tabs');
  if (row) row.scrollLeft = 0;
}

function switchSettingsTab(tab, btn) {
  document.querySelectorAll('.settings-tab-btn').forEach(function(b){ b.classList.remove('active'); });
  document.querySelectorAll('.settings-panel').forEach(function(p){ p.classList.remove('active'); });
  btn.classList.add('active');
  try { btn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); } catch (e) {}
  var panel = document.getElementById('spanel-' + tab);
  if (panel) panel.classList.add('active');
  if (tab !== 'profile-edit') lockProfileEdit();
  if (tab === 'profile-edit') populateProfileEditForm();
  if (tab === 'privacy') loadPrivacySettings();
  if (tab === 'activity') loadActivity();
  if (tab === 'contacts') { renderContactsList(); syncContacts(false); }
}

var ACTIVITY = { alerts: [], busy: false };

var ACTIVITY_META = {
  'login':            { icon: '🔐', bg: 'var(--icon-bg)', title: 'Signed in' },
  'new-device':       { icon: '📲', bg: 'var(--icon-bg)', title: 'New device signed in' },
  'key-changed':      { icon: '🔑', bg: 'var(--icon-bg)', title: 'Wallet key changed' },
  'password-changed': { icon: '🛡️', bg: 'var(--icon-bg)', title: 'Password changed' },
  'profile-updated':  { icon: '✏️', bg: 'var(--icon-bg)', title: 'Profile updated' },
  'phone-changed':    { icon: '📱', bg: 'var(--icon-bg)', title: 'Mobile number changed' },
  'privacy-changed':  { icon: '🙈', bg: 'var(--icon-bg)', title: 'Privacy settings changed' },
  'logout':           { icon: '🚪', bg: 'var(--icon-bg)', title: 'Signed out' },
  'payment-sent':     { icon: '💸', bg: 'var(--icon-bg)', title: 'Payment sent' },
  'payment-rejected': { icon: '🚫', bg: 'var(--icon-bg)', title: 'Payment rejected' },
  'payment-pending':  { icon: '⏳', bg: 'var(--icon-bg)', title: 'Payment in progress' }
};

var ACTIVITY_REASONS = {
  'incorrect-pin': 'Incorrect PIN',
  'pin-locked': 'PIN locked',
  'duplicate-request': 'Duplicate request',
  'nonce-reused': 'Request code already used',
  'signature-required': 'Signature required',
  'no-registered-signing-key': 'No signing key on file',
  'insufficient-balance': 'Insufficient balance',
  'recipient-not-found': 'Recipient not found',
  'unknown-sender': 'Unknown sender',
  'self-send': 'Cannot send to yourself',
  'wallet-not-setup': 'Wallet not set up',
  'malformed-command': 'Invalid command format',
  'malformed-transaction': 'Invalid transaction'
};

function activityReason(code) {
  if (!code) return '';
  if (String(code).indexOf('bad-signature') === 0) return 'Invalid signature';
  if (ACTIVITY_REASONS[code]) return ACTIVITY_REASONS[code];
  var text = String(code).replace(/-/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function activityEventLines(e) {
  if (String(e.type).indexOf('payment-') === 0) {
    var via = String(e.channel || '').toLowerCase() === 'sms' ? 'SMS' : 'App';
    var head = (e.amount != null ? e.amount + ' to ' : 'To ') + (e.recipient || 'unknown recipient') + ' · ' + via;
    var extra = e.type === 'payment-rejected' ? activityReason(e.detail) : (e.txHash ? 'Tx ' + String(e.txHash).slice(0, 12) + '…' : '');
    return [head, extra, formatActivityTime(e.createdAt)];
  }
  var where = e.device + (e.location && e.location !== 'Location unavailable' ? ' · ' + e.location : '');
  return [where, e.detail, formatActivityTime(e.createdAt)];
}

function getActivityDeviceId() {
  var id = '';
  try { id = localStorage.getItem('omnipay_device_id') || ''; } catch (_) {}
  if (/^[A-Za-z0-9_-]{16,64}$/.test(id)) return id;
  try {
    var bytes = new Uint8Array(18);
    window.crypto.getRandomValues(bytes);
    id = Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    localStorage.setItem('omnipay_device_id', id);
    return id;
  } catch (_) {
    return '';
  }
}

async function activityRequest(method, path, body) {
  if (!navigator.onLine) throw new Error('offline');
  if (!auth || !auth.currentUser) throw new Error('signed-out');
  var token = await auth.currentUser.getIdToken();
  var opts = { method: method, headers: { 'Authorization': 'Bearer ' + token } };
  if (body) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  var resp = await fetch(API_BASE + path, opts);
  if (!resp.ok) throw new Error('http-' + resp.status);
  return resp.json();
}

function activityAlertText(a) {
  var where = a.device + (a.location && a.location !== 'Location unavailable' ? ' · ' + a.location : '');
  if (a.type === 'key-changed') return 'Your wallet signing key was changed (' + where + ').';
  return 'New sign-in from ' + where + '.';
}

async function reportLoginActivity() {
  try {
    var data = await activityRequest('POST', '/api/activity/login', { deviceId: getActivityDeviceId() });
    var alerts = (data && data.alerts) || [];
    if (!alerts.length) return;
    ACTIVITY.alerts = alerts;
    var btn = document.getElementById('activityTabBtn');
    if (btn) btn.classList.add('has-alert');
    showAlert('red', alerts.map(activityAlertText).join(' ') + ' Not you? Change your password.');
  } catch (_) {}
}

function activityEl(tag, className, text) {
  var el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

function activityRow(meta, title, lines, tag, warn) {
  var row = activityEl('div', 'settings-item activity-row');
  var icon = activityEl('div', 'settings-icon', meta.icon);
  icon.style.background = meta.bg;
  var info = activityEl('div', 'settings-info');
  var h = activityEl('h4', null, title);
  if (tag) h.appendChild(activityEl('span', 'activity-tag' + (warn ? ' warn' : ''), tag));
  info.appendChild(h);
  lines.forEach(function (line) { if (line) info.appendChild(activityEl('p', null, line)); });
  row.appendChild(icon);
  row.appendChild(info);
  return row;
}

function formatActivityTime(ms) {
  if (!ms) return '';
  return new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function renderActivityAlerts() {
  var box = document.getElementById('activityAlerts');
  if (!box) return;
  box.textContent = '';
  if (!ACTIVITY.alerts.length) return;
  var card = activityEl('div', 'activity-alert');
  card.setAttribute('role', 'alert');
  card.appendChild(activityEl('h4', null, '🚨 Security alert'));
  ACTIVITY.alerts.forEach(function (a) { card.appendChild(activityEl('p', null, activityAlertText(a))); });
  var change = activityEl('button', 'activity-btn', 'Change password');
  change.type = 'button';
  change.onclick = function () { showChangePasswordModal(); };
  var ok = activityEl('button', 'activity-btn ghost', 'This was me');
  ok.type = 'button';
  ok.onclick = function () { ACTIVITY.alerts = []; renderActivityAlerts(); };
  card.appendChild(change);
  card.appendChild(ok);
  box.appendChild(card);
}

function renderActivity(data) {
  renderActivityAlerts();
  var devBox = document.getElementById('activityDevices');
  var listBox = document.getElementById('activityList');
  if (!devBox || !listBox) return;
  devBox.textContent = '';
  listBox.textContent = '';

  var devices = data.devices || [];
  if (!devices.length) devBox.appendChild(activityEl('p', 'activity-empty', 'No devices recorded yet.'));
  devices.forEach(function (d) {
    devBox.appendChild(activityRow(
      { icon: d.thisDevice ? '📱' : '💻', bg: 'var(--icon-bg)' },
      d.label,
      ['Last active ' + formatActivityTime(d.lastSeen), 'First seen ' + formatActivityTime(d.firstSeen)],
      d.thisDevice ? 'This device' : '',
      false
    ));
  });

  var events = data.events || [];
  if (!events.length) listBox.appendChild(activityEl('p', 'activity-empty', 'No activity yet.'));
  events.forEach(function (e) {
    var meta = ACTIVITY_META[e.type] || ACTIVITY_META.login;
    var tag = e.type === 'payment-rejected' ? 'Rejected' : (e.type === 'new-device' || e.type === 'key-changed' ? 'Review' : '');
    listBox.appendChild(activityRow(meta, meta.title, activityEventLines(e), tag, true));
  });
}

async function loadActivity() {
  var btn = document.getElementById('activityTabBtn');
  if (btn) btn.classList.remove('has-alert');
  renderActivityAlerts();
  if (ACTIVITY.busy) return;
  ACTIVITY.busy = true;
  try {
    var id = getActivityDeviceId();
    renderActivity(await activityRequest('GET', '/api/activity' + (id ? '?deviceId=' + encodeURIComponent(id) : '')));
  } catch (err) {
    showAlert('yellow', '⚠️ Could not load your activity. Please try again.');
  } finally {
    ACTIVITY.busy = false;
  }
}

var PRIVACY = {
  keys: ['showFullName', 'findByName', 'findByPhone', 'hideFromSearch'],
  ids: { showFullName: 'privShowFullName', findByName: 'privFindByName', findByPhone: 'privFindByPhone', hideFromSearch: 'privHideFromSearch' },
  values: { showFullName: false, findByName: true, findByPhone: true, hideFromSearch: false },
  loaded: false,
  busy: false
};

function renderPrivacySettings() {
  PRIVACY.keys.forEach(function (key) {
    var el = document.getElementById(PRIVACY.ids[key]);
    if (!el) return;
    el.classList.toggle('on', !!PRIVACY.values[key]);
    el.setAttribute('aria-checked', PRIVACY.values[key] ? 'true' : 'false');
  });
  document.querySelectorAll('#spanel-privacy [data-hide-dim]').forEach(function (row) {
    row.classList.toggle('is-disabled', !!PRIVACY.values.hideFromSearch);
  });
}

function applyPrivacySettings(remote) {
  var next = {};
  PRIVACY.keys.forEach(function (key) {
    next[key] = typeof remote[key] === 'boolean' ? remote[key] : PRIVACY.values[key];
  });
  PRIVACY.values = next;
  PRIVACY.loaded = true;
  renderPrivacySettings();
}

async function privacyRequest(method, body) {
  if (!navigator.onLine) throw new Error('offline');
  if (!auth || !auth.currentUser) throw new Error('signed-out');
  var token = await auth.currentUser.getIdToken();
  var opts = { method: method, headers: { 'Authorization': 'Bearer ' + token } };
  if (body) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  var resp = await fetch(API_BASE + '/api/privacy-settings', opts);
  if (!resp.ok) throw new Error('http-' + resp.status);
  var data = await resp.json();
  return data.privacy || {};
}

async function loadPrivacySettings() {
  renderPrivacySettings();
  try {
    applyPrivacySettings(await privacyRequest('GET'));
  } catch (err) {
    if (!PRIVACY.loaded) showAlert('yellow', '⚠️ Could not load your privacy settings. Please try again.');
  }
}

async function togglePrivacy(key) {
  if (PRIVACY.busy) return;
  if (!PRIVACY.loaded) {
    showAlert('yellow', '⚠️ Privacy settings are still loading. Please try again.');
    loadPrivacySettings();
    return;
  }
  var previous = Object.assign({}, PRIVACY.values);
  var next = Object.assign({}, PRIVACY.values);
  next[key] = !next[key];
  PRIVACY.values = next;
  PRIVACY.busy = true;
  renderPrivacySettings();
  try {
    applyPrivacySettings(await privacyRequest('POST', { privacy: next }));
    showAlert('success', '✅ Privacy setting updated!');
  } catch (err) {
    PRIVACY.values = previous;
    renderPrivacySettings();
    showAlert('red', err && err.message === 'offline'
      ? '❌ You need an internet connection to change privacy settings.'
      : '❌ Could not save your privacy setting. Please try again.');
  } finally {
    PRIVACY.busy = false;
  }
}

function populateProfileEditForm() {
  var nameParts = STATE.user.name.split(' ');
  var first = nameParts[0] || '';
  var last  = nameParts.slice(1).join(' ') || '';
  document.getElementById('editFirst').value = first;
  document.getElementById('editLast').value  = last;
  document.getElementById('editPhone').value = STATE.user.phone || '';
  document.getElementById('editEmail').value = STATE.user.email || '';
  var typeEl = document.getElementById('editType');
  if (typeEl) typeEl.value = STATE.user.type || 'personal';
  applyProfileLock();
}

var PROFILE_LOCK = { unlocked: false, timer: null, busy: false };
var PROFILE_LOCK_MS = 5 * 60 * 1000;

function applyProfileLock() {
  var open = PROFILE_LOCK.unlocked;
  ['editFirst', 'editLast', 'editType'].forEach(function(id) {
    var el = document.getElementById(id);
    if (el) el.disabled = !open;
  });
  var saveBtn = document.getElementById('saveProfileBtn');
  if (saveBtn) saveBtn.disabled = !open;
  var link = document.getElementById('changeNumberLink');
  if (link) { link.style.opacity = open ? '1' : '0.5'; }
  var card = document.getElementById('profileLockCard');
  if (card) card.setAttribute('data-state', open ? 'unlocked' : 'locked');
  var icon = document.getElementById('profileLockIcon');
  if (icon) icon.textContent = open ? '🔓' : '🔒';
  var title = document.getElementById('profileLockTitle');
  if (title) title.textContent = open ? 'Editing unlocked' : 'Profile is locked';
  var text = document.getElementById('profileLockText');
  if (text) text.textContent = open
    ? 'You can now update your details. It locks again after saving or after 5 minutes.'
    : 'Enter your password to edit your personal information.';
  var btn = document.getElementById('profileLockBtn');
  if (btn) {
    btn.textContent = open ? 'Lock' : 'Unlock';
    btn.className = 'btn btn-sm edit-lock-btn ' + (open ? 'btn-ghost' : 'btn-primary');
  }
}

function lockProfileEdit() {
  if (PROFILE_LOCK.timer) { clearTimeout(PROFILE_LOCK.timer); PROFILE_LOCK.timer = null; }
  PROFILE_LOCK.unlocked = false;
  applyProfileLock();
}

function onProfileLockBtn() {
  if (PROFILE_LOCK.unlocked) { lockProfileEdit(); showAlert('yellow', '🔒 Profile locked'); return; }
  showProfileUnlockModal();
}

function requireProfileUnlock() {
  if (PROFILE_LOCK.unlocked) return true;
  showProfileUnlockModal();
  return false;
}

function showProfileUnlockModal() {
  var input = document.getElementById('unlockPass');
  input.value = '';
  input.type = 'password';
  input.classList.remove('error');
  showModal('profileUnlockModal');
  setTimeout(function() { try { input.focus(); } catch (e) {} }, 120);
}

async function verifyAccountPassword(password) {
  if (navigator.onLine && auth && auth.currentUser && auth.currentUser.email) {
    try {
      var credential = firebase.auth.EmailAuthProvider.credential(auth.currentUser.email, password);
      await auth.currentUser.reauthenticateWithCredential(credential);
      return 'ok';
    } catch (e) {
      if (/wrong-password|invalid-credential|invalid-login-credentials/i.test(e.code || '')) return 'wrong';
      if (/too-many-requests/i.test(e.code || '')) return 'limited';
      if (!isNetworkFailure(e)) return 'error';
    }
  }
  var vault = readOfflineVaults()[STATE._vaultKey];
  if (vault && vault.walletSecretEncrypted) {
    try {
      await decryptWalletSecret(vault.walletSecretEncrypted, vault.walletSecretSalt, vault.walletSecretIv, password);
      return 'ok';
    } catch (e) { return 'wrong'; }
  }
  return 'error';
}

async function doUnlockProfile() {
  if (PROFILE_LOCK.busy) return;
  var input = document.getElementById('unlockPass');
  var password = input.value;
  if (!password) { input.classList.add('error'); showAlert('red', '⚠️ Enter your password'); return; }

  var btn = document.getElementById('unlockSaveBtn');
  PROFILE_LOCK.busy = true;
  if (btn) { btn.disabled = true; btn.textContent = 'Verifying…'; }
  var result = await verifyAccountPassword(password);
  PROFILE_LOCK.busy = false;
  if (btn) { btn.disabled = false; btn.textContent = 'Unlock'; }
  input.value = '';

  if (result !== 'ok') {
    input.classList.add('error');
    showAlert('red', result === 'wrong' ? '❌ Incorrect password'
      : result === 'limited' ? '⏳ Too many attempts. Try again later.'
      : '❌ Could not verify your password. Try again.');
    return;
  }

  closeModal('profileUnlockModal');
  PROFILE_LOCK.unlocked = true;
  if (PROFILE_LOCK.timer) clearTimeout(PROFILE_LOCK.timer);
  PROFILE_LOCK.timer = setTimeout(function() {
    lockProfileEdit();
    showAlert('yellow', '🔒 Profile locked after inactivity');
  }, PROFILE_LOCK_MS);
  applyProfileLock();
  showAlert('success', '🔓 Profile unlocked');
  var first = document.getElementById('editFirst');
  if (first) { try { first.focus(); } catch (e) {} }
}

async function doSaveProfile() {
  if (!requireProfileUnlock()) return;
  var first = document.getElementById('editFirst').value.trim();
  var last  = document.getElementById('editLast').value.trim();
  var phone = document.getElementById('editPhone').value.trim();
  var email = document.getElementById('editEmail').value.trim();
  var type  = document.getElementById('editType').value;

  if (!first || !last) { showAlert('red','⚠️ First and last name are required'); return; }
  if (!phone)           { showAlert('red','⚠️ Mobile number is required'); return; }

  var btn = document.getElementById('saveProfileBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  showLoading(true, 'Updating profile…');

  var fullName = first + ' ' + last;

  var updates = {
    name:      fullName,
    nameLower: fullName.toLowerCase(),
    email:     email,
    type:      type
  };

  if (STATE.uid) {
    var profileSaved = await updateUserProfile(STATE.uid, updates);
    if (!profileSaved) {
      showLoading(false);
      if (btn) { btn.disabled = false; btn.textContent = '💾 Save Profile'; }
      showAlert('red', '❌ Could not update the profile. Check your Firestore rules.');
      return;
    }
  }

  STATE.user.name  = fullName;
  STATE.user.email = email;
  STATE.user.type  = type;

  showLoading(false);
  if (btn) { btn.disabled = false; btn.textContent = '💾 Save Profile'; }
  lockProfileEdit();
  renderProfile();
  showAlert('success','✅ Profile updated successfully!');
  activityRequest('POST', '/api/activity/event', { type: 'profile-updated', deviceId: getActivityDeviceId() }).catch(function(){});
}

function onRegCountryChange(sel) {
  syncRegPhoneToCountry();
}

function _getCountryConfig(country) {
  var n = (country || '').toLowerCase();
  if (n.indexOf('philippines') !== -1) return { coin: 'PHPC',  sym: '\u20b1',  cur: 'php' };
  if (n.indexOf('indonesia')   !== -1) return { coin: 'USDT',  sym: 'Rp ', cur: 'idr' };
  if (n.indexOf('malaysia')    !== -1) return { coin: 'USDT',  sym: 'RM ', cur: 'myr' };
  if (n.indexOf('singapore')   !== -1) return { coin: 'XSGD',  sym: 'S$',   cur: 'sgd' };
  if (n.indexOf('thailand')    !== -1) return { coin: 'THB',   sym: '\u0e3f',  cur: 'thb' };
  if (n.indexOf('viet')        !== -1) return { coin: 'USDT',  sym: '\u20ab',  cur: 'vnd' };
  if (n.indexOf('japan')       !== -1) return { coin: 'JPYC',  sym: '\u00a5',  cur: 'jpy' };
  if (n.indexOf('korea')       !== -1) return { coin: 'USDT',  sym: '\u20a9',  cur: 'krw' };
  if (n.indexOf('india')       !== -1) return { coin: 'USDT',  sym: '\u20b9',  cur: 'inr' };
  if (n.indexOf('pakistan')    !== -1) return { coin: 'USDT',  sym: 'Rs ',  cur: 'pkr' };
  if (n.indexOf('kazakh')      !== -1) return { coin: 'USDT',  sym: '\u20b8',  cur: 'kzt' };
  if (n.indexOf('uae') !== -1 || n.indexOf('emirates') !== -1) return { coin: 'USDT', sym: 'AED ', cur: 'aed' };
  if (n.indexOf('saudi')       !== -1) return { coin: 'USDT',  sym: 'SAR ', cur: 'sar' };
  if (n.indexOf('bahrain')     !== -1) return { coin: 'USDT',  sym: 'BHD ', cur: 'bhd' };
  if (n.indexOf('australia')   !== -1) return { coin: 'USDT',  sym: 'A$',   cur: 'aud' };
  if (n.indexOf('canada')      !== -1) return { coin: 'USDT',  sym: 'C$',   cur: 'cad' };
  if (n.indexOf('kingdom')     !== -1 || n.indexOf('uk') === n.length - 2) return { coin: 'USDT', sym: '\u00a3', cur: 'gbp' };
  if (n.indexOf('europe') !== -1 || n.indexOf('germany') !== -1 || n.indexOf('france') !== -1 || n.indexOf('italy') !== -1 || n.indexOf('spain') !== -1) return { coin: 'USDT', sym: '\u20ac', cur: 'eur' };
  if (n.indexOf('brazil')      !== -1) return { coin: 'USDT',  sym: 'R$',   cur: 'brl' };
  if (n.indexOf('nigeria')     !== -1) return { coin: 'USDT',  sym: '\u20a6',  cur: 'ngn' };
  if (n.indexOf('turkey')      !== -1) return { coin: 'USDT',  sym: '\u20ba',  cur: 'try' };
  if (n.indexOf('russia')      !== -1) return { coin: 'USDT',  sym: '\u20bd',  cur: 'rub' };
  if (n.indexOf('china')       !== -1) return { coin: 'USDT',  sym: '\u00a5',  cur: 'cny' };
  if (n.indexOf('mexico')      !== -1) return { coin: 'USDT',  sym: 'MX$',  cur: 'mxn' };
  if (n.indexOf('state')       !== -1 || n.indexOf('united states') !== -1) return { coin: 'USDC', sym: '$', cur: 'usd' };
  return { coin: 'USDC', sym: '$', cur: 'usd' };
}

var XLM_RATE_CACHE = { cur: '', rate: null, at: 0 };

async function _updateXLMConversion(xlmAmt) {
  var convEl = document.getElementById('heroConvText');
  if (!convEl) return;
  var cfg = _getCountryConfig(STATE.user && STATE.user.country);
  convEl.textContent = 'Loading rate...';
  var rate = null;
  try {
    var rc = new AbortController();
    var rt = setTimeout(function(){ rc.abort(); }, 6000);
    var resp = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=stellar&vs_currencies=' + cfg.cur, { signal: rc.signal });
    clearTimeout(rt);
    if (resp.ok) {
      var data = await resp.json();
      rate = (data.stellar && data.stellar[cfg.cur]) ? parseFloat(data.stellar[cfg.cur]) : null;
    }
  } catch(_e) {}
  if (rate === null) {
    try {
      var rc2 = new AbortController();
      var rt2 = setTimeout(function(){ rc2.abort(); }, 6000);
      var cur2 = cfg.cur.toUpperCase();
      var resp2 = await fetch('https://min-api.cryptocompare.com/data/price?fsym=XLM&tsyms=' + cur2, { signal: rc2.signal });
      clearTimeout(rt2);
      if (resp2.ok) {
        var data2 = await resp2.json();
        rate = data2[cur2] ? parseFloat(data2[cur2]) : null;
      }
    } catch(_e2) {}
  }
  if (rate !== null) {
    XLM_RATE_CACHE = { cur: cfg.cur, rate: rate, at: Date.now() };
    updateSummaryTotalBalance();
    var total    = xlmAmt * rate;
    var decimals = (cfg.cur === 'jpy' || cfg.cur === 'krw' || cfg.cur === 'vnd' || cfg.cur === 'idr') ? 0 : 2;
    var totalStr = cfg.sym + total.toLocaleString('en',{minimumFractionDigits:decimals,maximumFractionDigits:decimals});
    convEl.textContent = '\u2248 ' + totalStr;
  } else {
    convEl.textContent = 'Rate unavailable';
  }
}

var OFFLINE_VAULT_KEY = 'omnipay_offline_vault_v1';

function readOfflineVaults() {
  try { return JSON.parse(localStorage.getItem(OFFLINE_VAULT_KEY)) || {}; } catch (e) { return {}; }
}

function writeOfflineVaults(map) {
  try { localStorage.setItem(OFFLINE_VAULT_KEY, JSON.stringify(map)); } catch (e) {}
}

function saveOfflineVault(username, account, email) {
  var map = readOfflineVaults();
  var key = String(username).toLowerCase();
  var prev = map[key] || {};
  map[key] = {
    uid: account.uid,
    username: account.username || username,
    name: account.name || username,
    phone: account.phone || '',
    email: email || account.email || '',
    type: account.type || 'personal',
    country: account.country || '',
    walletPublic: account.walletPublic || '',
    walletSecretEncrypted: account.walletSecretEncrypted,
    walletSecretSalt: account.walletSecretSalt,
    walletSecretIv: account.walletSecretIv,
    signerReady: !!prev.signerReady
  };
  writeOfflineVaults(map);
}

function markOfflineSignerReady() {
  var key = STATE._vaultKey;
  if (!key) return;
  var map = readOfflineVaults();
  if (map[key]) { map[key].signerReady = true; writeOfflineVaults(map); }
}

function isNetworkFailure(err) {
  var code = err && err.code ? String(err.code) : '';
  var msg  = err && err.message ? String(err.message).toLowerCase() : '';
  return code === 'auth/network-request-failed' || code === 'unavailable' ||
    msg.indexOf('offline') !== -1 || msg.indexOf('network') !== -1 || msg.indexOf('failed to fetch') !== -1;
}

async function doOfflineLogin(username, password) {
  var key   = username.toLowerCase();
  var vault = readOfflineVaults()[key];
  if (!vault || !vault.walletSecretEncrypted) {
    showAlert('red','📴 Offline access is not set up on this device. Sign in once while online.');
    return false;
  }
  showLoading(true, 'Unlocking wallet…');
  var secret = await decryptWalletSecret(vault.walletSecretEncrypted, vault.walletSecretSalt, vault.walletSecretIv, password);
  showLoading(false);
  if (!secret) {
    showAlert('red','❌ Invalid username or password');
    var passEl = document.getElementById('loginPass');
    passEl.classList.add('error');
    setTimeout(function(){ passEl.classList.remove('error'); }, 2000);
    return false;
  }
  STATE.isLoggedIn  = true;
  STATE.offlineMode = true;
  STATE.uid         = vault.uid;
  STATE._vaultKey   = key;
  STATE.user = {
    username: vault.username,
    name:     vault.name,
    phone:    vault.phone,
    email:    vault.email,
    type:     vault.type,
    country:  vault.country || '🇵🇭 Philippines'
  };
  STATE.wallet = {
    publicKey:       vault.walletPublic,
    secretKey:       secret,
    xlmBalance:      0,
    contractAddress: ''
  };
  if (!Array.isArray(STATE.wallets) || STATE.wallets.length === 0) {
    STATE.wallets = [{ publicKey: vault.walletPublic, label: 'Primary Wallet', xlmBalance: 0, addedAt: Date.now() }];
  }
  STATE.activeWalletIndex = 0;
  document.getElementById('bottomNav').style.display = 'flex';
  navTo('pay');
  setTimeout(function(){
    var tabs = document.querySelectorAll('.pay-tab');
    for (var i = 0; i < tabs.length; i++) {
      if (tabs[i].textContent.indexOf('SMS Pay') !== -1) { switchPayTab('sms', tabs[i]); break; }
    }
  }, 60);
  setFbStatus('', '📴 Offline mode');
  showAlert('yellow','📴 Offline mode: you can sign and send SMS payments.');
  return true;
}

function autoPrepareSigner() {
  setTimeout(function() {
    var key = STATE.wallet && STATE.wallet.secretKey;
    if (!key || !navigator.onLine) return;
    prepareSettlementSigner(key).catch(function() {});
  }, 1500);
}

async function prepareSettlementSigner(secretKey) {
  var vault = readOfflineVaults()[STATE._vaultKey];
  var ready = !!(vault && vault.signerReady) || !!STATE._settlementSignerReady;
  if (!navigator.onLine) {
    if (!ready) showAlert('yellow','⚠️ Signer setup not confirmed on this device. The payment may be rejected until you sign once while online.');
    return;
  }
  try {
    await ensureSettlementSigner(secretKey);
    markOfflineSignerReady();
  } catch (err) {
    if (ready && isNetworkFailure(err)) return;
    throw err;
  }
}

async function sweepOldWalletWithSecret(oldSecret, newPublic) {
  try {
    var oldKp = StellarSdk.Keypair.fromSecret(oldSecret);
    if (oldKp.publicKey() === newPublic) return 0;
    var resp = await fetch(STELLAR_HORIZON_TESTNET + '/accounts/' + encodeURIComponent(oldKp.publicKey()));
    if (!resp.ok) return 0;
    var acc = await resp.json();
    var native = (acc.balances || []).filter(function(b){ return b.asset_type === 'native'; })[0];
    if (!native) return 0;
    var reserve = (2 + (Number(acc.subentry_count) || 0) + (Number(acc.num_sponsoring) || 0) - (Number(acc.num_sponsored) || 0)) * 0.5;
    var spendable = parseFloat(native.balance) - reserve - (parseFloat(native.selling_liabilities) || 0) - 0.0001;
    var amount = Math.floor(spendable * 1e7) / 1e7;
    if (!(amount > 0)) return 0;
    await syncNetworkClock();
    var account = new StellarSdk.Account(oldKp.publicKey(), acc.sequence);
    var tx = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: StellarSdk.Networks.TESTNET
    })
      .addOperation(StellarSdk.Operation.payment({
        destination: newPublic,
        asset: StellarSdk.Asset.native(),
        amount: amount.toFixed(7)
      }))
      .setTimebounds(0, Math.floor(networkNowMs() / 1000) + 120)
      .build();
    tx.sign(oldKp);
    var submit = await fetch(STELLAR_HORIZON_TESTNET + '/transactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'tx=' + encodeURIComponent(tx.toXDR())
    });
    return submit.ok ? amount : 0;
  } catch (e) {
    return 0;
  }
}

async function rebuildWalletAfterReset(password, oldSecret) {
  showLoading(true, 'Setting up your new wallet…');
  try {
    if (typeof StellarSdk === 'undefined' || !StellarSdk.Keypair) throw new Error('sdk-unavailable');
    var kp = generateStellarKeypairReal();
    await fundTestnetAccount(kp.publicKey);
    var movedByClient = oldSecret ? await sweepOldWalletWithSecret(oldSecret, kp.publicKey) : 0;
    var rec = await encryptWalletSecret(kp.secretKey, password);
    var data = await activityRequest('POST', '/api/wallet/rebuild', {
      walletPublic: kp.publicKey,
      walletSecretEncrypted: rec.ciphertext,
      walletSecretSalt: rec.salt,
      walletSecretIv: rec.iv,
      deviceId: getActivityDeviceId()
    });
    return {
      walletPublic: kp.publicKey,
      walletSecretEncrypted: rec.ciphertext,
      walletSecretSalt: rec.salt,
      walletSecretIv: rec.iv,
      secret: kp.secretKey,
      xlmBalance: data && data.xlmBalance != null ? data.xlmBalance : 10000,
      transferred: movedByClient + (data && data.transferred ? Number(data.transferred) : 0)
    };
  } catch (e) {
    throw new Error('Could not set up your new wallet. Please try again.');
  } finally {
    showLoading(false);
  }
}

async function doLogin() {
  var username = document.getElementById('loginUser').value.trim().replace(/^@+/, '');
  var password = document.getElementById('loginPass').value;
  if (!username || !password) { showAlert('red','⚠️ Enter username and password'); return; }
  if (!navigator.onLine) { await doOfflineLogin(username, password); return; }
  if (!auth || !db) { showAlert('red','❌ Authentication is unavailable. Refresh and try again.'); return; }

  var btn = document.getElementById('loginBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Signing in…'; }
  showLoading(true, 'Signing in…');

  var account = null;
  var credential = null;
  var loginError = null;
  try {
    var lookupDoc = await db.collection(USERNAME_LOOKUP_COLLECTION).doc(username.toLowerCase()).get();
    if (!lookupDoc.exists) throw { code: 'auth/user-not-found' };
    var email = lookupDoc.data().email;
    credential = await auth.signInWithEmailAndPassword(email, password);
    account = await db.collection(USERS_COLLECTION).doc(credential.user.uid).get();
    if (!account.exists) throw new Error('Your account profile is incomplete. Contact support before using this account.');
    account = account.data();
    account.uid = credential.user.uid;
    account._unlockedWalletSecret = await decryptWalletSecret(
      account.walletSecretEncrypted,
      account.walletSecretSalt,
      account.walletSecretIv,
      password
    );
    if (account.walletResetPending === true) {
      var fresh = await rebuildWalletAfterReset(password, account._unlockedWalletSecret);
      account._transferred = fresh.transferred;
      account.walletPublic = fresh.walletPublic;
      account.walletSecretEncrypted = fresh.walletSecretEncrypted;
      account.walletSecretSalt = fresh.walletSecretSalt;
      account.walletSecretIv = fresh.walletSecretIv;
      account._unlockedWalletSecret = fresh.secret;
      account.xlmBalance = fresh.xlmBalance;
    }
  } catch (e) {
    loginError = e;
    console.warn('OmniPay sign-in error:', e);
    try { if (credential && credential.user) await auth.signOut(); } catch (_) {}
    account = null;
  }

  showLoading(false);
  if (btn) { btn.disabled = false; btn.textContent = 'Sign In →'; }

  if (!account && loginError && isNetworkFailure(loginError)) {
    await doOfflineLogin(username, password);
    return;
  }

  if (account) {
    saveOfflineVault(username, account, credential.user.email);
    STATE._vaultKey   = username.toLowerCase();
    STATE.offlineMode = false;
    STATE.isLoggedIn = true;
    STATE.uid  = credential.user.uid;
    STATE.user = {
      username: account.username || username,
      name:     account.name     || username,
      phone:    account.phone    || '',
      email:    credential.user.email || account.email || '',
      type:     account.type     || 'personal',
      country:  account.country  || '\U0001f1f5\U0001f1ed Philippines'
    };
    STATE.balance      = account.balance      != null ? account.balance      : 2500;
    STATE.vaultLocked  = account.vaultLocked  != null ? account.vaultLocked  : 0;
    STATE.trustScore   = account.trustScore   != null ? account.trustScore   : 5;
    STATE.wallet = {
      publicKey:       account.walletPublic   || generateStellarPublicKey(),
      secretKey:       account._unlockedWalletSecret || '',
      xlmBalance:      account.xlmBalance     != null ? account.xlmBalance : 10000,
      contractAddress: account.contractAddress || generateContractAddress()
    };
    STATE.memberSince = account.memberSince || 'Jun 2025';
    var t = getTrustTier(STATE.trustScore);
    STATE.vaultUsesTotal     = t.uses === 99 ? 99 : t.uses;
    STATE.vaultUsesRemaining = t.uses === 99 ? 99 : t.uses;
    STATE.transactions       = [];
    STATE.fraudAlerts        = [];
    STATE.pendingTxCount     = 0;
    STATE.goodTxCount        = account.goodTxCount || 0;
    STATE.monoCounter        = account.monoCounter || 0;
    STATE.noncePool          = [1,2,3,4,5,6,7,8,9,10];
    STATE.usedNonces         = [];
    STATE.syncedNonces       = [];
    STATE.nonceLog           = [];
    if (!Array.isArray(STATE.wallets) || STATE.wallets.length === 0) {
      STATE.wallets = [{
        publicKey:  STATE.wallet.publicKey,
        label:      'Primary Wallet',
        xlmBalance: STATE.wallet.xlmBalance || 10000,
        addedAt:    Date.now()
      }];
    }
    STATE.activeWalletIndex = 0;

    document.getElementById('bottomNav').style.display = 'flex';
    navTo('home');
    saveSession();
    autoPrepareSigner();
    var firstName = STATE.user.name.split(' ')[0];
    setFbStatus('connected','🟢 Signed in as ' + firstName);
    startInboxListener(); // begin real-time incoming-payment listener
    reportLoginActivity();
    if (account._transferred > 0) {
      showAlert('success','💼 ' + account._transferred.toFixed(4) + ' XLM from your previous wallet was moved to your new wallet');
    }
    if (!STATE.wallet.secretKey && account.walletSecretEncrypted) {
      setTimeout(function(){ showWalletRecoveryModal(null); }, 700);
    }
  } else {
    if (loginError && loginError.code === 'permission-denied') {
      showAlert('red','❌ Login is unavailable. Firestore rules need to allow reading the "usernames" collection.');
    } else if (loginError && loginError.code === 'auth/too-many-requests') {
      showAlert('red','⏳ Too many attempts. Please wait a few minutes and try again.');
    } else if (loginError && loginError.message && !loginError.code) {
      showAlert('red','❌ ' + loginError.message);
    } else {
      showAlert('red','❌ Invalid username or password');
    }
    var passEl = document.getElementById('loginPass');
    passEl.classList.add('error');
    setTimeout(function(){ passEl.classList.remove('error'); }, 2000);
  }
}

async function doForgotPassword() {
  var email    = document.getElementById('forgotEmail').value.trim();

  if (!email)    { showAlert('red','⚠️ Enter your email address'); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showAlert('orange','📧 Enter a valid email address'); return; }
  if (!auth) { showAlert('red','❌ Authentication is unavailable. Refresh and try again.'); return; }

  showLoading(true, 'Sending reset link…');
  try {
    var serverSent = false;
    try {
      var resp = await fetch(API_BASE + '/api/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email })
      });
      if (resp.status === 429) {
        showLoading(false);
        showAlert('orange','⏳ Too many requests. Please wait a few minutes and try again.');
        return;
      }
      if (resp.status === 400) {
        showLoading(false);
        showAlert('orange','📧 Enter a valid email address');
        return;
      }
      serverSent = resp.ok;
    } catch (_) {
      serverSent = false;
    }
    if (!serverSent) await auth.sendPasswordResetEmail(email);
    showLoading(false);
    closeModal('forgotModal');
    document.getElementById('forgotEmail').value = '';
    showAlert('success','✅ If that email is registered, a reset link is on its way.');
  } catch (e) {
    showLoading(false);
    showAlert('red','❌ Could not send the reset link. Check the email and try again.');
  }
}

async function doForgotUsername() {
  var email = document.getElementById('forgotUsernameEmail').value.trim();

  if (!email) { showAlert('red','⚠️ Enter your email address'); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showAlert('orange','📧 Enter a valid email address'); return; }
  if (!navigator.onLine) { showAlert('orange','📡 You need an internet connection to recover your username'); return; }

  showLoading(true, 'Sending your username…');
  try {
    var resp = await fetch(API_BASE + '/api/forgot-username', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email })
    });
    showLoading(false);
    if (resp.status === 429) {
      showAlert('orange','⏳ Too many requests. Please wait a few minutes and try again.');
      return;
    }
    if (resp.status === 400) {
      showAlert('orange','📧 Enter a valid email address');
      return;
    }
    if (!resp.ok) {
      showAlert('red','❌ Could not send your username right now. Please try again later.');
      return;
    }
    closeModal('forgotUsernameModal');
    document.getElementById('forgotUsernameEmail').value = '';
    showAlert('success','✅ If that email is registered, your username is on its way. Check your spam folder too.');
  } catch (e) {
    showLoading(false);
    showAlert('red','❌ Could not send your username right now. Please try again later.');
  }
}

var PHONE_CHANGE = { pendingLink: '', verified: false, keepSession: false };
var PHONE_CHANGE_EMAIL_KEY = 'omnipay_phone_change_email';

function phoneChangeSetStep(step) {
  ['Email', 'Sent', 'New'].forEach(function(name) {
    var el = document.getElementById('cpnStep' + name);
    if (el) el.style.display = name === step ? '' : 'none';
  });
}

function setPhoneChangeHint(text) {
  var el = document.getElementById('cpnEmailHint');
  if (el) el.textContent = text;
}

function showChangePhoneModal() {
  PHONE_CHANGE.pendingLink = '';
  PHONE_CHANGE.verified = false;
  var known = (STATE.isLoggedIn && STATE.user && STATE.user.email) || '';
  var emailEl = document.getElementById('cpnEmail');
  emailEl.value = known;
  emailEl.readOnly = !!known;
  setPhoneChangeHint('Lost your SIM or switching numbers? We\u2019ll email a secure link to your account email to confirm it\u2019s you.');
  phoneChangeSetStep('Email');
  showModal('changePhoneModal');
}

function closePhoneChangeModal() {
  closeModal('changePhoneModal');
  if (PHONE_CHANGE.verified && !PHONE_CHANGE.keepSession && !STATE.isLoggedIn && auth) auth.signOut().catch(function(){});
  PHONE_CHANGE.verified = false;
  PHONE_CHANGE.pendingLink = '';
}

function waitForAuthReady() {
  return new Promise(function(resolve) {
    if (!auth) { resolve(null); return; }
    var off = auth.onAuthStateChanged(function(user) { off(); resolve(user); });
  });
}

function onChangePhoneInput(el) {
  var value = String(el.value || '');
  var next = /^\+(?!63)/.test(value.trim()) ? value.replace(/[^\d+\s()-]/g, '') : formatPhPhone(value);
  if (next !== el.value) el.value = next;
}

function validateChangePhone(phone) {
  var value = String(phone || '').trim();
  if (/^\+63/.test(value)) {
    return /^\+63 9\d{2} \d{3} \d{4}$/.test(value) ? '' : 'Enter your complete mobile number (+63 9XX XXX XXXX)';
  }
  var digits = value.replace(/\D/g, '');
  return (/^\+/.test(value) && digits.length >= 7 && digits.length <= 15) ? '' : 'Enter a valid mobile number with country code';
}

async function onPhoneChangeEmailAction() {
  var email = document.getElementById('cpnEmail').value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showAlert('orange', '\ud83d\udce7 Enter a valid email address'); return; }
  if (!auth) { showAlert('red', '\u274c Authentication is unavailable. Refresh and try again.'); return; }
  if (!navigator.onLine) { showAlert('red', '\u274c You need an internet connection to change your number.'); return; }
  if (PHONE_CHANGE.pendingLink) { await completePhoneChangeLink(email); return; }

  var btn = document.getElementById('cpnSendBtn');
  if (btn) btn.disabled = true;
  showLoading(true, 'Sending verification link\u2026');
  try {
    await auth.sendSignInLinkToEmail(email, {
      url: window.location.origin + window.location.pathname + '?change-number=1',
      handleCodeInApp: true
    });
    try { localStorage.setItem(PHONE_CHANGE_EMAIL_KEY, email); } catch (_) {}
    showLoading(false);
    var againBtn = document.getElementById('cpnAgainBtn');
    if (againBtn) againBtn.style.display = document.getElementById('cpnEmail').readOnly ? 'none' : '';
    phoneChangeSetStep('Sent');
  } catch (e) {
    showLoading(false);
    var code = e && e.code ? e.code : '';
    var message = '\u274c Could not send the verification link. Check the email and try again.';
    if (code === 'auth/operation-not-allowed') message = '\u274c Email link sign-in is turned off. Enable it in Firebase Console \u2192 Authentication \u2192 Sign-in method \u2192 Email/Password.';
    else if (code === 'auth/unauthorized-continue-uri') message = '\u274c This website address is not authorized in Firebase Console \u2192 Authentication \u2192 Settings \u2192 Authorized domains.';
    else if (code === 'auth/too-many-requests') message = '\u274c Too many requests. Please wait a few minutes and try again.';
    showAlert('red', message);
  }
  if (btn) btn.disabled = false;
}

function handlePhoneChangeLink() {
  if (!auth || typeof auth.isSignInWithEmailLink !== 'function' || !auth.isSignInWithEmailLink(window.location.href)) return;
  PHONE_CHANGE.pendingLink = window.location.href;
  var stored = '';
  try { stored = localStorage.getItem(PHONE_CHANGE_EMAIL_KEY) || ''; } catch (_) {}
  if (stored) { completePhoneChangeLink(stored); return; }
  var emailEl = document.getElementById('cpnEmail');
  emailEl.value = '';
  emailEl.readOnly = false;
  setPhoneChangeHint('To finish, confirm the email address this verification link was sent to.');
  phoneChangeSetStep('Email');
  showModal('changePhoneModal');
}

async function completePhoneChangeLink(email) {
  showModal('changePhoneModal');
  showLoading(true, 'Verifying your email\u2026');
  var link = PHONE_CHANGE.pendingLink;
  try {
    var before = await waitForAuthReady();
    var cred = await auth.signInWithEmailLink(email, link);
    var profile = await db.collection(USERS_COLLECTION).doc(cred.user.uid).get();
    if (!profile.exists) {
      try { await cred.user.delete(); } catch (_) { try { await auth.signOut(); } catch (__) {} }
      throw { code: 'omnipay/no-account' };
    }
    PHONE_CHANGE.keepSession = !!before && before.uid === cred.user.uid;
    PHONE_CHANGE.verified = true;
    PHONE_CHANGE.pendingLink = '';
    try { localStorage.removeItem(PHONE_CHANGE_EMAIL_KEY); } catch (_) {}
    try { window.history.replaceState(null, '', window.location.pathname); } catch (_) {}
    showLoading(false);
    document.getElementById('cpnPhone').value = '+63 9';
    phoneChangeSetStep('New');
  } catch (e) {
    showLoading(false);
    var code = e && e.code ? e.code : '';
    var message = '\u274c Could not verify your email. Request a new link and try again.';
    if (code === 'omnipay/no-account') message = '\u274c No OmniPay account uses that email address.';
    else if (code === 'auth/invalid-email') message = '\u274c That email does not match the verification link.';
    else if (code === 'auth/network-request-failed') message = '\u274c Network problem. Check your connection and try again.';
    else if (code === 'auth/invalid-action-code' || code === 'auth/expired-action-code') {
      message = '\u274c This link has expired or was already used. Request a new one.';
      PHONE_CHANGE.pendingLink = '';
      try { window.history.replaceState(null, '', window.location.pathname); } catch (_) {}
      setPhoneChangeHint('Enter your account email and we\u2019ll send a fresh verification link.');
    }
    if (code !== 'auth/invalid-email' && code !== 'auth/network-request-failed') {
      PHONE_CHANGE.pendingLink = '';
      phoneChangeSetStep('Email');
    }
    showAlert('red', message);
  }
}

async function doChangePhone() {
  var phone = document.getElementById('cpnPhone').value.trim();
  var issue = validateChangePhone(phone);
  if (issue) { showAlert('red', '\u26a0\ufe0f ' + issue); return; }
  if (!auth || !auth.currentUser) {
    showAlert('red', '\u274c Verification expired. Please verify your email again.');
    phoneChangeSetStep('Email');
    return;
  }
  var btn = document.getElementById('cpnSaveBtn');
  if (btn) btn.disabled = true;
  showLoading(true, 'Updating number\u2026');
  try {
    var uid = auth.currentUser.uid;
    var token = await auth.currentUser.getIdToken(true);
    var resp = await fetch(API_BASE + '/api/change-phone', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: phone, deviceId: getActivityDeviceId() })
    });
    var data = {};
    try { data = await resp.json(); } catch (_) {}
    if (!resp.ok) throw { code: data.error || ('http-' + resp.status) };

    var vaults = readOfflineVaults();
    Object.keys(vaults).forEach(function(key) { if (vaults[key] && vaults[key].uid === uid) vaults[key].phone = phone; });
    writeOfflineVaults(vaults);

    var inApp = STATE.isLoggedIn && STATE.uid === uid;
    if (inApp) {
      STATE.user.phone = phone;
      saveSession();
      renderProfile();
      populateProfileEditForm();
    }
    var keep = PHONE_CHANGE.keepSession || inApp;
    PHONE_CHANGE.verified = false;
    closeModal('changePhoneModal');
    showLoading(false);
    if (btn) btn.disabled = false;
    if (!keep) { try { await auth.signOut(); } catch (_) {} }
    showAlert('success', inApp ? '\u2705 Mobile number updated!' : '\u2705 Mobile number updated! Sign in to continue.');
  } catch (e) {
    showLoading(false);
    if (btn) btn.disabled = false;
    var code = e && e.code ? e.code : '';
    var message = '\u274c Could not update your number. Please try again.';
    if (code === 'phone-in-use') message = '\u274c That number is already linked to another OmniPay account.';
    else if (code === 'same-phone') message = '\u26a0\ufe0f That is already your current number.';
    else if (code === 'invalid-phone') message = '\u26a0\ufe0f Enter a valid mobile number.';
    else if (code === 'recent-verification-required') {
      message = '\u274c Verification expired. Please verify your email again.';
      phoneChangeSetStep('Email');
    }
    showAlert('red', message);
  }
}

window.addEventListener('load', handlePhoneChangeLink);

var PASSWORD_RESET = { code: '' };

function passwordResetSetStep(step) {
  ['Form', 'Done', 'Invalid'].forEach(function(name) {
    var el = document.getElementById('rpStep' + name);
    if (el) el.style.display = name === step ? '' : 'none';
  });
}

function cleanResetUrl() {
  try { window.history.replaceState(null, '', window.location.pathname); } catch (_) {}
}

async function handlePasswordResetLink() {
  if (!auth) return;
  var params = new URLSearchParams(window.location.search);
  if (params.get('mode') !== 'resetPassword' || !params.get('oobCode')) return;
  PASSWORD_RESET.code = params.get('oobCode');
  showModal('resetPasswordModal');
  showLoading(true, 'Checking reset link\u2026');
  try {
    var email = await auth.verifyPasswordResetCode(PASSWORD_RESET.code);
    document.getElementById('rpEmail').textContent = email;
    document.getElementById('rpNew').value = '';
    document.getElementById('rpConfirm').value = '';
    passwordResetSetStep('Form');
  } catch (e) {
    PASSWORD_RESET.code = '';
    cleanResetUrl();
    passwordResetSetStep('Invalid');
  }
  showLoading(false);
}

async function doResetPassword() {
  var newPass = document.getElementById('rpNew').value;
  var confirm = document.getElementById('rpConfirm').value;
  if (!newPass || newPass.length < 6) { showAlert('orange', '\ud83d\udd10 New password must be at least 6 characters'); return; }
  if (!/\d/.test(newPass)) { showAlert('orange', '\ud83d\udd22 New password must contain at least one number'); return; }
  if (newPass !== confirm) { showAlert('red', '\u26a0\ufe0f New password and confirmation do not match'); return; }
  if (!PASSWORD_RESET.code) { passwordResetSetStep('Invalid'); return; }

  var btn = document.getElementById('rpSaveBtn');
  if (btn) btn.disabled = true;
  showLoading(true, 'Updating password\u2026');
  try {
    await auth.confirmPasswordReset(PASSWORD_RESET.code, newPass);
    PASSWORD_RESET.code = '';
    cleanResetUrl();
    passwordResetSetStep('Done');
  } catch (e) {
    var code = e && e.code ? e.code : '';
    if (code === 'auth/expired-action-code' || code === 'auth/invalid-action-code') {
      PASSWORD_RESET.code = '';
      cleanResetUrl();
      passwordResetSetStep('Invalid');
    } else if (code === 'auth/weak-password') {
      showAlert('orange', '\ud83d\udd10 Choose a stronger password');
    } else {
      showAlert('red', '\u274c Could not update your password. Please try again.');
    }
  }
  showLoading(false);
  if (btn) btn.disabled = false;
}

function finishPasswordReset() {
  closeModal('resetPasswordModal');
  goTo('login');
}

window.addEventListener('load', handlePasswordResetLink);

async function checkRegistrationAvailability(fields) {
  try {
    var resp = await fetch(API_BASE + '/api/check-availability', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fields)
    });
    if (!resp.ok) return null;
    var data = await resp.json();
    return Array.isArray(data.conflicts) ? data.conflicts : null;
  } catch (e) {
    return null;
  }
}

async function doRegister() {
  var first = document.getElementById('regFirst').value.trim();
  var last  = document.getElementById('regLast').value.trim();
  var user  = document.getElementById('regUser').value.trim();
  var phone = document.getElementById('regPhone').value.trim();
  var email = document.getElementById('regEmail').value.trim();
  var pass  = document.getElementById('regPass').value;
  var passConfirm = document.getElementById('regPassConfirm').value;
  var pin   = document.getElementById('regPin').value.trim();
  var terms = document.getElementById('regTerms').checked;
  var type  = document.getElementById('regType').value;

  var requiredFields = [
    { id:'regFirst', val:first,  label:'First Name' },
    { id:'regLast',  val:last,   label:'Last Name' },
    { id:'regUser',  val:user,   label:'Username' },
    { id:'regPhone', val:phone,  label:'Mobile Number' },
    { id:'regEmail', val:email,  label:'Email Address' },
    { id:'regPass',  val:pass,   label:'Password' },
    { id:'regPassConfirm', val:passConfirm, label:'Confirm Password' },
    { id:'regPin',   val:pin,    label:'PIN' }
  ];
  var firstEmpty = null;
  requiredFields.forEach(function(f) {
    var el = document.getElementById(f.id);
    if (!f.val) {
      if (el) el.classList.add('error');
      if (!firstEmpty) firstEmpty = { el: el, label: f.label };
    } else {
      if (el) el.classList.remove('error');
    }
  });
  if (firstEmpty) {
    showAlert('red','⚠️ ' + firstEmpty.label + ' is required');
    if (firstEmpty.el) { firstEmpty.el.focus(); firstEmpty.el.scrollIntoView({ behavior:'smooth', block:'center' }); }
    return;
  }
  var phoneIssue = validateRegPhone(phone);
  if (phoneIssue) {
    var phoneEl = document.getElementById('regPhone');
    if (phoneEl) { phoneEl.classList.add('error'); phoneEl.focus(); phoneEl.scrollIntoView({ behavior:'smooth', block:'center' }); }
    showAlert('red','⚠️ ' + phoneIssue);
    return;
  }
  if (!terms) { showAlert('orange','📋 Please accept the Terms of Service'); return; }
  if (pass.length < 6) { showAlert('orange','🔐 Password must be at least 6 characters'); return; }
  if (!/\d/.test(pass)) { showAlert('orange','🔢 Password must contain at least one number'); return; }
  if (pass !== passConfirm) { document.getElementById('regPassConfirm').classList.add('error'); showAlert('orange','🔐 Passwords do not match'); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showAlert('orange','📧 Enter a valid email address'); return; }
  if (!/^\d{4,6}$/.test(pin)) { document.getElementById('regPin').classList.add('error'); showAlert('orange','🔢 PIN must be 4–6 digits'); return; }

  var btn = document.getElementById('registerBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Checking availability…'; }
  showLoading(true, 'Checking availability…');

  var fullName = first + ' ' + last;

  var conflicts = await checkRegistrationAvailability({
    firstName: first, lastName: last, username: user, phone: phone, email: email
  });

  showLoading(false);
  if (btn) { btn.disabled = false; btn.textContent = 'Create Account & Generate Wallet →'; }

  if (conflicts === null) {
    showAlert('red', '❌ Could not check availability. Check your connection and try again.');
    return;
  }
  if (conflicts.length) {
    var conflictFields = { phone: ['regPhone'], email: ['regEmail'], username: ['regUser'], name: ['regFirst', 'regLast'] };
    var conflictText = {
      phone:    'Phone number already exists',
      email:    'Email address already exists',
      username: 'Username already exists',
      name:     'User first name and last name already exist'
    };
    conflicts.forEach(function(key) {
      (conflictFields[key] || []).forEach(function(id) {
        var el = document.getElementById(id);
        if (el) el.classList.add('error');
      });
    });
    var firstConflict = conflicts[0];
    var focusEl = document.getElementById((conflictFields[firstConflict] || [])[0]);
    if (focusEl) { focusEl.focus(); focusEl.scrollIntoView({ behavior:'smooth', block:'center' }); }
    showAlert('red', '❌ ' + conflictText[firstConflict]);
    return;
  }

  if (!auth || typeof StellarSdk === 'undefined' || !StellarSdk.Keypair) {
    showAlert('red', '❌ Required services are not loaded. Refresh the page and try again.');
    return;
  }

  var _kp     = generateStellarKeypairReal();
  var pubKey   = _kp.publicKey;
  var secKey   = _kp.secretKey;
  var walletSecretRecord;
  try {
    walletSecretRecord = await encryptWalletSecret(secKey, pass);
  } catch (e) {
    showAlert('red', '❌ Could not protect the wallet key. Try again over HTTPS.');
    return;
  }
  var pinRecord;
  try {
    pinRecord = await createSecretRecord(pin);
  } catch (e) {
    showAlert('red', '❌ Could not protect your PIN. Try again over HTTPS.');
    return;
  }
  var contract = generateContractAddress();
  var country  = (document.getElementById('regCountry') || {}).value || '\U0001f1f5\U0001f1ed Philippines';
  var now = new Date();
  var monthNames = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  var memberSince = monthNames[now.getMonth()] + ' ' + now.getDate() + ', ' + now.getFullYear();

  PENDING_USER = {
    uid:             user.toLowerCase(),
    username:        user,
    email:           email,
    name:            fullName,
    nameLower:       fullName.toLowerCase(),
    phone:           phone,
    type:            type,
    country:         country,
    walletPublic:    pubKey,
    _unlockedWalletSecret: secKey,
    walletSecretEncrypted: walletSecretRecord.ciphertext,
    walletSecretSalt: walletSecretRecord.salt,
    walletSecretIv:   walletSecretRecord.iv,
    smsPinHash:      pinRecord.hash,
    smsPinSalt:      pinRecord.salt,
    contractAddress: contract,
    xlmBalance:      10000,
    balance:         2500,
    dailyLimit:      100000,
    cardFrozen:      false,
    vaultLocked:     0,
    trustScore:      5,
    goodTxCount:     0,
    monoCounter:     0,
    memberSince:     memberSince,
    _password:       pass
  };

  goTo('wallet-setup');
  runWalletSetup(pubKey);
}

function runWalletSetup(pubKey) {
  var steps = [
    { id: 'wsStep1', statusId: 'wsS1', delay: 800  },
    { id: 'wsStep2', statusId: 'wsS2', delay: 1600 },
    { id: 'wsStep3', statusId: 'wsS3', delay: 2600 },
    { id: 'wsStep4', statusId: 'wsS4', delay: 3400 }
  ];

  steps.forEach(function(s){ document.getElementById(s.statusId).textContent = '⏸️'; });

  var _friendbotDone = false;
  var _friendbotXLM  = 10000;
  var _friendbotError = null;
  var _friendbotRequest = fetch('https://friendbot.stellar.org/?addr=' + encodeURIComponent(pubKey))
    .then(function(r) {
      if (!r.ok) throw new Error('Friendbot returned HTTP ' + r.status);
      return r.json();
    })
    .then(function(){ _friendbotDone = true; })
    .catch(function(error){ _friendbotError = error; _friendbotDone = true; });

  function activateStep(idx) {
    if (idx >= steps.length) {
      _friendbotRequest.then(function(){
        if (_friendbotError) {
          var errorText = 'Testnet funding failed. Open Friendbot and fund this wallet before sending XLM.';
          document.getElementById('wsErrorBox').style.display = 'block';
          document.getElementById('wsErrorMsg').textContent = errorText;
          document.getElementById('wsErrorCode').textContent = _friendbotError.message || '';
          document.querySelector('#wallet-setup .ws-sub').textContent = 'Wallet created, but Testnet funding is still required.';
          return;
        }
        setTimeout(function(){
        document.getElementById('wsPublicKey').textContent  = pubKey;
        document.getElementById('wsXLMBal').textContent    = '10,000.0000 XLM';
        if (PENDING_USER) { PENDING_USER.xlmBalance = _friendbotXLM; }
        var _cfg = _getCountryConfig(PENDING_USER && PENDING_USER.country);
        document.getElementById('wsPHPBal').textContent    = '\u2248 ' + _cfg.sym + '\u2026';
        document.getElementById('wsPHPBal').nextElementSibling && (document.getElementById('wsPHPBal').nextElementSibling.textContent = 'Local Currency Equivalent');
        document.getElementById('wsWalletCard').classList.add('show');
        document.getElementById('wsContinueBtn').classList.add('show');
        document.querySelector('#wallet-setup .ws-sub').textContent = 'Your Stellar Testnet wallet is ready! 🎉';
        }, 400);
      });
      return;
    }
    var step    = steps[idx];
    var stepEl  = document.getElementById(step.id);
    var statusEl= document.getElementById(step.statusId);
    stepEl.classList.add('active');
    statusEl.innerHTML = '<div class="ws-spinner"></div>';
    setTimeout(function(){
      stepEl.classList.remove('active');
      stepEl.classList.add('done');
      statusEl.textContent = '✅';
      activateStep(idx + 1);
    }, step.delay - (idx > 0 ? steps[idx-1].delay : 0));
  }

  setTimeout(function(){ activateStep(0); }, 400);
}

async function finishWalletSetup() {
  if (!PENDING_USER) { goTo('login'); return; }

  showLoading(true, 'Creating your account…');

  var authUser = null;
  try {
    var credential = await auth.createUserWithEmailAndPassword(
      PENDING_USER.email,
      PENDING_USER._password
    );
    authUser = credential.user;
    await authUser.updateProfile({ displayName: PENDING_USER.name });
  } catch (authError) {
    showLoading(false);
    var authCode = authError && authError.code ? authError.code : '';
    console.warn('OmniPay sign-up error:', authError);
    var authMessages = {
      'auth/email-already-in-use': '❌ Email address already exists',
      'auth/invalid-email': '❌ That email address is not valid.',
      'auth/weak-password': '❌ Password is too weak. Use at least 6 characters with a number.',
      'auth/operation-not-allowed': '❌ Email/Password sign-in is turned off. Enable it in Firebase Console → Authentication → Sign-in method.',
      'auth/admin-restricted-operation': '❌ Sign-ups are disabled for this project. Enable user sign-up in Firebase Console → Authentication → Settings.',
      'auth/network-request-failed': '❌ Network error. Check your connection and try again.',
      'auth/too-many-requests': '❌ Too many attempts. Please wait a moment and try again.',
      'auth/unauthorized-domain': '❌ This domain is not authorized. Add it in Firebase Console → Authentication → Settings → Authorized domains.',
      'auth/invalid-api-key': '❌ The Firebase API key is invalid. Check firebaseConfig.',
      'auth/api-key-not-valid.-please-pass-a-valid-api-key.': '❌ The Firebase API key is invalid. Check firebaseConfig.',
      'auth/requests-from-referer-blocked': '❌ This site is blocked by the API key restrictions. Allow this domain in Google Cloud Console → Credentials.'
    };
    var authMessage = authMessages[authCode]
      || ('❌ Could not create the account' + (authCode ? ' (' + authCode + ')' : '') + '. Check the email and try again.');
    showAlert('red', authMessage);
    return;
  }

  var profileData = {
    uid:             authUser.uid,
    username:        PENDING_USER.username,
    email:           PENDING_USER.email,
    name:            PENDING_USER.name,
    nameLower:       PENDING_USER.nameLower,
    phone:           PENDING_USER.phone,
    type:            PENDING_USER.type,
    country:         PENDING_USER.country || '\U0001f1f5\U0001f1ed Philippines',
    walletPublic:    PENDING_USER.walletPublic,
    walletSecretEncrypted: PENDING_USER.walletSecretEncrypted,
    walletSecretSalt: PENDING_USER.walletSecretSalt,
    walletSecretIv:   PENDING_USER.walletSecretIv,
    smsPinHash:      PENDING_USER.smsPinHash,
    smsPinSalt:      PENDING_USER.smsPinSalt,
    contractAddress: PENDING_USER.contractAddress,
    xlmBalance:      PENDING_USER.xlmBalance,
    balance:         PENDING_USER.balance,
    dailyLimit:      PENDING_USER.dailyLimit,
    cardFrozen:      PENDING_USER.cardFrozen,
    vaultLocked:     PENDING_USER.vaultLocked,
    trustScore:      PENDING_USER.trustScore,
    goodTxCount:     PENDING_USER.goodTxCount,
    monoCounter:     PENDING_USER.monoCounter,
    memberSince:     PENDING_USER.memberSince
  };

  var saved = await saveUserProfile(authUser.uid, profileData);

  if (saved) {
    try {
      await db.collection(USERNAME_LOOKUP_COLLECTION).doc(PENDING_USER.username.toLowerCase()).set({
        uid: authUser.uid,
        email: PENDING_USER.email
      });
    } catch (e) { console.warn('Username lookup save error:', e); }
  }

  if (!saved) {
    try { await authUser.delete(); } catch (_) {}
    showLoading(false);
    var fbErr  = LAST_FIRESTORE_ERROR || {};
    var errMsg = '❌ Could not create your account.';
    if (fbErr.code === 'permission-denied') {
      errMsg = '❌ Firestore blocked the write (permission-denied). Update your Firestore Security Rules to allow writes.';
    } else if (fbErr.message) {
      errMsg = '❌ ' + fbErr.message;
    } else {
      errMsg = '❌ Could not create your account. Check your connection and try again.';
    }
    showAlert('red', errMsg);
    showFirebaseError(errMsg, fbErr.code || 'firestore/write-failed');
    return;
  }

  showLoading(false);

  STATE.isLoggedIn = true;
  STATE.uid  = authUser.uid;
  STATE.user = {
    username: PENDING_USER.username,
    name:     PENDING_USER.name,
    phone:    PENDING_USER.phone,
    email:    PENDING_USER.email,
    type:     PENDING_USER.type,
    country:  PENDING_USER.country || '\U0001f1f5\U0001f1ed Philippines'
  };
  STATE.balance     = PENDING_USER.balance;
  STATE.vaultLocked = 0;
  STATE.trustScore  = 5;
  STATE.wallet = {
    publicKey:       PENDING_USER.walletPublic,
    secretKey:       PENDING_USER._unlockedWalletSecret || '',
    xlmBalance:      PENDING_USER.xlmBalance,
    contractAddress: PENDING_USER.contractAddress
  };
  STATE.memberSince        = PENDING_USER.memberSince;
  STATE.vaultUsesTotal     = 1;
  STATE.vaultUsesRemaining = 1;
  STATE.transactions       = [];
  STATE.fraudAlerts        = [];
  STATE.pendingTxCount     = 0;
  STATE.goodTxCount        = 0;
  STATE.monoCounter        = 0;
  STATE.noncePool          = [1,2,3,4,5,6,7,8,9,10];
  STATE.usedNonces         = [];
  STATE.syncedNonces       = [];
  STATE.nonceLog           = [];
  STATE.wallets = [{
    publicKey: PENDING_USER.walletPublic,
    label: 'Primary Wallet',
    xlmBalance: PENDING_USER.xlmBalance || 10000,
    addedAt: Date.now()
  }];
  STATE.activeWalletIndex = 0;

  STATE.transactions.push({
    id: 'tx-welcome', type: 'receive', name: 'OmniPay Welcome Bonus',
    amount: 2500, status: 'synced', mode: 'online',
    note: 'Testnet starter balance', ts: Date.now(), icon: '🎁'
  });

  var pendingCopy = PENDING_USER;
  delete pendingCopy._password;
  PENDING_USER = null;

  resetRegisterForm();

  document.getElementById('bottomNav').style.display = 'flex';
  navTo('home');
  saveSession();
  autoPrepareSigner();
  showAlert('success','🎉 Wallet ready! 10,000 XLM funded by Friendbot on Testnet!');
  startInboxListener(); // begin real-time incoming-payment listener

  setTimeout(function(){
    document.getElementById('wsWalletCard').classList.remove('show');
    document.getElementById('wsContinueBtn').classList.remove('show');
    document.querySelector('#wallet-setup .ws-sub').textContent = 'Creating your Freighter wallet\non Stellar Testnet…';
    ['wsStep1','wsStep2','wsStep3','wsStep4'].forEach(function(id){
      document.getElementById(id).classList.remove('active','done');
    });
    ['wsS1','wsS2','wsS3','wsS4'].forEach(function(id,i){
      document.getElementById(id).textContent = i===0?'⏳':'⏸️';
    });
  }, 500);
}

async function fetchLiveXLMBalance() {
  if (!STATE.wallet || !STATE.wallet.publicKey) return;
  var pubKey = STATE.wallet.publicKey;
  try {
    var resp = await fetch('https://horizon-testnet.stellar.org/accounts/' + pubKey);
    if (resp.status === 404) {
      return;
    }
    if (!resp.ok) return;
    var data = await resp.json();
    var native = (data.balances || []).find(function(b){ return b.asset_type === 'native'; });
    if (!native) return;
    var live = parseFloat(native.balance);
    if (isNaN(live)) return;

    if (Date.now() < (STATE._balanceGraceUntil || 0) && live > STATE.wallet.xlmBalance) {
      return;
    }

    STATE.wallet.xlmBalance = live;
    if (STATE.wallets && typeof STATE.activeWalletIndex === 'number' && STATE.wallets[STATE.activeWalletIndex]) {
      STATE.wallets[STATE.activeWalletIndex].xlmBalance = live;
    }
    syncSpendableBalance();

    var heroEl = document.getElementById('heroBalance');
    if (heroEl) heroEl.textContent = live.toLocaleString('en',{minimumFractionDigits:4,maximumFractionDigits:4});

    var profEl = document.getElementById('profileXLM');
    if (profEl) profEl.textContent = live.toLocaleString('en',{minimumFractionDigits:4,maximumFractionDigits:4}) + ' XLM';

    var lblEls = document.querySelectorAll('.freighter-xlm-lbl');
    lblEls.forEach(function(el){
      if (el.textContent.indexOf('Friendbot') !== -1 || el.textContent.indexOf('live') !== -1) {
        el.textContent = 'Live balance · Stellar Testnet ✅';
      }
    });

    _updateXLMConversion(live);

    var stelBal = document.getElementById('stellarXLMBal');
    if (stelBal) stelBal.textContent = live.toLocaleString('en',{minimumFractionDigits:4}) + ' XLM';

  } catch(_e) {  }
}

var _selectedBiller = '';

function showPayBillsModal() {
  if (!STATE.isLoggedIn) { showAlert('orange','⚠️ Please log in first'); return; }
  _selectedBiller = '';
  var form = document.getElementById('billPayForm');
  if (form) form.style.display = 'none';
  var acct = document.getElementById('billAcctNo'); if (acct) acct.value = '';
  var amt  = document.getElementById('billAmount'); if (amt)  amt.value  = '';
  var avail = document.getElementById('billAvailBal');
  if (avail) avail.textContent = (STATE.wallet ? STATE.wallet.xlmBalance.toLocaleString('en',{minimumFractionDigits:4}) : '0') + ' XLM';
  showModal('payBillsModal');
}

function selectBiller(name, category) {
  _selectedBiller = name;
  var billerEl = document.getElementById('billPayBiller');
  if (billerEl) billerEl.textContent = name + ' (' + category + ')';
  var avail = document.getElementById('billAvailBal');
  if (avail) avail.textContent = (STATE.wallet ? STATE.wallet.xlmBalance.toLocaleString('en',{minimumFractionDigits:4}) : '0') + ' XLM';
  var form = document.getElementById('billPayForm');
  if (form) { form.style.display = 'block'; form.scrollIntoView({ behavior:'smooth', block:'nearest' }); }
}

async function doPayBill() {
  if (!_selectedBiller) { showAlert('orange','⚠️ Select a biller first'); return; }
  var acctEl = document.getElementById('billAcctNo');
  var amtEl  = document.getElementById('billAmount');
  var acct = acctEl ? acctEl.value.trim() : '';
  var amt  = parseFloat(amtEl ? amtEl.value : '0');
  if (!acct) { if (acctEl) acctEl.classList.add('error'); showAlert('red','⚠️ Enter account / reference number'); return; }
  if (!isFinite(amt) || amt <= 0) { if (amtEl) amtEl.classList.add('error'); showAlert('red','⚠️ Enter a valid amount'); return; }
  if (STATE.wallet && amt > STATE.wallet.xlmBalance) {
    if (amtEl) amtEl.classList.add('error');
    showAlert('red','❌ Insufficient XLM balance'); return;
  }

  showLoading(true,'Processing bill payment…');
  await new Promise(function(r){ setTimeout(r, 1400); }); // simulate processing
  showLoading(false);

  if (STATE.wallet) { STATE.wallet.xlmBalance = Math.max(0, STATE.wallet.xlmBalance - amt); }

  STATE.transactions.unshift({
    id: 'bill-' + Date.now(), type:'send', name:'Pay Bills · ' + _selectedBiller,
    amount: amt * 50, status:'synced', mode:'online',
    note: 'Account: ' + acct + ' · ' + amt + ' XLM', ts: Date.now(), icon:'🧾'
  });

  closeModal('payBillsModal');
  showAlert('success','✅ Bill paid! ' + amt + ' XLM sent to ' + _selectedBiller);

  if (STATE.wallet) {
    var heroEl = document.getElementById('heroBalance');
    if (heroEl) heroEl.textContent = STATE.wallet.xlmBalance.toLocaleString('en',{minimumFractionDigits:4,maximumFractionDigits:4});
    _updateXLMConversion(STATE.wallet.xlmBalance);
  }
  setTimeout(fetchLiveXLMBalance, 2500);
}

var PROFILE_WALLET_KEY = { full: false };

function shortWalletAddress(addr) {
  addr = String(addr || '');
  return addr.length > 14 ? addr.slice(0, 6) + '…' + addr.slice(-4) : addr;
}

function renderProfileWalletKey() {
  var el = document.getElementById('profileWalletKey');
  if (!el) return;
  var addr = (STATE.wallet && STATE.wallet.publicKey) || '';
  if (!addr) { el.textContent = 'Generating…'; el.removeAttribute('data-short'); return; }
  el.textContent = PROFILE_WALLET_KEY.full ? addr : shortWalletAddress(addr);
  el.setAttribute('data-short', PROFILE_WALLET_KEY.full ? 'false' : 'true');
}

function toggleProfileWalletKey() {
  PROFILE_WALLET_KEY.full = !PROFILE_WALLET_KEY.full;
  renderProfileWalletKey();
}

function copyInternalWalletAddress() {
  var addr = (STATE.wallet && STATE.wallet.publicKey) || '';
  if (!addr) { showAlert('orange','⚠️ No wallet address found'); return; }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(addr).then(function(){
      showAlert('success','📋 Wallet address copied!');
    }).catch(function(){ _copyFallback(addr); });
  } else { _copyFallback(addr); }
  function _copyFallback(a) {
    var ta = document.createElement('textarea');
    ta.value = a; ta.style.cssText = 'position:fixed;opacity:0;';
    document.body.appendChild(ta); ta.focus(); ta.select();
    try { document.execCommand('copy'); showAlert('success','📋 Copied!'); } catch(e) { showAlert('orange','Copy manually: ' + a); }
    document.body.removeChild(ta);
  }
}

function doLogout() {
  stopInboxListener(); // tear down real-time listener before clearing state
  activityRequest('POST', '/api/activity/event', { type: 'logout', deviceId: getActivityDeviceId() }).catch(function(){});
  ACTIVITY.alerts = [];
  var activityTab = document.getElementById('activityTabBtn');
  if (activityTab) activityTab.classList.remove('has-alert');
  if (auth) auth.signOut().catch(function(){});
  lockProfileEdit();
  resetSettingsTab();
  resetHomeBalance();
  STATE.isLoggedIn = false;
  STATE.uid        = null;
  STATE._sendPicked = null;
  STATE._smsPicked  = null;
  _stopMonitorAutoRefresh();
  MONITOR.relay = []; MONITOR.loadedAt = 0;
  try { sessionStorage.removeItem('omnipay_session'); sessionStorage.removeItem('omnipay_wk'); } catch(e) {}
  document.getElementById('bottomNav').style.display = 'none';
  goTo('login');
  clearLoginForm();
  resetRegisterForm();
  resetSummaryReveal();
  setFbStatus('', 'Connecting to Firebase…');
  showAlert('yellow','👋 Signed out successfully');
}

function togglePass(id, btn) {
  var inp = document.getElementById(id);
  if (inp.type === 'password') { inp.type = 'text';     btn.textContent = '🙈'; }
  else                         { inp.type = 'password'; btn.textContent = '👁'; }
}

function hidePassField(id) {
  var input = document.getElementById(id);
  if (!input) return;
  input.type = 'password';
  var toggle = input.parentNode && input.parentNode.querySelector('.input-toggle');
  if (toggle) toggle.textContent = '👁';
}

function updateRegPassMatch() {
  var pass = document.getElementById('regPass');
  var confirm = document.getElementById('regPassConfirm');
  var hint = document.getElementById('regPassMatch');
  if (!pass || !confirm || !hint) return;
  if (!confirm.value) {
    hint.className = 'match-hint';
    hint.textContent = '';
    return;
  }
  var matches = pass.value === confirm.value;
  hint.className = 'match-hint show ' + (matches ? 'match' : 'mismatch');
  hint.textContent = matches ? '✅ Passwords match' : '❌ Passwords do not match';
}

function clearLoginForm() {
  ['loginUser', 'loginPass'].forEach(function(id){
    var el = document.getElementById(id);
    if (el) { el.value = ''; el.classList.remove('error'); }
  });
  hidePassField('loginPass');
}

function resetRegisterForm() {
  ['regFirst','regLast','regUser','regPhone','regEmail','regPass','regPassConfirm','regPin'].forEach(function(id){
    var el = document.getElementById(id);
    if (el) { el.value = ''; el.classList.remove('error'); }
  });
  ['regPass','regPassConfirm','regPin'].forEach(function(id){ hidePassField(id); });
  ['regCountry','regType'].forEach(function(id){
    var sel = document.getElementById(id);
    if (!sel) return;
    var idx = 0;
    for (var i = 0; i < sel.options.length; i++) {
      if (sel.options[i].defaultSelected) { idx = i; break; }
    }
    sel.selectedIndex = idx;
  });
  syncRegPhoneToCountry();
  var terms = document.getElementById('regTerms');
  if (terms) terms.checked = false;
  updateRegPassMatch();
  prevRegStep();
}

function fmtAmt(n) {
  return '₱' + (n||0).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function fmtTxAmt(tx) {
  if (tx.txHash) {
    return (tx.amount||0).toLocaleString('en',{minimumFractionDigits:4,maximumFractionDigits:4}) + ' XLM';
  }
  return fmtAmt(tx.amount);
}
function fmtTime(ts) {
  var d = new Date(ts);
  var now = new Date();
  var diff = now - d;
  if (diff < 60000)    return Math.max(0, Math.floor(diff/1000))+'s ago';
  if (diff < 3600000)  return Math.floor(diff/60000)+'m ago';
  if (diff < 86400000) return Math.floor(diff/3600000)+'h ago';
  return d.toLocaleDateString('en-PH',{month:'short',day:'numeric'});
}

function syncSpendableBalance() {
  if (!STATE.wallet) return;
  var total = STATE.wallet.xlmBalance || 0;
  STATE.balance = Math.max(0, total - (STATE.vaultLocked || 0));
  var sendBal = document.getElementById('sendBal');
  if (sendBal) sendBal.textContent = STATE.balance.toFixed(6) + ' XLM';
}

function transactionKey(tx) {
  if (!tx || typeof tx !== 'object') return '';
  if (tx.txHash) return 'hash:' + String(tx.txHash);
  if (tx.id) return 'id:' + String(tx.id);
  return '';
}

function dedupeTransactions(list) {
  var result = [];
  var indexByKey = Object.create(null);

  (Array.isArray(list) ? list : []).forEach(function(tx) {
    if (!tx || typeof tx !== 'object') return;

    var key = transactionKey(tx);
    if (!key) {
      result.push(tx);
      return;
    }

    if (indexByKey[key] == null) {
      indexByKey[key] = result.length;
      result.push(tx);
      return;
    }

    var existingIndex = indexByKey[key];
    var existing = result[existingIndex];
    if ((!existing.txHash && tx.txHash) || (!existing.note && tx.note)) {
      result[existingIndex] = Object.assign({}, existing, tx);
    }
  });

  result.sort(function(a, b) {
    return (b.ts || 0) - (a.ts || 0);
  });
  return result;
}

function normalizeTransactionState() {
  STATE.transactions = dedupeTransactions(STATE.transactions);
  return STATE.transactions;
}

function renderHome() {
  normalizeTransactionState();
  syncSpendableBalance();
  var t = getTrustTier(STATE.trustScore);
  var firstName = STATE.user.name ? STATE.user.name.split(' ')[0] : 'User';
  document.getElementById('heroName').textContent = firstName + ' 👋';
  var _xlmBal = STATE.wallet ? (STATE.wallet.xlmBalance || 0) : 0;
  document.getElementById('heroBalance').textContent = _xlmBal.toLocaleString('en',{minimumFractionDigits:4,maximumFractionDigits:4});
  _updateXLMConversion(_xlmBal);
  fetchLiveXLMBalance();
  document.getElementById('heroVault').textContent   = t.icon+' '+t.tier;
  document.getElementById('heroTrust').textContent   = STATE.trustScore;
  renderConnectivityUI();

  document.getElementById('trustScoreVal').textContent        = STATE.trustScore;
  document.getElementById('trustFill').style.width            = STATE.trustScore+'%';
  document.getElementById('trustTierBadge').textContent       = t.icon+' '+t.tier;
  document.getElementById('trustTierBadge').style.background  = t.bg;
  document.getElementById('trustTierBadge').style.color       = t.color;
  document.getElementById('tsGoodTx').textContent             = STATE.goodTxCount;
  document.getElementById('tsLastSync').textContent           = '2h ago';

  var homeCardStatus = document.getElementById('homeOmniCardStatus');
  if (homeCardStatus) {
    homeCardStatus.textContent = getOmniCardState().label;
  }

  var container = document.getElementById('recentTxList');
  var recent = STATE.transactions.slice(0,4);
  if (recent.length === 0) {
    container.innerHTML = '<div class="empty-state" style="padding:28px 0;"><div class="empty-icon">💳</div><h4>No transactions yet</h4><p>Send or receive money to get started</p></div>';
  } else {
    container.innerHTML = recent.map(function(tx){ return renderTxItem(tx); }).join('');
  }

  var alertSec = document.getElementById('alertSection');
  if (STATE.fraudAlerts.length > 0) {
    alertSec.innerHTML = '<div class="section-title">⚠️ Active Alerts</div>' +
      STATE.fraudAlerts.map(function(a){
        return '<div class="card" style="background:'+(a.type==='RED'?'#FFF0F3':a.type==='ORANGE'?'#FFF5E0':'#FFFCE0')+'; border-left:3px solid '+(a.type==='RED'?'var(--danger)':a.type==='ORANGE'?'var(--warning)':'#F0C000')+'; margin-bottom:10px;"><div style="font-size:13px; font-weight:700; color:var(--text);">'+(a.type==='RED'?'🔴':a.type==='ORANGE'?'🟠':'🟡')+' '+safeText(a.pattern)+'</div><div style="font-size:12px; color:var(--text-muted); margin-top:4px; font-weight:500;">'+safeText(a.msg)+'</div><div style="font-size:11px; color:var(--text-muted); margin-top:6px;">'+fmtTime(a.ts)+'</div></div>';
      }).join('');
  } else {
    alertSec.innerHTML = '';
  }

  var sendBal = document.getElementById('sendBal');
  if (sendBal) sendBal.textContent = (STATE.balance||0).toFixed(6)+' XLM';
}

function renderTxItem(tx) {
  var isCredit  = tx.type === 'receive';
  var iconBg    = 'var(--icon-bg)';
  var statusText= tx.status==='synced'?'✅ Synced':tx.status==='pending'?'⏳ Pending Sync':tx.status==='offline'?'📴 Offline':'❌ Failed';
  var hashLine = '';
  if (tx.txHash) {
    var shortHash = tx.txHash.substring(0,10) + '…' + tx.txHash.slice(-6);
    hashLine = '<div style="margin-top:5px;background:var(--primary-light);border-radius:8px;padding:6px 10px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">'
      + '<span style="font-family:\'Courier New\',monospace;font-size:10px;color:var(--primary);font-weight:700;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="'+safeText(tx.txHash)+'">TX: '+safeText(shortHash)+'</span>'
      + '<button class="tx-copy" data-tx-hash="'+safeText(tx.txHash)+'" onclick="copyTxHash(this.dataset.txHash)" style="flex-shrink:0;font-size:10px;padding:2px 8px;border-radius:6px;border:1px solid var(--primary);background:#fff;color:var(--primary);font-weight:700;cursor:pointer;">📋 Copy</button>'
      + '<a href="https://stellar.expert/explorer/testnet/tx/'+encodeURIComponent(String(tx.txHash))+'" target="_blank" rel="noopener noreferrer" style="flex-shrink:0;font-size:10px;color:var(--primary);font-weight:600;text-decoration:none;white-space:nowrap;">⭐ Explorer ›</a>'
      + '</div>';
  }
  return '<div class="tx-item"><div class="tx-icon" style="background:'+iconBg+';">'+safeText(tx.icon)+'</div><div class="tx-info tx-content"><div class="tx-name">'+safeText(tx.name)+'</div><div class="tx-sub">'+safeText(tx.note)+' · '+fmtTime(tx.ts)+'</div><span class="tx-status '+safeText(tx.status)+'">'+statusText+'</span>'+hashLine+'</div><div class="tx-amount-wrap"><div class="tx-amount '+(isCredit?'credit':'debit')+'">'+(isCredit?'+':'-')+fmtTxAmt(tx)+'</div></div></div>';
}

function copyTxHash(hash) {
  var text = String(hash || '');
  if (!/^[A-Za-z0-9]+$/.test(text)) {
    showAlert('red', '❌ Invalid transaction hash');
    return;
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(function(){
      showAlert('success', '📋 TX hash copied!');
    }).catch(function(){ showAlert('yellow', '📋 Copy the hash manually'); });
  }
}

function renderVault() {
  normalizeTransactionState();
  syncSpendableBalance();
  var t = getTrustTier(STATE.trustScore);
  var vaultMax = Math.floor(STATE.balance * t.pct / 100);
  document.getElementById('vaultBig').textContent     = fmtAmt(STATE.vaultLocked);
  document.getElementById('vaultPctInfo').textContent = t.pct+'% of '+fmtAmt(STATE.balance)+' locked · Trust '+t.tier+' tier';
  document.getElementById('maxExposure').textContent  = fmtAmt(vaultMax);

  var row = document.getElementById('vaultUsesRow');
  var chips = '';
  var usesTotal = t.uses === 99 ? 10 : t.uses;
  for (var i = 0; i < usesTotal; i++) {
    var used = i >= STATE.vaultUsesRemaining;
    chips += '<div class="vault-use-chip '+(used?'used':'')+'">'+( used?'✗':'✓')+' Use '+(i+1)+'</div>';
  }
  if (t.uses === 99) chips += '<div class="vault-use-chip">∞ Unlimited</div>';
  row.innerHTML = chips;

  var limits = [
    { range:'0–25',  pct:'30%', uses:'1×',        ex: fmtAmt(STATE.balance*0.3),  tier:'New',      icon:'⚪' },
    { range:'26–50', pct:'50%', uses:'2×',        ex: fmtAmt(STATE.balance*0.5),  tier:'Building', icon:'🟡' },
    { range:'51–75', pct:'65%', uses:'4×',        ex: fmtAmt(STATE.balance*0.65), tier:'Trusted',  icon:'🟠' },
    { range:'76–100',pct:'80%', uses:'Unlimited', ex: fmtAmt(STATE.balance*0.8),  tier:'VIP',      icon:'🟢' }
  ];
  var currentTierIdx = STATE.trustScore<=25?0:STATE.trustScore<=50?1:STATE.trustScore<=75?2:3;
  document.getElementById('trustLimitsCard').innerHTML = limits.map(function(l,i){
    return '<div class="info-row" style="'+(i===currentTierIdx?'background:var(--primary-light); margin:0 -18px; padding:12px 18px; border-radius:10px;':'')+'"><span class="info-label">'+l.icon+' '+l.range+' ('+l.tier+')</span><div style="text-align:right;"><div class="info-val">'+l.pct+' · '+l.uses+'</div><div style="font-size:11px; color:var(--text-muted); font-weight:500;">'+l.ex+' max</div></div></div>';
  }).join('');

  var pending = STATE.transactions.filter(function(tx){ return tx.status === 'pending'; });
  var pdiv = document.getElementById('pendingTxList');
  if (pending.length === 0) {
    pdiv.innerHTML = '<div class="empty-state" style="padding:24px;"><div class="empty-icon">✅</div><h4>All Synced</h4><p>No pending offline transactions</p></div>';
  } else {
    pdiv.innerHTML = '<div class="card" style="padding:8px 16px;">'+pending.map(function(tx){ return renderTxItem(tx); }).join('')+'</div>';
  }

  renderNonces();
  updateOfflinePayUI();
}

function renderNonces() {
  var el = document.getElementById('nonceList');
  if (!el) return;
  el.innerHTML = STATE.noncePool.map(function(n){
    return '<div class="nonce-chip '+(STATE.usedNonces.indexOf(n) !== -1 ?'used':'')+'">#'+String(n).padStart(3,'0')+'</div>';
  }).join('');
}

function updateOfflinePayUI() {
  var el1 = document.getElementById('offlineVaultAmt');
  var el2 = document.getElementById('offlineUsesLeft');
  var el3 = document.getElementById('offlineVaultBar');
  if (el1) el1.textContent = fmtAmt(STATE.vaultLocked);
  if (el2) el2.textContent = (STATE.vaultUsesRemaining===99?'∞':STATE.vaultUsesRemaining)+' uses left';
  if (el3) { var pct = STATE.balance > 0 ? (STATE.vaultLocked / STATE.balance)*100 : 0; el3.style.width=pct+'%'; }
}

var MONITOR = { relay: [], loadedAt: 0, loading: false, filter: 'all' };

var MONITOR_STAGES = [
  { key: 'received',  label: 'Received' },
  { key: 'validated', label: 'Validated' },
  { key: 'submitted', label: 'Submitted' },
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'settled',   label: 'Settled' }
];

var MONITOR_CHANNELS = { sms: 'SMS', api: 'Signed API', web: 'App' };

var MONITOR_REASONS = {
  'insufficient-balance': 'Insufficient balance',
  'self-send': 'Cannot send to yourself',
  'recipient-not-found': 'Recipient not found',
  'incorrect-pin': 'Incorrect PIN',
  'pin-locked': 'Too many wrong PIN attempts',
  'signature-required': 'Signature required',
  'no-registered-signing-key': 'No signing key registered',
  'duplicate-request': 'Duplicate request',
  'nonce-reused': 'Nonce already used',
  'unknown-sender': 'Unknown sender',
  'wallet-not-setup': 'Wallet not set up',
  'malformed-command': 'Malformed command',
  'malformed-transaction': 'Malformed transaction',
  'sender-not-found': 'Sender not found',
  'settlement-signer-not-enabled': 'SMS settlement not enabled for this wallet',
  'settlement-signer-not-configured': 'Settlement unavailable'
};

async function loadMonitoringData(force) {
  if (MONITOR.loading || !navigator.onLine || !auth || !auth.currentUser) return;
  if (!force && Date.now() - MONITOR.loadedAt < 15000) return;
  MONITOR.loading = true;
  try {
    var token = await auth.currentUser.getIdToken();
    var resp = await fetch(API_BASE + '/api/my-transactions', { headers: { 'Authorization': 'Bearer ' + token } });
    if (!resp.ok) throw new Error('http-' + resp.status);
    var data = await resp.json();
    MONITOR.relay = Array.isArray(data.transactions) ? data.transactions : [];
    MONITOR.loadedAt = Date.now();
    var screen = document.getElementById('history');
    if (screen && screen.classList.contains('active')) renderHistory();
  } catch (e) {
  } finally {
    MONITOR.loading = false;
  }
}

var MONITOR_REFRESH_MS = 5000;
var MONITOR_FINAL_STATUSES = { settled: true, failed: true, validation_failed: true };
var _monitorRefreshId = null;

function monitorHasPending() {
  var relay = Array.isArray(MONITOR.relay) ? MONITOR.relay : [];
  return relay.some(function(r) { return !MONITOR_FINAL_STATUSES[r.status]; });
}

var _monitorStreamAbort = null;
var _monitorStreamLive = false;
var _monitorStreamRetryId = null;

function _monitorStreamSupported() {
  return typeof ReadableStream !== 'undefined' && typeof AbortController !== 'undefined' && typeof TextDecoder !== 'undefined';
}

function _monitorScreenActive() {
  var screen = document.getElementById('history');
  return !!(screen && screen.classList.contains('active'));
}

function _applyMonitorStreamData(list) {
  MONITOR.relay = Array.isArray(list) ? list : [];
  MONITOR.loadedAt = Date.now();
  if (_monitorScreenActive()) renderHistory();
}

function _handleMonitorStreamEvent(block) {
  block.split('\n').forEach(function(line) {
    if (line.indexOf('data:') !== 0) return;
    try {
      var payload = JSON.parse(line.slice(5).trim());
      _applyMonitorStreamData(payload.transactions);
    } catch (e) {}
  });
}

async function _startMonitorStream() {
  _stopMonitorStream();
  if (!_monitorStreamSupported() || !navigator.onLine || !auth || !auth.currentUser) return;
  var controller = new AbortController();
  _monitorStreamAbort = controller;
  try {
    var token = await auth.currentUser.getIdToken();
    var resp = await fetch(API_BASE + '/api/my-transactions/stream', {
      headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'text/event-stream' },
      signal: controller.signal
    });
    if (!resp.ok || !resp.body) throw new Error('http-' + resp.status);
    _monitorStreamLive = true;
    var reader = resp.body.getReader();
    var decoder = new TextDecoder();
    var buffer = '';
    while (true) {
      var chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      var blocks = buffer.split('\n\n');
      buffer = blocks.pop();
      blocks.forEach(_handleMonitorStreamEvent);
    }
  } catch (e) {}
  if (_monitorStreamAbort !== controller) return;
  _monitorStreamAbort = null;
  _monitorStreamLive = false;
  if (_monitorScreenActive() && STATE.isLoggedIn) {
    _monitorStreamRetryId = setTimeout(function() {
      _monitorStreamRetryId = null;
      if (_monitorScreenActive() && STATE.isLoggedIn && !document.hidden) _startMonitorStream();
    }, MONITOR_REFRESH_MS);
  }
}

function _stopMonitorStream() {
  if (_monitorStreamRetryId) { clearTimeout(_monitorStreamRetryId); _monitorStreamRetryId = null; }
  var controller = _monitorStreamAbort;
  _monitorStreamAbort = null;
  _monitorStreamLive = false;
  if (controller) { try { controller.abort(); } catch (e) {} }
}

function _startMonitorAutoRefresh() {
  _stopMonitorAutoRefresh();
  _monitorRefreshId = setInterval(function() {
    var screen = document.getElementById('history');
    if (!screen || !screen.classList.contains('active')) { _stopMonitorAutoRefresh(); return; }
    if (document.hidden) return;
    if (_monitorStreamLive) return;
    loadMonitoringData(monitorHasPending());
  }, MONITOR_REFRESH_MS);
  _startMonitorStream();
}

function _stopMonitorAutoRefresh() {
  if (_monitorRefreshId) { clearInterval(_monitorRefreshId); _monitorRefreshId = null; }
  _stopMonitorStream();
}

document.addEventListener('visibilitychange', function() {
  if (document.hidden) return;
  var screen = document.getElementById('history');
  if (screen && screen.classList.contains('active')) {
    loadMonitoringData(true);
    _startMonitorStream();
  }
});

function monitorReason(detail) {
  var text = String(detail == null ? '' : detail).trim();
  if (!text) return '';
  if (MONITOR_REASONS[text]) return MONITOR_REASONS[text];
  if (text.indexOf('bad-signature') === 0) return 'Signature check failed';
  if (text.indexOf('xdr-mismatch') === 0) return 'Signed transaction did not match the request';
  if (text.indexOf('soroban') === 0) return 'Contract settlement failed';
  return text.length > 80 ? text.slice(0, 80) + '…' : text;
}

function monitorParty(label) {
  var text = String(label || '').replace(/^(To|From)\s+/i, '').trim();
  if (/^G[A-Z2-7]{55}$/.test(text)) return text.substring(0, 4) + '…' + text.slice(-4);
  return text || 'Unknown';
}

function monitorSelfName() {
  return (STATE.user && (STATE.user.name || STATE.user.username)) || 'You';
}

function monitorFromRelay(r, tx) {
  var reached = {};
  (r.statusHistory || []).forEach(function(h) { reached[h.status] = true; });
  reached[r.status] = true;

  var settled = r.status === 'settled';
  var failed = r.status === 'failed' || r.status === 'validation_failed';
  var reachedIdx = -1;
  MONITOR_STAGES.forEach(function(s, i) { if (reached[s.key]) reachedIdx = i; });

  var validation = { key: 'pending', label: 'Pending' };
  if (r.status === 'validation_failed') validation = { key: 'failed', label: 'Validation Failed' };
  else if (reached.validated) validation = { key: 'ok', label: 'Validated' };

  var settlement = { key: 'pending', label: 'Awaiting' };
  if (settled || reached.confirmed) settlement = { key: 'ok', label: 'Confirmed' };
  else if (failed && reached.submitted) settlement = { key: 'failed', label: 'Failed' };
  else if (reached.submitted) settlement = { key: 'pending', label: 'Submitted' };
  else if (r.status === 'validation_failed') settlement = { key: 'idle', label: 'Not started' };
  else if (failed) settlement = { key: 'failed', label: 'Failed' };

  var detail = '';
  if (failed) {
    var history = r.statusHistory || [];
    for (var i = history.length - 1; i >= 0; i--) {
      if (history[i].detail) { detail = history[i].detail; break; }
    }
  }

  var toRaw = (tx && /^To\s+@/i.test(tx.name || '')) ? tx.name : r.recipient;
  return {
    ts: r.createdAt || (tx && tx.ts) || 0,
    direction: 'send',
    amountText: (Number(r.amount) || 0).toLocaleString('en', { minimumFractionDigits: 4, maximumFractionDigits: 7 }) + ' XLM',
    from: monitorSelfName(),
    to: monitorParty(toRaw),
    outcome: settled ? 'settled' : (failed ? 'failed' : 'pending'),
    validation: validation,
    settlement: settlement,
    reachedIdx: reachedIdx,
    txHash: r.txHash || (tx && tx.txHash) || '',
    sorobanTxHash: r.sorobanTxHash || (tx && tx.sorobanTxHash) || '',
    channel: MONITOR_CHANNELS[r.channel] || '',
    detail: monitorReason(detail)
  };
}

function monitorFromTx(tx) {
  var isReceive = tx.type === 'receive';
  var outcome = tx.status === 'synced' ? 'settled' : (tx.status === 'failed' ? 'failed' : 'pending');
  var validation = { key: 'pending', label: 'Pending' };
  var settlement = { key: 'pending', label: 'Awaiting sync' };
  var reachedIdx = 0;
  if (outcome === 'settled') {
    validation = { key: 'ok', label: 'Validated' };
    settlement = { key: 'ok', label: 'Confirmed' };
    reachedIdx = MONITOR_STAGES.length - 1;
  } else if (outcome === 'failed') {
    validation = { key: 'failed', label: 'Validation Failed' };
    settlement = { key: 'idle', label: 'Not started' };
  }
  var party = monitorParty(tx.name);
  return {
    ts: tx.ts || 0,
    direction: isReceive ? 'receive' : 'send',
    amountText: fmtTxAmt(tx),
    from: isReceive ? party : monitorSelfName(),
    to: isReceive ? monitorSelfName() : party,
    outcome: outcome,
    validation: validation,
    settlement: settlement,
    reachedIdx: reachedIdx,
    txHash: tx.txHash || '',
    sorobanTxHash: tx.sorobanTxHash || '',
    channel: tx.mode === 'offline' ? 'Offline' : '',
    detail: ''
  };
}

function buildMonitorItems() {
  var txs = normalizeTransactionState();
  var relay = Array.isArray(MONITOR.relay) ? MONITOR.relay : [];
  var relayByHash = {};
  var used = {};
  relay.forEach(function(r) { if (r.txHash) relayByHash[r.txHash] = r; });

  var items = txs.map(function(tx) {
    var r = tx.txHash ? relayByHash[tx.txHash] : null;
    if (r) { used[r.id] = true; return monitorFromRelay(r, tx); }
    return monitorFromTx(tx);
  });
  relay.forEach(function(r) { if (!used[r.id]) items.push(monitorFromRelay(r, null)); });

  items.sort(function(a, b) { return (a.ts || 0) - (b.ts || 0); });
  items.forEach(function(item, i) { item.num = i + 1; });
  return items.reverse();
}

function monitorRow(label, valueHtml) {
  return '<div class="mon-row"><span class="mon-label">' + label + '</span><span class="mon-value">' + valueHtml + '</span></div>';
}

function monitorHashRow(label, hash) {
  var safeHash = /^[A-Za-z0-9]+$/.test(String(hash || '')) ? String(hash) : '';
  if (!safeHash) return monitorRow(label, '<span class="mon-muted">—</span>');
  var short = safeHash.substring(0, 10) + '…' + safeHash.slice(-6);
  return monitorRow(label,
    '<span class="mon-hash" title="' + safeText(safeHash) + '">' + safeText(short) + '</span>' +
    '<button type="button" class="mon-link-btn" data-tx-hash="' + safeText(safeHash) + '" onclick="copyTxHash(this.dataset.txHash)">📋 Copy</button>' +
    '<a class="mon-link-btn" href="https://stellar.expert/explorer/testnet/tx/' + encodeURIComponent(safeHash) + '" target="_blank" rel="noopener noreferrer">⭐ View on Explorer</a>'
  );
}

function monitorStagesHtml(item) {
  var failed = item.outcome === 'failed';
  var last = failed ? item.reachedIdx : MONITOR_STAGES.length - 1;
  var chips = '';
  for (var i = 0; i <= last; i++) {
    var done = i <= item.reachedIdx;
    chips += '<span class="mon-stage' + (done ? ' done' : '') + '">' + (done ? '✓ ' : '') + MONITOR_STAGES[i].label + '</span>';
  }
  if (failed) chips += '<span class="mon-stage failed">✕ Failed</span>';
  return '<div class="mon-stages">' + chips + '</div>';
}

function monitorCardHtml(item) {
  var isReceive = item.direction === 'receive';
  var pill = item.outcome === 'settled' ? 'Settled ✓' : (item.outcome === 'failed' ? 'Failed ✕' : 'Pending ⏳');
  var when = item.ts
    ? new Date(item.ts).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : '';
  var meta = [when, item.channel ? 'via ' + item.channel : ''].filter(Boolean).join(' · ');

  var html = '<div class="mon-card ' + item.outcome + '">'
    + '<div class="mon-head">'
    +   '<div class="mon-head-main"><div class="mon-title">Transaction #' + String(item.num).padStart(3, '0') + '</div>'
    +   '<div class="mon-time">' + safeText(meta) + '</div></div>'
    +   '<div class="mon-amount ' + (isReceive ? 'credit' : 'debit') + '">' + (isReceive ? '+' : '-') + safeText(item.amountText) + '</div>'
    + '</div>'
    + '<div class="mon-route"><span class="mon-party">' + safeText(item.from) + '</span><span class="mon-arrow">→</span><span class="mon-party">' + safeText(item.to) + '</span></div>'
    + '<div class="mon-rows">'
    +   monitorRow('Status', '<span class="mon-pill ' + item.outcome + '">' + pill + '</span>')
    +   monitorRow('Validation', '<span class="mon-state ' + item.validation.key + '">' + safeText(item.validation.label) + '</span>')
    +   monitorRow('Settlement', '<span class="mon-state ' + item.settlement.key + '">' + safeText(item.settlement.label) + '</span>')
    +   (item.detail ? monitorRow('Reason', '<span class="mon-state failed">' + safeText(item.detail) + '</span>') : '')
    +   monitorHashRow('Stellar TX', item.txHash)
    +   (item.sorobanTxHash ? monitorHashRow('Contract TX', item.sorobanTxHash) : '')
    + '</div>'
    + monitorStagesHtml(item)
    + '</div>';
  return html;
}

function renderHistory(filter) {
  if (filter) MONITOR.filter = filter;
  var active = MONITOR.filter;
  var items = buildMonitorItems();
  var counts = { settled: 0, pending: 0, failed: 0 };
  items.forEach(function(item) { counts[item.outcome] += 1; });

  var summary = document.getElementById('monSummary');
  if (summary) {
    summary.innerHTML =
      '<div class="mon-stat settled"><div class="mon-stat-val">' + counts.settled + '</div><div class="mon-stat-lbl">Settled</div></div>' +
      '<div class="mon-stat pending"><div class="mon-stat-val">' + counts.pending + '</div><div class="mon-stat-lbl">Pending</div></div>' +
      '<div class="mon-stat failed"><div class="mon-stat-val">' + counts.failed + '</div><div class="mon-stat-lbl">Failed</div></div>';
  }

  var shown = active === 'all' ? items : items.filter(function(item) { return item.outcome === active; });
  var el = document.getElementById('fullTxList');
  if (!el) return;
  if (!shown.length) {
    el.innerHTML = '<div class="card"><div class="empty-state"><div class="empty-icon">📭</div><h4>No transactions</h4><p>No ' + (active === 'all' ? '' : active + ' ') + 'transactions found</p></div></div>';
  } else {
    el.innerHTML = shown.map(monitorCardHtml).join('');
  }
}

function filterTx(filter, el) {
  document.querySelectorAll('.filter-chip').forEach(function(c){ c.classList.remove('active'); });
  el.classList.add('active');
  renderHistory(filter);
}

var SUMMARY_REVEAL = { name: false, email: false, phone: false, balance: false };

function maskDetail(value) {
  return String(value).replace(/[^\s@.+\-()]/g, '*');
}

function maskPhone(value) {
  var text  = String(value);
  var total = (text.match(/\d/g) || []).length;
  var seen  = 0;
  return text.replace(/\d/g, function(d) {
    seen += 1;
    return seen > total - 2 ? d : '*';
  });
}

function maskEmail(value) {
  var text = String(value);
  var at   = text.lastIndexOf('@');
  if (at < 1) return maskDetail(text);
  var local  = text.slice(0, at);
  var domain = text.slice(at);
  if (local.length <= 3) return local.charAt(0) + local.slice(1).replace(/./g, '*') + domain;
  return local.charAt(0) + local.slice(1, -2).replace(/./g, '*') + local.slice(-2) + domain;
}

function maskName(value) {
  return String(value).replace(/\S+/g, function(word) {
    return word.charAt(0) + word.slice(1).replace(/./g, '*');
  });
}

function summaryMaskRow(label, field, style) {
  return '<div class="info-row"><span class="info-label">' + label + '</span><span class="info-val info-val-mask"' + (style ? ' style="' + style + '"' : '') + '><span class="mask-text" data-mask-text="' + field + '"></span><button type="button" class="mask-toggle" data-mask-btn="' + field + '" onclick="toggleSummaryField(\'' + field + '\')"></button></span></div>';
}

function summaryBalanceRow(label, id) {
  return '<div class="info-row"><span class="info-label">' + label + '</span><span class="info-val info-val-mask"><span class="mask-text" id="' + id + '" data-bal-real=""></span><button type="button" class="mask-toggle" data-mask-btn="balance" onclick="toggleSummaryField(\'balance\')"></button></span></div>';
}

function setSummaryBalance(el, text) {
  if (!el) return;
  el.setAttribute('data-bal-real', text);
  el.textContent = SUMMARY_REVEAL.balance ? text : maskBalanceText(text);
}

function setMaskText(el, field, text) {
  var at = text.indexOf('@') + 1;
  if (field !== 'email' || at < 2) { el.textContent = text; return; }
  el.textContent = '';
  [text.slice(0, at), text.slice(at)].forEach(function(part){
    var piece = document.createElement('span');
    piece.style.display = 'inline-block';
    piece.textContent = part;
    el.appendChild(piece);
  });
}

function applySummaryMask() {
  var labels = { name: 'full name', email: 'email address', phone: 'phone number' };
  Object.keys(labels).forEach(function(field){
    var value = String((STATE.user && STATE.user[field]) || '');
    var shown = SUMMARY_REVEAL[field];
    document.querySelectorAll('[data-mask-text="' + field + '"]').forEach(function(el){
      setMaskText(el, field, value ? (shown ? value : (field === 'name' ? maskName(value) : field === 'email' ? maskEmail(value) : field === 'phone' ? maskPhone(value) : maskDetail(value))) : (el.getAttribute('data-mask-empty') || '—'));
    });
    document.querySelectorAll('[data-mask-btn="' + field + '"]').forEach(function(btn){
      btn.style.display = value ? '' : 'none';
      btn.textContent = shown ? '🙈' : '👁';
      btn.setAttribute('aria-label', (shown ? 'Hide ' : 'Show ') + labels[field]);
      btn.setAttribute('aria-pressed', shown ? 'true' : 'false');
    });
  });
  applyBalanceMask();
}

function applyBalanceMask() {
  var shown = SUMMARY_REVEAL.balance;
  document.querySelectorAll('[data-bal-real]').forEach(function(el) {
    var real = el.getAttribute('data-bal-real') || '';
    el.textContent = shown ? real : maskBalanceText(real);
  });
  document.querySelectorAll('[data-mask-btn="balance"]').forEach(function(btn) {
    btn.textContent = shown ? '🙈' : '👁';
    btn.setAttribute('aria-label', shown ? 'Hide balance' : 'Show balance');
    btn.setAttribute('aria-pressed', shown ? 'true' : 'false');
  });
}

function toggleSummaryField(field) {
  SUMMARY_REVEAL[field] = !SUMMARY_REVEAL[field];
  applySummaryMask();
}

function resetSummaryReveal() {
  if (!SUMMARY_REVEAL.name && !SUMMARY_REVEAL.email && !SUMMARY_REVEAL.phone && !SUMMARY_REVEAL.balance) return;
  SUMMARY_REVEAL.name = false;
  SUMMARY_REVEAL.email = false;
  SUMMARY_REVEAL.phone = false;
  SUMMARY_REVEAL.balance = false;
  applySummaryMask();
}

function formatMemberSince() {
  var raw = String(STATE.memberSince || '');
  if (/^[A-Za-z]{3,9}\.? \d{1,2}, \d{4}$/.test(raw)) return raw;
  var created = auth && auth.currentUser && auth.currentUser.metadata && auth.currentUser.metadata.creationTime;
  var date = created ? new Date(created) : null;
  if (date && !isNaN(date.getTime())) {
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  return raw || '—';
}

function updateSummaryTotalBalance() {
  var el = document.getElementById('summaryTotalBalance');
  if (!el || !STATE.wallet) return;
  var xlmTotal = STATE.wallet.xlmBalance || 0;
  var cfg = _getCountryConfig(STATE.user && STATE.user.country);
  if (XLM_RATE_CACHE.rate !== null && XLM_RATE_CACHE.cur === cfg.cur) {
    var decimals = (cfg.cur === 'jpy' || cfg.cur === 'krw' || cfg.cur === 'vnd' || cfg.cur === 'idr') ? 0 : 2;
    setSummaryBalance(el, '\u2248 ' + cfg.sym + (xlmTotal * XLM_RATE_CACHE.rate).toLocaleString('en', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }));
  } else {
    setSummaryBalance(el, xlmTotal.toLocaleString('en', { minimumFractionDigits: 4, maximumFractionDigits: 4 }) + ' XLM');
  }
}

function renderProfile() {
  normalizeTransactionState();
  syncSpendableBalance();
  var t = getTrustTier(STATE.trustScore);
  document.getElementById('profileTrustScore').textContent  = STATE.trustScore;
  document.getElementById('profileTrustFill').style.width   = STATE.trustScore+'%';
  document.getElementById('profileTrustFill').style.background = 'linear-gradient(90deg,'+t.color+',rgba(255,255,255,0.5))';
  document.getElementById('profileTrustTier').textContent   = t.icon+' '+t.tier;
  document.getElementById('profileTrustTier').style.background= t.bg;
  document.getElementById('profileTrustTier').style.color   = t.color;

  var beltMap  = { New:'New Member', Building:'Bronze Belt', Trusted:'Orange Belt', VIP:'Gold Belt' };
  var levelMap = { New:'Level 1', Building:'Level 2', Trusted:'Level 3', VIP:'Level 4' };
  var typeMap  = { personal:'Personal', merchant:'Merchant Partner', enterprise:'Enterprise' };
  document.getElementById('profileBelt').textContent  = beltMap[t.tier]  || 'Orange Belt';
  document.getElementById('profileLevel').textContent = levelMap[t.tier] || 'Level 3';
  document.getElementById('profileType').textContent  = typeMap[STATE.user.type] || STATE.user.type;

  document.getElementById('profileXLM').textContent       = STATE.wallet.xlmBalance.toLocaleString('en',{minimumFractionDigits:4})+' XLM';
  PROFILE_WALLET_KEY.full = false;
  renderProfileWalletKey();

  var activeLabel = document.getElementById('activeWalletLabel');
  if (activeLabel) {
    var wallets = STATE.wallets || [];
    var idx     = STATE.activeWalletIndex || 0;
    var wLabel  = (wallets[idx] && wallets[idx].label) ? wallets[idx].label : 'Primary Wallet';
    var wCount  = wallets.length;
    activeLabel.textContent = '💼 Active: ' + wLabel + (wCount > 1 ? ' (' + (idx + 1) + ' of ' + wCount + ')' : '');
  }

  fetchLiveXLMBalance();

  var recvKey = document.getElementById('receiveWalletKey');
  if (recvKey) recvKey.textContent = STATE.wallet.publicKey || '—';
  var recvTrust = document.getElementById('receiveTrustScore');
  if (recvTrust) recvTrust.textContent = STATE.trustScore+'/100';

  var totalTx = STATE.transactions.length;
  var synced  = STATE.transactions.filter(function(tx){ return tx.status==='synced'; }).length;
  var pending = STATE.transactions.filter(function(tx){ return tx.status==='pending'; }).length;
  document.getElementById('accountSummary').innerHTML =
    summaryMaskRow('Full Name','name','')+
    '<div class="info-row"><span class="info-label">Username</span><span class="info-val">@'+safeText(STATE.user.username||'—')+'</span></div>'+
    summaryMaskRow('Email','email','font-size:11.5px;')+
    summaryMaskRow('Phone','phone','')+
    '<div class="info-row"><span class="info-label">Total Transactions</span><span class="info-val">'+totalTx+'</span></div>'+
    '<div class="info-row"><span class="info-label">Synced</span><span class="info-val" style="color:var(--success);">'+synced+'</span></div>'+
    '<div class="info-row"><span class="info-label">Pending Sync</span><span class="info-val" style="color:var(--warning);">'+pending+'</span></div>'+
    summaryBalanceRow('Total Balance','summaryTotalBalance')+
    '<div class="info-row"><span class="info-label">Offline Vault</span><span class="info-val">'+fmtAmt(STATE.vaultLocked)+'</span></div>'+
    summaryBalanceRow('XLM Balance','summaryXlmBalance')+
    '<div class="info-row"><span class="info-label">Account Type</span><span class="info-val" style="text-transform:capitalize;">'+safeText(STATE.user.type||'personal')+'</span></div>'+
    '<div class="info-row"><span class="info-label">Member Since</span><span class="info-val">'+safeText(formatMemberSince())+'</span></div>';
  setSummaryBalance(document.getElementById('summaryXlmBalance'), STATE.wallet.xlmBalance.toLocaleString('en'));
  applySummaryMask();
  updateSummaryTotalBalance();
  if (navigator.onLine !== false && (XLM_RATE_CACHE.rate === null || Date.now() - XLM_RATE_CACHE.at > 60000)) {
    _updateXLMConversion(STATE.wallet.xlmBalance || 0);
  }
}

function simulateScan() {
  showAlert('success','📷 QR Scanned! Merchant: Aling Nena Store');
  setTimeout(function(){ showManualPayModal(); }, 800);
}

function showManualPayModal() {
  document.getElementById('manualCode').value   = 'OMNI-ALNG-NNA1';
  document.getElementById('manualAmount').value = '';
  showModal('manualPayModal');
}

function processManualPay() {
  var amt = parseFloat(document.getElementById('manualAmount').value);
  if (!isFinite(amt) || amt <= 0) { showAlert('red','⚠️ Enter a valid amount'); return; }
  closeModal('manualPayModal');
  document.getElementById('manualCode').value   = '';
  document.getElementById('manualAmount').value = '';
  doPaymentSuccess(amt, 'Aling Nena Store', STATE.isOnline ? 'online' : 'offline');
}

var _sendConfirmAction = null;

function askSendConfirm(amount, name, sub, action) {
  _sendConfirmAction = action;
  var amountEl = document.getElementById('sendConfirmAmount');
  var toEl = document.getElementById('sendConfirmTo');
  var subEl = document.getElementById('sendConfirmSub');
  if (amountEl) amountEl.textContent = String(parseFloat(Number(amount).toFixed(7))) + ' XLM';
  if (toEl) toEl.textContent = name || 'this recipient';
  if (subEl) subEl.textContent = sub || '';
  showModal('sendConfirmModal');
}

function confirmSendAction() {
  var action = _sendConfirmAction;
  _sendConfirmAction = null;
  closeModal('sendConfirmModal');
  if (action) action();
}

function cancelSendAction() {
  _sendConfirmAction = null;
  closeModal('sendConfirmModal');
}

async function doSendMoney() {
  syncSpendableBalance();
  var recipientEl = document.getElementById('sendRecipient');
  var recipient = normalizeStellarPublicKey(recipientEl ? recipientEl.value : '');
  var amt       = parseFloat(document.getElementById('sendAmount').value);
  var note      = (document.getElementById('sendNote') || {}).value || '';

  if (!recipient)                 { showAlert('red','⚠️ Search and select a recipient'); return; }
  if (!isFinite(amt) || amt <= 0) { showAlert('red','⚠️ Enter a valid amount'); return; }
  if (amt > STATE.balance)        { showAlert('red','❌ Insufficient balance'); return; }
  if (!isEffectivelyOnline())     { showAlert('orange','📴 No internet connection. Use SMS Pay to send without internet.'); return; }

  if (recipientEl) recipientEl.value = recipient;
  if (!isValidStellarPublicKey(recipient)) {
    if (recipientEl) recipientEl.classList.add('error');
    showAlert('red','❌ ' + stellarAddressError(recipient));
    return;
  }

  if (!STATE._sendConfirmed) {
    var chipName = document.getElementById('sendRecipientName');
    var chipSub = document.getElementById('sendRecipientSub');
    askSendConfirm(amt, chipName ? chipName.textContent : recipient, chipSub ? chipSub.textContent : '', function () {
      STATE._sendConfirmed = true;
      doSendMoney();
    });
    return;
  }
  STATE._sendConfirmed = false;

  var secretKey = STATE.wallet.secretKey;
  var primaryPublic = null;
  if (secretKey) {
    try { primaryPublic = StellarSdk.Keypair.fromSecret(secretKey).publicKey(); } catch (e) { primaryPublic = null; }
  }
  var viaFreighter = (
    typeof FREIGHTER !== 'undefined' &&
    FREIGHTER.isConnected &&
    FREIGHTER.publicKey &&
    FREIGHTER.publicKey === STATE.wallet.publicKey &&
    typeof getFreighterAPI === 'function' &&
    getFreighterAPI()
  );

  if (viaFreighter || !secretKey || !primaryPublic || primaryPublic !== STATE.wallet.publicKey) {
    return executeSendMoney(null);
  }

  var toEl   = document.getElementById('signToAddr');
  var amtEl  = document.getElementById('signAmt');
  var noteEl = document.getElementById('signNote');
  var pinEl  = document.getElementById('signPin');
  var errEl  = document.getElementById('signPinError');
  if (toEl)   toEl.textContent   = recipient.substring(0, 8) + '…' + recipient.slice(-8);
  if (amtEl)  amtEl.textContent  = amt.toFixed(7) + ' XLM';
  if (noteEl) noteEl.textContent = note || '—';
  if (pinEl)  { pinEl.value = ''; pinEl.classList.remove('error'); }
  if (errEl)  errEl.style.display = 'none';
  showModal('signPaymentModal');
  setTimeout(function(){ if (pinEl) pinEl.focus(); }, 150);
}

async function confirmSignPayment() {
  var pinEl = document.getElementById('signPin');
  var errEl = document.getElementById('signPinError');
  var btn   = document.getElementById('signPayBtn');
  var pin   = ((pinEl && pinEl.value) || '').trim();

  function fail(message) {
    if (errEl) { errEl.textContent = message; errEl.style.display = 'block'; }
    if (pinEl) pinEl.classList.add('error');
  }
  if (errEl) errEl.style.display = 'none';
  if (pinEl) pinEl.classList.remove('error');

  if (!/^\d{4,6}$/.test(pin)) { fail('PIN must be 4–6 digits'); return; }
  if (!STATE.uid || !db)      { fail('You must be logged in to sign a payment.'); return; }

  var secretKey = STATE.wallet && STATE.wallet.secretKey;
  if (!secretKey) {
    if (pinEl) pinEl.value = '';
    closeModal('signPaymentModal');
    showWalletRecoveryModal(function () { STATE._sendConfirmed = true; doSendMoney(); });
    return;
  }

  var recipient = normalizeStellarPublicKey((document.getElementById('sendRecipient') || {}).value || '');
  var amt       = parseFloat((document.getElementById('sendAmount') || {}).value);
  if (!recipient || !isFinite(amt) || amt <= 0) { fail('Payment details are incomplete.'); return; }

  if (btn) { btn.disabled = true; btn.textContent = '⏳ Signing…'; }

  var auth = null;
  try {
    var snap = await db.collection(USERS_COLLECTION).doc(STATE.uid).get();
    var profile = snap.exists ? snap.data() : null;
    if (!profile || !profile.smsPinHash || !profile.smsPinSalt) {
      fail('No PIN is set for this account.');
      return;
    }
    var pinOk = await verifySecret(pin, profile.smsPinHash, profile.smsPinSalt);
    if (!pinOk) { fail('Incorrect PIN. Try again.'); return; }

    var amtStr    = amt.toFixed(7);
    await syncNetworkClock();
    var timestamp = networkNowMs();
    var nonce     = bytesToHex(randomBytes(16));
    var requestId = bytesToHex(randomBytes(16));
    var payload   = buildSignedPayloadString(STATE.uid, recipient, amtStr, timestamp, nonce, requestId);
    var keypair   = StellarSdk.Keypair.fromSecret(secretKey);
    auth = {
      timestamp: timestamp,
      nonce:     nonce,
      requestId: requestId,
      signature: bytesToBase64(keypair.sign(new TextEncoder().encode(payload))),
      pin:       pin
    };
  } catch (err) {
    fail('Could not sign payment: ' + (err && err.message ? err.message : 'unknown error'));
    return;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '🔏 Sign & Send'; }
  }

  if (pinEl) pinEl.value = '';
  closeModal('signPaymentModal');
  showAlert('success','🔏 Payment digitally signed');
  await executeSendMoney(auth);
}

var RELAY_ERROR_MESSAGES = {
  'invalid signature':        'Signature check failed. Payment was not sent.',
  'unauthorized sender':      'Your account is not authorized to sign payments. Log in again.',
  'duplicate-request':        'Duplicate request ignored. No additional payment was made.',
  'nonce-reused':             'This request was already used. No additional payment was made.',
  'invalid-requestid':        'Invalid request ID.',
  'invalid-nonce':            'Invalid nonce.',
  'incorrect pin':            'Incorrect PIN. Payment was not sent.',
  'recipient not found':      'Recipient is not registered on OmniPay.',
  'insufficient-balance':     'Insufficient balance.',
  'queued':                   'The network is busy. Your payment is queued and will be retried automatically. Check your activity for the result.',
  'self-send':                'You cannot send money to yourself.',
  'signer-not-enabled':       'Settlement is not enabled on your wallet yet. Try again.',
  'settlement-not-configured':'Settlement is unavailable right now.',
  'too many wrong PIN attempts, try again later': 'Too many wrong PIN attempts. Try again later.'
};

function relayErrorMessage(status, data) {
  data = data || {};
  var key = data.error || '';
  var msg = RELAY_ERROR_MESSAGES[key]
    || (data.reason && (MONITOR_REASONS[data.reason] || data.reason))
    || key
    || ('Relay error (HTTP ' + status + ')');
  if (key === 'invalid signature' && data.reason) msg = 'Signature check failed (' + (MONITOR_REASONS[data.reason] || data.reason) + '). Payment was not sent.';
  if (data.detail && typeof data.detail === 'string' && !RELAY_ERROR_MESSAGES[key]) msg += ' (' + data.detail + ')';
  if (data.relayId) msg += ' [ref ' + String(data.relayId).slice(0, 8) + ']';
  return msg;
}

function walletSessionExpiry(token) {
  try {
    var body = String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    var claims = JSON.parse(atob(body));
    return Number(claims.exp) * 1000;
  } catch (e) {
    return 0;
  }
}

function unwrapFreighterSigned(signResult) {
  if (typeof signResult === 'string') return signResult;
  if (signResult && signResult.signedTxXdr) return signResult.signedTxXdr;
  if (signResult && signResult.xdr) return signResult.xdr;
  throw new Error('Freighter returned an unexpected signing result');
}

async function getWalletSession(publicKey, signChallenge) {
  var cached = STATE._walletSession;
  if (cached && cached.sub === publicKey && cached.exp - Date.now() > 60000) return cached.token;

  var challengeResp = await fetch(API_BASE + '/auth?account=' + encodeURIComponent(publicKey));
  if (challengeResp.status === 503) return null;
  var challenge = await challengeResp.json().catch(function(){ return {}; });
  if (!challengeResp.ok || !challenge.transaction) {
    throw new Error('Could not start wallet verification (' + (challenge.error || challengeResp.status) + ')');
  }

  var signedChallenge = await signChallenge(challenge.transaction);

  var tokenResp = await fetch(API_BASE + '/auth', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ transaction: signedChallenge })
  });
  var session = await tokenResp.json().catch(function(){ return {}; });
  if (!tokenResp.ok || !session.token) {
    throw new Error('Wallet verification failed (' + (session.error || tokenResp.status) + ')');
  }

  STATE._walletSession = { sub: publicKey, token: session.token, exp: walletSessionExpiry(session.token) };
  return session.token;
}

async function postSignedSend(signedAuth, recipient, amtStr) {
  var resp = await fetch(API_BASE + '/api/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      senderId:    STATE.uid,
      recipientId: recipient,
      amount:      amtStr,
      timestamp:   signedAuth.timestamp,
      nonce:       signedAuth.nonce,
      requestId:   signedAuth.requestId,
      signature:   signedAuth.signature,
      pin:         signedAuth.pin
    })
  });
  var data = await resp.json().catch(function(){ return {}; });
  if (!resp.ok || !data.ok) throw new Error(relayErrorMessage(resp.status, data));
  return data;
}

async function executeSendMoney(signedAuth) {
  syncSpendableBalance();
  var recipientEl = document.getElementById('sendRecipient');
  var recipient = normalizeStellarPublicKey(recipientEl ? recipientEl.value : '');
  var amt       = parseFloat(document.getElementById('sendAmount').value);
  var note      = (document.getElementById('sendNote') || {}).value || 'Online payment';

  if (!recipient)          { showAlert('red','⚠️ Search and select a recipient'); return; }
  if (!isFinite(amt) || amt <= 0)    { showAlert('red','⚠️ Enter a valid amount'); return; }
  if (amt > STATE.balance) { showAlert('red','❌ Insufficient balance'); return; }

  if (recipientEl) recipientEl.value = recipient;
  if (!isValidStellarPublicKey(recipient)) {
    if (recipientEl) recipientEl.classList.add('error');
    showAlert('red','❌ ' + stellarAddressError(recipient));
    return;
  }

  var secretKey    = STATE.wallet.secretKey;   // always Primary's key
  var primaryPublic = secretKey
    ? (function(){ try { return StellarSdk.Keypair.fromSecret(secretKey).publicKey(); } catch(e){ return null; } })()
    : null;
  var activePublic = STATE.wallet.publicKey;   // may be a watch-only wallet

  var isWatchOnly = activePublic && primaryPublic && (activePublic !== primaryPublic);

  var freighterForActive = (
    typeof FREIGHTER !== 'undefined' &&
    FREIGHTER.isConnected &&
    FREIGHTER.publicKey &&
    FREIGHTER.publicKey === activePublic &&
    typeof getFreighterAPI === 'function' &&
    getFreighterAPI()
  );

  var useFreighter = freighterForActive;

  if (isWatchOnly && !useFreighter) {
    var activeLabel = (STATE.wallets && STATE.wallets[STATE.activeWalletIndex] && STATE.wallets[STATE.activeWalletIndex].label) || 'this wallet';
    var shortAddr   = activePublic.substring(0,6) + '…' + activePublic.slice(-4);
    showAlert('red',
      '❌ "' + activeLabel + '" (' + shortAddr + ') is a watch-only wallet. ' +
      'Open Freighter, switch to that address, then try again.'
    );
    return;
  }

  if (!useFreighter && !secretKey) {
    showWalletRecoveryModal(doSendMoney);
    return;
  }

  var sourcePublic = useFreighter ? FREIGHTER.publicKey : primaryPublic;
  if (!sourcePublic || !isValidStellarPublicKey(sourcePublic)) {
    showAlert('red', '❌ This account has an invalid Stellar signing key. Create a new Testnet wallet and try again.');
    return;
  }

  var btn = document.querySelector('[onclick="doSendMoney()"]');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Sending…'; }
  showLoading(true, useFreighter ? 'Waiting for Freighter approval…' : 'Submitting to Stellar testnet…');

  try {
    var amtStr = amt.toFixed(7);

    var destinationExists = await stellarAccountExists(recipient);
    if (!destinationExists) {
      throw new Error('Recipient wallet is not activated on Stellar Testnet. Ask the recipient to fund or activate the account first.');
    }

    var txHash;
    var sentViaSend = false;
    if (signedAuth && !useFreighter) {
      showLoading(true, 'Sending through OmniPay Relay…');
      await prepareSettlementSigner(secretKey);
      var sendData = await postSignedSend(signedAuth, recipient, amtStr);
      txHash = sendData.txHash;
      sentViaSend = true;
    } else {
      showLoading(true, useFreighter ? 'Verifying your wallet in Freighter…' : 'Verifying your wallet…');
      var walletSession = await getWalletSession(sourcePublic, async function(challengeXdr) {
        if (useFreighter) {
          var challengeResult = await getFreighterAPI().signTransaction(challengeXdr, {
            networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
            network: 'TESTNET',
            address: sourcePublic
          });
          return unwrapFreighterSigned(challengeResult);
        }
        var challengeTx = StellarSdk.TransactionBuilder.fromXDR(challengeXdr, STELLAR_TESTNET_PASSPHRASE);
        challengeTx.sign(StellarSdk.Keypair.fromSecret(secretKey));
        return challengeTx.toXDR();
      });
      showLoading(true, useFreighter ? 'Waiting for Freighter approval…' : 'Submitting to Stellar testnet…');

      var accountResp = await fetch(STELLAR_HORIZON_TESTNET + '/accounts/' + encodeURIComponent(sourcePublic));
      if (accountResp.status === 404 && !useFreighter) {
        showLoading(true, 'Funding your Testnet wallet…');
        await fundTestnetAccount(sourcePublic);
        accountResp = await fetch(STELLAR_HORIZON_TESTNET + '/accounts/' + encodeURIComponent(sourcePublic));
      }
      if (!accountResp.ok) {
        var errBody = await accountResp.json().catch(function(){ return {}; });
        throw new Error('Sender account is not active on Stellar Testnet. Fund it via Friendbot first. (' + (errBody.detail || accountResp.status) + ')');
      }
      var accountData = await accountResp.json();

      var account = new StellarSdk.Account(sourcePublic, accountData.sequence);

      await syncNetworkClock();
      var txBuilder = new StellarSdk.TransactionBuilder(account, {
        fee: StellarSdk.BASE_FEE,
        networkPassphrase: StellarSdk.Networks.TESTNET
      })
        .addOperation(StellarSdk.Operation.payment({
          destination: recipient,
          asset:       StellarSdk.Asset.native(),
          amount:      amtStr
        }))
        .addMemo(StellarSdk.Memo.text(note.substring(0, 28)))
        .setTimebounds(0, Math.floor(networkNowMs() / 1000) + 180);

      var tx = txBuilder.build();
      var txXdr;

      if (useFreighter) {
        var xdrUnsigned = tx.toXDR();
        var api = getFreighterAPI();
        var signResult = await api.signTransaction(xdrUnsigned, {
          networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
          network: 'TESTNET'
        });
        if (typeof signResult === 'string') {
          txXdr = signResult;
        } else if (signResult && signResult.signedTxXdr) {
          txXdr = signResult.signedTxXdr;
        } else if (signResult && signResult.xdr) {
          txXdr = signResult.xdr;
        } else {
          throw new Error('Freighter returned an unexpected signing result');
        }
      } else {
        tx.sign(StellarSdk.Keypair.fromSecret(secretKey));
        txXdr = tx.toEnvelope().toXDR('base64');
      }

      var submitHeaders = { 'Content-Type': 'application/json' };
      if (walletSession) submitHeaders['x-wallet-session'] = walletSession;
      var submitResp = await fetch(API_BASE + '/api/submit-payment', {
        method: 'POST',
        headers: submitHeaders,
        body: JSON.stringify({
          senderId:    STATE.uid,
          recipientId: recipient,
          amount:      amtStr,
          signedXdr:   txXdr,
          timestamp:   signedAuth ? signedAuth.timestamp : undefined,
          nonce:       signedAuth ? signedAuth.nonce : undefined,
          requestId:   signedAuth ? signedAuth.requestId : undefined,
          signature:   signedAuth ? signedAuth.signature : undefined
        })
      });
      var submitData = await submitResp.json();
      if (submitResp.status === 401) STATE._walletSession = null;

      if (!submitResp.ok || !submitData.ok) {
        throw new Error('Transaction failed: ' + (submitData.detail || submitData.error || 'Unknown relay error'));
      }

      txHash = submitData.txHash;
    }
    STATE._balanceGraceUntil = Date.now() + 20000;

    var signingWalletIdx = -1;
    if (STATE.wallets) {
      for (var _wi = 0; _wi < STATE.wallets.length; _wi++) {
        if (STATE.wallets[_wi].publicKey === sourcePublic) { signingWalletIdx = _wi; break; }
      }
    }
    if (signingWalletIdx !== -1) {
      STATE.wallets[signingWalletIdx].xlmBalance = Math.max(0, (STATE.wallets[signingWalletIdx].xlmBalance || 0) - amt);
    }

    var newXLMBalance;
    if (sourcePublic === activePublic) {
      newXLMBalance = Math.max(0, (STATE.wallet.xlmBalance || 0) - amt);
      STATE.wallet.xlmBalance = newXLMBalance;
    } else {
      newXLMBalance = STATE.wallet.xlmBalance;
    }

    if (useFreighter && typeof FREIGHTER !== 'undefined' && FREIGHTER.xlmBalance !== null) {
      FREIGHTER.xlmBalance = Math.max(0, (FREIGHTER.xlmBalance || 0) - amt);
    }

    syncSpendableBalance();
    var _heroEl = document.getElementById('heroBalance');
    if (_heroEl) _heroEl.textContent = newXLMBalance.toLocaleString('en',{minimumFractionDigits:4,maximumFractionDigits:4});
    var _profEl = document.getElementById('profileXLM');
    if (_profEl) _profEl.textContent = newXLMBalance.toLocaleString('en',{minimumFractionDigits:4}) + ' XLM';
    var _stelBal = document.getElementById('stellarXLMBal');
    if (_stelBal) _stelBal.textContent = newXLMBalance.toLocaleString('en',{minimumFractionDigits:4}) + ' XLM';
    if (useFreighter) updateFreighterUI();

    STATE.transactions.unshift({
      id:     'tx-' + txHash.substring(0, 8),
      type:   'send',
      name:   recipient.substring(0, 4) + '…' + recipient.slice(-4),
      amount: amt,
      status: 'synced',
      mode:   'online',
      note:   note,
      txHash: txHash,
      ts:     Date.now(),
      icon:   '💸'
    });

    if (!sentViaSend) syncSenderTxsToFirestore();

    var sendBal = document.getElementById('sendBal');
    if (sendBal) sendBal.textContent = (STATE.balance || 0).toFixed(6) + ' XLM';
    clearSendForm();

    saveSession();
    renderHistory(); // refresh history tab immediately so the log appears

    document.getElementById('successAmt').textContent      = amt.toLocaleString('en',{minimumFractionDigits:2,maximumFractionDigits:7}) + ' XLM';
    document.getElementById('successMerchant').textContent = 'Sent to ' + recipient.substring(0,4) + '…' + recipient.slice(-4);
    document.getElementById('successMode').textContent     = '✅ Settled on Stellar Testnet';
    document.getElementById('successMode').className       = 'badge mt-12 badge-green';
    document.getElementById('proofCode').textContent       = 'TX: ' + txHash;

    var proofEl = document.getElementById('proofCode');
    if (proofEl) {
      proofEl.dataset.txhash = txHash;
      proofEl.innerHTML = 'TX: <a href="https://stellar.expert/explorer/testnet/tx/' + encodeURIComponent(String(txHash))
        + '" target="_blank" rel="noopener noreferrer" style="color:var(--primary);word-break:break-all;font-size:10px;">'
        + safeText(txHash) + '</a>';
    }

    var mScore = Math.floor(Math.random() * 40) + 50;
    document.getElementById('mTrustScore').textContent = mScore;

    showLoading(false);
    if (btn) { btn.disabled = false; btn.textContent = '⭐ Send XLM →'; }
    showModal('successModal');

    var shortAddr = recipient.substring(0,4) + '…' + recipient.slice(-4);
    showAlert('success', '💸 Sent ' + amt.toFixed(4) + ' XLM → ' + shortAddr + ' · Settled on Stellar');

  } catch (err) {
    showLoading(false);
    if (btn) { btn.disabled = false; btn.textContent = '⭐ Send XLM →'; }
    showAlert('red', '❌ ' + (err.message || 'Stellar transaction failed'));
  }
}

async function ensureSettlementSigner(secretKey) {
  if (STATE._settlementSignerReady) return;
  var cfgResp = await fetch(API_BASE + '/api/settlement-signer');
  if (!cfgResp.ok) throw new Error('SMS settlement is not available right now.');
  var cfg = await cfgResp.json();
  var keypair = StellarSdk.Keypair.fromSecret(secretKey);
  var accountResp = await fetch(STELLAR_HORIZON_TESTNET + '/accounts/' + encodeURIComponent(keypair.publicKey()));
  if (!accountResp.ok) throw new Error('Your wallet is not active on Stellar Testnet yet.');
  var accountJson = await accountResp.json();
  var enabled = (accountJson.signers || []).some(function(s){ return s.key === cfg.publicKey && Number(s.weight) > 0; });
  if (!enabled) {
    await syncNetworkClock();
    var account = new StellarSdk.Account(keypair.publicKey(), accountJson.sequence);
    var tx = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: cfg.networkPassphrase || StellarSdk.Networks.TESTNET
    })
      .addOperation(StellarSdk.Operation.setOptions({ signer: { ed25519PublicKey: cfg.publicKey, weight: 1 } }))
      .setTimebounds(0, Math.floor(networkNowMs() / 1000) + 120)
      .build();
    tx.sign(keypair);
    var submitResp = await fetch(STELLAR_HORIZON_TESTNET + '/transactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'tx=' + encodeURIComponent(tx.toXDR())
    });
    if (!submitResp.ok) {
      var failBody = await submitResp.json().catch(function(){ return {}; });
      var codes = failBody && failBody.extras && failBody.extras.result_codes;
      var codeText = codes ? [codes.transaction].concat(codes.operations || []).filter(Boolean).join(', ') : ('HTTP ' + submitResp.status);
      throw new Error('Could not enable SMS settlement on your wallet (' + codeText + ').');
    }
  }
  STATE._settlementSignerReady = true;
}

async function doSignAndPrepareSms() {
  var relayNumber = SMS_RELAY_NUMBER;
  var recipient   = (document.getElementById('smsRecipient').value || '').trim();
  var amt         = parseFloat(document.getElementById('smsAmount').value);
  var pin         = (document.getElementById('smsPin').value || '').trim();

  if (!recipient)                   { showAlert('red','⚠️ Enter a recipient username or phone number'); return; }
  if (!isFinite(amt) || amt <= 0)    { showAlert('red','⚠️ Enter a valid amount'); return; }
  if (!/^\d{4,6}$/.test(pin))        { showAlert('red','🔢 PIN must be 4–6 digits'); return; }

  var secretKey = STATE.wallet && STATE.wallet.secretKey;
  if (!secretKey) { showWalletRecoveryModal(doSignAndPrepareSms); return; }

  var senderId = STATE.uid;
  if (!senderId) { showAlert('red','❌ You must be logged in to sign a payment.'); return; }

  if (!STATE._smsConfirmed) {
    var picked = STATE._smsPicked && STATE._smsPicked.username === recipient ? STATE._smsPicked : null;
    askSendConfirm(amt, picked ? (picked.name || picked.username) : recipient, picked ? '@' + picked.username : '', function () {
      STATE._smsConfirmed = true;
      doSignAndPrepareSms();
    });
    return;
  }
  STATE._smsConfirmed = false;

  var smsDraft = {
    recipient: document.getElementById('smsRecipient').value,
    amount:    document.getElementById('smsAmount').value,
    pin:       document.getElementById('smsPin').value,
    picked:    STATE._smsPicked
  };
  clearSmsForm();

  var btn = document.querySelector('[onclick="doSignAndPrepareSms()"]');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Signing…'; }

  try {
    await prepareSettlementSigner(secretKey);

    var amtStr      = amt.toFixed(7);
    await syncNetworkClock();
    var timestamp   = networkNowMs();
    var nonce       = bytesToHex(randomBytes(16));
    var requestId   = bytesToHex(randomBytes(16));

    var payload       = buildSignedPayloadString(senderId, recipient, amtStr, timestamp, nonce, requestId);
    var payloadBytes  = new TextEncoder().encode(payload);
    var keypair       = StellarSdk.Keypair.fromSecret(secretKey);
    var signatureB64  = bytesToBase64(keypair.sign(payloadBytes));

    var message = 'SEND ' + amtStr + ' ' + recipient + ' ' + pin +
      ' SIG ' + timestamp + ' ' + nonce + ' ' + requestId + ' ' + signatureB64;

    STATE._pendingSmsMessage    = message;
    STATE._pendingSmsRelayNumber = relayNumber;

    var box     = document.getElementById('smsResultBox');
    var display = document.getElementById('smsComposedMessage');
    if (display) display.textContent = amtStr + ' XLM to ' + recipient + ' · signed and ready to send';
    if (box) box.style.display = 'block';
    scrollToSmsResult();

    showAlert('green','✅ Payment signed. Tap Open Messages App to send.');
  } catch (err) {
    restoreSmsForm(smsDraft);
    showAlert('red','❌ Could not sign payment: ' + (err && err.message ? err.message : 'unknown error'));
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '🔏 Sign & Prepare SMS'; }
  }
}

function clearSmsForm() {
  var recipient = document.getElementById('smsRecipient');
  var amount    = document.getElementById('smsAmount');
  var pin       = document.getElementById('smsPin');
  if (recipient) { recipient.value = ''; recipient.classList.remove('error'); }
  if (amount)    { amount.value = ''; amount.style.borderColor = ''; }
  if (pin)       { pin.value = ''; pin.classList.remove('error'); }
  RECIPIENT_SEARCH.seq.sms = (RECIPIENT_SEARCH.seq.sms || 0) + 1;
  hideRecipientResults('smsRecipientResults');
  STATE._smsPicked = null;
  refreshSaveButtons();
}

function scrollToSmsResult() {
  var box = document.getElementById('smsResultBox');
  if (!box) return;
  var smooth = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var behavior = smooth ? 'smooth' : 'auto';
  setTimeout(function() {
    var screen = box.closest('.screen');
    if (screen && screen.scrollHeight > screen.clientHeight + 4) {
      screen.scrollTo({ top: screen.scrollHeight, behavior: behavior });
    } else {
      box.scrollIntoView({ behavior: behavior, block: 'end' });
    }
  }, 150);
}

function restoreSmsForm(draft) {
  if (!draft) return;
  var recipient = document.getElementById('smsRecipient');
  var amount    = document.getElementById('smsAmount');
  var pin       = document.getElementById('smsPin');
  if (recipient) recipient.value = draft.recipient || '';
  if (amount)    amount.value    = draft.amount || '';
  if (pin)       pin.value       = draft.pin || '';
  STATE._smsPicked = draft.picked || null;
  refreshSaveButtons();
}

function clearSendForm() {
  resetSendRecipient();
  var amount = document.getElementById('sendAmount');
  var note   = document.getElementById('sendNote');
  var pin    = document.getElementById('signPin');
  if (amount) { amount.value = ''; amount.style.borderColor = ''; }
  if (note)   note.value = '';
  if (pin)    { pin.value = ''; pin.classList.remove('error'); }
  updateXlmConversion();
}

function openSmsApp() {
  var message     = STATE._pendingSmsMessage;
  var relayNumber = STATE._pendingSmsRelayNumber;
  if (!message || !relayNumber) { showAlert('red','⚠️ Sign a payment first'); return; }
  var isIOS     = /iP(hone|od|ad)/.test(navigator.userAgent || '');
  var separator = isIOS ? '&' : '?';
  var url = 'sms:' + encodeURIComponent(relayNumber) + separator + 'body=' + encodeURIComponent(message);
  window.location.href = url;
}

function copySmsMessage() {
  var message = STATE._pendingSmsMessage;
  if (!message) { showAlert('red','⚠️ Sign a payment first'); return; }
  navigator.clipboard.writeText(message)
    .then(function(){ showAlert('green','📋 Message copied'); })
    .catch(function(){ showAlert('yellow','Use long-press to copy the message manually'); });
}

function setTransfer(method) {
  STATE.transferMethod = method;
  ['QR','BT','NFC','SMS'].forEach(function(m){
    var el = document.getElementById('tr'+m);
    if (!el) return;
    el.style.background  = m === method ? 'var(--primary-light)' : '';
    el.style.borderColor = m === method ? 'var(--primary)' : '';
    el.style.color       = m === method ? 'var(--primary)' : '';
  });
}

function doOfflinePay() {
  var amtInput      = document.getElementById('offlineAmount');
  var merchantInput = document.getElementById('offlineMerchant');
  var amt      = parseFloat(amtInput.value);
  var merchant = merchantInput.value.trim() || 'Unknown Merchant';
  if (!isFinite(amt) || amt <= 0)            { showAlert('red','⚠️ Enter payment amount'); return; }
  if (amt > STATE.vaultLocked)     { showAlert('red','❌ Exceeds offline vault balance'); return; }
  if (STATE.vaultUsesRemaining <= 0){ showAlert('red','🔄 Max uses reached! Sync first.'); return; }

  var availNonce = null;
  for (var i = 0; i < STATE.noncePool.length; i++) {
    if (STATE.usedNonces.indexOf(STATE.noncePool[i]) === -1) { availNonce = STATE.noncePool[i]; break; }
  }
  if (!availNonce) { showAlert('orange','⚠️ Nonce pool exhausted. Sync required.'); return; }

  STATE.usedNonces.push(availNonce);
  STATE.monoCounter++;
  STATE.vaultLocked -= amt;
  STATE.vaultUsesRemaining = Math.max(0, STATE.vaultUsesRemaining - 1);

  var newTx = {
    id: 'tx'+Date.now(), type:'send', name: merchant, amount: amt,
    status: 'pending', mode: 'offline', note: 'Offline via '+STATE.transferMethod,
    ts: Date.now(), icon: '📴', nonce: availNonce
  };
  STATE.transactions.unshift(newTx);
  STATE.pendingTxCount++;

  renderNonces();
  updateOfflinePayUI();
  amtInput.value = ''; merchantInput.value = '';
  doPaymentSuccess(amt, merchant, 'offline', availNonce);
}

function doPaymentSuccess(amt, merchant, mode, nonce) {
  var n = nonce || Math.floor(Math.random()*900)+100;
  var txHash = btoa(merchant+amt+Date.now()).substring(0,12);
  document.getElementById('successAmt').textContent      = fmtAmt(amt);
  document.getElementById('successMerchant').textContent = 'Sent to '+merchant;
  document.getElementById('successMode').textContent     = mode==='offline'?'📴 Offline Payment · Pending Sync':'✅ Online · Settled on Stellar';
  document.getElementById('successMode').className       = 'badge mt-12 '+(mode==='offline'?'badge-purple':'badge-green');
  document.getElementById('proofCode').textContent       = 'OmniPay:nonce='+String(n).padStart(3,'0')+':amt='+amt+':vault=0xA4B2:counter='+STATE.monoCounter+':sig=3045022100'+txHash.toUpperCase()+'...';
  var mScore = Math.floor(Math.random()*40)+50;
  document.getElementById('mTrustScore').textContent = mScore;

  if (mode === 'online' && amt <= STATE.balance) {
    if (STATE.wallet) {
      STATE.wallet.xlmBalance = Math.max(0, (STATE.wallet.xlmBalance || 0) - amt);
      if (STATE.wallets && typeof STATE.activeWalletIndex === 'number' && STATE.wallets[STATE.activeWalletIndex]) {
        STATE.wallets[STATE.activeWalletIndex].xlmBalance = STATE.wallet.xlmBalance;
      }
    }
    STATE._balanceGraceUntil = Date.now() + 20000;
    syncSpendableBalance();
    var _heroEl2 = document.getElementById('heroBalance');
    if (_heroEl2) _heroEl2.textContent = STATE.wallet.xlmBalance.toLocaleString('en',{minimumFractionDigits:4,maximumFractionDigits:4});
    var _profEl2 = document.getElementById('profileXLM');
    if (_profEl2) _profEl2.textContent = STATE.wallet.xlmBalance.toLocaleString('en',{minimumFractionDigits:4}) + ' XLM';
    var _stelBal2 = document.getElementById('stellarXLMBal');
    if (_stelBal2) _stelBal2.textContent = STATE.wallet.xlmBalance.toLocaleString('en',{minimumFractionDigits:4}) + ' XLM';
    STATE.transactions.unshift({
      id: 'tx'+Date.now(), type:'send', name: merchant, amount: amt,
      status: 'synced', mode: 'online',
      note: document.getElementById('sendNote') ? (document.getElementById('sendNote').value||'Online payment') : 'Online payment',
      ts: Date.now(), icon: '💸'
    });
    var sendR = document.getElementById('sendRecipient');
    var sendN = document.getElementById('sendNote');
    if (sendR) resetSendRecipient();
    if (sendN) sendN.value = '';
  }
  saveSession();
  showModal('successModal');
}

function showLockModal() {
  var t   = getTrustTier(STATE.trustScore);
  var max = Math.floor(STATE.balance * t.pct / 100);
  document.getElementById('lockTrustScore').textContent = STATE.trustScore;
  document.getElementById('lockAllowedPct').textContent = t.pct+'%';
  document.getElementById('lockMaxAmt').textContent     = fmtAmt(max);
  var lockAmtEl = document.getElementById('lockAmount');
  if (lockAmtEl) lockAmtEl.value = '';
  showModal('lockModal');
}

function showUnlockModal() {
  var amt = prompt('Enter amount to unlock (max '+fmtAmt(STATE.vaultLocked)+'):');
  var n = parseFloat(amt);
  if (!n || n <= 0) return;
  if (n > STATE.vaultLocked) { showAlert('red','❌ Exceeds locked amount'); return; }
  STATE.vaultLocked -= n;
  renderVault();
  showAlert('success','🔓 '+fmtAmt(n)+' unlocked from vault');
}

function doLockFunds() {
  var amt = parseFloat(document.getElementById('lockAmount').value);
  var t   = getTrustTier(STATE.trustScore);
  var max = Math.floor(STATE.balance * t.pct / 100);
  if (!isFinite(amt) || amt <= 0)                          { showAlert('red','⚠️ Enter amount to lock'); return; }
  if (amt > STATE.balance - STATE.vaultLocked)   { showAlert('red','❌ Insufficient free balance'); return; }
  if (amt + STATE.vaultLocked > max)             { showAlert('red','❌ Exceeds trust-based limit of '+fmtAmt(max)); return; }
  STATE.vaultLocked += amt;
  var usesT = t.uses === 99 ? 99 : t.uses;
  STATE.vaultUsesTotal     = usesT;
  STATE.vaultUsesRemaining = usesT;
  closeModal('lockModal');
  renderVault();
  showAlert('success','🔒 '+fmtAmt(amt)+' locked to Stellar vault!');
}

function doSync() {
  var pending = STATE.transactions.filter(function(tx){ return tx.status === 'pending'; });
  if (pending.length === 0) { showAlert('yellow','✅ Nothing to sync — all transactions settled!'); return; }

  var results = [];
  pending.forEach(function(tx){
    var nonceLabel = tx.nonce != null ? '#' + String(tx.nonce).padStart(3,'0') : 'n/a';
    var isReplay = tx.nonce != null && STATE.syncedNonces.indexOf(tx.nonce) !== -1;
    var logEntry = { ts: Date.now(), nonce: nonceLabel, name: tx.name, ok: !isReplay };
    if (isReplay) {
      tx.status = 'failed';
      results.push({ tx: tx, result: 'FRAUD', reason: 'Duplicate nonce detected' });
      STATE.trustScore = Math.max(0, STATE.trustScore - 10);
      logEntry.msg = 'REPLAY REJECTED';
      console.warn('[nonce] REPLAY REJECTED | nonce=' + nonceLabel + ' | ' + tx.name);
    } else {
      if (tx.nonce != null) STATE.syncedNonces.push(tx.nonce);
      tx.status = 'synced';
      results.push({ tx: tx, result: 'OK' });
      STATE.goodTxCount++;
      STATE.trustScore = Math.min(100, STATE.trustScore + 2);
      logEntry.msg = 'ACCEPTED';
      console.log('[nonce] ACCEPTED | nonce=' + nonceLabel + ' | ' + tx.name);
    }
    STATE.nonceLog.push(logEntry);
  });
  if (STATE.nonceLog.length > 50) STATE.nonceLog = STATE.nonceLog.slice(-50);
  saveSession();

  STATE.pendingTxCount = 0;
  var t = getTrustTier(STATE.trustScore);
  STATE.vaultUsesTotal     = t.uses === 99 ? 99 : t.uses;
  STATE.vaultUsesRemaining = t.uses === 99 ? 99 : t.uses;

  var syncResultsEl = document.getElementById('syncResults');
  syncResultsEl.innerHTML = results.map(function(r){
    return '<div class="card" style="padding:14px 16px; margin-bottom:8px; background:'+(r.result==='OK'?'#D4F7EC':'#FFE0E3')+'"><div style="font-size:13px; font-weight:700; color:var(--text);">'+safeText(r.tx.name)+'</div><div style="font-size:12px; color:'+(r.result==='OK'?'var(--success)':'var(--danger)')+'; margin-top:4px; font-weight:600;">'+(r.result==='OK'?'✅ Settled on Stellar':'❌ Rejected — '+safeText(r.reason))+'</div><div style="font-size:12px; color:var(--text-muted); margin-top:2px; font-weight:500;">'+fmtAmt(r.tx.amount)+'</div></div>';
  }).join('') + '<div style="margin-top:12px; padding:14px; background:var(--primary-light); border-radius:14px; text-align:center;"><div style="font-size:13px; font-weight:700; color:var(--primary);">New Trust Score: '+STATE.trustScore+'/100</div><div style="font-size:12px; color:var(--primary); opacity:0.75; margin-top:2px; font-weight:600;">'+t.icon+' '+t.tier+' tier</div></div>'
    + '<div style="margin-top:12px; padding:12px 14px; border:1px solid var(--border); border-radius:14px; text-align:left;"><div style="font-size:12px; font-weight:700; color:var(--text); margin-bottom:6px;">Nonce Log</div>'
    + STATE.nonceLog.slice(-results.length).map(function(e){
        return '<div style="display:flex; flex-wrap:wrap; gap:6px 10px; font-size:12px; font-weight:600; padding:3px 0; color:'+(e.ok?'var(--success)':'var(--danger)')+';"><span style="color:var(--text-muted);">'+new Date(e.ts).toLocaleTimeString('en-GB',{hour12:false})+'</span><span>'+(e.ok?'✅':'❌')+' '+safeText(e.msg)+'</span><span style="color:var(--text-muted);">nonce '+safeText(e.nonce)+'</span></div>';
      }).join('')
    + '</div>';

  showModal('syncModal');
}

function toggleOfflineMode() {
  var toggle = document.getElementById('offlineToggle');
  toggle.classList.toggle('on');
  NET.forceOffline = !toggle.classList.contains('on');
  renderConnectivityUI();

  if (!STATE.isOnline) {
    if (NET.forceOffline) showAlert('orange','📴 Offline mode activated — use SMS Pay to send without internet');
    else showAlert('yellow','📴 No internet connection detected');
  } else {
    showAlert('success','✅ Back online — syncing to Stellar…');
    setTimeout(doSync, 1500);
  }
}

function switchPayTab(tab, el) {
  if ((tab === 'scan' || tab === 'send') && !isEffectivelyOnline()) {
    showAlert('orange', '📴 You are offline. Only SMS Pay is available.');
    return;
  }
  document.querySelectorAll('.pay-tab').forEach(function(t){ t.classList.remove('active'); });
  document.querySelectorAll('.pay-panel').forEach(function(p){ p.classList.remove('active'); });
  el.classList.add('active');
  document.getElementById('panel-'+tab).classList.add('active');
  if (tab === 'send') syncSpendableBalance();
}

function showFirebaseError(msg, code) {
  var box     = document.getElementById('wsErrorBox');
  var msgEl   = document.getElementById('wsErrorMsg');
  var codeEl  = document.getElementById('wsErrorCode');
  if (!box) return;
  box.style.display    = 'block';
  msgEl.textContent    = msg.replace(/^❌\s*/, '');
  codeEl.textContent   = code ? 'Error code: ' + code : '';
  box.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function hideFirebaseError() {
  var box = document.getElementById('wsErrorBox');
  if (box) box.style.display = 'none';
}

var alertTimer;
function showAlert(type, msg) {
  clearTimeout(alertTimer);
  var banner = document.getElementById('alertBanner');
  var msgEl  = document.getElementById('alertMsg');
  var iconEl = document.getElementById('alertIcon');
  banner.className = 'alert-banner '+type;
  msgEl.textContent  = msg;
  iconEl.textContent = type==='success'?'✅':type==='red'?'🚨':type==='orange'?'🟠':'⚠️';
  banner.classList.add('show');
  alertTimer = setTimeout(function(){ banner.classList.remove('show'); }, 3500);
}

function showOmniSoon() {
  showAlert('orange', 'Chat with Omni is coming soon. We are getting it ready for you.');
}

function collapseHelpFaq() {
  document.querySelectorAll('#helpModal .help-faq details').forEach(function(d){ d.removeAttribute('open'); });
}
function showModal(id)  {
  if (id === 'helpModal') collapseHelpFaq();
  document.getElementById(id).classList.add('show');
}
function closeModal(id) {
  document.getElementById(id).classList.remove('show');
  if (id === 'helpModal') { collapseHelpFaq(); clearHelpShot(); }
}
var helpShots = [];

var helpShotBusy = false;

function setHelpShotBusy(text) {
  var el = document.getElementById('helpShotBusy');
  var label = document.getElementById('helpShotBusyText');
  var grid = document.getElementById('helpShotGrid');
  var remove = document.getElementById('helpShotRemove');
  helpShotBusy = !!text;
  if (label) label.textContent = text || '';
  if (el) el.classList.toggle('show', !!text);
  if (grid) grid.classList.toggle('help-shot-grid-busy', !!text);
  if (remove) remove.disabled = !!text;
}

function setHelpShotMsg(text) {
  var el = document.getElementById('helpShotMsg');
  if (!el) return;
  el.textContent = text || '';
  el.style.display = text ? 'block' : 'none';
}

function pickHelpShot(e) {
  if (helpShotBusy) { if (e) e.preventDefault(); return false; }
  setHelpShotMsg('');
  if (!STATE.isLoggedIn || !auth || !auth.currentUser) {
    if (e) e.preventDefault();
    setHelpShotMsg('Please sign in with an internet connection to send a screenshot. If you are already signed in, log out and sign in again.');
    return false;
  }
  var input = document.getElementById('helpShotInput');
  if (input) input.value = '';
  return true;
}

function renderHelpShots() {
  var box = document.getElementById('helpShotBox');
  var grid = document.getElementById('helpShotGrid');
  var count = document.getElementById('helpShotCount');
  if (!box || !grid) return;
  grid.innerHTML = '';
  helpShots.forEach(function(shot, i) {
    var cell = document.createElement('div');
    cell.style.cssText = 'position:relative;aspect-ratio:1/1;border-radius:12px;overflow:hidden;border:1.5px solid var(--border);background:var(--bg);';
    var img = document.createElement('img');
    img.alt = 'Screenshot ' + (i + 1);
    img.src = shot.thumb;
    img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;';
    var x = document.createElement('button');
    x.type = 'button';
    x.setAttribute('aria-label', 'Remove screenshot ' + (i + 1));
    x.textContent = '\u2715';
    x.style.cssText = 'position:absolute;top:4px;right:4px;width:24px;height:24px;border-radius:50%;border:none;background:rgba(0,0,0,0.6);color:#fff;font-size:12px;cursor:pointer;';
    x.onclick = function() { if (helpShotBusy) return; helpShots.splice(i, 1); renderHelpShots(); };
    cell.appendChild(img);
    cell.appendChild(x);
    grid.appendChild(cell);
  });
  if (count) count.textContent = helpShots.length + (helpShots.length === 1 ? ' screenshot' : ' screenshots') + ' \u00b7 tap "Send a screenshot" to add more';
  box.style.display = helpShots.length ? 'block' : 'none';
}

function clearHelpShot() {
  helpShots = [];
  var note = document.getElementById('helpShotNote');
  var input = document.getElementById('helpShotInput');
  var utype = document.getElementById('helpShotUserType');
  if (utype) utype.value = '';
  if (note) note.value = '';
  if (input) input.value = '';
  setHelpShotMsg('');
  renderHelpShots();
}

function helpShotEncode(img, maxSide, quality, maxLen) {
  var scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  var w = Math.max(1, Math.round(img.width * scale));
  var h = Math.max(1, Math.round(img.height * scale));
  var out = '';
  for (var q = quality; q >= 0.4; q -= 0.1) {
    var canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    out = canvas.toDataURL('image/jpeg', q);
    if (out.length <= maxLen) return out;
  }
  return out.length <= maxLen ? out : '';
}

function prepareHelpShot(file) {
  return new Promise(function(resolve) {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 15 * 1024 * 1024) { resolve(null); return; }
    var reader = new FileReader();
    reader.onerror = function() { resolve(null); };
    reader.onload = function() {
      var img = new Image();
      img.onerror = function() { resolve(null); };
      img.onload = function() {
        var full = helpShotEncode(img, 1280, 0.8, 420000);
        var thumb = helpShotEncode(img, 240, 0.7, 30000);
        resolve(full && thumb ? { full: full, thumb: thumb } : null);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function onHelpShotPicked(input) {
  var files = Array.prototype.slice.call((input && input.files) || []);
  if (!files.length) return;
  var failed = false;
  var count = files.length;
  try {
    for (var i = 0; i < count; i++) {
      setHelpShotBusy(count > 1 ? 'Preparing screenshot ' + (i + 1) + ' of ' + count + '...' : 'Preparing screenshot...');
      var shot = await prepareHelpShot(files[i]);
      if (shot) helpShots.push(shot); else failed = true;
    }
  } finally {
    setHelpShotBusy('');
  }
  input.value = '';
  renderHelpShots();
  if (failed) setHelpShotMsg('Some images could not be used. Choose PNG, JPG or WebP under 15 MB.');
}

async function sendHelpShot() {
  if (!helpShots.length) return;
  if (!auth || !auth.currentUser) { setHelpShotMsg('Please sign in with an internet connection to send a screenshot.'); return; }
  var userType = (document.getElementById('helpShotUserType') || {}).value || '';
  if (userType !== 'new' && userType !== 'repeat') { setHelpShotMsg('Please choose New User or Repeat User.'); return; }
  setHelpShotMsg('');
  var btn = document.getElementById('helpShotSend');
  if (btn) btn.disabled = true;
  var total = helpShots.length;
  var sent = 0;
  try {
    var note = (document.getElementById('helpShotNote').value || '').trim();
    while (helpShots.length) {
      var sendingText = total > 1 ? 'Sending ' + (sent + 1) + ' of ' + total + '...' : 'Sending...';
      if (btn) btn.innerHTML = '<span class="btn-spin" aria-hidden="true"></span>' + sendingText;
      setHelpShotBusy('Sending your screenshot' + (total > 1 ? 's' : '') + '. Please keep this open.');
      var token = await auth.currentUser.getIdToken();
      var shot = helpShots[0];
      var resp = await fetch(API_BASE + '/api/support-uploads', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: shot.full, thumb: shot.thumb, note: note, userType: userType })
      });
      var data = {};
      try { data = await resp.json(); } catch (_) {}
      if (resp.status === 429) { setHelpShotMsg('Too many uploads. Please try again later.'); renderHelpShots(); return; }
      if (!resp.ok) throw new Error(data.error || ('http-' + resp.status));
      helpShots.shift();
      sent++;
    }
    clearHelpShot();
    closeModal('helpModal');
    showAlert('success', '\u2705 ' + (total > 1 ? total + ' screenshots sent' : 'Screenshot sent') + '. Our team will review ' + (total > 1 ? 'them' : 'it'));
  } catch (e) {
    renderHelpShots();
    setHelpShotMsg(sent ? sent + ' sent, the rest failed. Tap Send to retry.' : 'Could not send. Check your connection and try again.');
  } finally {
    setHelpShotBusy('');
    if (btn) { btn.disabled = false; btn.textContent = 'Send'; }
  }
}

function requestPinReset() {
  var subject = encodeURIComponent('PIN Reset Request');
  var body = encodeURIComponent('Hello,\n\nI forgot my PIN and need help resetting it.\n\nUsername: \nRegistered email: \nRegistered mobile number: \n\nThank you.');
  window.location.href = 'mailto:Support.omnipay0121@gmail.com?subject=' + subject + '&body=' + body;
}

function showReceiveModal() {
  if (!STATE.isLoggedIn) { showAlert('orange','⚠️ Please log in first'); return; }
  showReceiveStep1();
  showModal('receiveModal');
}

function showReceiveStep1() {
  var s1 = document.getElementById('receiveStep1');
  var s2 = document.getElementById('receiveStep2');
  if (s1) s1.style.display = '';
  if (s2) s2.style.display = 'none';
  var key = STATE.wallet.publicKey || '';
  var recvKey   = document.getElementById('receiveWalletKey');
  var recvTrust = document.getElementById('receiveTrustScore');
  if (recvKey)   recvKey.textContent   = key || '—';
  if (recvTrust) recvTrust.textContent = STATE.trustScore + '/100';
  var amtEl = document.getElementById('receiveAmountInput');
  if (amtEl) amtEl.value = '';
  var convEl = document.getElementById('receiveConvDisplay');
  if (convEl) convEl.textContent = '';
}

var _recvConvTimer = null;
var _recvConvToken = 0;
function updateReceiveConversion() {
  var el  = document.getElementById('receiveConvDisplay');
  var amt = parseFloat((document.getElementById('receiveAmountInput') || {}).value) || 0;
  if (!el) return;
  if (!amt || amt <= 0) { el.textContent = ''; return; }
  el.innerHTML = '<span style="opacity:0.6;">Loading rate…</span>';
  clearTimeout(_recvConvTimer);
  _recvConvTimer = setTimeout(_renderReceiveConversion, 350);
}

async function _renderReceiveConversion() {
  var el = document.getElementById('receiveConvDisplay');
  if (!el) return;
  var myTok = ++_recvConvToken;
  var amt   = parseFloat((document.getElementById('receiveAmountInput') || {}).value) || 0;
  if (!amt) { el.textContent = ''; return; }
  var cfg      = _getCountryConfig(STATE.user && STATE.user.country);
  var fallback = XLM_RATES[cfg.cur.toUpperCase()] || getUserCurrency();
  var rate     = null;
  try {
    var rc = new AbortController();
    var rt = setTimeout(function(){ rc.abort(); }, 6000);
    var r  = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=stellar&vs_currencies=' + cfg.cur, { signal: rc.signal });
    clearTimeout(rt);
    if (r.ok) { var d = await r.json(); rate = (d.stellar && d.stellar[cfg.cur]) ? parseFloat(d.stellar[cfg.cur]) : null; }
  } catch(_) {}
  if (rate === null) {
    try {
      var rc2 = new AbortController();
      var rt2 = setTimeout(function(){ rc2.abort(); }, 6000);
      var r2  = await fetch('https://min-api.cryptocompare.com/data/price?fsym=XLM&tsyms=' + cfg.cur.toUpperCase(), { signal: rc2.signal });
      clearTimeout(rt2);
      if (r2.ok) { var d2 = await r2.json(); rate = d2[cfg.cur.toUpperCase()] ? parseFloat(d2[cfg.cur.toUpperCase()]) : null; }
    } catch(_) {}
  }
  if (myTok !== _recvConvToken) return;
  var usedFallback = false;
  if (rate === null) { rate = fallback.rate; usedFallback = true; }
  var total     = amt * rate;
  var formatted = total >= 1000 ? total.toLocaleString('en', {maximumFractionDigits:2}) : total.toFixed(2);
  var tag       = usedFallback ? 'approx., offline' : 'live rate';
  el.innerHTML = '<span style="color:var(--success);">≈ ' + cfg.sym + formatted + '</span>'
    + ' <span style="opacity:0.6;font-size:11px;">(' + tag + ')</span>';
  el.dataset.equiv  = cfg.sym + formatted;
  el.dataset.cur    = cfg.cur.toUpperCase();
  el.dataset.rate   = rate;
}

async function generateReceiveQR() {
  var amtEl = document.getElementById('receiveAmountInput');
  var amt   = parseFloat(amtEl ? amtEl.value : 0);
  if (!isFinite(amt) || amt <= 0) { showAlert('red','⚠️ Enter an amount first'); if (amtEl) amtEl.focus(); return; }

  var convEl = document.getElementById('receiveConvDisplay');
  if (!convEl.dataset.rate) { await _renderReceiveConversion(); }

  var key    = STATE.wallet.publicKey || '';
  var label  = encodeURIComponent((STATE.user && STATE.user.name) || STATE.uid || 'OmniPay User');
  var equiv  = convEl.dataset.equiv || '';
  var cur    = convEl.dataset.cur   || 'PHP';

  var qrData = 'omnipay:' + key + '?amount=' + amt.toFixed(7) + '&label=' + label
    + (equiv ? '&equiv=' + encodeURIComponent(equiv) : '')
    + (cur   ? '&cur='   + cur : '');

  var s1 = document.getElementById('receiveStep1');
  var s2 = document.getElementById('receiveStep2');
  if (s1) s1.style.display = 'none';
  if (s2) s2.style.display = '';

  var amtBig  = document.getElementById('receiveAmtBig');
  var equivBig = document.getElementById('receiveEquivBig');
  if (amtBig)  amtBig.textContent  = amt.toLocaleString('en',{minimumFractionDigits:4,maximumFractionDigits:7}) + ' XLM';
  if (equivBig) equivBig.textContent = equiv ? '≈ ' + equiv : '';

  var key2El = document.getElementById('receiveWalletKey2');
  if (key2El) key2El.textContent = key;

  var container = document.getElementById('receiveQRContainer');
  if (container) {
    container.innerHTML = '';
    if (key && typeof QRCode !== 'undefined') {
      try {
        new QRCode(container, {
          text: qrData,
          width: 180, height: 180,
          colorDark: '#1E3A5F', colorLight: '#ffffff',
          correctLevel: QRCode.CorrectLevel.H
        });
        var logo = document.createElement('img');
        logo.src = 'OMNIPAY LOGO 1.png'; logo.alt = 'OmniPay';
        logo.style.cssText = 'position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);'
          + 'width:60px;height:60px;object-fit:contain;background:#fff;border-radius:12px;'
          + 'padding:6px;box-shadow:0 3px 10px rgba(0,0,0,0.28);border:3px solid #fff;';
        logo.onerror = function(){ logo.style.display = 'none'; };
        container.style.position = 'relative';
        container.appendChild(logo);
      } catch(e) {
        container.innerHTML = '<div style="font-size:9px;font-family:monospace;color:#1E3A5F;word-break:break-all;padding:8px;font-weight:700;">' + safeText(key) + '</div>';
      }
    }
  }
}

function showBiometricModal() { showModal('biometricModal'); }

function showStellarInfoModal() {
  document.getElementById('monoCounter').textContent        = STATE.monoCounter;
  document.getElementById('stellarPubKeyShort').textContent = STATE.wallet.publicKey || '—';
  document.getElementById('stellarXLMBal').textContent      = STATE.wallet.xlmBalance.toLocaleString('en',{minimumFractionDigits:4})+' XLM';
  var contract = STATE.wallet.contractAddress || 'C3XQABCDEF5678SOROBAN9PRT';
  document.getElementById('stellarContractAddr').textContent = contract.length > 8 ? contract.substring(0,4)+'…'+contract.slice(-4) : contract;
  showModal('stellarModal');
}

function showFilterModal() { showAlert('yellow','🔽 Use the filter chips above to sort transactions'); }

function showMapModal() { showModal('mapModal'); }

function showChangePasswordModal() {
  document.getElementById('cpCurrent').value = '';
  document.getElementById('cpNew').value      = '';
  document.getElementById('cpConfirm').value  = '';
  showModal('changePasswordModal');
}

async function doChangePassword() {
  var current = document.getElementById('cpCurrent').value;
  var newPass = document.getElementById('cpNew').value;
  var confirm = document.getElementById('cpConfirm').value;

  if (!current)  { showAlert('red','⚠️ Enter your current password'); return; }
  if (!newPass || newPass.length < 6) { showAlert('orange','🔐 New password must be at least 6 characters'); return; }
  if (!/\d/.test(newPass)) { showAlert('orange','🔢 New password must contain at least one number'); return; }
  if (newPass !== confirm) { showAlert('red','⚠️ New password and confirmation do not match'); return; }

  var btn = document.getElementById('cpSaveBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Updating…'; }
  showLoading(true, 'Verifying current password…');

  if (!auth || !auth.currentUser) {
    showLoading(false);
    if (btn) { btn.disabled = false; btn.textContent = 'Update Password'; }
    showAlert('red','❌ Your session has expired. Sign in again.');
    return;
  }

  try {
    var credential = firebase.auth.EmailAuthProvider.credential(auth.currentUser.email, current);
    await auth.currentUser.reauthenticateWithCredential(credential);
    var walletRef = db.collection(USERS_COLLECTION).doc(auth.currentUser.uid);
    var walletSecret = STATE.wallet && STATE.wallet.secretKey;
    var walletSnap = await walletRef.get();
    var walletData = walletSnap.data() || {};
    if (!walletSecret && walletData.walletSecretEncrypted) {
      walletSecret = await decryptWalletSecret(
        walletData.walletSecretEncrypted,
        walletData.walletSecretSalt,
        walletData.walletSecretIv,
        current
      );
      if (walletSecret && STATE.wallet) STATE.wallet.secretKey = walletSecret;
      if (!walletSecret) throw new Error('wallet-locked');
    }
    var oldWallet = null;
    var newWallet = null;
    if (walletSecret) {
      oldWallet = {
        walletSecretEncrypted: walletData.walletSecretEncrypted,
        walletSecretSalt: walletData.walletSecretSalt,
        walletSecretIv: walletData.walletSecretIv
      };
      var rec = await encryptWalletSecret(walletSecret, newPass);
      if (await decryptWalletSecret(rec.ciphertext, rec.salt, rec.iv, newPass) !== walletSecret) throw new Error('wallet-reencrypt-failed');
      newWallet = { walletSecretEncrypted: rec.ciphertext, walletSecretSalt: rec.salt, walletSecretIv: rec.iv };
      await walletRef.update(newWallet);
    }
    try {
      await auth.currentUser.updatePassword(newPass);
    } catch (pwErr) {
      if (oldWallet) { try { await walletRef.update(oldWallet); } catch (_) {} }
      throw pwErr;
    }
    if (newWallet && STATE._vaultKey) {
      var vaults = readOfflineVaults();
      if (vaults[STATE._vaultKey]) { Object.assign(vaults[STATE._vaultKey], newWallet); writeOfflineVaults(vaults); }
    }
    if (!newWallet && walletData.walletSecretEncrypted) STATE._needsWalletUnlock = true;
  } catch (e) {
    showLoading(false);
    if (btn) { btn.disabled = false; btn.textContent = 'Update Password'; }
    if (e && e.message === 'wallet-locked') {
      closeModal('changePasswordModal');
      showAlert('orange', '🔒 Unlock your wallet first, then change your password.');
      setTimeout(function(){ showWalletRecoveryModal(null); }, 400);
      return;
    }
    var message = /wrong-password|invalid-credential|invalid-login-credentials/i.test(e.code || '')
      ? '❌ Current password is incorrect'
      : '❌ Could not update password. Sign in again and retry.';
    showAlert('red', message);
    return;
  }
  showLoading(false);
  if (btn) { btn.disabled = false; btn.textContent = 'Update Password'; }

  closeModal('changePasswordModal');
  showAlert('success','✅ Password updated successfully!');
  activityRequest('POST', '/api/activity/event', { type: 'password-changed', deviceId: getActivityDeviceId() }).catch(function(){});
  if (STATE._needsWalletUnlock) setTimeout(function(){ showWalletRecoveryModal(null); }, 600);
}

var WALLET_RECOVERY = { onDone: null, busy: false };

function showWalletRecoveryModal(onDone) {
  var cur = document.getElementById('recoverCurrentPass');
  var old = document.getElementById('recoverOldPass');
  if (!cur || !old) return;
  WALLET_RECOVERY.onDone = typeof onDone === 'function' ? onDone : null;
  [cur, old].forEach(function(el) { el.value = ''; el.type = 'password'; el.classList.remove('error'); });
  var resetBox = document.getElementById('recoverResetBox');
  if (resetBox) resetBox.style.display = 'none';
  showModal('walletRecoveryModal');
  setTimeout(function() { try { cur.focus(); } catch (e) {} }, 120);
}

function skipWalletRecovery() {
  WALLET_RECOVERY.onDone = null;
  STATE._needsWalletUnlock = false;
  closeModal('walletRecoveryModal');
}

async function doRecoverWallet() {
  if (WALLET_RECOVERY.busy) return;
  var curEl = document.getElementById('recoverCurrentPass');
  var oldEl = document.getElementById('recoverOldPass');
  var current = curEl.value;
  var previous = oldEl.value;
  if (!current) { curEl.classList.add('error'); showAlert('red', '⚠️ Enter your current password'); return; }
  if (!auth || !auth.currentUser || !db) {
    skipWalletRecovery();
    showAlert('red', '❌ Session expired. Sign in again.');
    return;
  }

  var btn = document.getElementById('recoverSaveBtn');
  WALLET_RECOVERY.busy = true;
  if (btn) { btn.disabled = true; btn.textContent = 'Unlocking…'; }
  function finish(label) {
    WALLET_RECOVERY.busy = false;
    if (btn) { btn.disabled = false; btn.textContent = 'Unlock Wallet'; }
  }

  try {
    var credential = firebase.auth.EmailAuthProvider.credential(auth.currentUser.email, current);
    await auth.currentUser.reauthenticateWithCredential(credential);
  } catch (e) {
    finish();
    curEl.classList.add('error');
    showAlert('red', /wrong-password|invalid-credential|invalid-login-credentials/i.test(e.code || '')
      ? '❌ Current password is incorrect'
      : '❌ Could not verify your password. Try again.');
    return;
  }

  try {
    var uid = auth.currentUser.uid;
    var snap = await db.collection(USERS_COLLECTION).doc(uid).get();
    var rec = snap.data() || {};
    if (!rec.walletSecretEncrypted) throw new Error('no-wallet');

    var secret = await decryptWalletSecret(rec.walletSecretEncrypted, rec.walletSecretSalt, rec.walletSecretIv, current);
    var reencrypt = false;
    if (!secret && previous) {
      secret = await decryptWalletSecret(rec.walletSecretEncrypted, rec.walletSecretSalt, rec.walletSecretIv, previous);
      reencrypt = !!secret;
    }
    var valid = false;
    if (secret) {
      try {
        var expected = rec.walletPublic || (STATE.wallet && STATE.wallet.publicKey) || '';
        valid = !expected || StellarSdk.Keypair.fromSecret(secret).publicKey() === expected;
      } catch (e) { valid = false; }
    }
    if (!valid) {
      finish();
      oldEl.classList.add('error');
      showAlert('red', previous
        ? '❌ That previous password does not unlock this wallet'
        : '⚠️ Wallet is locked with an older password. Enter your previous password below.');
      return;
    }

    if (reencrypt) {
      var enc = await encryptWalletSecret(secret, current);
      var fresh = { walletSecretEncrypted: enc.ciphertext, walletSecretSalt: enc.salt, walletSecretIv: enc.iv };
      await db.collection(USERS_COLLECTION).doc(uid).update(fresh);
      if (STATE._vaultKey) {
        var vaults = readOfflineVaults();
        if (vaults[STATE._vaultKey]) { Object.assign(vaults[STATE._vaultKey], fresh); writeOfflineVaults(vaults); }
      }
    }

    STATE.wallet.secretKey = secret;
    STATE._needsWalletUnlock = false;
    saveSession();
    var done = WALLET_RECOVERY.onDone;
    WALLET_RECOVERY.onDone = null;
    finish();
    curEl.value = '';
    oldEl.value = '';
    closeModal('walletRecoveryModal');
    showAlert('success', '🔓 Wallet unlocked');
    if (done) setTimeout(done, 200);
  } catch (e) {
    finish();
    showAlert('red', '❌ Could not unlock your wallet. Try again.');
  }
}

function toggleWalletResetConfirm() {
  var box = document.getElementById('recoverResetBox');
  if (box) box.style.display = box.style.display === 'none' ? 'block' : 'none';
}

async function doResetWalletSelf() {
  if (WALLET_RECOVERY.busy) return;
  var curEl = document.getElementById('recoverCurrentPass');
  var current = curEl.value;
  if (!current) { curEl.classList.add('error'); showAlert('red', '⚠️ Enter your current password first'); try { curEl.focus(); } catch (e) {} return; }
  if (!auth || !auth.currentUser || !db) {
    skipWalletRecovery();
    showAlert('red', '❌ Session expired. Sign in again.');
    return;
  }

  var btn = document.getElementById('recoverResetBtn');
  WALLET_RECOVERY.busy = true;
  if (btn) { btn.disabled = true; btn.textContent = 'Setting up…'; }
  function finish() {
    WALLET_RECOVERY.busy = false;
    if (btn) { btn.disabled = false; btn.textContent = 'Yes, create a new wallet'; }
  }

  try {
    var credential = firebase.auth.EmailAuthProvider.credential(auth.currentUser.email, current);
    await auth.currentUser.reauthenticateWithCredential(credential);
    await auth.currentUser.getIdToken(true);
  } catch (e) {
    finish();
    curEl.classList.add('error');
    showAlert('red', /wrong-password|invalid-credential|invalid-login-credentials/i.test(e.code || '')
      ? '❌ Current password is incorrect'
      : '❌ Could not verify your password. Try again.');
    return;
  }

  try {
    var oldSecret = STATE.wallet.secretKey || '';
    if (!oldSecret) {
      var oldSnap = await db.collection(USERS_COLLECTION).doc(auth.currentUser.uid).get();
      var oldRec = oldSnap.data() || {};
      oldSecret = await decryptWalletSecret(oldRec.walletSecretEncrypted, oldRec.walletSecretSalt, oldRec.walletSecretIv, current);
    }
    await activityRequest('POST', '/api/wallet/request-reset', {});
    var fresh = await rebuildWalletAfterReset(current, oldSecret);
    STATE.wallet.publicKey = fresh.walletPublic;
    STATE.wallet.secretKey = fresh.secret;
    STATE.wallet.xlmBalance = fresh.xlmBalance;
    if (Array.isArray(STATE.wallets) && STATE.wallets[0]) {
      STATE.wallets[0].publicKey = fresh.walletPublic;
      STATE.wallets[0].xlmBalance = fresh.xlmBalance;
    }
    if (STATE._vaultKey) {
      var vaults = readOfflineVaults();
      if (vaults[STATE._vaultKey]) {
        Object.assign(vaults[STATE._vaultKey], {
          walletPublic: fresh.walletPublic,
          walletSecretEncrypted: fresh.walletSecretEncrypted,
          walletSecretSalt: fresh.walletSecretSalt,
          walletSecretIv: fresh.walletSecretIv,
          signerReady: false
        });
        writeOfflineVaults(vaults);
      }
    }
    STATE._needsWalletUnlock = false;
    STATE._settlementSignerReady = false;
    saveSession();
    var done = WALLET_RECOVERY.onDone;
    WALLET_RECOVERY.onDone = null;
    finish();
    curEl.value = '';
    document.getElementById('recoverOldPass').value = '';
    var box = document.getElementById('recoverResetBox');
    if (box) box.style.display = 'none';
    closeModal('walletRecoveryModal');
    showAlert('success', fresh.transferred > 0
      ? '✅ New wallet is ready · ' + fresh.transferred.toFixed(4) + ' XLM moved from your previous wallet'
      : '✅ New wallet is ready');
    if (done) setTimeout(done, 200);
  } catch (e) {
    finish();
    showAlert('red', '❌ ' + ((e && e.message) || 'Could not create a new wallet. Try again.'));
  }
}

function copyWalletAddress() {
  if (navigator.clipboard && STATE.wallet.publicKey) {
    navigator.clipboard.writeText(STATE.wallet.publicKey).then(function(){
      showAlert('success','📋 Wallet address copied!');
    }).catch(function(){ showAlert('success','📋 Address copied!'); });
  } else {
    showAlert('success','📋 Address: '+(STATE.wallet.publicKey||'').substring(0,16)+'…');
  }
  closeModal('receiveModal');
}

async function saveRecipientTxToFirestore(recipientAddress, amtXLM, txHash, senderNote) {
  // A client must never update another user's profile. A trusted backend
  // trigger should append the recipient transaction after settlement.
  return false;
}

var _inboxUnsubscribe = null;  // Firestore onSnapshot cleanup function
var _knownTxIds = new Set();   // IDs already present in STATE — skip on first snapshot

function startInboxListener() {
  if (!db || !STATE.uid || !STATE.isLoggedIn) return;
  stopInboxListener(); // tear down any previous listener first

  normalizeTransactionState();
  _knownTxIds = new Set(STATE.transactions.map(function(tx){ return tx.id; }));

  try {
    _inboxUnsubscribe = db.collection(USERS_COLLECTION)
      .doc(STATE.uid)
      .onSnapshot(function(doc) {
        if (!doc.exists || !STATE.isLoggedIn) return;
        var data      = doc.data();
        var remoteTxs = dedupeTransactions(data.transactions);

        var incoming = remoteTxs.filter(function(tx){ return tx.id && !_knownTxIds.has(tx.id); });
        if (incoming.length === 0) return;

        incoming.forEach(function(tx){ _knownTxIds.add(tx.id); });

        STATE.transactions = dedupeTransactions(incoming.concat(STATE.transactions));
        saveSession();

        var histEl = document.getElementById('history');
        if (histEl && histEl.classList.contains('active')) {
          renderHistory();
        }

        incoming
          .filter(function(tx){ return tx.type === 'receive'; })
          .forEach(function(tx){
            var senderName = (tx.name || 'someone').replace(/^From\s*/i, '');
            var amt        = (tx.amount || 0).toFixed(4);
            showAlert('success', '💰 Received ' + amt + ' XLM from ' + senderName + '!');
          });
      }, function(err){
        console.warn('OmniPay inbox listener error:', err);
      });
  } catch(e) {
    console.warn('startInboxListener failed:', e);
  }
}

function stopInboxListener() {
  if (typeof _inboxUnsubscribe === 'function') {
    try { _inboxUnsubscribe(); } catch(_) {}
    _inboxUnsubscribe = null;
  }
  _knownTxIds = new Set();
}

async function syncSenderTxsToFirestore() {
  if (!db || !STATE.uid) return;
  try {
    var txs = dedupeTransactions(STATE.transactions).slice(0, 200); // cap at 200
    await db.collection(USERS_COLLECTION).doc(STATE.uid).update({
      transactions: txs
    });
  } catch(e) {
    console.warn('syncSenderTxsToFirestore error:', e);
  }
}

function copyProofCode() {
  var el   = document.getElementById('proofCode');
  var text = el ? (el.dataset.txhash || (el.textContent || el.innerText || '').trim()) : '';
  if (!text) { showAlert('yellow','⚠️ Nothing to copy'); return; }
  if (navigator.clipboard) {
    navigator.clipboard.writeText(text).then(function(){
      showAlert('success','📋 TX hash copied! Paste it on Stellar Explorer.');
    }).catch(function(){
      showAlert('success','📋 Copied: '+text.substring(0,20)+'…');
    });
  } else {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); showAlert('success','📋 TX hash copied!'); }
    catch(e) { showAlert('yellow','📋 Long-press to copy: '+text.substring(0,20)+'…'); }
    document.body.removeChild(ta);
  }
}

var THEME = { dark: false };

function applyTheme(dark) {
  var app  = document.getElementById('app');
  var body = document.body;
  var btn  = document.getElementById('themeToggleBtn');
  THEME.dark = dark;
  if (dark) {
    app.classList.add('dark');
    body.classList.add('dark-body');
    if (btn) btn.textContent = '☀️';
  } else {
    app.classList.remove('dark');
    body.classList.remove('dark-body');
    if (btn) btn.textContent = '🌙';
  }
  document.querySelectorAll('img[data-logo-light]').forEach(function(img) {
    var next = img.getAttribute(dark ? 'data-logo-dark' : 'data-logo-light');
    if (next && img.getAttribute('src') !== next) img.setAttribute('src', next);
  });
  try { localStorage.setItem('omnipay_theme_v3', dark ? 'dark' : 'light'); } catch(e) {}
}

function toggleTheme() {
  applyTheme(!THEME.dark);
}

function initTheme() {
  var saved = 'light';
  try { saved = localStorage.getItem('omnipay_theme_v3') || 'light'; } catch(e) {}
  applyTheme(saved === 'dark');
}

var STELLAR_HORIZON_TESTNET = 'https://horizon-testnet.stellar.org';

var NETWORK_CLOCK = { offsetMs: 0, syncedAt: 0 };

async function syncNetworkClock() {
  if (NETWORK_CLOCK.syncedAt && Date.now() - NETWORK_CLOCK.syncedAt < 5 * 60 * 1000) return;
  try {
    var resp = await fetch(STELLAR_HORIZON_TESTNET + '/ledgers?order=desc&limit=1');
    if (!resp.ok) return;
    var data = await resp.json();
    var record = data && data._embedded && data._embedded.records && data._embedded.records[0];
    var closed = record && Date.parse(record.closed_at);
    if (!closed) return;
    var offset = closed - Date.now();
    NETWORK_CLOCK.offsetMs = Math.abs(offset) > 30000 ? offset : 0;
    NETWORK_CLOCK.syncedAt = Date.now();
  } catch (e) {}
}

function networkNowMs() {
  return Date.now() + NETWORK_CLOCK.offsetMs;
}
var STELLAR_TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';

var FREIGHTER = {
  isConnected: false,
  publicKey: '',
  xlmBalance: null   // null = not fetched, number = fetched
};

function getFreighterAPI() {
  if (typeof window.freighterApi !== 'undefined') return window.freighterApi;
  if (typeof window.freighter    !== 'undefined') return window.freighter;
  return null;
}

async function connectFreighterWallet() {
  var api = getFreighterAPI();
  var btn = document.getElementById('freighterConnectBtn');

  if (!api) {
    showAlert('orange', '🦊 Freighter not installed! Visit freighter.app');
    if (confirm('Freighter browser extension not found. Open freighter.app to install it?')) {
      window.open('https://freighter.app', '_blank', 'noopener,noreferrer');
    }
    return;
  }

  try {
    if (btn) { btn.disabled = true; btn.textContent = 'Connecting…'; }
    showLoading(true, 'Connecting Freighter wallet…');

    var publicKey;
    if (typeof api.requestAccess === 'function') {
      var res = await api.requestAccess();
      publicKey = (res && res.publicKey) ? res.publicKey : (typeof res === 'string' ? res : null);
    } else if (typeof api.getPublicKey === 'function') {
      publicKey = await api.getPublicKey();
    } else {
      throw new Error('Incompatible Freighter API version');
    }

    if (!publicKey) throw new Error('No public key returned by Freighter');

    FREIGHTER.isConnected = true;
    FREIGHTER.publicKey   = publicKey;

    await refreshFreighterBalance();

    showLoading(false);
    updateFreighterUI();
    showAlert('success', '✅ Freighter connected! Balance fetched.');

  } catch (e) {
    showLoading(false);
    FREIGHTER.isConnected = false;
    if (btn) { btn.disabled = false; btn.textContent = '🔗 Connect Freighter'; }
    var msg = e.message || String(e);
    if (/declin|reject|cancel|denied/i.test(msg)) {
      showAlert('orange', '⚠️ Connection declined — please approve in Freighter');
    } else {
      showAlert('red', '❌ Freighter error: ' + msg.substring(0, 70));
    }
  }
}

function disconnectFreighterWallet() {
  FREIGHTER.isConnected = false;
  FREIGHTER.publicKey   = '';
  FREIGHTER.xlmBalance  = null;
  updateFreighterUI();
  showAlert('yellow', '👋 Freighter wallet disconnected');
}

async function refreshFreighterBalance() {
  if (!FREIGHTER.publicKey) return;
  try {
    var resp = await fetch(STELLAR_HORIZON_TESTNET + '/accounts/' + FREIGHTER.publicKey);
    if (resp.status === 404) {
      FREIGHTER.xlmBalance = 0;
    } else if (!resp.ok) {
      throw new Error('Horizon HTTP ' + resp.status);
    } else {
      var data = await resp.json();
      var native = (data.balances || []).find(function(b) { return b.asset_type === 'native'; });
      FREIGHTER.xlmBalance = native ? parseFloat(native.balance) : 0;
    }
  } catch (e) {
    FREIGHTER.xlmBalance = null;
    showAlert('orange', '⚠️ Could not fetch XLM balance: ' + (e.message || e));
  }
  updateFreighterUI();
}

function updateFreighterUI() {
  var connBadge      = document.getElementById('freighterConnBadge');
  var xlmDisplay     = document.getElementById('freighterXLMDisplay');
  var balLbl         = document.getElementById('freighterBalLbl');
  var keyDisplay     = document.getElementById('freighterKeyDisplay');
  var connectBtn     = document.getElementById('freighterConnectBtn');
  var disconnectBtn  = document.getElementById('freighterDisconnectBtn');
  var refreshBtn     = document.getElementById('freighterRefreshBtn');
  var sendXLMBtn     = document.getElementById('sendXLMBtn');
  var heroXLMChip    = document.getElementById('heroXLMChip');
  var heroXLMBal     = document.getElementById('heroXLMBal');

  if (FREIGHTER.isConnected) {
    if (connBadge) { connBadge.textContent = '● Connected'; connBadge.style.color = '#10B981'; }

    var balStr = FREIGHTER.xlmBalance !== null
      ? FREIGHTER.xlmBalance.toLocaleString('en', { minimumFractionDigits: 4, maximumFractionDigits: 7 }) + ' XLM'
      : 'Fetching…';
    if (xlmDisplay) { xlmDisplay.textContent = balStr; xlmDisplay.className = 'freighter-live-xlm live'; }
    if (balLbl)     balLbl.textContent = 'Live balance · Stellar Testnet (Freighter)';

    var shortKey = FREIGHTER.publicKey.substring(0, 12) + '…' + FREIGHTER.publicKey.slice(-8);
    if (keyDisplay) keyDisplay.textContent = FREIGHTER.publicKey;

    if (connectBtn)    { connectBtn.style.display = 'none'; }
    if (disconnectBtn) disconnectBtn.style.display = 'inline-block';
    if (refreshBtn)    refreshBtn.style.display    = 'inline-block';

    if (sendXLMBtn) sendXLMBtn.style.display = 'block';

    if (heroXLMChip && FREIGHTER.xlmBalance !== null) {
      heroXLMChip.style.display = 'inline-flex';
      if (heroXLMBal) heroXLMBal.textContent = FREIGHTER.xlmBalance.toLocaleString('en', { minimumFractionDigits: 4 }) + ' XLM';
    }

  } else {
    if (connBadge) { connBadge.textContent = '● Not connected'; connBadge.style.color = 'rgba(255,255,255,0.4)'; }
    if (xlmDisplay) { xlmDisplay.textContent = '— XLM'; xlmDisplay.className = 'freighter-live-xlm idle'; }
    if (balLbl)     balLbl.textContent = 'Connect Freighter to see live balance';
    if (keyDisplay) keyDisplay.textContent = 'Wallet address will appear here after connecting';
    if (connectBtn)    { connectBtn.style.display = 'inline-block'; connectBtn.disabled = false; connectBtn.textContent = '🔗 Connect Freighter'; }
    if (disconnectBtn) disconnectBtn.style.display = 'none';
    if (refreshBtn)    refreshBtn.style.display    = 'none';
    if (sendXLMBtn)    sendXLMBtn.style.display    = 'none';
    if (heroXLMChip)   heroXLMChip.style.display   = 'none';
  }
}

async function showSendXLMModal() {
  if (!FREIGHTER.isConnected) {
    showAlert('orange', '⚠️ Connect your Freighter wallet first');
    navTo('profile');
    return;
  }
  showLoading(true, 'Fetching latest balance…');
  await refreshFreighterBalance();
  showLoading(false);

  var shortKey = FREIGHTER.publicKey.substring(0,10) + '…' + FREIGHTER.publicKey.slice(-6);
  var fromEl   = document.getElementById('xlmSendFrom');
  var balEl    = document.getElementById('xlmAvailBal');
  if (fromEl) fromEl.textContent = shortKey;
  if (balEl)  balEl.textContent  = FREIGHTER.xlmBalance !== null
    ? FREIGHTER.xlmBalance.toLocaleString('en', { minimumFractionDigits: 4 }) + ' XLM'
    : '—';

  ['xlmDestination','xlmAmount','xlmMemo'].forEach(function(id) {
    var el = document.getElementById(id);
    if (el) { el.value = ''; el.classList.remove('error'); }
  });
  var resultEl = document.getElementById('xlmTxResult');
  if (resultEl) resultEl.style.display = 'none';
  var sendBtn = document.getElementById('xlmSendBtn');
  if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = '🚀 Send XLM'; }

  showModal('sendXLMModal');
}

async function doSendXLM() {
  var destEl   = document.getElementById('xlmDestination');
  var amtEl    = document.getElementById('xlmAmount');
  var memoEl   = document.getElementById('xlmMemo');
  var sendBtn  = document.getElementById('xlmSendBtn');

  var dest   = normalizeStellarPublicKey(destEl ? destEl.value : '');
  var amount = amtEl    ? amtEl.value.trim()     : '';
  var memo   = memoEl   ? memoEl.value.trim()    : '';

  if (!dest) {
    if (destEl) destEl.classList.add('error');
    showAlert('red', '⚠️ Enter a destination address');
    return;
  }
  if (!isValidStellarPublicKey(dest)) {
    if (destEl) destEl.classList.add('error');
    showAlert('red', '❌ ' + stellarAddressError(dest));
    return;
  }
  if (destEl) destEl.value = dest;
  if (!amount || !isFinite(parseFloat(amount)) || parseFloat(amount) <= 0) {
    if (amtEl) amtEl.classList.add('error');
    showAlert('red', '⚠️ Enter a valid XLM amount');
    return;
  }

  var amtNum = parseFloat(parseFloat(amount).toFixed(7));

  if (FREIGHTER.xlmBalance !== null && amtNum + 1 > FREIGHTER.xlmBalance) {
    if (amtEl) amtEl.classList.add('error');
    showAlert('red', '❌ Insufficient balance (keep ≥ 1 XLM as reserve)');
    return;
  }

  if (!FREIGHTER.isConnected || !FREIGHTER.publicKey) {
    showAlert('orange', '⚠️ Freighter wallet not connected');
    return;
  }

  if (typeof StellarSdk === 'undefined') {
    showAlert('red', '❌ Stellar SDK not loaded. Refresh the page and try again.');
    return;
  }

  if (!STATE._xlmConfirmed) {
    askSendConfirm(amtNum, recipientShortKey(dest), dest, function () {
      STATE._xlmConfirmed = true;
      doSendXLM();
    });
    return;
  }
  STATE._xlmConfirmed = false;

  if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = 'Building transaction…'; }
  var resultEl = document.getElementById('xlmTxResult');
  if (resultEl) resultEl.style.display = 'none';

  try {
    showLoading(true, 'Loading account from Horizon…');
    if (!(await stellarAccountExists(dest))) {
      throw new Error('Recipient wallet is not activated on Stellar Testnet. Ask the recipient to fund or activate the account first.');
    }
    var accountResp = await fetch(STELLAR_HORIZON_TESTNET + '/accounts/' + FREIGHTER.publicKey);
    if (!accountResp.ok) throw new Error('Could not load account (HTTP ' + accountResp.status + '). Is it funded?');
    var accountData = await accountResp.json();

    showLoading(true, 'Building transaction…');
    var sourceAccount = new StellarSdk.Account(accountData.id, accountData.sequence);
    var txBuilder     = new StellarSdk.TransactionBuilder(sourceAccount, {
      fee:               StellarSdk.BASE_FEE,
      networkPassphrase: STELLAR_TESTNET_PASSPHRASE
    });

    txBuilder.addOperation(
      StellarSdk.Operation.payment({
        destination: dest,
        asset:       StellarSdk.Asset.native(),
        amount:      amtNum.toFixed(7)
      })
    );

    if (memo) {
      txBuilder.addMemo(StellarSdk.Memo.text(memo.substring(0, 28)));
    }

    await syncNetworkClock();
    txBuilder.setTimebounds(0, Math.floor(networkNowMs() / 1000) + 60);
    var transaction = txBuilder.build();
    var xdr         = transaction.toXDR();

    showLoading(true, 'Waiting for Freighter approval…');
    var api = getFreighterAPI();
    if (!api) throw new Error('Freighter extension not found');

    var signResult = await api.signTransaction(xdr, {
      networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
      network:           'TESTNET'
    });

    var signedXDR;
    if (typeof signResult === 'string') {
      signedXDR = signResult;
    } else if (signResult && signResult.signedTxXdr) {
      signedXDR = signResult.signedTxXdr;
    } else if (signResult && signResult.xdr) {
      signedXDR = signResult.xdr;
    } else {
      throw new Error('Freighter returned an unexpected signing result');
    }

    if (!STATE.uid) throw new Error('Log in to send through the OmniPay Relay.');
    showLoading(true, 'Sending through OmniPay Relay…');
    var submitResp = await fetch(API_BASE + '/api/submit-payment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        senderId:    STATE.uid,
        recipientId: dest,
        amount:      amtNum.toFixed(7),
        signedXdr:   signedXDR
      })
    });
    var submitData = await submitResp.json().catch(function(){ return {}; });

    showLoading(false);
    if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = '🚀 Send XLM'; }

    if (submitResp.ok && submitData.ok === true) {
      var txHash = submitData.txHash || '';
      renderXLMTxResult(true, txHash, amtNum, dest, '');

      STATE.transactions.unshift({
        id:     'xlm-' + Date.now(),
        type:   'send',
        name:   'XLM Transfer · Freighter',
        amount: amtNum * 50,   // rough PHP equivalent shown
        status: 'synced',
        mode:   'online',
        note:   'Sent ' + amtNum + ' XLM · ' + txHash.substring(0,10) + '…',
        ts:     Date.now(),
        icon:   '⭐'
      });

      setTimeout(refreshFreighterBalance, 3000);
      setTimeout(fetchLiveXLMBalance, 4000);

    } else {
      var errCode = (submitData.reason || submitData.detail || '');
      if (errCode && typeof errCode !== 'string') errCode = JSON.stringify(errCode);
      renderXLMTxResult(false, '', amtNum, dest, errCode || submitData.error || 'Transaction was not accepted by the relay');
    }

  } catch (e) {
    showLoading(false);
    if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = '🚀 Send XLM'; }
    var errMsg = e.message || String(e);
    if (/declin|reject|cancel|denied/i.test(errMsg)) {
      showAlert('orange', '⚠️ Transaction cancelled — rejected in Freighter');
      if (resultEl) resultEl.style.display = 'none';
    } else {
      renderXLMTxResult(false, '', 0, dest, errMsg.substring(0, 160));
    }
  }
}

function renderXLMTxResult(success, hash, amount, dest, errorMsg) {
  var resultEl = document.getElementById('xlmTxResult');
  var iconEl   = document.getElementById('xlmResultIcon');
  var titleEl  = document.getElementById('xlmResultTitle');
  var hashEl   = document.getElementById('xlmResultHash');
  var errorEl  = document.getElementById('xlmResultError');
  if (!resultEl) return;

  resultEl.style.display = 'block';

  if (success) {
    var safeHash = /^[A-Fa-f0-9]{16,128}$/.test(String(hash || '')) ? String(hash) : '';
    resultEl.style.background   = 'linear-gradient(135deg,#D4F7EC,#C6F9E8)';
    resultEl.style.borderColor  = 'rgba(16,185,129,0.4)';
    if (iconEl)  iconEl.textContent  = '✅';
    if (titleEl) { titleEl.textContent = 'Transaction Successful!'; titleEl.style.color = 'var(--success)'; }
    if (hashEl) {
      hashEl.style.display = 'block';
      hashEl.innerHTML =
        '<div style="font-size:10px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.7px;margin-bottom:6px;">Transaction Hash</div>' +
        '<div style="font-family:Courier New,monospace;font-size:10px;color:var(--primary);line-height:1.7;">' + safeText(safeHash || 'Unavailable') + '</div>' +
        (safeHash ? '<a class="xlm-explorer-link" href="https://stellar.expert/explorer/testnet/tx/' + encodeURIComponent(safeHash) + '" target="_blank" rel="noopener noreferrer">🔍 View on Stellar Expert →</a>' : '');
    }
    if (errorEl) errorEl.style.display = 'none';
    showAlert('success', '✅ ' + amount + ' XLM sent on Testnet!');

  } else {
    resultEl.style.background  = 'linear-gradient(135deg,#FFE0E3,#FFDDE0)';
    resultEl.style.borderColor = 'rgba(239,68,68,0.4)';
    if (iconEl)  iconEl.textContent = '❌';
    if (titleEl) { titleEl.textContent = 'Transaction Failed'; titleEl.style.color = 'var(--danger)'; }
    if (hashEl)  hashEl.style.display = 'none';
    if (errorEl) { errorEl.style.display = 'block'; errorEl.textContent = errorMsg || 'Unknown error occurred'; }
    showAlert('red', '❌ XLM transaction failed. See details below.');
  }

  setTimeout(function() {
    if (resultEl) resultEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, 100);
}

async function autoCheckFreighter() {
  var api = getFreighterAPI();
  if (!api) return;
  try {
    var connected = false;
    if (typeof api.isConnected === 'function') {
      var res = await api.isConnected();
      connected = (res === true) || (res && res.isConnected === true);
    }
    if (connected) {
      var publicKey;
      if (typeof api.getPublicKey === 'function') {
        publicKey = await api.getPublicKey();
      }
      if (publicKey) {
        FREIGHTER.isConnected = true;
        FREIGHTER.publicKey   = publicKey;
        await refreshFreighterBalance();
        updateFreighterUI();
      }
    }
  } catch (e) {  }
}

document.querySelectorAll('.modal-overlay').forEach(function(o){
  o.addEventListener('click', function(e){ if (e.target === o) { o.classList.remove('show'); if (o.id === 'helpModal') collapseHelpFaq(); } });
});

var _camStream = null;
var _camFrame  = null;

function toggleCamera() {
  if (_camStream) { stopCamera(); }
  else            { startCamera(); }
}

function startCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showAlert('red','❌ Camera not supported on this browser/device');
    return;
  }
  var btn = document.getElementById('cameraStartBtn');
  if (btn) btn.textContent = '⏳ Opening camera…';
  navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } })
    .then(function(stream) {
      _camStream = stream;
      var video = document.getElementById('scanVideo');
      var wrap  = document.getElementById('scanVideoWrap');
      var ph    = document.getElementById('scanPlaceholder');
      video.srcObject = stream;
      video.play();
      if (wrap) wrap.style.display = 'block';
      if (ph)   ph.style.display   = 'none';
      if (btn)  btn.textContent    = '⏹ Stop Camera';
      _scanLoop();
    })
    .catch(function(err) {
      var btn2 = document.getElementById('cameraStartBtn');
      if (btn2) btn2.textContent = '📷 Open Camera';
      if (err.name === 'NotAllowedError') {
        showAlert('red','❌ Camera permission denied. Allow camera access and try again.');
      } else {
        showAlert('red','❌ Camera error: ' + err.message);
      }
    });
}

var _scanThrottle = 0; // only decode every N ms to save CPU

function _scanLoop() {
  var video  = document.getElementById('scanVideo');
  var canvas = document.getElementById('scanCanvas');
  var status = document.getElementById('scanStatus');
  if (!video || !canvas || !_camStream) return;

  if (video.readyState === video.HAVE_ENOUGH_DATA) {
    var now = Date.now();
    if (now - _scanThrottle >= 66) {
      _scanThrottle = now;

      if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
        canvas.width  = video.videoWidth  || 640;
        canvas.height = video.videoHeight || 480;
      }

      var ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      if (typeof jsQR !== 'undefined') {
        var imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        var code = jsQR(imgData.data, imgData.width, imgData.height,
                        { inversionAttempts: 'attemptBoth' });
        if (code && code.data) {
          stopCamera();
          handleQRResult(code.data);
          return;
        }
        if (status) status.textContent = 'Scanning… Hold steady over the QR code';
      } else {
        if (status) status.textContent = '⏳ Loading QR decoder…';
      }
    }
  }

  _camFrame = requestAnimationFrame(_scanLoop);
}

function stopCamera() {
  if (_camStream) {
    _camStream.getTracks().forEach(function(t){ t.stop(); });
    _camStream = null;
  }
  if (_camFrame)  { cancelAnimationFrame(_camFrame); _camFrame = null; }
  var video = document.getElementById('scanVideo');
  var wrap  = document.getElementById('scanVideoWrap');
  var ph    = document.getElementById('scanPlaceholder');
  var btn   = document.getElementById('cameraStartBtn');
  if (video) video.srcObject = null;
  if (wrap)  wrap.style.display  = 'none';
  if (ph)    ph.style.display    = 'flex';
  if (btn)   btn.textContent     = '📷 Open Camera';
}

function handleQRResult(data) {
  var address = null, amount = null, label = null, equiv = null;

  if (data.startsWith('omnipay:')) {
    var raw = data.slice(8); // "GADDR?amount=10..."
    var qIdx = raw.indexOf('?');
    if (qIdx !== -1) {
      address = raw.slice(0, qIdx);
      var qs  = raw.slice(qIdx + 1);
      qs.split('&').forEach(function(pair) {
        var parts = pair.split('=');
        var k = parts[0];
        var v = decodeURIComponent(parts.slice(1).join('='));
        if (k === 'amount') amount = parseFloat(v);
        if (k === 'label')  label  = v;
        if (k === 'equiv')  equiv  = v;
      });
    } else {
      address = raw;
    }
  } else if (isValidStellarPublicKey(data)) {
    address = normalizeStellarPublicKey(data);
  }

  if (address) address = normalizeStellarPublicKey(address);
  if (address && isValidStellarPublicKey(address)) {
    switchPayTab('send', document.querySelector('.pay-tab:nth-child(2)'));
    setTimeout(function() {
      var rEl = document.getElementById('sendRecipient');
      var aEl = document.getElementById('sendAmount');
      var nEl = document.getElementById('sendNote');
      if (rEl) { setSendRecipientFromAddress(address); }
      if (aEl && amount) {
        aEl.value = amount.toFixed(7);
        aEl.style.borderColor = 'var(--success)';
        updateXlmConversion();
      }
      if (nEl && label) nEl.value = 'Payment to ' + label;

      var msg = '✅ QR scanned!';
      if (label)  msg += ' Paying ' + label;
      if (amount) msg += ' · ' + amount.toFixed(4) + ' XLM';
      if (equiv)  msg += ' (≈ ' + equiv + ')';
      showAlert('success', msg);
    }, 120);
  } else {
    simulateScan();
  }
}

var XLM_RATES = {
  AUD:{ symbol:'A$',   rate:0.29   }, BDT:{ symbol:'৳',   rate:20.9  },
  BHD:{ symbol:'BD',   rate:0.071  }, BRL:{ symbol:'R$',  rate:0.98  },
  CAD:{ symbol:'C$',   rate:0.26   }, CNY:{ symbol:'¥',   rate:1.38  },
  EGP:{ symbol:'E£',   rate:6.17   }, EUR:{ symbol:'€',   rate:0.174 },
  GBP:{ symbol:'£',    rate:0.149  }, GHS:{ symbol:'GH₵', rate:2.72  },
  INR:{ symbol:'₹',    rate:15.83  }, IDR:{ symbol:'Rp',  rate:3040  },
  IRR:{ symbol:'﷼',   rate:8073   }, IQD:{ symbol:'IQD', rate:249   },
  ILS:{ symbol:'₪',    rate:0.697  }, JPY:{ symbol:'¥',   rate:29.3  },
  JOD:{ symbol:'JD',   rate:0.135  }, KZT:{ symbol:'₸',   rate:87    },
  KES:{ symbol:'KSh',  rate:24.5   }, KWD:{ symbol:'KD',  rate:0.0586},
  MYR:{ symbol:'RM',   rate:0.894  }, MXN:{ symbol:'MX$', rate:3.17  },
  NGN:{ symbol:'₦',    rate:309    }, NOK:{ symbol:'kr',  rate:2.03  },
  OMR:{ symbol:'RO',   rate:0.073  }, PKR:{ symbol:'₨',   rate:52.2  },
  PHP:{ symbol:'₱',    rate:11.58  }, QAR:{ symbol:'QR',  rate:0.692 },
  RUB:{ symbol:'₽',    rate:17.4   }, SAR:{ symbol:'SR',  rate:0.712 },
  SGD:{ symbol:'S$',   rate:0.256  }, SOS:{ symbol:'Sh',  rate:108   },
  ZAR:{ symbol:'R',    rate:3.48   }, KRW:{ symbol:'₩',   rate:253   },
  LKR:{ symbol:'₨',    rate:58.6   }, SEK:{ symbol:'kr',  rate:2.06  },
  CHF:{ symbol:'CHF',  rate:0.169  }, TWD:{ symbol:'NT$', rate:6.02  },
  TZS:{ symbol:'TSh',  rate:491    }, THB:{ symbol:'฿',   rate:6.81  },
  TND:{ symbol:'DT',   rate:0.598  }, TRY:{ symbol:'₺',   rate:6.17  },
  AED:{ symbol:'AED',  rate:0.697  }, USD:{ symbol:'$',   rate:0.19  },
  VND:{ symbol:'₫',    rate:4830   }, YER:{ symbol:'YR',  rate:47.5  }
};
var COUNTRY_TO_CUR = {
  'Australia':'AUD','Bahrain':'BHD','Bangladesh':'BDT','Brazil':'BRL',
  'Canada':'CAD','China':'CNY','Egypt':'EGP','France':'EUR','Germany':'EUR',
  'Ghana':'GHS','India':'INR','Indonesia':'IDR','Iran':'IRR','Iraq':'IQD',
  'Israel':'ILS','Italy':'EUR','Japan':'JPY','Jordan':'JOD','Kazakhstan':'KZT',
  'Kenya':'KES','Kuwait':'KWD','Malaysia':'MYR','Mexico':'MXN','Nigeria':'NGN',
  'Norway':'NOK','Oman':'OMR','Pakistan':'PKR','Philippines':'PHP','Qatar':'QAR',
  'Russia':'RUB','Saudi Arabia':'SAR','Singapore':'SGD','Somalia':'SOS',
  'South Africa':'ZAR','South Korea':'KRW','Spain':'EUR','Sri Lanka':'LKR',
  'Sweden':'SEK','Switzerland':'CHF','Taiwan':'TWD','Tanzania':'TZS',
  'Thailand':'THB','Tunisia':'TND','Turkey':'TRY','UAE':'AED',
  'United Kingdom':'GBP','United States':'USD','Vietnam':'VND','Yemen':'YER'
};

function getUserCurrency() {
  var country = (STATE.user && STATE.user.country) ? STATE.user.country : '';
  var name    = country.replace(/^\S+\s*/, '').trim();  // strip flag emoji
  var code    = COUNTRY_TO_CUR[name] || 'USD';
  return XLM_RATES[code] || XLM_RATES['USD'];
}

var _SEND_CONV_CACHE_MS = 25000;
var _sendConvCache   = { cur: null, rate: null, ts: 0 };
var _sendConvTimer   = null;
var _sendConvToken   = 0;
var _sendConvPollId  = null;

function _startSendConvAutoRefresh() {
  _stopSendConvAutoRefresh();
  _sendConvPollId = setInterval(function () {
    var amt = parseFloat((document.getElementById('sendAmount') || {}).value) || 0;
    if (amt > 0) { _renderLiveSendConversion(); }
  }, _SEND_CONV_CACHE_MS);
}

function _stopSendConvAutoRefresh() {
  if (_sendConvPollId) { clearInterval(_sendConvPollId); _sendConvPollId = null; }
}

var _sendPreviewTimer = null;
var _sendPreviewSeq = 0;

var SEND_PREVIEW_MESSAGES = {
  'self-send':            'You cannot send to yourself',
  'insufficient-balance': 'Insufficient balance',
  'contract-paused':      'Settlement is paused right now',
  'over-cap':             'Amount is above the allowed limit',
  'invalid-amount':       'Invalid amount',
  'already-settled':      'This request was already recorded'
};

function setSendPreview(text, tone) {
  var row = document.getElementById('sendPreviewRow');
  var val = document.getElementById('sendPreviewVal');
  if (!row || !val) return;
  if (!text) { row.style.display = 'none'; val.textContent = ''; return; }
  val.textContent = text;
  val.style.color = tone === 'ok' ? 'var(--success)' : tone === 'bad' ? 'var(--danger)' : 'var(--text-muted)';
  row.style.display = '';
}

function refreshSendPreview() {
  clearTimeout(_sendPreviewTimer);
  var seq = ++_sendPreviewSeq;
  var recipient = normalizeStellarPublicKey((document.getElementById('sendRecipient') || {}).value || '');
  var amt = parseFloat((document.getElementById('sendAmount') || {}).value);
  var signedIn = typeof auth !== 'undefined' && auth.currentUser && STATE && STATE.uid;
  if (!recipient || !isFinite(amt) || amt <= 0 || !navigator.onLine || !signedIn) { setSendPreview(''); return; }
  setSendPreview('Checking…', 'muted');
  _sendPreviewTimer = setTimeout(async function () {
    try {
      var token = await auth.currentUser.getIdToken();
      var resp = await fetch(API_BASE + '/api/settlement-preview', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipientId: recipient, amount: amt.toFixed(7) })
      });
      var data = await resp.json().catch(function () { return {}; });
      if (seq !== _sendPreviewSeq) return;
      if (!resp.ok) { setSendPreview(''); return; }
      if (data.ok) {
        setSendPreview('Ready · est. network fee ' + data.estimatedFeeXlm + ' XLM' + (data.sponsored ? ' · sponsored' : ''), 'ok');
        return;
      }
      var msg = SEND_PREVIEW_MESSAGES[data.code];
      setSendPreview(msg || 'Check could not be completed', msg ? 'bad' : 'muted');
    } catch (e) {
      if (seq === _sendPreviewSeq) setSendPreview('');
    }
  }, 600);
}

function updateXlmConversion() {
  refreshSendPreview();
  var el  = document.getElementById('xlmConversionDisplay');
  if (!el) return;
  var amt = parseFloat(document.getElementById('sendAmount').value) || 0;
  if (!amt || amt <= 0) { el.textContent = ''; return; }

  el.innerHTML = '<span style="opacity:0.6;">Loading rate…</span>';

  clearTimeout(_sendConvTimer);
  _sendConvTimer = setTimeout(function(){ _renderLiveSendConversion(); }, 350);
}

async function _renderLiveSendConversion() {
  var el = document.getElementById('xlmConversionDisplay');
  if (!el) return;
  var myToken = ++_sendConvToken;

  var cfg      = _getCountryConfig(STATE.user && STATE.user.country); // { coin, sym, cur }
  var fallback = XLM_RATES[cfg.cur.toUpperCase()] || getUserCurrency(); // static last-resort rate
  var now      = Date.now();
  var rate     = null;

  if (_sendConvCache.cur === cfg.cur && (now - _sendConvCache.ts) < _SEND_CONV_CACHE_MS) {
    rate = _sendConvCache.rate;
  } else {
    try {
      var rc = new AbortController();
      var rt = setTimeout(function(){ rc.abort(); }, 6000);
      var resp = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=stellar&vs_currencies=' + cfg.cur, { signal: rc.signal });
      clearTimeout(rt);
      if (resp.ok) {
        var data = await resp.json();
        rate = (data.stellar && data.stellar[cfg.cur]) ? parseFloat(data.stellar[cfg.cur]) : null;
      }
    } catch(_e) {}
    if (rate === null) {
      try {
        var rc2  = new AbortController();
        var rt2  = setTimeout(function(){ rc2.abort(); }, 6000);
        var cur2 = cfg.cur.toUpperCase();
        var resp2 = await fetch('https://min-api.cryptocompare.com/data/price?fsym=XLM&tsyms=' + cur2, { signal: rc2.signal });
        clearTimeout(rt2);
        if (resp2.ok) {
          var data2 = await resp2.json();
          rate = data2[cur2] ? parseFloat(data2[cur2]) : null;
        }
      } catch(_e2) {}
    }
    if (rate !== null) { _sendConvCache = { cur: cfg.cur, rate: rate, ts: now }; }
  }

  if (myToken !== _sendConvToken) return; // a newer request superseded this one

  var liveAmt = parseFloat(document.getElementById('sendAmount').value) || 0;
  if (!liveAmt || liveAmt <= 0) { el.textContent = ''; return; }

  var usedFallback = false;
  if (rate === null) { rate = fallback.rate; usedFallback = true; }

  var total     = liveAmt * rate;
  var formatted = total >= 1000 ? total.toLocaleString('en',{maximumFractionDigits:2}) : total.toFixed(2);
  var tag       = usedFallback ? 'approx., offline' : 'estimated';
  el.innerHTML = '<span style="color:var(--success);">≈ ' + cfg.sym + formatted + '</span> <span style="opacity:0.6;font-size:11px;">(' + tag + ')</span>';
}

function nextRegStep() {
  var first  = document.getElementById('regFirst').value.trim();
  var last   = document.getElementById('regLast').value.trim();
  var phone  = document.getElementById('regPhone').value.trim();
  var email  = document.getElementById('regEmail').value.trim();

  var ok = true;
  if (!first)  { document.getElementById('regFirst').classList.add('error'); ok = false; }
  if (!last)   { document.getElementById('regLast').classList.add('error');  ok = false; }
  var phoneError = phone ? validateRegPhone(phone) : '';
  if (!phone || phoneError) { document.getElementById('regPhone').classList.add('error'); ok = false; }
  if (!email || !email.includes('@')) { document.getElementById('regEmail').classList.add('error'); ok = false; }
  if (!ok) { showAlert('red', phoneError ? '⚠️ ' + phoneError : '⚠️ Please fill in all Personal Information fields correctly'); return; }

  document.getElementById('regStep1').style.display = 'none';
  document.getElementById('regStep2').style.display = 'block';

  var dot2 = document.getElementById('regDot2');
  var line  = document.getElementById('regLine');
  if (dot2) { dot2.style.background = 'var(--primary)'; dot2.style.color = '#fff'; }
  if (line) line.style.width = '100%';
}

function prevRegStep() {
  document.getElementById('regStep2').style.display = 'none';
  document.getElementById('regStep1').style.display = 'block';

  var dot2 = document.getElementById('regDot2');
  var line  = document.getElementById('regLine');
  if (dot2) { dot2.style.background = 'var(--border)'; dot2.style.color = 'var(--text-muted)'; }
  if (line) line.style.width = '0%';
}

function saveSession() {
  try {
    var walletSession = {
      publicKey:       STATE.wallet && STATE.wallet.publicKey || '',
      xlmBalance:      STATE.wallet && STATE.wallet.xlmBalance || 0,
      contractAddress: STATE.wallet && STATE.wallet.contractAddress || ''
    };
    var data = {
      isLoggedIn:         STATE.isLoggedIn,
      uid:                STATE.uid,
      user:               STATE.user,
      balance:            STATE.balance,
      vaultLocked:        STATE.vaultLocked,
      vaultUsesTotal:     STATE.vaultUsesTotal,
      vaultUsesRemaining: STATE.vaultUsesRemaining,
      trustScore:         STATE.trustScore,
      monoCounter:        STATE.monoCounter,
      goodTxCount:        STATE.goodTxCount,
      memberSince:        STATE.memberSince,
      wallet:             walletSession,
      wallets:            STATE.wallets,
      activeWalletIndex:  STATE.activeWalletIndex,
      transactions:       dedupeTransactions(STATE.transactions),
      noncePool:          STATE.noncePool,
      usedNonces:         STATE.usedNonces,
      syncedNonces:       STATE.syncedNonces,
      nonceLog:           STATE.nonceLog.slice(-50)
    };
    sessionStorage.setItem('omnipay_session', JSON.stringify(data));
    if (STATE.wallet && STATE.wallet.secretKey) sessionStorage.setItem('omnipay_wk', STATE.uid + '|' + STATE.wallet.secretKey);
  } catch(e) {}
}

function restoreSession() {
  try {
    var raw = sessionStorage.getItem('omnipay_session');
    if (!raw) return false;
    var d = JSON.parse(raw);
    if (!auth || !auth.currentUser) return false;
    if (!d || !d.isLoggedIn || d.uid !== auth.currentUser.uid) {
      sessionStorage.removeItem('omnipay_session');
      sessionStorage.removeItem('omnipay_wk');
      return false;
    }
    STATE.isLoggedIn         = true;
    STATE.uid                = d.uid                || null;
    STATE.user               = d.user               || STATE.user;
    STATE.balance            = d.balance            != null ? d.balance : 2500;
    STATE.vaultLocked        = d.vaultLocked        != null ? d.vaultLocked : 0;
    STATE.vaultUsesTotal     = d.vaultUsesTotal     || 1;
    STATE.vaultUsesRemaining = d.vaultUsesRemaining || 1;
    STATE.trustScore         = d.trustScore         != null ? d.trustScore : 5;
    STATE.monoCounter        = d.monoCounter        || 0;
    STATE.goodTxCount        = d.goodTxCount        || 0;
    STATE.memberSince        = d.memberSince        || '';
    STATE.wallet             = d.wallet             || STATE.wallet;
    STATE.wallet.secretKey   = '';
    try {
      var kept = String(sessionStorage.getItem('omnipay_wk') || '');
      var sep = kept.indexOf('|');
      if (sep > 0 && kept.slice(0, sep) === d.uid) STATE.wallet.secretKey = kept.slice(sep + 1);
    } catch (e) {}
    STATE.wallets            = Array.isArray(d.wallets)       ? d.wallets       : [];
    STATE.activeWalletIndex  = d.activeWalletIndex  != null   ? d.activeWalletIndex : 0;
    STATE.transactions       = dedupeTransactions(d.transactions);
    STATE.noncePool          = Array.isArray(d.noncePool)    ? d.noncePool    : [1,2,3,4,5,6,7,8,9,10];
    STATE.usedNonces         = Array.isArray(d.usedNonces)   ? d.usedNonces   : [];
    STATE.syncedNonces       = Array.isArray(d.syncedNonces) ? d.syncedNonces : [];
    STATE.nonceLog           = Array.isArray(d.nonceLog)     ? d.nonceLog     : [];
    setTimeout(startInboxListener, 0);
    return true;
  } catch(e) { return false; }
}

function quickSend() {
  navTo('pay');
  setTimeout(function(){
    var want = isEffectivelyOnline() ? 'send' : 'sms';
    var tab = document.querySelector('.pay-tab[data-pay-tab="' + want + '"]');
    if (tab) switchPayTab(want, tab);
  }, 60);
}

function simulateReceive() {
  var senders = ['Maria Santos', 'Jose Reyes', 'Ana Cruz', 'Pedro Lopez', 'Liza Tan'];
  var sender  = senders[Math.floor(Math.random() * senders.length)];
  var amt     = Math.floor(Math.random() * 500) + 50;
  STATE.balance += amt;
  STATE.transactions.unshift({
    id: 'rx-' + Date.now(),
    type: 'receive',
    name: sender,
    amount: amt,
    status: 'synced',
    mode: 'online',
    note: 'Received from ' + sender,
    ts: Date.now(),
    icon: '📲'
  });
  saveSession();
  closeModal('receiveModal');
  showAlert('success', '💰 Received ₱' + amt.toFixed(2) + ' from ' + sender + '!');
  renderHome();
  renderHistory();
}

function showWalletManagerModal() {
  if (!STATE.isLoggedIn) { showAlert('orange','⚠️ Please log in first'); return; }
  renderWalletList();
  showModal('walletManagerModal');
}

async function fetchWalletBalance(publicKey) {
  try {
    var r = await fetch('https://horizon-testnet.stellar.org/accounts/' + publicKey);
    if (!r.ok) return null;
    var d = await r.json();
    var native = (d.balances || []).find(function(b){ return b.asset_type === 'native'; });
    return native ? parseFloat(native.balance) : 0;
  } catch(e) { return null; }
}

function renderWalletList() {
  var container = document.getElementById('walletListContainer');
  if (!container) return;
  if (!STATE.wallets || STATE.wallets.length === 0) {
    container.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-muted);font-size:13px;">No wallets saved yet.</div>';
    return;
  }
  container.innerHTML = STATE.wallets.map(function(w, i) {
    var isActive = i === STATE.activeWalletIndex;
    var shortKey = w.publicKey ? (w.publicKey.substring(0,8) + '…' + w.publicKey.slice(-6)) : 'Unknown';
    var balText  = w.xlmBalance != null ? parseFloat(w.xlmBalance).toLocaleString('en',{minimumFractionDigits:4}) + ' XLM' : '— XLM';
    return '<div class="wallet-item'+(isActive?' active':'')+'">'
      + '<div class="wallet-item-top">'
      + '<div class="wallet-item-label">'+safeText(w.label||'Wallet '+(i+1))+'</div>'
      + (isActive
          ? '<span class="wallet-item-badge">✓ Active</span>'
          : '<button class="wallet-setactive-btn" onclick="setActiveWallet('+i+')">Set Active</button>')
      + '</div>'
      + '<div class="wallet-item-key">'+safeText(shortKey)+'</div>'
      + '<div class="wallet-item-bottom">'
      + '<div class="wallet-item-balance">'+safeText(balText)+'</div>'
      + '<div class="wallet-item-actions">'
      + '<button class="wallet-action-btn" onclick="refreshWalletBalance('+i+')">🔄 Refresh</button>'
      + (i > 0 ? '<button class="wallet-action-btn danger" onclick="removeWallet('+i+')">🗑 Remove</button>' : '')
      + '</div></div>'
      + '<a class="wallet-item-explorer" href="https://stellar.expert/explorer/testnet/account/'+encodeURIComponent(String(w.publicKey||''))+'" target="_blank" rel="noopener noreferrer">⭐ View on Stellar Expert ›</a>'
      + '</div>';
  }).join('');
}

function setActiveWallet(idx) {
  if (idx < 0 || idx >= STATE.wallets.length) return;
  STATE.activeWalletIndex = idx;
  var w = STATE.wallets[idx];
  STATE.wallet.publicKey  = w.publicKey;
  STATE.wallet.xlmBalance = w.xlmBalance || STATE.wallet.xlmBalance;
  syncSpendableBalance();
  var heroEl = document.getElementById('heroBalance');
  if (heroEl) heroEl.textContent = STATE.wallet.xlmBalance.toLocaleString('en',{minimumFractionDigits:4,maximumFractionDigits:4});
  saveSession();
  renderWalletList();
  showAlert('success','✅ Active wallet switched to: ' + (w.label || 'Wallet '+(idx+1)));
}

async function refreshWalletBalance(idx) {
  var w = STATE.wallets[idx];
  if (!w || !w.publicKey) return;
  var bal = await fetchWalletBalance(w.publicKey);
  if (bal !== null) {
    STATE.wallets[idx].xlmBalance = bal;
    if (idx === STATE.activeWalletIndex) { STATE.wallet.xlmBalance = bal; syncSpendableBalance(); }
    saveSession();
    renderWalletList();
    showAlert('success', '🔄 Balance refreshed: ' + bal.toFixed(4) + ' XLM');
  } else {
    showAlert('orange', '⚠️ Could not fetch balance — check your connection');
  }
}

function removeWallet(idx) {
  if (idx === 0) { showAlert('red','❌ Cannot remove the primary wallet'); return; }
  var label = STATE.wallets[idx].label || ('Wallet ' + (idx + 1));
  STATE.wallets.splice(idx, 1);
  if (STATE.activeWalletIndex >= STATE.wallets.length) {
    STATE.activeWalletIndex = 0;
    STATE.wallet.publicKey  = STATE.wallets[0].publicKey;
    STATE.wallet.xlmBalance = STATE.wallets[0].xlmBalance || STATE.wallet.xlmBalance;
    syncSpendableBalance();
  }
  saveSession();
  renderWalletList();
  showAlert('success','🗑 ' + label + ' removed');
}

async function addNewWallet() {
  var addressInput = document.getElementById('newWalletAddress');
  var labelInput   = document.getElementById('newWalletLabel');
  var address = (addressInput.value || '').trim();
  var label   = (labelInput.value || '').trim() || ('Wallet ' + (STATE.wallets.length + 1));

  if (!address) { addressInput.classList.add('error'); showAlert('red','⚠️ Enter a Stellar public key'); return; }
  address = normalizeStellarPublicKey(address);
  addressInput.value = address;
  if (!isValidStellarPublicKey(address)) { addressInput.classList.add('error'); showAlert('red','❌ ' + stellarAddressError(address)); return; }

  var dup = STATE.wallets.find(function(w){ return w.publicKey === address; });
  if (dup) { addressInput.classList.add('error'); showAlert('orange','⚠️ This wallet address is already in your list'); return; }

  var btn = document.getElementById('addWalletBtn');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Checking…'; }

  var bal = await fetchWalletBalance(address);

  STATE.wallets.push({
    publicKey:  address,
    label:      label,
    xlmBalance: bal !== null ? bal : 0,
    addedAt:    Date.now()
  });

  addressInput.value = '';
  labelInput.value   = '';
  saveSession();
  renderWalletList();

  if (btn) { btn.disabled = false; btn.textContent = '⭐ Add Wallet'; }
  showAlert('success', '✅ Wallet added! Balance: ' + (bal !== null ? bal.toFixed(4) + ' XLM' : '0 XLM (not funded on testnet)'));
}

document.getElementById('loginPass').addEventListener('keydown', function(e){ if (e.key==='Enter') doLogin(); });
document.getElementById('loginUser').addEventListener('keydown', function(e){ if (e.key==='Enter') document.getElementById('loginPass').focus(); });

var SESSION_RESTORED = false;

window.addEventListener('DOMContentLoaded', function(){
  initTheme();
  initConnectivity();
  updateFreighterUI();
  if (db) {
    setFbStatus('connected','🟢 Firebase connected');
  } else {
    setFbStatus('error','⚠️ Firebase offline');
  }
  setTimeout(autoCheckFreighter, 800);
  if (restoreSession()) {
    SESSION_RESTORED = true;
    document.getElementById('bottomNav').style.display = 'flex';
    renderHome();
    navTo('home');
  } else {
    renderHome();
  }

  if (auth) {
    auth.onAuthStateChanged(function(user) {
      if (!user || STATE.isLoggedIn) return;
      if (restoreSession()) {
        SESSION_RESTORED = true;
        document.getElementById('bottomNav').style.display = 'flex';
        renderHome();
        navTo('home');
      }
    });
  }
});

setTimeout(function(){
  if (!SESSION_RESTORED) { goTo('login'); }
}, 3600);

/* OmniCard authentication prototype */
var OMNICARD_STATE = {
  status: 'not-paired',
  cardId: '',
  publicKey: '',
  lastAuth: '',
  nonce: '',
  signature: '',
  verified: false
};

function getOmniCardState() {
  if (OMNICARD_STATE.status === 'ready') return { label: 'Ready', helper: 'Your card is ready to authenticate a payment.', className: 'ready' };
  if (OMNICARD_STATE.status === 'paired') return { label: 'Paired', helper: 'Card paired successfully. Run the demo when ready.', className: 'paired' };
  return { label: 'Not paired', helper: 'Pair an OmniCard to enable authentication.', className: 'not-paired' };
}

function setOmniCardText(id, value) {
  var el = document.getElementById(id);
  if (el) el.textContent = value;
}

function shortOmniValue(value, start, end) {
  var text = String(value || '');
  return text.length > (start + end + 1) ? text.slice(0, start) + '…' + text.slice(-end) : text;
}

function randomOmniHex(length) {
  var output = '';
  var bytes = new Uint8Array(Math.ceil(length / 2));
  if (window.crypto && window.crypto.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (var i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  for (var j = 0; j < bytes.length; j++) output += bytes[j].toString(16).padStart(2, '0');
  return output.slice(0, length).toUpperCase();
}

function updateOmniCardUI() {
  var state = getOmniCardState();
  var card = document.getElementById('omniCardStatusCard');
  if (card) card.setAttribute('data-status', state.className);
  setOmniCardText('omniCardStatus', state.label);
  setOmniCardText('omniCardStatusLabel', state.label);
  setOmniCardText('omniCardStatusHelper', state.helper);
  setOmniCardText('homeOmniCardStatus', state.label);
  setOmniCardText('omniCardId', OMNICARD_STATE.cardId ? OMNICARD_STATE.cardId : '—');
  setOmniCardText('omniCardPublicKey', OMNICARD_STATE.publicKey ? shortOmniValue(OMNICARD_STATE.publicKey, 10, 8) : '—');
  setOmniCardText('omniCardLastAuth', OMNICARD_STATE.lastAuth || 'No authentication yet');
  setOmniCardText('omniCardNonce', OMNICARD_STATE.nonce || '—');
  setOmniCardText('omniCardVerification', OMNICARD_STATE.verified ? 'Verified' : 'Pending');
  setOmniCardText('omniChallengePreview', OMNICARD_STATE.cardId ? 'OMNI-' + OMNICARD_STATE.cardId.slice(-6) + ' · payment challenge' : 'Pair your card to generate a challenge');

  var verification = document.getElementById('omniCardVerification');
  if (verification) verification.className = OMNICARD_STATE.verified ? 'verification-success' : 'verification-pending';
  var result = document.getElementById('omniVerificationResult');
  if (result) result.setAttribute('data-state', OMNICARD_STATE.verified ? 'success' : 'pending');
  var pairButton = document.getElementById('pairOmniCardBtn');
  if (pairButton) {
    pairButton.textContent = state.className === 'not-paired' ? 'Pair OmniCard' : 'Reset pairing';
    pairButton.className = state.className === 'ready' ? 'btn btn-outline btn-block' : 'btn btn-primary btn-block';
  }
  var authenticateButton = document.getElementById('authenticatePaymentBtn');
  if (authenticateButton) authenticateButton.disabled = state.className === 'not-paired';
  var copyButton = document.getElementById('copyOmniCardKeyBtn');
  if (copyButton) copyButton.disabled = !OMNICARD_STATE.publicKey;
}

function pairOmniCard() {
  if (OMNICARD_STATE.status !== 'not-paired') {
    OMNICARD_STATE = { status: 'not-paired', cardId: '', publicKey: '', lastAuth: '', nonce: '', signature: '', verified: false };
    updateOmniCardUI();
    showAlert('yellow', 'OmniCard pairing reset.');
    return;
  }

  var button = document.getElementById('pairOmniCardBtn');
  if (button) { button.disabled = true; button.textContent = 'Pairing OmniCard…'; }
  var card = document.getElementById('omniCardStatusCard');
  if (card) card.setAttribute('data-status', 'pairing');

  setTimeout(function() {
    OMNICARD_STATE.status = 'paired';
    OMNICARD_STATE.cardId = 'OC-' + randomOmniHex(8);
    OMNICARD_STATE.publicKey = 'pk_omnicard_' + randomOmniHex(40).toLowerCase();
    OMNICARD_STATE.verified = false;
    updateOmniCardUI();
    showAlert('success', 'OmniCard paired successfully.');
  }, 850);
}

async function createOmniSignature(payload) {
  var input = String(payload);
  if (window.crypto && window.crypto.subtle && window.TextEncoder) {
    var digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    return Array.from(new Uint8Array(digest)).map(function(byte) {
      return byte.toString(16).padStart(2, '0');
    }).join('').toUpperCase();
  }
  return randomOmniHex(32);
}

async function authenticateOmniCardPayment() {
  if (OMNICARD_STATE.status === 'not-paired') {
    showAlert('orange', 'Pair your OmniCard first.');
    return;
  }
  var merchant = (document.getElementById('omniMerchant').value || '').trim() || 'Omni Market';
  var amount = parseFloat(document.getElementById('omniAmount').value);
  if (!isFinite(amount) || amount <= 0) {
    showAlert('orange', 'Enter a valid payment amount.');
    return;
  }

  var button = document.getElementById('authenticatePaymentBtn');
  var result = document.getElementById('omniVerificationResult');
  if (button) { button.disabled = true; button.textContent = 'Verifying challenge…'; }
  if (result) result.setAttribute('data-state', 'checking');
  setOmniCardText('omniVerificationText', 'Checking nonce and signature…');
  OMNICARD_STATE.status = 'paired';
  updateOmniCardUI();

  var nonce = 'N-' + Date.now().toString(36).toUpperCase() + '-' + randomOmniHex(4);
  var signature = await createOmniSignature([OMNICARD_STATE.cardId, merchant, amount.toFixed(2), nonce].join('|'));
  OMNICARD_STATE.nonce = nonce;
  OMNICARD_STATE.signature = signature;
  OMNICARD_STATE.lastAuth = new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  OMNICARD_STATE.verified = true;
  OMNICARD_STATE.status = 'ready';
  updateOmniCardUI();
  setOmniCardText('omniVerificationText', 'Payment challenge verified for ' + merchant + ' · ₱' + amount.toFixed(2));
  var resultIcon = document.querySelector('.verification-result-icon');
  if (resultIcon) resultIcon.textContent = '✓';
  if (button) { button.disabled = false; button.textContent = 'Authenticate payment'; }
  showAlert('success', 'Payment authenticated. Nonce and signature verified.');
}

function copyOmniCardKey() {
  if (!OMNICARD_STATE.publicKey) return;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(OMNICARD_STATE.publicKey).then(function() {
      showAlert('success', 'Public key copied.');
    }).catch(function() {
      showAlert('yellow', 'Copy the public key manually.');
    });
  }
}

function showOmniLinkDetails() {
  showAlert('yellow', 'OmniLink connects the card device, merchant challenge, and verification service.');
}

function renderVault() {
  updateOmniCardUI();
}


if ('serviceWorker' in navigator) {
  window.addEventListener('load', function(){
    navigator.serviceWorker.register('sw.js').catch(function(){});
  });
}

/* ---------- Mobile number (registration) ---------- */
var PH_PHONE_PREFIX = '+63 9';

function isRegPhilippines() {
  var sel = document.getElementById('regCountry');
  return !!sel && /philippines/i.test(sel.value || '');
}

function formatPhPhone(raw) {
  var digits = String(raw || '').replace(/\D/g, '');
  if (digits.indexOf('63') === 0) digits = digits.slice(2);
  else if (digits.charAt(0) === '0') digits = digits.slice(1);
  if (digits.charAt(0) === '9') digits = digits.slice(1);
  var rest = digits.slice(0, 9);
  var out = PH_PHONE_PREFIX + rest.slice(0, 2);
  if (rest.length > 2) out += ' ' + rest.slice(2, 5);
  if (rest.length > 5) out += ' ' + rest.slice(5, 9);
  return out;
}

function onRegPhoneInput(el) {
  if (!el) return;
  var next;
  if (isRegPhilippines()) {
    next = formatPhPhone(el.value);
  } else {
    next = String(el.value || '').replace(/[^\d+\s()-]/g, '');
  }
  if (next !== el.value) el.value = next;
}

function onRegPhoneFocus(el) {
  if (!el || !isRegPhilippines()) return;
  setTimeout(function () {
    try { el.setSelectionRange(el.value.length, el.value.length); } catch (e) {}
  }, 0);
}

function syncRegPhoneToCountry() {
  var el = document.getElementById('regPhone');
  if (!el) return;
  if (isRegPhilippines()) {
    el.placeholder = '+63 9XX XXX XXXX';
    el.maxLength = 20;
    var current = String(el.value || '').replace(/\s/g, '');
    el.value = /^(\+?63|0?9)/.test(current) ? formatPhPhone(el.value) : PH_PHONE_PREFIX;
  } else {
    el.placeholder = 'e.g. +1 555 123 4567';
    el.maxLength = 24;
    if (String(el.value || '').trim() === PH_PHONE_PREFIX) el.value = '';
  }
}

function validateRegPhone(phone) {
  var value = String(phone || '').trim();
  if (isRegPhilippines()) {
    if (!/^\+63 9\d{2} \d{3} \d{4}$/.test(value)) return 'Enter your complete mobile number (+63 9XX XXX XXXX)';
    return '';
  }
  var digits = value.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return 'Enter a valid mobile number with country code';
  return '';
}

(function () {
  function initRegPhone() { syncRegPhoneToCountry(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initRegPhone);
  else initRegPhone();
})();

/* ---------- Recipient search ---------- */
var RECIPIENT_SEARCH = { timers: {}, seq: {} };

function recipientInitials(name) {
  var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  var first = parts[0].charAt(0);
  var last = parts.length > 1 ? parts[parts.length - 1].charAt(0) : '';
  return (first + last).toUpperCase();
}

function recipientShortKey(key) {
  var k = String(key || '');
  return k.length > 14 ? k.slice(0, 6) + '…' + k.slice(-6) : k;
}

async function fetchRecipientMatches(query) {
  if (!navigator.onLine) throw new Error('offline');
  if (!auth || !auth.currentUser) throw new Error('signed-out');
  var token = await auth.currentUser.getIdToken();
  var resp = await fetch(API_BASE + '/api/search-recipients?q=' + encodeURIComponent(query), {
    headers: { 'Authorization': 'Bearer ' + token }
  });
  if (!resp.ok) throw new Error('http-' + resp.status);
  var data = await resp.json();
  return { results: Array.isArray(data.results) ? data.results : [], selfMatch: !!data.selfMatch };
}

function recipientSearchError(err, offlineHint) {
  var msg = err && err.message;
  if (msg === 'offline') return offlineHint;
  if (msg === 'signed-out') return 'Sign in online to search for recipients.';
  if (msg === 'http-429') return 'Too many searches. Please wait a moment and try again.';
  return 'Search is unavailable right now. Please try again.';
}

function hideRecipientResults(boxId) {
  var box = document.getElementById(boxId);
  if (!box) return;
  box.innerHTML = '';
  box.style.display = 'none';
}

function renderRecipientResults(boxId, results, message, onPick) {
  var box = document.getElementById(boxId);
  if (!box) return;
  box.innerHTML = '';
  box.style.display = 'block';
  if (message) {
    var note = document.createElement('div');
    note.className = 'recipient-empty';
    note.textContent = message;
    box.appendChild(note);
  }
  results.forEach(function (r) {
    var displayName = r.name || r.username || 'OmniPay user';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'recipient-item';
    btn.setAttribute('role', 'option');

    var avatar = document.createElement('div');
    avatar.className = 'recipient-avatar';
    avatar.textContent = recipientInitials(displayName);

    var info = document.createElement('div');
    info.className = 'recipient-info';
    var nameEl = document.createElement('div');
    nameEl.className = 'recipient-name';
    nameEl.textContent = (r.isContact ? '★ ' : '') + displayName;
    var subEl = document.createElement('div');
    subEl.className = 'recipient-sub';
    var subParts = [];
    if (r.username) subParts.push('@' + r.username);
    if (r._realName && r._realName !== displayName) subParts.push(r._realName);
    if (r.phone) subParts.push(r.phone);
    subEl.textContent = subParts.join(' · ');
    info.appendChild(nameEl);
    info.appendChild(subEl);

    btn.appendChild(avatar);
    btn.appendChild(info);
    btn.addEventListener('click', function () { onPick(r); });
    box.appendChild(btn);
  });
}

function scheduleRecipientSearch(key, boxId, value, onPick, offlineHint) {
  clearTimeout(RECIPIENT_SEARCH.timers[key]);
  var q = String(value || '').trim();
  RECIPIENT_SEARCH.seq[key] = (RECIPIENT_SEARCH.seq[key] || 0) + 1;
  var saved = key === 'contactAdd' ? [] : contactMatches(q);
  if (q.length < 2) {
    if (saved.length) renderRecipientResults(boxId, saved, '', onPick);
    else hideRecipientResults(boxId);
    return;
  }
  var seq = RECIPIENT_SEARCH.seq[key];
  if (saved.length) renderRecipientResults(boxId, saved, '', onPick);
  RECIPIENT_SEARCH.timers[key] = setTimeout(async function () {
    if (!saved.length) renderRecipientResults(boxId, [], 'Searching…', onPick);
    try {
      var found = await fetchRecipientMatches(q);
      if (seq !== RECIPIENT_SEARCH.seq[key]) return;
      var results = mergeContactResults(saved, found.results);
      var emptyMsg = found.selfMatch
        ? 'That is your own account. Search for someone else to send to.'
        : 'No users found. Names need at least 3 letters, or try a username or mobile number.';
      renderRecipientResults(boxId, results, results.length ? '' : emptyMsg, onPick);
    } catch (err) {
      if (seq !== RECIPIENT_SEARCH.seq[key]) return;
      var errMsg = recipientSearchError(err, offlineHint);
      if (saved.length && err && err.message === 'offline') errMsg = 'You are offline. Showing saved contacts only.';
      renderRecipientResults(boxId, saved, errMsg, onPick);
    }
  }, 300);
}

function fillSendRecipientChip(name, sub, initials) {
  var wrap = document.getElementById('sendRecipientSearchWrap');
  var chip = document.getElementById('sendRecipientChip');
  var nameEl = document.getElementById('sendRecipientName');
  var subEl = document.getElementById('sendRecipientSub');
  var avatar = document.getElementById('sendRecipientAvatar');
  if (nameEl) nameEl.textContent = name;
  if (subEl) subEl.textContent = sub;
  if (avatar) avatar.textContent = initials;
  if (wrap) wrap.style.display = 'none';
  if (chip) chip.style.display = 'flex';
}

function onSendRecipientSearch(input) {
  if (input) input.classList.remove('error');
  scheduleRecipientSearch('send', 'sendRecipientResults', input ? input.value : '', pickSendRecipient, 'Search needs an internet connection.');
}

function pickSendRecipient(r) {
  var hidden = document.getElementById('sendRecipient');
  if (hidden) hidden.value = normalizeStellarPublicKey(r.walletPublic);
  var displayName = r.name || r.username || 'OmniPay user';
  var sub = (r.username ? '@' + r.username + ' · ' : '') + recipientShortKey(r.walletPublic);
  fillSendRecipientChip(displayName, sub, recipientInitials(displayName));
  hideRecipientResults('sendRecipientResults');
  STATE._sendPicked = r.username ? r : null;
  refreshSaveButtons();
  refreshSendPreview();
}

function resetSendRecipient() {
  var hidden = document.getElementById('sendRecipient');
  var search = document.getElementById('sendRecipientSearch');
  var wrap = document.getElementById('sendRecipientSearchWrap');
  var chip = document.getElementById('sendRecipientChip');
  if (hidden) hidden.value = '';
  if (search) { search.value = ''; search.classList.remove('error'); }
  if (chip) chip.style.display = 'none';
  if (wrap) wrap.style.display = '';
  RECIPIENT_SEARCH.seq.send = (RECIPIENT_SEARCH.seq.send || 0) + 1;
  hideRecipientResults('sendRecipientResults');
  STATE._sendPicked = null;
  refreshSaveButtons();
  refreshSendPreview();
}

function changeSendRecipient() {
  resetSendRecipient();
  var search = document.getElementById('sendRecipientSearch');
  if (search) search.focus();
}

function setSendRecipientFromAddress(address) {
  var addr = normalizeStellarPublicKey(address);
  var hidden = document.getElementById('sendRecipient');
  if (!hidden || !addr) return;
  hidden.value = addr;
  fillSendRecipientChip('Wallet address', recipientShortKey(addr), '⭐');
  refreshSendPreview();
  fetchRecipientMatches(addr).then(function (found) {
    if (hidden.value !== addr) return;
    var match = found.results.filter(function (r) { return r.walletPublic === addr; })[0];
    if (!match) return;
    var displayName = match.name || match.username || 'OmniPay user';
    fillSendRecipientChip(displayName, (match.username ? '@' + match.username + ' · ' : '') + recipientShortKey(addr), recipientInitials(displayName));
    STATE._sendPicked = match.username ? match : null;
    refreshSaveButtons();
  }).catch(function () {});
}

function onSmsRecipientSearch(input) {
  var typed = String(input ? input.value : '').trim().toLowerCase();
  if (STATE._smsPicked && String(STATE._smsPicked.username || '').toLowerCase() !== typed) {
    STATE._smsPicked = null;
    refreshSaveButtons();
  }
  scheduleRecipientSearch('sms', 'smsRecipientResults', input ? input.value : '', pickSmsRecipient, 'Search is unavailable offline. Type the username or mobile number instead.');
}

function pickSmsRecipient(r) {
  var input = document.getElementById('smsRecipient');
  if (input) input.value = r.username || '';
  hideRecipientResults('smsRecipientResults');
  STATE._smsPicked = r.username ? r : null;
  refreshSaveButtons();
}

function onSendRecipientFocus(input) {
  if (String(input ? input.value : '').trim().length < 2) onSendRecipientSearch(input);
}

function onSmsRecipientFocus(input) {
  if (String(input ? input.value : '').trim().length < 2) onSmsRecipientSearch(input);
}

/* ---------- Saved contacts ---------- */
var CONTACTS_KEY = 'omnipay_contacts_v1';
var CONTACTS_MAX = 200;
var CONTACTS = { syncing: false, lastSync: 0, filter: '', editing: '' };

function readContactStore() {
  try { return JSON.parse(localStorage.getItem(CONTACTS_KEY)) || {}; } catch (e) { return {}; }
}

function writeContactStore(map) {
  try { localStorage.setItem(CONTACTS_KEY, JSON.stringify(map)); } catch (e) {}
}

function getContactBucket() {
  var empty = { list: [], updatedAt: 0, syncedAt: 0, dirty: false };
  if (!STATE.uid) return empty;
  var bucket = readContactStore()[STATE.uid];
  if (!bucket || !Array.isArray(bucket.list)) return empty;
  return bucket;
}

function setContactBucket(bucket) {
  if (!STATE.uid) return;
  var map = readContactStore();
  map[STATE.uid] = bucket;
  writeContactStore(map);
}

function getContacts() {
  return getContactBucket().list.slice();
}

function contactDisplayName(c) {
  return c.nickname || c.name || c.username;
}

function sortContacts(list) {
  return list.sort(function (a, b) {
    return contactDisplayName(a).toLowerCase().localeCompare(contactDisplayName(b).toLowerCase());
  });
}

function findContact(username) {
  var u = String(username || '').trim().toLowerCase();
  if (!u) return null;
  var list = getContactBucket().list;
  for (var i = 0; i < list.length; i++) {
    if (String(list[i].username).toLowerCase() === u) return list[i];
  }
  return null;
}

function contactToResult(c) {
  return {
    uid: '',
    name: contactDisplayName(c),
    _realName: c.name || '',
    username: c.username,
    phone: '',
    walletPublic: c.walletPublic || '',
    isContact: true
  };
}

function contactMatches(q) {
  var needle = String(q || '').trim().toLowerCase();
  var list = sortContacts(getContacts());
  if (!needle) return list.slice(0, 6).map(contactToResult);
  return list.filter(function (c) {
    return [c.nickname, c.name, c.username].some(function (v) {
      return String(v || '').toLowerCase().indexOf(needle) !== -1;
    });
  }).map(contactToResult);
}

function mergeContactResults(saved, results) {
  var seen = {};
  saved.forEach(function (r) { seen[String(r.username).toLowerCase()] = true; });
  var extra = [];
  results.forEach(function (r) {
    var key = String(r.username || '').toLowerCase();
    if (key && seen[key]) return;
    var c = findContact(r.username);
    if (c) {
      var d = contactToResult(c);
      d.phone = r.phone || '';
      d.walletPublic = r.walletPublic || d.walletPublic;
      extra.push(d);
    } else {
      extra.push(r);
    }
  });
  return saved.concat(extra);
}

function commitContacts(list) {
  setContactBucket({ list: list, updatedAt: Date.now(), syncedAt: getContactBucket().syncedAt || 0, dirty: true });
  renderContactsList();
  refreshSaveButtons();
  syncContacts(true);
}

function saveContact(r) {
  if (!r || !r.username) return false;
  if (findContact(r.username)) return false;
  var list = getContacts();
  if (list.length >= CONTACTS_MAX) {
    showAlert('yellow', '⚠️ Your contact list is full (' + CONTACTS_MAX + ' max).');
    return false;
  }
  list.push({
    username: r.username,
    name: r._realName || r.name || '',
    nickname: '',
    walletPublic: r.walletPublic || '',
    addedAt: Date.now()
  });
  commitContacts(list);
  return true;
}

function refreshSaveButtons() {
  var sendBtn = document.getElementById('sendRecipientSave');
  var picked = STATE._sendPicked;
  if (sendBtn) {
    if (picked && picked.username) {
      var savedSend = !!findContact(picked.username);
      sendBtn.style.display = 'flex';
      sendBtn.textContent = savedSend ? '★' : '☆';
      sendBtn.classList.toggle('saved', savedSend);
      sendBtn.title = savedSend ? 'Saved to contacts' : 'Save to contacts';
      sendBtn.setAttribute('aria-label', sendBtn.title);
    } else {
      sendBtn.style.display = 'none';
    }
  }
  var smsBtn = document.getElementById('smsSaveContact');
  var smsPicked = STATE._smsPicked;
  if (smsBtn) {
    if (smsPicked && smsPicked.username && !findContact(smsPicked.username)) {
      smsBtn.style.display = 'inline-block';
      smsBtn.textContent = '☆ Save @' + smsPicked.username + ' to contacts';
    } else {
      smsBtn.style.display = 'none';
    }
  }
}

function saveSendRecipientContact() {
  var r = STATE._sendPicked;
  if (!r || !r.username) return;
  if (findContact(r.username)) { showAlert('yellow', '⭐ Already in your contacts'); return; }
  if (saveContact(r)) showAlert('success', '⭐ Saved to contacts');
}

function saveSmsRecipientContact() {
  var r = STATE._smsPicked;
  if (!r || !r.username) return;
  if (saveContact(r)) showAlert('success', '⭐ Saved to contacts');
}

async function contactsRequest(method, body) {
  if (!navigator.onLine) throw new Error('offline');
  if (!auth || !auth.currentUser) throw new Error('signed-out');
  var token = await auth.currentUser.getIdToken();
  var opts = { method: method, headers: { 'Authorization': 'Bearer ' + token } };
  if (body) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  var resp = await fetch(API_BASE + '/api/contacts', opts);
  if (!resp.ok) throw new Error('http-' + resp.status);
  return resp.json();
}

async function syncContacts(force) {
  if (CONTACTS.syncing || !STATE.isLoggedIn || !STATE.uid) return;
  if (!navigator.onLine || !auth || !auth.currentUser) return;
  if (!force && Date.now() - CONTACTS.lastSync < 60000) return;
  CONTACTS.syncing = true;
  var uid = STATE.uid;
  var again = false;
  try {
    var bucket = getContactBucket();
    if (bucket.dirty) {
      var saved = await contactsRequest('PUT', { contacts: bucket.list });
      if (STATE.uid !== uid) return;
      var cur = getContactBucket();
      if (cur.updatedAt === bucket.updatedAt) {
        setContactBucket({ list: cur.list, updatedAt: cur.updatedAt, syncedAt: Number(saved.updatedAt) || Date.now(), dirty: false });
      } else {
        again = true;
      }
    } else {
      var remote = await contactsRequest('GET');
      if (STATE.uid !== uid) return;
      var latest = getContactBucket();
      var remoteAt = Number(remote.updatedAt) || 0;
      if (!latest.dirty && latest.updatedAt === bucket.updatedAt && remoteAt > (latest.syncedAt || 0)) {
        setContactBucket({ list: Array.isArray(remote.contacts) ? remote.contacts : [], updatedAt: Date.now(), syncedAt: remoteAt, dirty: false });
        renderContactsList();
        refreshSaveButtons();
      }
    }
  } catch (err) {
  } finally {
    CONTACTS.syncing = false;
    CONTACTS.lastSync = Date.now();
  }
  if (again) syncContacts(true);
}

window.addEventListener('online', function () { syncContacts(true); });

document.addEventListener('click', function (e) {
  [['sendRecipientResults', 'sendRecipientSearch'], ['smsRecipientResults', 'smsRecipient']].forEach(function (p) {
    var box = document.getElementById(p[0]);
    var input = document.getElementById(p[1]);
    if (!box || box.style.display === 'none') return;
    if (box.contains(e.target) || e.target === input) return;
    if (input && String(input.value || '').trim().length >= 2) return;
    hideRecipientResults(p[0]);
  });
});

function renderContactsList() {
  var box = document.getElementById('contactsList');
  if (!box) return;
  var all = sortContacts(getContacts());
  var q = String(CONTACTS.filter || '').trim().toLowerCase();
  var list = !q ? all : all.filter(function (c) {
    return [c.nickname, c.name, c.username].some(function (v) {
      return String(v || '').toLowerCase().indexOf(q) !== -1;
    });
  });
  var countEl = document.getElementById('contactsCount');
  if (countEl) countEl.textContent = all.length ? all.length + (all.length === 1 ? ' saved contact' : ' saved contacts') : '';
  var filterWrap = document.getElementById('contactsFilterWrap');
  if (filterWrap) filterWrap.style.display = all.length ? '' : 'none';
  box.innerHTML = '';
  if (!list.length) {
    var empty = document.createElement('div');
    empty.className = 'contact-empty';
    empty.textContent = all.length
      ? 'No contacts match your search.'
      : 'No saved contacts yet. Tap “Add contact” while online, or tap the star when you pick a recipient.';
    box.appendChild(empty);
    return;
  }
  list.forEach(function (c) {
    var name = contactDisplayName(c);
    var row = document.createElement('div');
    row.className = 'contact-row';

    var main = document.createElement('button');
    main.type = 'button';
    main.className = 'contact-main';
    var avatar = document.createElement('div');
    avatar.className = 'recipient-avatar';
    avatar.textContent = recipientInitials(name);
    var info = document.createElement('div');
    info.className = 'recipient-info';
    var nameEl = document.createElement('div');
    nameEl.className = 'recipient-name';
    nameEl.textContent = name;
    var subEl = document.createElement('div');
    subEl.className = 'recipient-sub';
    var parts = ['@' + c.username];
    if (c.nickname && c.name) parts.push(c.name);
    subEl.textContent = parts.join(' · ');
    info.appendChild(nameEl);
    info.appendChild(subEl);
    main.appendChild(avatar);
    main.appendChild(info);
    main.setAttribute('aria-label', 'Pay ' + name);
    main.addEventListener('click', function () { useContact(c.username); });

    var edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'contact-edit';
    edit.textContent = '✏️';
    edit.setAttribute('aria-label', 'Edit ' + name);
    edit.addEventListener('click', function () { openContactEdit(c.username); });

    row.appendChild(main);
    row.appendChild(edit);
    box.appendChild(row);
  });
}

function onContactsFilter(input) {
  CONTACTS.filter = input ? input.value : '';
  renderContactsList();
}

function toggleContactAdd() {
  var box = document.getElementById('contactAddBox');
  if (!box) return;
  var open = box.style.display === 'none';
  box.style.display = open ? 'block' : 'none';
  if (open) {
    var input = document.getElementById('contactAddSearch');
    if (input) { input.value = ''; input.focus(); }
    hideRecipientResults('contactAddResults');
    if (!navigator.onLine) showAlert('yellow', '📴 Connect to the internet to add a new contact.');
  }
}

function onContactAddSearch(input) {
  scheduleRecipientSearch('contactAdd', 'contactAddResults', input ? input.value : '', pickContactAdd, 'Connect to the internet to add a new contact.');
}

function pickContactAdd(r) {
  if (!r || !r.username) return;
  if (findContact(r.username)) {
    showAlert('yellow', '⭐ Already in your contacts');
  } else if (saveContact(r)) {
    showAlert('success', '⭐ Contact saved');
  } else {
    return;
  }
  var input = document.getElementById('contactAddSearch');
  if (input) input.value = '';
  hideRecipientResults('contactAddResults');
  var box = document.getElementById('contactAddBox');
  if (box) box.style.display = 'none';
}

function openContactEdit(username) {
  var c = findContact(username);
  if (!c) return;
  CONTACTS.editing = c.username;
  var sub = document.getElementById('contactEditSub');
  if (sub) sub.textContent = '@' + c.username + (c.name ? ' · ' + c.name : '');
  var input = document.getElementById('contactNicknameInput');
  if (input) input.value = c.nickname || '';
  showModal('contactEditModal');
}

function saveContactEdit() {
  var input = document.getElementById('contactNicknameInput');
  var nickname = String(input ? input.value : '').trim().slice(0, 40);
  var target = String(CONTACTS.editing || '').toLowerCase();
  if (!target) return;
  var list = getContacts().map(function (c) {
    if (String(c.username).toLowerCase() !== target) return c;
    return { username: c.username, name: c.name, nickname: nickname, walletPublic: c.walletPublic, addedAt: c.addedAt };
  });
  commitContacts(list);
  closeModal('contactEditModal');
  showAlert('success', '✅ Contact updated');
}

function removeContactFromEdit() {
  var target = String(CONTACTS.editing || '').toLowerCase();
  if (!target) return;
  var list = getContacts().filter(function (c) { return String(c.username).toLowerCase() !== target; });
  commitContacts(list);
  closeModal('contactEditModal');
  showAlert('success', '🗑️ Contact removed');
}

function useContact(username) {
  var c = findContact(username);
  if (!c) return;
  var useSms = !navigator.onLine || !isEffectivelyOnline() || STATE.offlineMode;
  if (!useSms && !c.walletPublic) useSms = true;
  navTo('pay');
  var want = useSms ? 'SMS Pay' : 'Send';
  var tabs = document.querySelectorAll('.pay-tab');
  for (var i = 0; i < tabs.length; i++) {
    if (tabs[i].textContent.indexOf(want) !== -1) { switchPayTab(useSms ? 'sms' : 'send', tabs[i]); break; }
  }
  if (useSms) {
    var input = document.getElementById('smsRecipient');
    if (input) input.value = c.username;
    STATE._smsPicked = contactToResult(c);
    hideRecipientResults('smsRecipientResults');
    refreshSaveButtons();
  } else {
    pickSendRecipient(contactToResult(c));
  }
}

(function initScrollRows() {
  function setup(el) {
    if (!el || el._scrollRowReady) return;
    el._scrollRowReady = true;
    var down = false, moved = false, startX = 0, startLeft = 0;

    function update() {
      var max = el.scrollWidth - el.clientWidth;
      el.classList.toggle('fade-left', el.scrollLeft > 4);
      el.classList.toggle('fade-right', max > 4 && el.scrollLeft < max - 4);
    }

    el.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);

    el.addEventListener('wheel', function (e) {
      var max = el.scrollWidth - el.clientWidth;
      if (max <= 0 || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      var next = el.scrollLeft + e.deltaY;
      if (next < 0 || next > max) return;
      el.scrollLeft = next;
      e.preventDefault();
    }, { passive: false });

    el.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'touch') return;
      down = true; moved = false; startX = e.clientX; startLeft = el.scrollLeft;
    });
    window.addEventListener('pointermove', function (e) {
      if (!down) return;
      var dx = e.clientX - startX;
      if (Math.abs(dx) > 4) moved = true;
      if (moved) el.scrollLeft = startLeft - dx;
    });
    window.addEventListener('pointerup', function () { down = false; });
    el.addEventListener('click', function (e) {
      if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; }
    }, true);

    update();
    setTimeout(update, 300);
  }

  function run() {
    document.querySelectorAll('.settings-tabs, .filter-row').forEach(setup);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
  window.addEventListener('load', run);
})();

var HOME_BALANCE = { visible: false, ready: false };

function maskBalanceText(text) {
  return String(text).replace(/\d[\d.,]*/g, '****');
}

function syncBalanceEl(el) {
  var current = el.textContent;
  if (current === el._shown) return;
  el._real = current;
  var shown = HOME_BALANCE.visible ? current : maskBalanceText(current);
  el._shown = shown;
  if (el.textContent !== shown) el.textContent = shown;
}

function renderHomeBalanceMask() {
  document.querySelectorAll('[data-bal-mask]').forEach(function(el) {
    if (typeof el._real !== 'string') el._real = el.textContent;
    var shown = HOME_BALANCE.visible ? el._real : maskBalanceText(el._real);
    el._shown = shown;
    if (el.textContent !== shown) el.textContent = shown;
  });
  var btn = document.getElementById('balanceToggleBtn');
  if (btn) {
    btn.textContent = HOME_BALANCE.visible ? '🙈' : '👁';
    btn.setAttribute('aria-label', HOME_BALANCE.visible ? 'Hide balance' : 'Show balance');
    btn.setAttribute('aria-pressed', HOME_BALANCE.visible ? 'true' : 'false');
  }
}

function toggleHomeBalance() {
  HOME_BALANCE.visible = !HOME_BALANCE.visible;
  renderHomeBalanceMask();
}

function resetHomeBalance() {
  if (!HOME_BALANCE.visible) return;
  HOME_BALANCE.visible = false;
  renderHomeBalanceMask();
}

(function initHomeBalanceMask() {
  function run() {
    if (HOME_BALANCE.ready) return;
    var els = document.querySelectorAll('[data-bal-mask]');
    if (!els.length) return;
    HOME_BALANCE.ready = true;
    els.forEach(function(el) {
      el._real = el.textContent;
      new MutationObserver(function() { syncBalanceEl(el); })
        .observe(el, { childList: true, characterData: true, subtree: true });
    });
    renderHomeBalanceMask();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
})();