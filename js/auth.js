/* WRI SCAT -- AGOL sign-in gate (Caleb 2026-12-03: security sits on AGOL; nothing is viewable signed out).
 *
 * Same ladder as the WRI Field App board panel (wri-field-app/panels/board), which lives on this same Pages origin:
 *   1. the Field App's own session ('exb_auth' in this origin's storage) -- signed in there = signed in here;
 *   2. our own popup session ('wri_scat_auth', localStorage, expires with the token);
 *   3. the WRI ArcGIS OAuth popup (registered client + the shared wri-respond callback page).
 * The active token is also copied to IndexedDB ('agol_auth') so the service worker's outbox can send it: the SCAT
 * API verifies it on every call (gas/ScatAuth.gs) and stamps the AGOL username on records.
 *
 * Gate: the page stays hidden (html.auth-pending) until Auth.whenSignedIn() callbacks run. Offline exception: a phone
 * that is OFFLINE and was signed in on this device within OFFLINE_GRACE_MS may open (field work goes on without
 * signal; its data was already on the phone from a verified session). Uploads still wait for a valid sign-in.
 */
(function (g) {
  var PORTAL = 'https://wrienviro.maps.arcgis.com';
  var OAUTH_CLIENT = 'zXmBr5FFTyHWfh24';
  var CALLBACK_URL = 'https://whitewaterrescue.github.io/wri-respond/oauth-callback-201.html';
  var CALLBACK_ORIGIN = 'https://whitewaterrescue.github.io';
  var LS_KEY = 'wri_scat_auth', LS_LAST = 'wri_scat_auth_last';
  var OFFLINE_GRACE_MS = 7 * 24 * 3600 * 1000;
  var MIN_LEFT_MS = 2 * 60 * 1000;

  var waiters = [], opened = false, current = null, poll = null, badToken = null;

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function el(id) { return document.getElementById(id); }

  function fromExb() {
    var raw = null;
    try { raw = localStorage.getItem('exb_auth') || sessionStorage.getItem('exb_auth'); } catch (e) { return null; }
    if (!raw) return null;
    var a; try { a = JSON.parse(raw); } catch (e) { return null; }
    if (!a || !a.token || a.token === badToken) return null;
    var exp = a.expires != null && a.expires !== '' ? new Date(a.expires).getTime() : NaN;
    if (!isFinite(exp)) exp = Date.now() + 20 * 60000;
    if (exp - Date.now() < MIN_LEFT_MS) return null;
    return { token: String(a.token), username: String(a.email || a.username || ''), expiresAt: exp, source: 'fieldapp' };
  }
  function fromOwn() {
    var a; try { a = JSON.parse(lsGet(LS_KEY) || 'null'); } catch (e) { a = null; }
    if (!a || !a.token || a.token === badToken || !(a.expiresAt - Date.now() > MIN_LEFT_MS)) return null;
    return { token: a.token, username: a.username || '', expiresAt: a.expiresAt, source: 'popup' };
  }
  function find() { return fromExb() || fromOwn() || (typeof fromParent === 'function' ? fromParent() : null); }

  /** Publish the active sign-in to IndexedDB (service worker) and the header. */
  function adopt(a) {
    var changed = !current || current.token !== a.token;
    current = a;
    lsSet(LS_LAST, JSON.stringify({ username: a.username, at: Date.now() }));
    if (changed && g.Store) Store.kvSet('agol_auth', { token: a.token, username: a.username, expiresAt: a.expiresAt }).catch(function () {});
    renderUser();
    authBar(false);
    if (changed) try { window.dispatchEvent(new CustomEvent('auth:changed', { detail: { username: a.username } })); } catch (e) {}
  }
  function authBar(show) { var b = el('authBar'); if (b) b.classList.toggle('hidden', !show); }

  function lastSignIn() { try { return JSON.parse(lsGet(LS_LAST) || 'null'); } catch (e) { return null; } }
  function offlineGrace() {
    var l = lastSignIn();
    return navigator.onLine === false && l && Date.now() - l.at < OFFLINE_GRACE_MS ? l : null;
  }

  function open() {
    if (opened) return;
    opened = true;
    document.documentElement.classList.remove('auth-pending');
    var gate = el('authGate'); if (gate) gate.classList.add('hidden');
    var w = waiters; waiters = [];
    w.forEach(function (fn) { try { fn(); } catch (e) { try { console.error(e); } catch (x) {} } });
  }

  function showGate(msg) {
    var gate = el('authGate'); if (!gate) return;
    gate.classList.remove('hidden');
    var emb = false;   // only when an ANCESTOR frame is the WRI Field App's own site (not any frame, not the QA frame)
    try { emb = window.top !== window && Array.prototype.some.call(location.ancestorOrigins || [], function (o) { return o === CALLBACK_ORIGIN; }); } catch (e) {}
    var m = el('authMsg'); if (m) { m.textContent = msg || ''; m.classList.toggle('hidden', !msg); }
    var e = el('authEmbedded'); if (e) e.classList.toggle('hidden', !emb);
    clearInterval(poll);
    poll = setInterval(function () { askParent(); var a = find(); if (a) { clearInterval(poll); adopt(a); open(); } }, 2000);
  }

  function signIn() {
    // synchronous to the tap: iOS blocks popups opened after an await
    var url = PORTAL + '/sharing/rest/oauth2/authorize?client_id=' + encodeURIComponent(OAUTH_CLIENT) +
      '&response_type=token&expiration=720&redirect_uri=' + encodeURIComponent(CALLBACK_URL);
    var w = window.open(url, 'agolAuth', 'width=480,height=640');
    if (!w) { var m = el('authMsg'); if (m) { m.textContent = 'Popup blocked. Allow popups for this site and tap Sign in again.'; m.classList.remove('hidden'); } }
  }

  function signOut() {
    lsDel(LS_KEY); lsDel(LS_LAST);
    current = null;
    var done = function () { location.reload(); };
    if (g.Store) Store.kvSet('agol_auth', null).then(done, done); else done();
  }

  function renderUser() {
    var u = el('authUser'); if (!u) return;
    u.textContent = current && current.username ? current.username.replace(/_wrienviro$/i, '') : '';
    u.title = current ? 'Signed in to ArcGIS as ' + current.username + (current.source === 'fieldapp' ? ' (WRI Field App)' : '') + '. Tap to sign out.' : '';
    u.classList.toggle('hidden', !current);
  }

  window.addEventListener('message', function (e) {
    if (e.origin !== CALLBACK_ORIGIN) return;
    var d = e.data;
    if (!d || d.type !== 'arcgis-auth') return;
    if (d.error || !d.token) { var m = el('authMsg'); if (m) { m.textContent = 'ArcGIS sign-in failed' + (d.error ? ': ' + d.error : ''); m.classList.remove('hidden'); } return; }
    var a = { token: String(d.token), username: String(d.username || ''), expiresAt: Date.now() + (Number(d.expires_in) || 7200) * 1000, source: 'popup' };
    lsSet(LS_KEY, JSON.stringify(a));
    badToken = null;
    adopt(a);
    if (!opened) open();
    else try { window.dispatchEvent(new CustomEvent('auth:renewed')); } catch (x) {}
  });
  // Embedded in the WRI SCAT Shoreline page (an Apps Script frame): that page signed in already and hands us its
  // token on request (only from a *.googleusercontent.com frame, only to our parent). Kept in memory for this load.
  var parentAuth = null;
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || d.type !== 'wri-agol-token' || !d.token || e.source !== window.parent) return;
    var okOrigin = false; try { okOrigin = /\.googleusercontent\.com$/.test(new URL(e.origin).hostname); } catch (x) {}
    if (!okOrigin) return;
    var exp = Number(d.expiresAt) || Date.now() + 20 * 60000;
    if (exp - Date.now() < MIN_LEFT_MS) return;
    parentAuth = { token: String(d.token), username: String(d.username || ''), expiresAt: exp, source: 'page' };
    if (parentAuth.token === badToken) { parentAuth = null; return; }
    adopt(parentAuth);
    if (!opened) { clearInterval(poll); open(); }
  });
  function askParent() { if (window.parent !== window) try { window.parent.postMessage({ type: 'wri-agol-token-request' }, '*'); } catch (e) {} }
  function fromParent() { return parentAuth && parentAuth.token !== badToken && parentAuth.expiresAt - Date.now() > MIN_LEFT_MS ? parentAuth : null; }

  window.addEventListener('storage', function (e) {
    if (e.key !== 'exb_auth' && e.key !== LS_KEY) return;
    var a = find(); if (a) { adopt(a); if (!opened) { clearInterval(poll); open(); } }
  });

  function start() {
    var b = el('authSignIn'); if (b) b.addEventListener('click', signIn);
    var b2 = el('authAgain'); if (b2) b2.addEventListener('click', signIn);
    var u = el('authUser'); if (u) u.addEventListener('click', function () {
      if (confirm('Sign out of ArcGIS on this device? Saved records stay on the phone and upload after the next sign-in.')) signOut();
    });
    var a = find();
    if (a) { adopt(a); open(); return; }
    if (window.parent !== window && navigator.onLine !== false) {   // embedded: give the parent page a moment to answer
      askParent();
      setTimeout(function () { if (!opened) { var a2 = find(); if (a2) { adopt(a2); open(); } else showGate(''); } }, 1500);
      return;
    }
    var l = offlineGrace();
    if (l) { current = null; open(); var bn = el('banner'); if (bn) { bn.textContent = 'Offline: records save on this phone. Sign in with ArcGIS when you have signal to upload them.'; bn.classList.remove('hidden'); } return; }
    showGate('');
  }

  g.Auth = {
    /** Run fn once the user is signed in (or opened offline under the grace rule). */
    whenSignedIn: function (fn) { if (opened) fn(); else waiters.push(fn); },
    /** The current valid sign-in {token, username, expiresAt} or null (re-reads the Field App session). */
    current: function () { var a = find(); if (a) adopt(a); else current = null; return a; },
    /** Called when the API answers auth_required: forget this token and ask for a sign-in (no reload). */
    rejected: function (token) {
      if (token) badToken = token;
      if (current && current.token === token) { current = null; lsDel(LS_KEY); }
      renderUser();
      if (g.Store) Store.kvSet('agol_auth', null).catch(function () {});
      if (opened && !find()) authBar(true);   // the app is open: offer the sign-in right here (no reload, nothing lost)
    },
    signIn: signIn,
    signOut: signOut
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})(self);
