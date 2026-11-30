/* WRI SCAT (offline) — settings shared by the page and the service worker. */
/* QA mode (wri-scat-shoreline qa/QA_GUIDE.md): the QA copy of the backend opens this app with
 *   &api=https://script.google.com/macros/s/<id>/exec
 * For that page load only (nothing is saved in the browser) every SCAT call goes there, a red QA banner shows and
 * the camera buttons make labelled fake photos. Records are stamped with the API they were made under, so a QA
 * record never goes to the crews' API and a crew record never goes to QA. The service worker has no page URL, so
 * it never enters QA mode itself (it drains stamped records to their own API). */
var QA_API = (function () {
  try {
    if (typeof document === 'undefined' || typeof location === 'undefined') return '';
    var m = /[?&]api=([^&#]+)/.exec(location.search), u = m ? decodeURIComponent(m[1]) : '';
    return /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(u) ? u : '';
  } catch (e) { return ''; }
})();
/* QA fake GPS (2026-11-30): blind testers can't see Chrome's location-permission bubble, so "Use My Location"
 * timed out and pushed them onto the map. In QA mode only, &gps=<lat>,<lon> makes every location button answer
 * with that point (what the phone's GPS would say at the persona's scene). Ignored without a valid &api=. */
var QA_GPS = (function () {
  try {
    if (!QA_API) return null;
    var m = /[?&]gps=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(location.search);
    if (!m) return null;
    var la = parseFloat(m[1]), lo = parseFloat(m[2]);
    return Math.abs(la) <= 90 && Math.abs(lo) <= 180 ? { lat: la, lon: lo } : null;
  } catch (e) { return null; }
})();
var CONFIG = {
  QA: !!QA_API,
  QA_GPS: QA_GPS,
  // The SCAT API = WRI SCAT Shoreline Apps Script (Whitewaterrescue/wri-scat-shoreline gas/ScatApi.gs):
  // lists, OUR segments, STR tables; scat_submit / scat_photo / scat_packet / scat_thumb, writing the
  // SCAT_Shoreline AGOL layers (Recon-style: incident Gateway PIN, idempotent, photos = attachments). A phone can override it for testing with
  //   localStorage.setItem('wri_scat_dev_api', '<other /exec URL>')   (remove the key to go back).
  SCAT_API: QA_API || (function () {
    try { return (typeof localStorage !== 'undefined' && localStorage.getItem('wri_scat_dev_api')) || ''; } catch (e) { return ''; }
  })() || 'https://script.google.com/macros/s/AKfycbygidtkjG9T2i10urtbGE3ewz3v0fZ83_ktZeVJLcYqrE-41PCHX92_86ofLf75IRaK/exec',
  // Open incidents come from the Recon Apps Script's config call (read-only, same list every WRI field app
  // uses) until the SCAT API serves them through WRIServiceLib.
  API_URL: 'https://script.google.com/macros/s/AKfycbzJ9Jniz2PZ99rShnFHT_mtsug92C7W4RiOwh7hTDc2SUIBnrsSxuzcie1Y1yfRcne1/exec',
  // WRI Drone Cloud (Cody's wri-drone-cloud): its photo inbox (POST /api/inbox, incident Gateway PIN, CORS for
  // whitewaterrescue.github.io) lists the incident's drone photos with 6 h signed links -- Drone photos picker.
  DRONE_SERVER: 'https://drone.whitewaterrescue.com',
  MAX_PHOTOS: 10,          // per record (phone storage)
  PHOTO_EDGE: 1600,        // px, longest edge after downscale
  PHOTO_QUALITY: 0.8,      // JPEG
  // satellite tiles for the online map (public, no key)
  TILE_URL: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
};
self.CONFIG = CONFIG;
