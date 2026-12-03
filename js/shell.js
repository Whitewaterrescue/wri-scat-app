/* WRI SCAT (offline) — the shell around scat-ui.js: incident picker, saved list, upload triggers,
 * small helpers. This is the SCAT app's own page; nothing here is shared with WRI Field Forms at
 * runtime (store.js / api.js / outbox.js are copies of that app's files; api.js / outbox.js carry the
 * QA run 4 quick-retry change, see their headers).
 *
 * Records are saved on the phone first (IndexedDB) and the outbox uploads them whenever there's
 * signal: on open, when the phone comes back online, when the app is brought to the front, and every
 * 30 s while it's open (iOS has no background upload; Android also uploads in the background via
 * Background Sync).
 */
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var S = { cfg: null, incident: null };

  // ---------- helpers scat-ui.js expects on WRIApp ----------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toast(msg, ms) {
    var t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
    // QA run 3 D4: never over the Back / Skip / Next row -- sit just above it wherever it is on screen
    var nav = document.querySelector('.snav'), r = nav && nav.offsetParent !== null ? nav.getBoundingClientRect() : null;
    t.style.bottom = r && r.top > 60 && r.top < window.innerHeight ? Math.max(16, Math.round(window.innerHeight - r.top + 8)) + 'px' : '';
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.add('hidden'); }, ms || 3500);
  }
  function busy(btn, on, label) {   // WRI rule: every button shows it's working until the work answers
    if (on) { btn._label = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spin"></span>' + esc(label || 'Working…'); }
    else { btn.disabled = false; if (btn._label != null) btn.innerHTML = btn._label; }
  }
  function uuid() { return (crypto.randomUUID ? crypto.randomUUID() : 's-' + Date.now() + '-' + Math.random().toString(16).slice(2)); }
  function localNow() { var d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function downscale(file) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, CONFIG.PHOTO_EDGE / Math.max(w, h));
        var c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { b ? res(b) : rej(new Error('Could not read the photo')); }, 'image/jpeg', CONFIG.PHOTO_QUALITY);
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('Could not read the photo')); };
      img.src = url;
    });
  }
  function recordTitle(r) {
    var f = r.fields || {};
    // QA run 3 A8: crews only see the short segment name (COL-50.5-LB-A), never the key (Colorado-LB-081292).
    // New records carry seg_name; older ones are looked up in the segment list (the key only if it isn't known).
    var seg = f.seg_name || (f.segment_id && window.ScatUI && ScatUI.segName ? ScatUI.segName(f.segment_id) : f.segment_id) || 'no segment';
    if (f.record_type === 'scat_survey') return 'SCAT survey: ' + seg + (f.zones ? ' · ' + f.zones.length + ' zone(s)' : '');
    if (f.record_type === 'endpoint_review') return 'Endpoint review: ' + seg + ' · ' + ({ met: 'meets', not_met: 'needs another pass', another_look: 'come back later' }[f.decision] || f.decision || '');
    return 'SCAT recon: ' + seg + (f.priority ? ' · ' + f.priority + ' priority' : '');
  }

  // ---------- incidents (from the Recon config, cached on the phone) ----------
  function loadConfig() {
    return Store.kvGet('config').then(function (cached) {
      if (cached) applyConfig(cached);
      return Api.getConfig().then(function (fresh) {
        if (!cached || fresh.version !== cached.version || JSON.stringify(fresh.incidents) !== JSON.stringify(cached.incidents)) {
          return Store.kvSet('config', fresh).then(function () { applyConfig(fresh); });
        }
      }).catch(function () {
        if (!cached) $('incidentHint').textContent = 'Open once with signal to load the incident list.';
      });
    });
  }
  function applyConfig(cfg) { S.cfg = cfg; buildIncidents(); }
  function wantedIncident() {
    var m = /[?&]incident=([^&#]+)/.exec(location.search);
    if (m) return decodeURIComponent(m[1].replace(/\+/g, ' ')).trim();
    try {   // the phone's choice from the Field App incident gate (same origin on the portal)
      var c = JSON.parse(lsGet('wri_incident_choice') || 'null');
      if (c && c.id && c.expires > Date.now()) return String(c.id);
    } catch (e) {}
    return lsGet('wri_scat_incident') || '';
  }
  function buildIncidents() {
    var list = (S.cfg && S.cfg.incidents) || [], sel = $('incidentSel');
    var want = String(wantedIncident()).toLowerCase(), cur = S.incident && S.incident.incident_id;
    sel.innerHTML = '';
    if (!list.length) {
      sel.innerHTML = '<option value="">No open incident</option>';
      $('incidentHint').textContent = 'No incident is open. Records can only be saved to an open incident.';
      S.incident = null; return;
    }
    list.forEach(function (r) {
      var o = document.createElement('option'); o.value = r.incident_id;
      o.textContent = r.project_key + ' · ' + r.client_name + (r.is_primary && list.length > 1 ? ' (primary)' : '');
      sel.appendChild(o);
    });
    var pick = list.filter(function (r) { return cur && r.incident_id === cur; })[0]
      || list.filter(function (r) { return want && (r.incident_id.toLowerCase() === want || r.project_key.toLowerCase() === want); })[0]
      || list.filter(function (r) { return r.is_primary; })[0] || list[0];
    sel.value = pick.incident_id; setIncident(pick);
  }
  function setIncident(r) {
    S.incident = r ? { incident_id: r.incident_id, project_key: r.project_key, client_name: r.client_name, incident_name: r.incident_name || r.project_key } : null;
    if (EMBED) $('viewTitle').innerHTML = r ? '<b>' + esc(r.project_key) + '</b>' + esc(ROLE) : '';
    window.dispatchEvent(new Event('incident:changed'));
    if (r) lsSet('wri_scat_incident', r.incident_id);
    $('incidentHint').textContent = r ? 'Files to ' + r.project_key + ' (' + r.client_name + ').' : '';
  }

  // ---------- saved list + banner ----------
  function refreshStatus() {
    return Outbox.summary().then(function (s) {
      var waiting = s.queued, bn = $('banner');
      $('savedCount').textContent = (waiting + s.needs_pin_scoped + s.failed) ? '(' + (waiting + s.needs_pin_scoped + s.failed) + ')' : '';
      bn.className = 'banner';
      if (s.auth_needed) { bn.classList.add('red'); bn.textContent = waiting + ' saved record(s) waiting — sign in with ArcGIS to upload them (tap here)'; bn.dataset.act = 'signin'; }
      else if (s.needs_pin_scoped) { bn.classList.add('red'); bn.textContent = s.needs_pin_scoped + ' saved record(s) waiting for the incident PIN — enter it below'; bn.dataset.act = 'pin'; }
      else if (s.failed) { bn.classList.add('red'); bn.textContent = s.failed + ' saved record(s) need attention — tap to see'; bn.dataset.act = 'list'; }
      else if (waiting) {
        bn.classList.add('amber');
        bn.textContent = waiting + ' saved record(s)' + (s.photos_waiting ? ', ' + s.photos_waiting + ' photo(s)' : '') + ' waiting to upload' + (navigator.onLine ? ' — uploading…' : ' — no signal. Open this app when you’re back in coverage.');
        bn.dataset.act = 'list';
      } else { bn.classList.add('hidden'); }
      if (!$('savedOverlay').classList.contains('hidden')) renderSaved();
    });
  }
  function renderSaved() {
    Outbox.list().then(function (rs) {
      $('savedHint').textContent = rs.length ? 'Records stay here for a day after they upload.' : 'Nothing saved on this phone.';
      $('savedList').innerHTML = rs.map(function (r) {
        var sent = r.photos.filter(function (p) { return p.status === 'sent'; }).length, st, cls;
        if (r.status === 'sent') { cls = 'green'; st = 'Uploaded' + (r.photos_failed ? ' — ' + r.photos_failed + ' photo(s) could not upload' : ''); }
        else if (r.status === 'needs_pin') { cls = 'red'; st = 'Waiting for the incident PIN'; }
        else if (r.status === 'failed') { cls = 'red'; st = r.last_error || 'Could not upload'; }
        else {
          cls = 'amber';
          var wait = (r.next_try || 0) - Date.now();
          // QA run 4: 'No signal' only when the phone is offline; an online phone says the try failed and that it retries by itself
          var online = navigator.onLine !== false, inS = wait > 90000 ? Math.round(wait / 60000) + ' min' : Math.round(Math.max(1000, wait) / 1000) + ' s';
          st = (r.submitted ? 'Record uploaded · ' + sent + ' of ' + r.photo_count + ' photo' + (r.photo_count === 1 ? '' : 's') + ' sent' : online ? (r.last_error ? 'Not uploaded yet' : 'Uploading…') : 'Waiting for signal') +
            (!online ? ' · uploads by itself when you are back in coverage'
              : r.last_error && r.last_error !== 'No signal' ? ' · upload failed (' + r.last_error + '), retrying' + (wait > 0 ? ' in ' + inS : '…') + ' (or tap Retry now)'
              : wait > 5000 ? ' · next try in ' + inS + ' (or tap Retry now)' : '');
        }
        var acts = '';
        if (r.status !== 'sent') acts += '<button class="link" data-act="retry" data-id="' + r.recon_id + '">Retry now</button>';
        if (r.status === 'failed' && r.error_code === 'incident_unknown') acts += '<button class="link" data-act="reinc" data-id="' + r.recon_id + '">File to the selected incident</button>';
        if (r.status === 'sent' && r.photos_failed) acts += '<button class="link" data-act="retry" data-id="' + r.recon_id + '">Retry photos</button>';
        // an uploaded record is safe on the server; 'Discard' under it read as 'delete my report' (QA 2026-12-01 P4-11)
        acts += '<button class="link" data-act="discard" data-id="' + r.recon_id + '">' + (r.status === 'sent' ? 'Remove from this phone' : 'Discard') + '</button>';
        return '<div class="item"><div class="t">' + esc(recordTitle(r)) + ' · ' + esc(r.incident ? r.incident.project_key : '') + '</div>' +
          '<div>' + new Date(r.created_at).toLocaleString() + (r.photo_count ? ' · ' + r.photo_count + ' photo(s)' : '') + '</div>' +
          '<div class="s ' + cls + '">' + esc(st) + '</div><div class="acts">' + acts + '</div></div>';
      }).join('');
    });
  }
  function savedAction(e) {
    var b = e.target.closest('[data-act]'); if (!b) return;
    var id = b.dataset.id, act = b.dataset.act;
    if (act === 'discard') {
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Tap again to discard — it is NOT uploaded'; setTimeout(function () { b.dataset.armed = ''; b.textContent = 'Discard'; }, 4000); return; }
      Outbox.discard(id).then(renderSaved);
    } else if (act === 'retry') { busy(b, true, 'Sending…'); Outbox.retry(id).then(function () { renderSaved(); }); }
    else if (act === 'reinc') {
      if (!S.incident) { toast('Pick an incident at the top first.'); return; }
      busy(b, true, 'Sending…'); Outbox.retry(id, S.incident).then(renderSaved);
    }
  }

  // ---------- upload triggers ----------
  function kick() { if (navigator.onLine) Outbox.drain().then(refreshStatus); else refreshStatus(); }
  function wakeKick() { if (navigator.onLine) Outbox.wake().then(kick); else refreshStatus(); }
  var hiddenAt = 0;

  // ---------- PIN handed over by the SCAT entry page ----------
  // The WRI SCAT Shoreline page links here as ...?incident=<id>#pin=<pin> once the crew has entered
  // the incident PIN there, so they never type it twice. The #hash never reaches a server; it is
  // saved as the SCAT PIN (same as typing it in the PIN box) and wiped from the address bar.
  function takeHandoffPin() {
    var m = /[#&]pin=([^&]*)/.exec(location.hash || '');
    if (!m) return;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    var pin = ''; try { pin = decodeURIComponent(m[1]).trim(); } catch (e) {}
    var scope = window.FORM_KINDS && FORM_KINDS.scat && FORM_KINDS.scat.pin_scope;
    if (pin && scope && window.Outbox) Outbox.setScopedPin(scope, pin);
  }

  // ---------- embedded in the WRI SCAT Shoreline page (Caleb 2026-11-20: one header, not two) ----------
  // ?embed=1 inside a frame: this header is the only one. The incident chosen on the entry card is
  // locked (picker hidden, name in the header) and Switch asks the parent page for its entry card.
  var EMBED = /[?&]embed=1(&|$)/.test(location.search) && window.parent !== window;
  var ROLE = /[?&]role=manager(&|$)/.test(location.search) ? 'Data manager' : 'Field crew';
  // ?bare=1 (Caleb 2026-11-30: "get rid of the page in page look"): a data manager inside the SCAT Shoreline
  // page, whose own header already shows the incident and whose tabs switch Field Survey <-> Drone Survey. This
  // header goes; Saved moves to a slim row at the top of the questions panel.
  var BARE = EMBED && /[?&]bare=1(&|$)/.test(location.search);
  function setupQa() {
    if (!CONFIG.QA) return;
    var b = document.createElement('div');
    b.className = 'qabanner'; b.id = 'qaBanner';
    b.innerHTML = '<b>QA / TEST</b> records go to the QA backend (TEST service)';
    document.body.insertBefore(b, document.body.firstChild);
    document.body.classList.add('qa');
  }
  function setupEmbed() {
    if (!EMBED) return;
    document.body.classList.add('embed');
    if (BARE) {
      document.body.classList.add('bare');
      var main = document.querySelector('main.view[data-view="scat"]'), row = document.createElement('div');
      row.className = 'baretools'; row.id = 'bareTools';
      row.appendChild($('savedBtn'));
      if (main) main.insertBefore(row, main.firstChild);
    }
    if (/[?&]incident=/.test(location.search)) document.body.classList.add('inclock');
    var b = $('switchBtn'); b.classList.remove('hidden');
    b.addEventListener('click', function () { try { window.parent.postMessage({ type: 'scat:switch' }, '*'); } catch (e) {} });
  }

  // ---------- boot ----------
  function boot() {
    setupQa();
    setupEmbed();
    takeHandoffPin();
    window.addEventListener('hashchange', takeHandoffPin);
    $('incidentSel').addEventListener('change', function () {
      var r = ((S.cfg && S.cfg.incidents) || []).filter(function (x) { return x.incident_id === $('incidentSel').value; })[0]; setIncident(r);
    });
    $('savedBtn').addEventListener('click', function () { $('savedOverlay').classList.remove('hidden'); renderSaved(); });
    $('savedClose').addEventListener('click', function () { $('savedOverlay').classList.add('hidden'); });
    $('savedList').addEventListener('click', savedAction);
    $('sendNowBtn').addEventListener('click', function () {
      var b = this; busy(b, true, 'Uploading…');
      Store.all('records').then(function (rs) {
        return Promise.all(rs.filter(function (r) { return r.status === 'queued'; }).map(function (r) { r.next_try = 0; return Store.put('records', r); }));
      }).then(function () { return Outbox.drain(); }).then(function () { busy(b, false); renderSaved(); refreshStatus(); });
    });
    $('banner').addEventListener('click', function () {
      if (this.dataset.act === 'signin') { Auth.signIn(); return; }
      if (this.dataset.act === 'pin') { var p = $('scPinInput'); if (p) { window.scrollTo(0, 0); p.focus(); } }
      else { $('savedOverlay').classList.remove('hidden'); renderSaved(); }
    });

    // iOS: storage is only protected once the app is on the Home Screen
    var ios = /iphone|ipad|ipod/i.test(navigator.userAgent), standalone = window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    if (ios && !standalone && !lsGet('wri_scat_a2hs')) $('a2hsCard').classList.remove('hidden');
    $('a2hsDismiss').addEventListener('click', function () { lsSet('wri_scat_a2hs', '1'); $('a2hsCard').classList.add('hidden'); });
    try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {}

    window.addEventListener('auth:renewed', function () { Store.kvSet('auth_needed', false).then(wakeKick); });
    window.addEventListener('auth:changed', function () { Store.kvSet('auth_needed', false).then(refreshStatus); });
    window.addEventListener('outbox:changed', refreshStatus);
    if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', function (e) { if (e.data && e.data.type === 'outbox:changed') refreshStatus(); });
    // QA run 5 (R5-P3-01): refresh the banner the moment signal returns, and again once the upload has run
    window.addEventListener('online', function () { refreshStatus(); wakeKick(); setTimeout(refreshStatus, 20000); });
    window.addEventListener('offline', refreshStatus);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
      if (hiddenAt && Date.now() - hiddenAt > 60000) wakeKick(); else kick();
    });
    window.addEventListener('focus', kick);
    setInterval(function () { if (document.visibilityState === 'visible') kick(); }, 30000);

    loadConfig().then(function () { setTimeout(wakeKick, 800); });
    refreshStatus();
  }

  window.WRIApp = { S: S, $: $, esc: esc, toast: toast, busy: busy, uuid: uuid, localNow: localNow, lsGet: lsGet, lsSet: lsSet, downscale: downscale,
    refreshStatus: function () { return refreshStatus(); }, kick: function () { kick(); }, recordTitle: recordTitle };
  // AGOL sign-in first (js/auth.js): boot only once signed in
  document.addEventListener('DOMContentLoaded', function () { Auth.whenSignedIn(boot); });
})();
