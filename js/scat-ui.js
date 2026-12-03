/* WRI Field Forms — SCAT tab (2026-10-28): Recon SCAT and SCAT Survey phases.
 *
 * Screens in the spirit of Esri QuickCapture: one question per screen, big colour tiles, a
 * tap selects and Next moves on (no auto-advance since QA run 4: it caused ghost taps), no dropdowns, typing only for notes, an unlisted
 * segment ID, and name / team / organisation (remembered). Every screen has Skip except the
 * ones that catalogue the record (segment or location; a zone's bank -- never a GPS point, QA run 3 B1).
 * Skipped screens are recorded as skipped (fields.skipped), not as empty.
 *
 * Phases: 'recon' (a triage stop), 'survey' (the SOS survey) and 'endpoint' (the Endpoint
 * Review, 2026-10-30: built per segment from the packet in scat-packet.js, one screen per
 * criterion, surveyed zone and surveyed pit, ending in the one decision that cannot be skipped).
 * Survey: 'survey' (the SOS survey: setup, extent, bank
 * character, operations, zones, pits, photos, summary, STR, review). The phase is a sticky
 * choice on the phone (wri_scat_phase); the chooser only shows until it is made. Zones and
 * pits are repeatable items with their own short hallways; they go to the server inside the
 * survey record and land as child rows there.
 *
 * STR step: shoreline type -> crosswalk -> NOAA habitat(s) -> matrix score per method for
 * the incident's oil category, worst letter across two habitats, then the enabled inland
 * overrides whose condition the survey satisfies. All tables come from GET ?api=config and
 * are cached on the phone (kv 'cfg_scat'). The crew sees "NOAA base B, inland C (why)".
 *
 * Same rules as Recon: saved on the phone first (Outbox.enqueue with photos), uploaded when
 * there's signal, one photo per request. Server: the SCAT API (CONFIG.SCAT_API, repo
 * Whitewaterrescue/wri-scat-shoreline, gas/ScatApi.gs): scat_submit then scat_photo, PIN-gated, idempotent by id.
 * Built for crews that are not WRI staff: the incident PIN is the only gate.
 */
(function () {
  var A, $, S;
  var cfg = null, F = null;
  var PHASE_KEY = 'wri_scat_phase', STICKY_KEY = 'wri_scat_sticky';
  // D5: the 'placeholder' tag on endpoint criteria is for data managers (?role=manager) only -- crews doubted the whole checklist
  var MANAGER = /[?&]role=manager(&|$)/.test(location.search);
  // Drone SCAT (Caleb 2026-11-24): ?drone=1 = this page sits beside the WRI drone live stream (drone.html).
  // The map stays up on every step, the incident's drones are drawn on it, and surveys default to 'Drone'.
  var DRONE = /[?&]drone=1(&|$)/.test(location.search) && window.parent !== window;
  var YN = [{ code: 'yes', label: 'Yes' }, { code: 'no', label: 'No' }];
  var YN_GOOD = { yes: 'green', no: 'red' }, YN_BAD = { yes: 'red', no: 'green' };
  var LETTER_TONE = { A: 'green', B: 'blue', C: 'amber', D: 'red', I: 'grey', '-': 'grey' };
  var flowing = function () { return F.water_body === 'river' || F.water_body === 'stream'; };
  var wetland = function () { return F.water_body === 'wetland' || F.bank_type_primary === 'marsh_wetland'; };

  // ---------- hallways ----------
  var RECON = [
    { key: 'where', section: 'where', required: true },
    { key: 'oil', section: 'tiles', q: 'Is there oil on the bank?', list: 'oil_present', field: 'oil', single: true, required: true, tones: { yes: 'red', no: 'green', unsure: 'amber', sheen: 'blue' } },   // 'sheen' (sheen on the water only, QA run 3 C1) = like 'unsure': no 'how much of the bank'
    { key: 'extent', section: 'tiles', q: 'How much of the bank has oil on it?', list: 'oil_extent', field: 'extent', single: true,
      tones: { trace: 'green', sporadic: 'amber', patchy: 'amber', broken: 'orange', continuous: 'red' }, when: function (d) { return d.oil === 'yes'; } },   // QA 2026-11-30: 'not sure / could not get close' can't say how much
    { key: 'trend', section: 'tiles', q: 'Water level right now?', sub: 'Compared with an hour ago.', list: 'water_trend', field: 'trend', single: true, tones: { rising: 'amber', steady: 'blue', falling: 'blue' } },
    { key: 'access', section: 'tiles', q: 'Can a team get here?', list: 'access', field: 'access', single: true, tones: { foot: 'green', boat: 'blue', atv: 'blue', none: 'red' } },
    { key: 'hazards', section: 'tiles', q: 'Any hazards?', sub: 'Tap all that apply, then Next.', list: 'hazard', field: 'hazards', multi: true, selTone: 'amber', note: { field: 'hazardNote', label: 'Anything else a team should know (optional)' } },
    { key: 'photos', section: 'photos' },
    { key: 'priority', section: 'tiles', q: 'How urgent is it?', list: 'priority', field: 'priority', single: true, tones: { high: 'red', medium: 'amber', low: 'blue', none: 'grey' } },
    { key: 'notes', section: 'notes' },
    { key: 'review', section: 'review' }
  ];
  var SURVEY = [
    { key: 'where', section: 'where', required: true },
    { key: 'survey_kind', section: 'tiles', q: 'Which survey is this?', list: 'survey_kind', field: 'survey_kind', single: true, tones: { initial: 'blue', repeat: 'blue', post_treatment: 'amber' } },
    { key: 'water_body', section: 'tiles', q: 'What kind of water?', list: 'water_body', field: 'water_body', single: true, sticky: true },
    { key: 'water_level', section: 'tiles', q: 'Water level today?', list: 'water_level', field: 'water_level', single: true, sticky: true, tones: { low: 'blue', normal: 'green', high: 'amber', flood: 'red' } },
    { key: 'water_trend', section: 'tiles', q: 'Is it rising or falling?', list: 'water_trend', field: 'water_trend', single: true, sticky: true, tones: { rising: 'amber', steady: 'blue', falling: 'blue' } },
    { key: 'survey_method', section: 'tiles', q: 'How are you surveying?', sub: 'Tap all that apply.', list: 'survey_method', field: 'survey_method', multi: true, sticky: true, selTone: 'blue' },
    { key: 'weather', section: 'tiles', q: 'Weather', sub: 'Tap all that apply.', list: 'weather', field: 'weather', multi: true, sticky: true, selTone: 'blue' },
    { key: 'team', section: 'team', sticky: true },
    { key: 'extent', section: 'extent' },
    { key: 'bank_type', section: 'tiles', q: 'What is the bank mostly made of?', sub: 'One main type.', shore: true, field: 'bank_type_primary', single: true },
    { key: 'bank_oiled', section: 'tiles', q: 'Which of these have oil on them?', sub: 'Tap all that apply.', shore: true, field: 'bank_types_oiled', multi: true, selTone: 'red' },
    { key: 'overbank', section: 'tiles', q: 'What is above the bank?', list: 'overbank_type', field: 'overbank_type', single: true },
    { key: 'slope', section: 'tiles', q: 'How steep is it?', list: 'slope_class', field: 'overbank_slope', single: true, when: function (d) { return d.overbank_type === 'cliff_bluff' || d.overbank_type === 'sloped'; } },
    { key: 'wet_setting', section: 'tiles', q: 'What kind of wetland setting?', list: 'wetland_setting', field: 'wetland_setting', single: true, when: wetland },
    { key: 'wet_type', section: 'tiles', q: 'What kind of wetland?', list: 'wetland_type', field: 'wetland_type', single: true, when: wetland },
    { key: 'vegetation', section: 'tiles', q: 'Main vegetation?', list: 'vegetation', field: 'dominant_vegetation', single: true, when: wetland },
    { key: 'channel_width', section: 'tiles', q: 'How wide is the channel?', list: 'channel_width', field: 'channel_width_class', single: true, when: flowing },
    { key: 'water_depth', section: 'tiles', q: 'How deep is the water?', list: 'water_depth', field: 'water_depth_class', single: true, when: flowing },
    { key: 'channel_form', section: 'tiles', q: 'What is the channel doing here?', sub: 'Tap all that apply.', list: 'channel_form', field: 'channel_form', multi: true, selTone: 'blue', when: flowing },
    { key: 'river_form', section: 'tiles', q: 'River form', list: 'river_form', field: 'river_form', single: true, when: flowing },
    { key: 'valley_form', section: 'tiles', q: 'Valley form', list: 'valley_form', field: 'valley_form', single: true, when: flowing },
    { key: 'debris', section: 'tiles', q: 'Oiled debris on the bank?', opts: YN, tones: YN_BAD, field: 'oiled_debris', single: true },
    { key: 'debris_type', section: 'tiles', q: 'What kind of debris?', sub: 'Tap all that apply.', list: 'debris_type', field: 'debris_types', multi: true, selTone: 'amber', when: function (d) { return d.oiled_debris === 'yes'; } },
    { key: 'backshore_access', section: 'tiles', q: 'Can you reach the bank from the land side?', opts: YN, tones: YN_GOOD, field: 'backshore_access', single: true },
    { key: 'alongshore_access', section: 'tiles', q: 'Can you walk in along the bank?', list: 'alongshore_access', field: 'alongshore_access', single: true, tones: { none: 'red', both: 'green' } },
    { key: 'staging', section: 'tiles', q: 'Room to stage equipment above the bank?', opts: YN, tones: YN_GOOD, field: 'staging_suitable', single: true },
    { key: 'current', section: 'tiles', q: 'Is the current strong along this bank?', opts: YN, tones: YN_BAD, field: 'current_dominated', single: true, when: flowing },
    { key: 'surface_bearing', section: 'tiles', q: 'What will the ground carry?', sub: 'Tap all that apply.', list: 'surface_bearing', field: 'surface_bearing', multi: true, selTone: 'blue', when: wetland },
    { key: 'hazards', section: 'tiles', q: 'Any hazards?', sub: 'Tap all that apply, then Next.', list: 'hazard', field: 'hazards', multi: true, selTone: 'amber', note: { field: 'hazard_note', label: 'Anything else a team should know (optional)' } },
    { key: 'zones', section: 'items', items: 'zones', label: 'oiled zone', q: 'Oiled zones', sub: 'One zone per band or patch of oil. Add each one, then Next.' },
    { key: 'pits', section: 'items', items: 'pits', label: 'pit', q: 'Pits', sub: 'Dig where oil could have gone into the bank. Add each pit, then Next.' },
    { key: 'photos', section: 'photos' },
    { key: 'wildlife', section: 'tiles', q: 'Wildlife seen?', sub: 'Tap all that apply.', list: 'wildlife', field: 'wildlife', multi: true, selTone: 'blue' },
    { key: 'wildlife_oiled', section: 'tiles', q: 'Any of it oiled?', opts: YN, tones: YN_BAD, field: 'wildlife_oiled', single: true, when: function (d) { return d.wildlife.length > 0 && d.wildlife.indexOf('none') < 0; } },
    { key: 'issues', section: 'tiles', q: 'Anything a cleanup must respect here?', sub: 'Tap all that apply.', list: 'issues', field: 'issues', multi: true, selTone: 'amber' },
    { key: 'oil_category', section: 'tiles', q: 'What kind of oil is it?', list: 'oil_category', field: 'oil_category', single: true, tones: { I: 'amber', II: 'amber', III: 'orange', IV: 'red', V: 'red' } },
    { key: 'containment', section: 'tiles', q: 'Is there containment downstream of this segment?', opts: YN, tones: { yes: 'green', no: 'amber' }, field: 'containment', single: true, when: flowing },
    { key: 'str', section: 'str', required: true },   // Caleb 2026-11-20: Ops gets these methods -- no empty STR
    { key: 'notes', section: 'notes' },
    { key: 'review', section: 'review' }
  ];
  var ZONE = [
    { key: 'bank_side', section: 'tiles', q: 'Which bank?', sub: 'Facing downstream.', list: 'bank_side', field: 'bank_side', single: true, required: true, when: flowing },
    { key: 'bank_zone', section: 'tiles', q: 'Where on the bank?', list: 'bank_zone', field: 'bank_zone', single: true, required: true },
    { key: 'start', section: 'zonegps' },   // QA run 3 B1: never blocked on GPS -- map tap, 'same as my survey point', or none (the segment places it)
    { key: 'substrate', section: 'tiles', q: 'What is the oil on?', shore: true, field: 'substrate_type', single: true },
    { key: 'oil_on', section: 'tiles', q: 'Ground, plants, or both?', list: 'oil_on', field: 'oil_on', single: true },
    { key: 'length', section: 'tiles', q: 'How long is the oiled zone?', preset: [5, 10, 25, 50, 100, 250], unit: 'm', field: 'length_m' },
    { key: 'width', section: 'tiles', q: 'How wide?', preset: [0.5, 1, 2, 5, 10], unit: 'm', field: 'width_m' },
    { key: 'mode', section: 'tiles', q: 'A band or patch, or scattered tar balls?', list: 'distribution_mode', field: 'distribution_mode', single: true },
    { key: 'band', section: 'tiles', q: 'How much of the zone has oil?', list: 'distribution_band', field: 'distribution_band', single: true,
      tones: { trace: 'green', sporadic: 'amber', patchy: 'amber', broken: 'orange', continuous: 'red' }, when: function (d) { return d.distribution_mode !== 'count_per_area'; } },
    { key: 'count', section: 'tiles', q: 'How many per square metre?', preset: [1, 5, 10, 25, 50, 100], unit: 'per m²', field: 'count_per_m2', when: function (d) { return d.distribution_mode === 'count_per_area'; } },
    { key: 'size', section: 'tiles', q: 'Typical size?', preset: [1, 2, 5, 10, 20, 50], unit: 'cm', field: 'avg_size_cm', when: function (d) { return d.distribution_mode === 'count_per_area'; } },
    { key: 'thickness', section: 'tiles', q: 'How thick is the oil?', list: 'thickness', field: 'thickness', single: true, tones: { thick: 'red', cover: 'orange', coat: 'amber', stain: 'blue', film: 'green' } },
    { key: 'character', section: 'tiles', q: 'What does the oil look like?', sub: 'Tap all that apply.', list: 'oil_character', field: 'oil_character', multi: true, selTone: 'red' },
    { key: 'plant_height', section: 'tiles', q: 'How high up the plants?', preset: [5, 10, 20, 50, 100], unit: 'cm', field: 'oil_height_on_plants_cm', when: function (d) { return d.oil_on === 'vegetation' || d.oil_on === 'both'; } },
    { key: 'plant_part', section: 'tiles', q: 'Which part of the plants?', sub: 'Tap all that apply.', list: 'plant_part', field: 'plant_part', multi: true, selTone: 'amber', when: function (d) { return d.oil_on === 'vegetation' || d.oil_on === 'both'; } },
    { key: 'mobile', section: 'tiles', q: 'Is the oil loose or stuck on?', list: 'mobile', field: 'mobile', single: true, tones: { free_mobile: 'red', fixed_adhering: 'blue' } },
    { key: 'sticky', section: 'tiles', q: 'Sticky to the touch?', opts: YN, tones: YN_BAD, field: 'sticky', single: true },
    { key: 'notes', section: 'itemnotes' }
  ];
  var PIT = [
    { key: 'zone_ref', section: 'tiles', q: 'Which zone is this pit in?', dyn: function () { return [{ code: 'none', label: 'Not in a zone' }].concat(F.zones.map(function (z, i) { return { code: zoneId(i), label: 'Zone ' + zoneId(i) + (z.bank_zone ? ': ' + label('bank_zone', z.bank_zone) : '') }; })); }, field: 'zone_ref', single: true },
    { key: 'bank_zone', section: 'tiles', q: 'Where on the bank?', list: 'bank_zone', field: 'bank_zone', single: true, required: true },
    { key: 'loc', section: 'zonegps' },
    { key: 'substrate', section: 'tiles', q: 'What is the surface made of?', shore: true, field: 'substrate_surface', single: true },
    { key: 'depth', section: 'tiles', q: 'How deep did you dig?', preset: [10, 20, 30, 50, 80], unit: 'cm', field: 'pit_depth_cm' },
    { key: 'top', section: 'tiles', q: 'Oil starts how far down?', preset: [0, 5, 10, 20, 30], unit: 'cm', field: 'oiled_top_cm' },
    { key: 'bottom', section: 'tiles', q: 'Oil ends how far down?', preset: [5, 10, 20, 30, 50], unit: 'cm', field: 'oiled_bottom_cm' },
    { key: 'subsurface', section: 'tiles', q: 'What does the oiled layer look like?', list: 'subsurface_character', field: 'subsurface_character', single: true,
      tones: { oil_filled_pores: 'red', partially_filled_pores: 'orange', oil_residue: 'amber', oil_film: 'blue', trace: 'green', no_oil: 'green' } },
    { key: 'sheen', section: 'tiles', q: 'Sheen on water in the pit?', list: 'sheen_color', field: 'sheen_color', single: true, tones: { none: 'green', brown: 'red', rainbow: 'amber', silver: 'blue' } },
    { key: 'clean_below', section: 'tiles', q: 'Clean below the oiled layer?', opts: YN, tones: YN_GOOD, field: 'clean_below', single: true },
    { key: 'notes', section: 'itemnotes' }
  ];
  var ITEM_HALLWAY = { zones: ZONE, pits: PIT };

  // ---------- Endpoint Review: head and tail are fixed, the middle is built per segment ----------
  var EP_HEAD = [
    { key: 'where', section: 'where', required: true },
    { key: 'recommended', section: 'recommended' },
    { key: 'water_level', section: 'tiles', q: 'Water level today?', list: 'water_level', field: 'water_level', single: true, sticky: true, tones: { low: 'blue', normal: 'green', high: 'amber', flood: 'red' } },
    { key: 'water_trend', section: 'tiles', q: 'Is it rising or falling?', list: 'water_trend', field: 'water_trend', single: true, sticky: true, tones: { rising: 'amber', steady: 'blue', falling: 'blue' } }
  ];
  var EP_TAIL = [
    { key: 'new_zones', section: 'items', items: 'zones', label: 'new oiled zone', q: 'Oil somewhere new?', sub: 'Oil that is not in a surveyed zone (moved by the water, or missed): add it as a zone of its own. Then Next.' },
    { key: 'new_pits', section: 'items', items: 'pits', label: 'pit', q: 'Pits', sub: 'Pits you dug again are listed. Add any new pit. Then Next.' },
    { key: 'decision', section: 'decision', required: true },
    { key: 'photos', section: 'photos' },
    { key: 'notes', section: 'notes' },
    { key: 'review', section: 'review' }
  ];
  function buildEndpoint() {
    var pk = packet(), b = pkBasis(pk), bf = (b && b.fields) || {};
    F.water_body = bf.water_body || F.water_body || '';   // so the zone hallway's flowing-water questions behave as in the survey
    var head = EP_HEAD.map(function (x) { return Object.assign({}, x); });
    var stage = b ? 'At the survey (' + fmtDate(b.captured_at) + '): ' + [bf.water_level && label('water_level', bf.water_level), bf.water_trend && label('water_trend', bf.water_trend)].filter(Boolean).join(', ') : '';
    head[2].sub = stage || 'Bank-zone criteria read differently at low flow.'; head[3].sub = stage;
    var crits = criteriaFor(pk);
    var mid = crits.map(function (c, i) { return { key: 'crit:' + c.criterion_id, section: 'crit', crit: c, n: i, of: crits.length }; });
    var zones = basisZones(pk).map(function (z, i) { return { key: 'rzone:' + z.uuid, section: 'rzone', zone: z, n: i }; });
    var pits = basisPits(pk).map(function (x, i) { return { key: 'rpit:' + x.uuid, section: 'rpit', pit: x, n: i }; });
    F._screens = head.concat(mid, zones, pits, EP_TAIL);
    F._screensSeg = F.segment; F._screensPk = pk ? pk.fetched_at || 1 : 0;
    return F._screens;
  }
  function packet() { return (F.segment && window.ScatPacket && ScatPacket.segment(F.segment)) || null; }
  function pkStr(pk) { return (pk && pk.str) || null; }
  function pkBasis(pk) { return pk ? (pk.basis_survey || pk.latest_survey || null) : null; }
  function basisZones(pk) { var b = pkBasis(pk); return (b && b.children && b.children.zone) || []; }
  function basisPits(pk) { var b = pkBasis(pk); return (b && b.children && b.children.pit) || []; }
  function criteriaRows() { var c = window.ScatPacket && ScatPacket.current(); return (c && c.criteria && c.criteria.length ? c.criteria : (cfg && cfg.criteria)) || []; }
  function epShoreCode(pk) { var b = pkBasis(pk), bf = (b && b.fields) || {}, z = basisZones(pk)[0]; return bf.bank_type_primary || (z && z.fields && z.fields.substrate_type) || ''; }
  function epOilCat(pk) { var st = pkStr(pk), b = pkBasis(pk); return (st && st.fields && st.fields.oil_category) || (b && b.fields && b.fields.oil_category) || ''; }
  /** The criteria that apply to this segment: the server's precedence rule, copied (Packet.js scatSelectCriteria_). */
  function criteriaFor(pk) {
    var rows = selectCriteria(criteriaRows(), epShoreCode(pk), epOilCat(pk));
    if (!basisPits(pk).length) rows = rows.filter(function (r) { return r.group !== 'subsurface'; });   // no pits surveyed: nothing to dig against
    return rows;
  }
  function selectCriteria(rows, shoreType, oilCategory) {
    var fits = function (pattern, value) { return pattern === '*' || (!!value && pattern === String(value)); };
    var best = {};
    rows.forEach(function (r) {
      if (!fits(r.shore_type_code, shoreType) || !fits(r.oil_category, oilCategory)) return;
      var k = r.group + '|' + r.bank_zone;
      if (!best[k] || r.specificity > best[k].specificity) best[k] = r;
    });
    return Object.keys(best).map(function (k) { return best[k]; }).sort(function (a, b) { return (a.sort - b.sort) || a.criterion_id.localeCompare(b.criterion_id); });
  }
  function fmtDate(iso) { var d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); }

  // ---------- state ----------
  function sticky() { try { return JSON.parse(A.lsGet(STICKY_KEY) || '{}'); } catch (e) { return {}; } }
  function fresh() {
    var st = sticky();
    var f = { i: 0, sub: null, segment: '', segmentLabel: '', bank: '', lat: null, lon: null, acc: null, captured: Date.now(), photos: [], skipped: {},
              no_segment_reason: '', _noSegNote: '', rid: A.uuid(),   // rid = the record's id from the start, so a saved record's draft is recognisable (A2)
              team: A.lsGet('wri_scat_team') || '', org: A.lsGet('wri_scat_org') || '', notes: '' };
    var p = F ? F.phase : phase();   // '' until the phone has chosen: the chooser screen shows
    if (p === 'recon') {
      Object.assign(f, { phase: 'recon', oil: '', extent: '', trend: '', access: '', hazards: [], hazardNote: '', priority: '' });
    } else if (p === 'endpoint') {
      Object.assign(f, { phase: 'endpoint', water_body: '', water_level: '', water_trend: '', team_id: '', team_members: '',
        items: {}, zone_reviews: {}, pit_again: {}, zones: [], pits: [],
        decision: '', what_is_left: '', followup_methods: null, priority: '', another_look_condition: '', another_look_date: '' });
      Object.keys(st).forEach(function (k) { if (k in f && k !== 'water_body') f[k] = st[k]; });
    } else {
      Object.assign(f, { phase: p === 'survey' ? 'survey' : '', survey_kind: '', water_body: '', water_level: '', water_trend: '', survey_method: [], weather: [], team_id: '', team_members: '',
        length_surveyed_m: null, whole_segment: '', end_lat: null, end_lon: null,
        bank_type_primary: '', bank_types_oiled: [], overbank_type: '', overbank_slope: '', wetland_setting: '', wetland_type: '', dominant_vegetation: '',
        channel_width_class: '', water_depth_class: '', channel_form: [], river_form: '', valley_form: '',
        oiled_debris: '', debris_types: [], backshore_access: '', alongshore_access: '', staging_suitable: '', current_dominated: '', surface_bearing: [],
        hazards: [], hazard_note: '', zones: [], pits: [], no_pits_dug: '', wildlife: [], wildlife_oiled: '', issues: [], oil_category: '', containment: '',
        str: { recommended: [], rationale: '' } });
      // oil type is remembered per incident (D1), not across incidents: older phones may still hold it in the sticky set
      Object.keys(st).forEach(function (k) { if (k in f && k !== 'oil_category') f[k] = st[k]; });
      if (!f.team_id && f.team) f.team_id = f.team;   // D2: the team this phone last used
      if (DRONE) f.survey_method = ['uav'];   // watching the drone feed; the sticky choice is left alone
    }
    return f;
  }
  function phase() { return A.lsGet(PHASE_KEY) || ''; }
  function screens() {
    if (F.sub) return ITEM_HALLWAY[F.sub.items];
    if (F.phase === 'recon') return RECON;
    if (F.phase === 'endpoint') { var pk = packet(); return F._screens && F._screensSeg === F.segment && F._screensPk === (pk ? pk.fetched_at || 1 : 0) ? F._screens : buildEndpoint(); }
    return SURVEY;
  }
  function data() { return F.sub ? F.sub.data : F; }
  function cur() { return screens()[F.sub ? F.sub.i : F.i]; }
  function idx() { return F.sub ? F.sub.i : F.i; }
  function setIdx(i) { if (F.sub) F.sub.i = i; else F.i = i; }
  function list(name) { return (cfg && cfg.lists && cfg.lists[name]) || []; }
  function label(name, code) { var hit = list(name).filter(function (o) { return o.code === code; })[0]; return hit ? hit.label : code; }
  function shoreTypes() { return ((cfg && cfg.shore_types) || []).filter(function (t) { return t.kind === 'type'; }); }
  function shoreLabel(code) { var t = shoreTypes().filter(function (x) { return x.code === code; })[0]; return t ? t.label : code; }
  function zoneId(i) { return String.fromCharCode(65 + (i % 26)) + (i >= 26 ? Math.floor(i / 26) : ''); }
  function optsFor(s) {
    if (s.opts) return s.opts;
    if (s.dyn) return s.dyn();
    if (s.shore) return shoreTypes().map(function (t) { return { code: t.code, label: t.label }; });
    if (s.preset) return s.preset.map(function (v) { return { code: String(v), label: v + ' ' + s.unit }; }).concat([{ code: '__other', label: 'Other…' }]);
    return list(s.list);
  }
  /** The reference-photo key for a tile screen: its list name, or "shore" for the shoreline-type screens. */
  function refKey(s) { return s.shore ? 'shore' : (s.list || ''); }
  function labelFor(s, code) {
    var o = optsFor(s).filter(function (x) { return x.code === String(code); })[0];
    return o ? o.label : (s.preset ? code + ' ' + s.unit : code);
  }

  // ---------- tiles ----------
  // helper lines under single options; label and code stay NOAA's (QA run 3 C1: Film is where sheen goes)
  var TILE_HINTS = { thickness: { film: 'Use for sheen; describe it in the zone note.' } };
  function tiles(el, items, picked, multi, tones, selTone, hints) {
    el.innerHTML = items.length ? items.map(function (o) {
      var on = multi ? (picked || []).indexOf(o.code) >= 0 : String(picked) === o.code && picked !== '' && picked != null;
      var tone = (tones && tones[o.code]) || (on && selTone) || '';
      var parts = String(o.label).split(/:\s*/);
      var text = parts.length > 1 ? A.esc(parts[0]) + '<small>' + A.esc(parts.slice(1).join(': ')) + '</small>' : A.esc(o.label);
      if (hints && hints[o.code]) text += '<small class="tilehint">' + A.esc(hints[o.code]) + '</small>';
      return '<button type="button" class="tile' + (tone ? ' t-' + tone : '') + (on ? ' sel' : '') + '" data-code="' + A.esc(o.code) + '">' +
        '<span>' + text + '</span>' + (on ? '<span class="ck">✓</span>' : '') + '</button>';
    }).join('') : '<div class="hint">Lists not loaded yet: open this tab once with signal.</div>';
  }
  function renderTileScreen(s) {
    var d = data(), mapNote = !F.sub && MAP_PREFILL[s.field] ? prefillFromMap(s.field) : '';
    var v = d[s.field], pre = d._pre && d._pre[s.field];
    // pre-filled from an earlier answer / the segment / this phone (D1, D8): say so while the answer is still the pre-fill
    var preNote = pre && String(pre.v) === String(v) ? 'Pre-filled from ' + pre.why + '. Tap a different answer if it’s wrong.' : '';
    $('scTileQ').innerHTML = A.esc(s.q) + (s.sub ? '<small>' + A.esc(s.sub) + '</small>' : '') +
      (mapNote ? '<small class="map-prefill">' + A.esc(mapNote) + '</small>' : '') + (preNote ? '<small class="map-prefill">' + A.esc(preNote) + '</small>' : '');
    // QA 2026-11-30: 'Other…' empties the value, so an empty value must still show the number box while Other is open
    var picked = s.preset ? (v == null || v === '' ? (otherOpen === s.key ? '__other' : '') : (s.preset.indexOf(Number(v)) >= 0 ? String(v) : '__other')) : v;
    tiles($('scTiles'), optsFor(s), picked, !!s.multi, s.tones, s.selTone, TILE_HINTS[s.list]);
    var other = !!s.preset && picked === '__other';
    $('scTileNumBox').classList.toggle('hidden', !other);
    if (other) { $('scTileNum').value = v == null ? '' : v; $('scTileUnit').textContent = s.unit; }
    $('scTileNoteBox').classList.toggle('hidden', !s.note);
    if (s.note) { $('scTileNoteLabel').textContent = s.note.label; $('scTileNote').value = d[s.note.field] || ''; }
    $('scRefBtn').classList.toggle('hidden', !(window.ScatRef && ScatRef.has(refKey(s))));
  }
  /**
   * WRI fork 2026-11-17 (Caleb): the shoreline map already typed each segment, so survey answers it
   * knows start on the map's call and the crew taps another tile to correct it:
   *   bank_type_primary <- segments[].inland_type   (same 14 inland codes as the tiles)
   *   overbank_type     <- segments[].overbank_code (SOS 4b overbank, crosswalked by the API)
   * map_* keeps what the map said, so a different answer is a recorded correction of the classifier.
   * Follows a segment change unless the crew already chose.
   */
  var MAP_PREFILL = {
    bank_type_primary: { seg: 'inland_type', keep: 'map_bank_type', what: function (c, sg) { return shoreLabel(c) + (sg.esi_code ? ' (ESI ' + sg.esi_code + ')' : ''); } },
    overbank_type: { seg: 'overbank_code', keep: 'map_overbank_type', what: function (c) { return label('overbank_type', c); } }
  };
  function prefillFromMap(field) {
    var P = MAP_PREFILL[field], mark = '_mapFor_' + field;
    var seg = segments().filter(function (x) { return x.segment_id === F.segment; })[0];
    var mt = (seg && seg[P.seg]) || '';
    if (F[mark] !== F.segment) {
      var crewChose = F[field] && F[field] !== F[P.keep];
      F[P.keep] = mt;
      if (!crewChose) F[field] = mt;
      F[mark] = F.segment;
    }
    if (!mt) return '';
    var what = P.what(mt, seg);
    return F[field] === mt
      ? 'Pre-filled from the shoreline map: ' + what + '. Tap a different answer if it\u2019s wrong.'
      : 'The shoreline map said ' + what + '; you changed it.';
  }
  var otherOpen = '';   // key of the preset screen whose 'Other…' box is open (cleared on a preset tap / screen change)
  // QA run 4 (R4-A-01 / R4-R-01 / R4-L-02): no auto-advance anywhere -- a tap only selects, the crew taps Next. And for
  // TAP_GUARD_MS after ANY screen change (go(): Next, Back, Skip, a zone / pit opened or closed, a jump from the review)
  // taps on answer tiles and on the Back / Skip / Next row are dropped, so a tap meant for the last screen can't land here.
  var TAP_GUARD_MS = 400, lastGo = 0;
  function tapGuarded() { return Date.now() - lastGo < TAP_GUARD_MS; }
  function onTile(code) {
    var s = cur(), d = data(); if (!s.field) return;
    if (tapGuarded()) return;
    if (s.multi) {
      var arr = d[s.field] = d[s.field] || [];
      var i = arr.indexOf(code); if (i >= 0) arr.splice(i, 1); else arr.push(code);
      renderTileScreen(s); return;
    }
    if (s.preset) {
      if (code === '__other') { otherOpen = s.key; d[s.field] = d[s.field] != null && s.preset.indexOf(Number(d[s.field])) < 0 ? d[s.field] : ''; renderTileScreen(s); $('scTileNum').focus(); return; }
      otherOpen = ''; d[s.field] = Number(code);
    } else d[s.field] = code;
    if (s.key === 'oil' && code !== 'yes') d.extent = '';
    if (F.sub && F.sub.items === 'pits' && s.key === 'zone_ref') {   // D8: a pit in a zone is where that zone is on the bank
      var zi = F.zones.map(function (z, i) { return zoneId(i); }).indexOf(code), zb = zi >= 0 ? F.zones[zi].bank_zone : '';
      d._pre = d._pre || {};
      if (zb && (!d.bank_zone || (d._pre.bank_zone && d._pre.bank_zone.v === d.bank_zone))) { d.bank_zone = zb; d._pre.bank_zone = { v: zb, why: 'zone ' + code }; }
    }   // 'how much of the bank' is only asked for 'yes' (not unsure / sheen on the water)
    delete (F.sub ? F.sub.skipped : F.skipped)[s.key];
    renderTileScreen(s);
    navLabel();   // answered: 'Tap an answer' becomes 'Next' (no auto-advance: QA run 4)
  }
  /** Scroll a just-opened follow-up block into view so the answer visibly 'took' (D4). */
  function showFollowUp(id) { var el = $(id); if (el && !el.classList.contains('hidden')) setTimeout(function () { try { el.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) {} }, 60); }

  // ---------- where ----------
  // AGOL sign-in plan (2026-12-03): segments + map are no longer in the public ?api=config. They come per incident
  // from the signed-in, PIN-checked 'scat_config' call (loadIncidentMap) and are kept per incident for offline use.
  var imap = null, imapMsg = '', imapBusy = false;
  function imapFor() { return imap && S.incident && imap.incident_id === String(S.incident.incident_id) ? imap : null; }
  function segments() { var m = imapFor(); return (m && m.segments) || []; }
  /* The incident's segments (QA run 3, 2026-12-01): a reach tagged to this incident always shows. Untagged reaches
   * (pre-planning, or tagged to a closed incident -- the API sends '' for both) show only while the incident has
   * no reach of its own: with five old test reaches untagged, a new incident listed every one of them. */
  function incidentSegs() {
    var inc = S.incident && S.incident.incident_id, all = segments();
    if (!inc) return all;
    var own = all.filter(function (s) { return String(s.incident_id) === String(inc); });
    return own.length ? own : all.filter(function (s) { return !s.incident_id; });
  }
  function distM(a1, o1, a2, o2) {   // great-circle metres, good enough for sorting
    var R = 6371000, r = Math.PI / 180, dA = (a2 - a1) * r, dO = (o2 - o1) * r;
    var h = Math.sin(dA / 2) * Math.sin(dA / 2) + Math.cos(a1 * r) * Math.cos(a2 * r) * Math.sin(dO / 2) * Math.sin(dO / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function renderSegments() {
    var sub = $('scSegSub');   // only claim 'picked for you' when the auto-pick actually picked (QA P2-04)
    if (sub) sub.textContent = F && F._segAuto && F.segment ? 'Picked for you from your point (nearest); tap another here or on the map to change it.' : 'Tap your segment here or on the map.';
    var qRaw = $('scSegSearch').value.trim().toLowerCase(), q = segNorm(qRaw);
    var all = incidentSegs();
    var ep = F.phase === 'endpoint' && window.ScatPacket, mode = ep ? epFilter() : '', ready = ep ? epReadySet() : {};
    if (ep && mode !== 'all') {   // ready = Ops finished treating (status 'treated'); surveyed = a survey or an STR on this phone
      var ids = mode === 'ready' ? Object.keys(ready) : ScatPacket.reviewableIds(), have = {};
      all.forEach(function (s) { have[s.segment_id] = 1; });
      all = all.filter(function (s) { return ids.indexOf(s.segment_id) >= 0; })
        .concat(ids.filter(function (id) { return !have[id]; }).map(function (id) { return { segment_id: id, name: segName(id), label: '', lat: null, lon: null }; }));   // A8: the short name when any list knows it
    }
    if (ep) renderEpFilter();
    if (ep && F.lat == null) all.sort(function (a, b) { return a.segment_id.localeCompare(b.segment_id); });   // no fix yet: by id
    // B2: the landmark text ('29 Road bridge, 0.1 mi upstream') is searchable too; 'rd' finds 'road'
    var hits = q ? all.filter(function (s) { return segNorm(s.segment_id + ' ' + (s.name || '') + ' ' + (s.label || '') + ' ' + (s.near || '')).indexOf(q) >= 0; }) : all.slice();
    // nearest first when the phone has a fix and the segments carry a point (Caleb's layer, or lat/lon in the tab)
    if (F.lat != null) {
      // distance to the LINE, same as the 'Closest segment' card (QA 2026-11-30: the midpoint put a segment you stand on 250 m away)
      hits.forEach(function (s) { s._d = s.path && s.path.length ? distToPathM(F.lat, F.lon, s.path) : s.lat != null ? distM(F.lat, F.lon, s.lat, s.lon) : null; });
      hits.sort(function (a, b) { return (a._d == null) - (b._d == null) || (a._d || 0) - (b._d || 0); });
    }
    if (ep) hits.sort(function (a, b) { return (ready[a.segment_id] ? 0 : 1) - (ready[b.segment_id] ? 0 : 1); });   // stable: ready first
    hits = hits.slice(0, ep ? 30 : 8);
    $('scSegList').innerHTML = hits.map(function (s) {
      var on = s.segment_id === F.segment;
      var far = s._d != null && F.lat != null ? (s._d < 950 ? Math.round(s._d / 10) * 10 + ' m away' : (s._d / 1000).toFixed(1) + ' km away') : '';
      var sub = ep ? [s.near || '', epSegSub(s.segment_id), far].filter(Boolean).join(' · ') : [s.near || '', s.label || '', far].filter(Boolean).join(' · ');
      return '<button type="button" class="tile seg' + (on ? ' sel' : '') + (ep && ready[s.segment_id] ? ' epready' : '') + '" data-id="' + A.esc(s.segment_id) + '"><span>' +
        (ep && ready[s.segment_id] ? '<em class="eptag">Ready for endpoint review</em>' : '') + A.esc(s.name || s.segment_id) +
        '<small>' + A.esc(sub) + '</small></span>' + (on ? '<span class="ck">✓</span>' : '') + '</button>';
    }).join('') || (all.length ? '<div class="hint">No segment matches. Try a road or bridge name, or tap your spot on the map.</div>'
                   : ep && mode === 'ready' ? '<div class="hint">Nothing is ready for review yet: no segment is marked treated. Pick Surveyed or All above to review anyway.</div>'
                   : ep && !F._allSegs ? '<div class="hint">No surveyed segments on this phone yet. Pull the packet above, or show all segments.</div>'
                                : '<div class="hint">' + A.esc(imapMsg || 'No segment list yet: open this tab once with signal, or type the segment ID.') + '</div>');
    $('scSegAll').classList.add('hidden');   // the Endpoint filter chips replace it
    drawSegLines();   // the map colours follow the endpoint filter
    $('scSegAll').textContent = F._allSegs ? 'Show only surveyed segments' : 'Show all segments';
    $('scSegTyped').classList.toggle('hidden', !q || !!ep || hits.some(function (s) { return s.segment_id.toLowerCase() === qRaw || String(s.name || '').toLowerCase() === qRaw; }));
    $('scSegPicked').classList.toggle('hidden', !F.segment || hits.some(function (s) { return s.segment_id === F.segment; }));
    $('scSegPicked').innerHTML = F.segment ? 'Segment <b>' + A.esc(segName(F.segment)) + '</b>' + (F.segmentLabel ? ' · ' + A.esc(F.segmentLabel) : '') +
      ' <button class="link" type="button" id="scSegClear">change</button>' : '';
  }
  function segNorm(t) { return String(t || '').toLowerCase().replace(/\brd\b\.?/g, 'road').replace(/\s+/g, ' ').trim(); }
  /** Picker subtext in the Endpoint phase: status, when surveyed, the STR revision, the last review. */
  function epSegSub(id) {
    var pk = ScatPacket.segment(id), st = ScatPacket.status(id), b = pkBasis(pk), parts = [];
    parts.push(segStatusLabel(id));
    if (b) parts.push('surveyed ' + fmtDate(b.captured_at));
    if (pk && pk.str) parts.push('STR rev ' + pk.str.str_revision);
    var rv = pk && pk.reviews && pk.reviews[0];
    if (rv) parts.push('last review: ' + label('endpoint_decision', (rv.fields || {}).decision).toLowerCase() + ' ' + fmtDate(rv.captured_at));
    return parts.join(' · ') || 'no survey on this phone';
  }
  // ---------- Endpoint Review: what's ready (Caleb 2026-11-30) ----------
  // Ready = the segment's status is 'treated' (Ops finished the work: OpsSync writes it when the work assignment
  // completes). The filter starts on Ready when anything is, else on Surveyed; the map colours the same three groups.
  function epReadySet() {
    var out = {};
    if (!window.ScatPacket) return out;
    ScatPacket.reviewableIds().concat(segments().map(function (s) { return s.segment_id; })).forEach(function (id) {
      var st = ScatPacket.status(id);
      if (st && st.segment_status === 'treated') out[id] = 1;
    });
    return out;
  }
  // QA run 4 (R4-L-01): every new record starts on Ready. Until the crew taps a chip the filter follows the data: the
  // first render often comes before the packet's statuses land (nothing 'ready' yet), which used to lock in 'Surveyed'.
  function epFilter() {
    var f = F._epFilterPicked && F._epFilter ? F._epFilter : Object.keys(epReadySet()).length ? 'ready' : 'surveyed';
    F._epFilter = f; F._allSegs = f === 'all';
    return f;
  }
  function renderEpFilter() {
    var el = $('scEpFilter'), mode = epFilter();
    var mine = incidentSegs();
    var n = { ready: Object.keys(epReadySet()).length, surveyed: ScatPacket.reviewableIds().length, all: mine.length };
    var b = function (code, txt) { return '<button type="button" class="epchip' + (mode === code ? ' on' : '') + '" data-ep="' + code + '">' + txt + ' (' + n[code] + ')</button>'; };
    el.innerHTML = '<div class="epchips">' + b('ready', 'Ready for review') + b('surveyed', 'Surveyed') + b('all', 'All segments') + '</div>' +
      '<div class="hint">Map: <span class="epkey ready"></span> ready (treated) &nbsp; <span class="epkey surveyed"></span> surveyed &nbsp; <span class="epkey other"></span> other</div>';
    el.classList.remove('hidden');
  }
  function epMapGroup(id, ready, surveyed) { return ready[id] ? 'ready' : surveyed[id] ? 'surveyed' : 'other'; }
  /** The coordinator's status when set; otherwise derived from what is on the phone, marked as such. */
  function segStatusLabel(id) {
    var st = ScatPacket.status(id), pk = ScatPacket.segment(id);
    if (st && st.segment_status && st.segment_status !== 'unsurveyed') return label('segment_status', st.segment_status);
    if (pk && pk.str) return 'Treatment recommended (not yet set by the coordinator)';
    if (pkBasis(pk)) return 'Surveyed (not yet set by the coordinator)';
    return label('segment_status', 'unsurveyed');
  }
  function pickSegment(id) {
    var s = segments().filter(function (x) { return x.segment_id === id; })[0];
    if (F._segAuto && F.segment === id) { answerSegAsk('yes'); return; }   // tapping the suggested one = yes
    F._segAuto = false; F._segDecided = true; hideSegAsk(); clearNoSeg();
    F.segment = F.segment === id ? '' : id;
    F.segmentLabel = F.segment && s ? (s.label || '') : '';
    if (F.segment && s && s.bank && !F.bank) F.bank = s.bank;
    $('scSegSearch').value = '';
    renderWhere();
    if (F.segment) setTimeout(function () { zoomToSeg(F.segment); }, 80);
  }
  /** A tap on a segment line: that segment, no toggling, no zoom (the map must not jump under the finger). */
  function mapPickSegment(id) {
    var s = segments().filter(function (x) { return x.segment_id === id; })[0];
    F._segAuto = false; F._segDecided = true;
    F.segment = id; F.segmentLabel = s ? (s.label || '') : '';
    if (s && s.bank && (!F.bank || F._bankAuto)) { F.bank = s.bank; F._bankAuto = true; }
    $('scSegSearch').value = '';
    renderWhere();
    var el = $('scSegAsk'); el.classList.remove('hidden'); el.classList.add('ok');
    el.innerHTML = '✓ Segment <b>' + A.esc(segName(id)) + '</b> picked on the map' + (s && s.near ? ' <small>(' + A.esc(s.near) + ')</small>' : '') +
      '. <button class="link" type="button" data-ans="no">change</button>';
    highlightPicked();
  }
  // ---------- nearest segment from the dropped point (WRI fork 2026-11-17, Caleb) ----------
  // A point dropped by GPS, map tap or typed coordinates picks the closest segment line within
  // SEG_AUTO_M and asks "is this the segment you are on?". It keeps re-picking as the point moves
  // until the crew answers or picks one by hand (list or map) -- a manual pick always wins.
  var SEG_AUTO_M = 150;
  function distToPathM(lat, lon, path) {   // metres from a point to a [[lat,lon],...] polyline (local flat-earth)
    var kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110540, best = Infinity;
    (path || []).forEach(function (part) {
      for (var i = 0; i < part.length; i++) {
        var bx = (part[i][1] - lon) * kx, by = (part[i][0] - lat) * ky;
        if (i === 0) { best = Math.min(best, Math.sqrt(bx * bx + by * by)); continue; }
        var ax = (part[i - 1][1] - lon) * kx, ay = (part[i - 1][0] - lat) * ky;
        var dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
        var t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
        var px = ax + t * dx, py = ay + t * dy;
        best = Math.min(best, Math.sqrt(px * px + py * py));
      }
    });
    return best;
  }
  // QA run 4 (R4-L-01): all of the incident's segments, whatever the endpoint list filter shows -- a crew standing on a
  // ready segment got 'No segment within 150 m' because the list was on 'Surveyed'. The card says when it isn't ready.
  function nearestSegment(lat, lon) {
    var pool = visibleSegs();
    var best = null;
    pool.forEach(function (s) { var d = distToPathM(lat, lon, s.path); if (!best || d < best.d) best = { seg: s, d: d }; });
    return best;
  }
  function autoPickSegment() {
    if (F.lat == null || F._segDecided || F.no_segment_reason) return;   // A3: a stated 'not on a mapped segment' stands
    var n = nearestSegment(F.lat, F.lon);
    if (n && n.d <= SEG_AUTO_M) {
      var s = n.seg;
      F.segment = s.segment_id; F.segmentLabel = s.label || ''; F._segAuto = true;
      if (s.bank && (!F.bank || F._bankAuto)) { F.bank = s.bank; F._bankAuto = true; }
      var notReady = F.phase === 'endpoint' && window.ScatPacket && !epReadySet()[s.segment_id] ? ' &mdash; not marked ready for review yet' : '';
      showSegAsk('<b>Closest segment: ' + A.esc(s.name || s.segment_id) + '</b> &middot; ' + Math.round(n.d) + ' m from your point' + notReady +
        (s.near || s.label ? '<br><small>' + A.esc([s.near, s.label].filter(Boolean).join(' · ')) + '</small>' : '') + '<br>Is this the segment you are on?', true);
      setTimeout(function () { zoomToSeg(s.segment_id); highlightPicked(); }, 60);
    } else {
      if (F._segAuto) { F.segment = ''; F.segmentLabel = ''; F._segAuto = false; }
      showSegAsk('No segment within ' + SEG_AUTO_M + ' m of your point' + (n ? ' (nearest is ' + A.esc(n.seg.name || n.seg.segment_id) +
        ', ' + (n.d >= 1000 ? (n.d / 1000).toFixed(1) + ' km' : Math.round(n.d) + ' m') + ' away)' : '') +
        '. Pick your segment on the map or from the list below.', false);
    }
  }
  function showSegAsk(html, ask) {
    var el = $('scSegAsk');
    el.classList.remove('hidden', 'ok');
    el.innerHTML = html + (ask ? '<div class="row2"><button type="button" class="yes" data-ans="yes">Yes, that\u2019s it</button>' +
                                 '<button type="button" data-ans="no">Pick another</button></div>' : '');
  }
  function hideSegAsk() { var el = $('scSegAsk'); if (el) { el.classList.add('hidden'); el.innerHTML = ''; } }
  function answerSegAsk(ans) {
    if (ans === 'yes') {
      F._segAuto = false; F._segDecided = true;
      var el = $('scSegAsk'); el.classList.add('ok');
      el.innerHTML = '\u2713 Segment <b>' + A.esc(segName(F.segment)) + '</b> confirmed. <button class="link" type="button" data-ans="no">change</button>';
    } else {
      F.segment = ''; F.segmentLabel = ''; F._segAuto = false; F._segDecided = true;
      if (F._bankAuto) { F.bank = ''; F._bankAuto = false; }
      hideSegAsk();
      var q = $('scSegSearch'); if (q) q.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    renderWhere();
  }
  // ---------- "Not on a mapped segment" (the only way past Where without a segment) ----------
  function renderNoSeg() {
    var show = F.phase !== 'endpoint';
    $('scNoSegBtn').classList.toggle('hidden', !show);
    var open = show && !!F._noSegOpen;
    $('scNoSegBox').classList.toggle('hidden', !open);
    var base = String(F.no_segment_reason || '').split(' \u2014 ')[0];
    [].forEach.call($('scNoSegReasons').children, function (b) { b.classList.toggle('on', b.dataset.r === base); });
  }
  function setNoSegReason(base) {
    var note = String(F._noSegNote || '').trim();   // A3: the note lives on the record, not only in the box
    F.no_segment_reason = base ? base + (note ? ' \u2014 ' + note : '') : '';
    if (base) {   // a stated reason replaces any (suggested) segment
      F.segment = ''; F.segmentLabel = ''; F._segAuto = false; F._segDecided = true; hideSegAsk();
      if (F._bankAuto) { F.bank = ''; F._bankAuto = false; }
    }
  }
  function clearNoSeg() { F.no_segment_reason = ''; F._noSegNote = ''; F._noSegOpen = false; var n = $('scNoSegNote'); if (n) n.value = ''; }
  /** Readable name (YEL-7.0-LB-A) for a segment key; the key itself when the list doesn't know it. */
  function segName(id) {
    var s = segments().filter(function (x) { return x.segment_id === id; })[0];
    return (s && s.name) || id;
  }
  function renderWhere() {
    $('scWhereQ').innerHTML = DRONE
      ? (F.phase === 'endpoint' ? 'Which segment is the drone reviewing?<small>The point starts under the drone. Click the map where the camera is looking, then pick the segment.</small>'
                                : 'Where is the drone looking?<small>The point starts under the drone. Click the map where the camera is looking, then pick the segment.</small>')
      : F.phase === 'endpoint' ? 'Which segment are you reviewing?<small>Use your location to sort the list, then tap the segment.</small>'
                               : 'Where are you?<small>Use your location, then tap your segment. One is enough.</small>';
    $('scPacketBar').classList.toggle('hidden', F.phase !== 'endpoint');
    if (F.lat == null && !F.segment) hideSegAsk();   // a fresh record: no question left over from the last one
    if (document.activeElement !== $('scNoSegNote')) $('scNoSegNote').value = F._noSegNote || '';
    renderNoSeg();
    if (F.phase === 'endpoint') { renderPacketBar(); if (S.incident) ScatPacket.ensure(S.incident.incident_id).then(function () { renderPacketBar(); }); }
    renderSegments();
    $('scBankBox').classList.toggle('hidden', F.phase !== 'recon');
    tiles($('scBank'), list('bank_side'), F.bank, false, null, 'blue');
    renderMine();
    setTimeout(function () { initMap(); drawSegLines(); }, 50);
  }
  // ---------- map: ArcGIS, styled like the SCAT segment web map (WRI fork 2026-11-17, Caleb) ----------
  // The API's config.map carries the layers' LIVE drawingInfo (ESI renderer + labels), the current
  // mile markers + centerline, and the web map's basemap tiles, so this map reads like the web map.
  // Tap a segment = pick it (native highlight, zoom); tap anywhere else = drop / move the point.
  var ARCGIS = 'https://js.arcgis.com/4.29/';
  var AG = null, map = null, view = null, segLyr = null, segKey = '', segHl = null, pinLyr = null, segFitted = false, agLoading = false;
  function visibleSegs() {
    return incidentSegs().filter(function (s) { return s.path && s.path.length; });
  }
  function loadArcgis(done) {
    if (AG) return done();
    if (agLoading) return;
    agLoading = true;
    var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = ARCGIS + 'esri/themes/dark/main.css';
    document.head.appendChild(css);
    var js = document.createElement('script'); js.src = ARCGIS;
    js.onload = function () {
      window.require(['esri/Map', 'esri/Basemap', 'esri/views/MapView', 'esri/layers/FeatureLayer', 'esri/layers/GraphicsLayer',
        'esri/layers/TileLayer', 'esri/Graphic', 'esri/renderers/support/jsonUtils', 'esri/layers/support/LabelClass', 'esri/geometry/Point'],
      function (Map, Basemap, MapView, FeatureLayer, GraphicsLayer, TileLayer, Graphic, rendererJson, LabelClass, Point) {
        AG = { Map: Map, Basemap: Basemap, MapView: MapView, FeatureLayer: FeatureLayer, GraphicsLayer: GraphicsLayer,
               TileLayer: TileLayer, Graphic: Graphic, rendererJson: rendererJson, LabelClass: LabelClass, Point: Point };
        done();
      });
    };
    js.onerror = function () { agLoading = false; };
    document.head.appendChild(js);
  }
  var REF_LAYERS = ['https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer',
                    'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer'];
  function mapCfg() { var m = imapFor(); return (m && m.map) || {}; }
  function drawingInfo(name) { return (mapCfg().style || {})[name] || null; }
  function labelsFrom(di) {
    return ((di && di.labelingInfo) || []).map(function (l) { try { return AG.LabelClass.fromJSON(l); } catch (e) { return null; } }).filter(Boolean);
  }
  function initMap() {
    if (view || !navigator.onLine || !$('scMap')) return;
    loadArcgis(function () {
      if (view) return;
      try {
        var mc = mapCfg();
        var bm = (mc.basemap && mc.basemap.length ? mc.basemap : [{ url: 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer' }]);
        // B2 (QA run 3): roads, bridges and place names over the imagery, so a crew with no GPS can find itself
        var refs = bm.filter(function (l) { return l.reference; });
        REF_LAYERS.forEach(function (u) { if (!refs.some(function (l) { return String(l.url).replace(/\/$/, '') === u; })) refs.push({ url: u, reference: true }); });
        var basemap = new AG.Basemap({
          baseLayers: bm.filter(function (l) { return !l.reference; }).map(function (l) { return new AG.TileLayer({ url: l.url, opacity: l.opacity == null ? 1 : l.opacity }); }),
          referenceLayers: refs.map(function (l) { return new AG.TileLayer({ url: l.url, opacity: l.opacity == null ? 1 : l.opacity }); })
        });
        map = new AG.Map({ basemap: basemap });
        addContextLayers();
        pinLyr = new AG.GraphicsLayer({ title: 'Your point' });
        map.add(pinLyr);
        workLyr = new AG.GraphicsLayer({ title: 'Zone / pit points' });
        map.add(workLyr);
        var inc = S.cfg && S.cfg.incidents && S.cfg.incidents.filter(function (r) { return S.incident && r.incident_id === S.incident.incident_id; })[0];
        var c = F.lat != null ? [F.lon, F.lat] : (inc && inc.lat != null) ? [inc.lon, inc.lat] : [-113.99, 46.87];
        view = new AG.MapView({ container: 'scMap', map: map, center: c, zoom: F.lat != null ? 15 : 12,
                                popupEnabled: false, constraints: { snapToZoom: false } });
        view.on('click', function (e) {
          // the desktop map stays up on every step: Where picks the segment/point, the zone/pit and
          // end-of-survey steps take a clicked point (no GPS at a desk); other steps ignore taps
          var sec = F && F.phase ? cur().section : '';
          if (sec === 'zonegps' || (sec === 'extent' && !F.sub)) { cancelGps(false); clearGpsMsgs(); mapPoint(sec, e.mapPoint.latitude, e.mapPoint.longitude); return; }
          if (!(F && F.phase && !F.sub && sec === 'where')) { if (ovl) ovl.popupAt(e); return; }
          // A6 (QA run 3): EVERY tap sets / moves the point -- on or near a line too, and while GPS is still looking
          // (the tap wins; a late fix is dropped). A tap on a line also picks that segment.
          cancelGps(false); clearGpsMsgs();
          var la = e.mapPoint.latitude, lo = e.mapPoint.longitude;
          var put = function (id) {
            if (!id) {   // 'on the line' = within ~14 px of it at this zoom (hitTest alone needs a near-exact hit on a thin line)
              var n = nearestSegment(la, lo), tolM = 14 * (view.resolution || 0) * Math.cos(la * Math.PI / 180);
              if (n && n.d <= tolM) id = n.seg.segment_id;
            }
            if (id && !F.no_segment_reason) mapPickSegment(id);   // A3: a stated 'not on a mapped segment' stands
            setLoc(F, la, lo, null, 'map', 'scCoords', 'scLat', 'scLon');
          };
          if (!segLyr) { put(''); return; }
          view.hitTest(e, { include: [segLyr] }).then(function (r) {
            var hit = (r.results || []).filter(function (x) { return x.graphic && x.graphic.layer === segLyr; })[0];
            put(hit ? hit.graphic.attributes.segment_id : '');
          }, function () { put(''); });
        });
        $('scMapMsg').classList.add('hidden');
        placeMarker();
        drawSegLines();
        if (DRONE) { view.on('drag', function () { setFollow(false); }); drawDrones(); }
        attachOverlays();
      } catch (err) { view = null; map = null; }
    });
  }
  // ---------- Map layers: weather / safety / crew radios (Caleb 2026-11-30; js/overlays.js) ----------
  // Safety + radios come from the SCAT API (scat_overlays: PIN-checked, this incident only, allowlisted
  // fields); weather loads straight from NWS / Esri. Popups open on taps that aren't picking a point.
  var ovl = null;
  function attachOverlays() {
    if (ovl || !window.ScatOverlays || !view) return;
    ovl = window.ScatOverlays.attach(view, { pollMs: 60000, fetch: function () {
      if (!S.incident || !CONFIG.SCAT_API || !navigator.onLine) return null;
      return Promise.all([Outbox.scopedPinFor(SCOPE), Store.deviceId()]).then(function (a) {
        if (!a[0]) return null;
        return Api.post('scat_overlays', { pin: a[0], device: a[1], incident_id: S.incident.incident_id }, 20000, CONFIG.SCAT_API);
      });
    } });
    window.addEventListener('incident:changed', function () { if (ovl) ovl.refresh(); });
  }
  /** Centerline + mile markers, styled with their layers' own drawingInfo (as in the web map). */
  var ctxLyrs = [];
  function addContextLayers() {
    ctxLyrs.forEach(function (l) { try { map.remove(l); } catch (e) {} }); ctxLyrs = [];
    var mc = mapCfg(), sr = { wkid: 4326 };
    var cl = mc.centerline || [];
    if (cl.length && drawingInfo('centerline')) {
      ctxLyrs.push(new AG.FeatureLayer({ title: 'Centerline', objectIdField: 'oid', geometryType: 'polyline', spatialReference: sr,
        fields: [{ name: 'oid', type: 'oid' }],
        source: cl.map(function (paths, i) { return { geometry: { type: 'polyline', paths: paths, spatialReference: sr }, attributes: { oid: i + 1 } }; }),
        renderer: AG.rendererJson.fromJSON(drawingInfo('centerline').renderer) }));
    }
    var mk = mc.markers || [];
    if (mk.length && drawingInfo('markers')) {
      ctxLyrs.push(new AG.FeatureLayer({ title: 'River miles', objectIdField: 'oid', geometryType: 'point', spatialReference: sr,
        fields: [{ name: 'oid', type: 'oid' }, { name: 'mile', type: 'double' }, { name: 'label', type: 'string' }],
        source: mk.map(function (m, i) { return { geometry: { type: 'point', longitude: m.lon, latitude: m.lat }, attributes: { oid: i + 1, mile: m.mile, label: m.label || String(m.mile) } }; }),
        renderer: AG.rendererJson.fromJSON(drawingInfo('markers').renderer),
        labelingInfo: labelsFrom(drawingInfo('markers')), labelsVisible: true }));
    }
    ctxLyrs.forEach(function (l, i) { map.add(l, i); });   // under the segments + your point
  }
  /** Segments as a client-side FeatureLayer with the segment layer's live renderer + labels. */
  function drawSegLines() {
    if (!view || !AG) return;
    var segs = visibleSegs(), di = drawingInfo('segments');
    // Endpoint Review: colour by ready / surveyed / other instead of the web map's style
    var ep = F && F.phase === 'endpoint' && window.ScatPacket, ready = {}, surveyed = {};
    if (ep) { ready = epReadySet(); ScatPacket.reviewableIds().forEach(function (id) { surveyed[id] = 1; }); }
    var key = (S.incident && S.incident.incident_id || '') + '|' + ((imapFor() || {}).version || '') + '|' + segs.length +
              (ep ? '|ep:' + Object.keys(ready).sort().join(',') + '/' + Object.keys(surveyed).length : '');
    if (key !== segKey) {
      segKey = key;
      if (segLyr) map.remove(segLyr);
      segHl = null;
      var sr = { wkid: 4326 };
      segLyr = new AG.FeatureLayer({
        title: 'SCAT shoreline segments', objectIdField: 'oid', geometryType: 'polyline', spatialReference: sr,
        fields: [{ name: 'oid', type: 'oid' }, { name: 'segment_id', type: 'string' }, { name: 'seg_name', type: 'string' },
                 { name: 'seg_label', type: 'string' }, { name: 'esi_code', type: 'string' }, { name: 'esi_desc', type: 'string' },
                 { name: 'bank', type: 'string' }, { name: 'ep', type: 'string' }],
        source: segs.map(function (s, i) {
          return { geometry: { type: 'polyline', spatialReference: sr,
                               paths: s.path.map(function (part) { return part.map(function (c) { return [c[1], c[0]]; }); }) },
                   attributes: { oid: i + 1, segment_id: s.segment_id, seg_name: s.name || s.segment_id, seg_label: s.short || s.name || '',
                                 esi_code: s.esi_code || '', esi_desc: s.esi_desc || '', bank: s.bank || '',
                                 ep: ep ? epMapGroup(s.segment_id, ready, surveyed) : '' } };
        }),
        renderer: ep ? { type: 'unique-value', field: 'ep', uniqueValueInfos: [
                          { value: 'ready', label: 'Ready for review', symbol: { type: 'simple-line', color: [186, 104, 200], width: 6 } },
                          { value: 'surveyed', label: 'Surveyed', symbol: { type: 'simple-line', color: [255, 213, 79], width: 3.5 } }],
                        defaultSymbol: { type: 'simple-line', color: [107, 111, 112, 0.75], width: 2 } }
                 : di && di.renderer ? AG.rendererJson.fromJSON(di.renderer)
                 : { type: 'simple', symbol: { type: 'simple-line', color: [255, 213, 79], width: 4 } },
        labelingInfo: labelsFrom(di), labelsVisible: true
      });
      map.add(segLyr, map.layers.indexOf(pinLyr));   // under your point
      // first view with no GPS fix and nothing picked: show where the segments are
      if (!segFitted && F.lat == null && !F.segment && segs.length) {
        segFitted = true;
        segLyr.when(function () { return segLyr.queryExtent(); }).then(function (r) { if (r && r.extent) view.goTo(r.extent.expand(1.2)).catch(function () {}); });
      }
    }
    highlightPicked();
  }
  function highlightPicked() {
    if (!segLyr || !view) return;
    view.whenLayerView(segLyr).then(function (lv) {
      if (segHl) { segHl.remove(); segHl = null; }
      if (!F.segment) return;
      segLyr.queryObjectIds({ where: "segment_id = '" + String(F.segment).replace(/'/g, "''") + "'" }).then(function (ids) {
        if (ids && ids.length) segHl = lv.highlight(ids);
      });
    });
  }
  function zoomToSeg(id) {
    if (!segLyr || !view) return;
    segLyr.queryFeatures({ where: "segment_id = '" + String(id).replace(/'/g, "''") + "'", returnGeometry: true }).then(function (r) {
      var f = r.features && r.features[0];
      if (f) view.goTo({ target: f.geometry.extent.expand(1.6) }).catch(function () {});
    });
  }
  function placeMarker() {
    if (!pinLyr) return;
    pinLyr.removeAll();
    if (F.lat == null) return;
    pinLyr.add(new AG.Graphic({ geometry: { type: 'point', longitude: F.lon, latitude: F.lat },
      symbol: { type: 'simple-marker', size: 14, color: [240, 165, 0], outline: { color: [255, 255, 255], width: 2 } } }));
  }
  function setLoc(target, lat, lon, acc, from, coordsId, latId, lonId) {
    // a NEW point with nothing chosen yet re-opens the auto-pick (after 'Pick another', a later map tap never re-asked: QA P2-04)
    if (target === F && !F.segment && !F.no_segment_reason && from !== 'drone' && from !== 'restore') F._segDecided = false;
    if (target === F && from === 'gps') F._locAt = Date.now();
    if (target === F && from !== 'restore') { F._touched = true; saveDraftSoon(); }   // D4: the list re-sorts under the finger -- ignore list taps for a moment   // drone follow repeats; don't nag
    target.lat = Number(lat); target.lon = Number(lon); target.acc = acc == null ? null : Math.round(acc);
    $(coordsId).textContent = target.lat.toFixed(6) + ', ' + target.lon.toFixed(6) + (target.acc != null ? '  ± ' + target.acc + ' m' : '') + (from === 'map' ? '  (from the map)' : from === 'drone' ? '  (drone position)' : '');
    if (from !== 'typed' && latId) {   // inputs hold magnitudes; the hemisphere toggles hold the sign
      $(latId).value = Math.abs(target.lat).toFixed(6); $(lonId).value = Math.abs(target.lon).toFixed(6);
      [].forEach.call($('scLatHemi').children, function (b) { b.classList.toggle('active', b.dataset.val === (target.lat < 0 ? 'S' : 'N')); });
      [].forEach.call($('scLonHemi').children, function (b) { b.classList.toggle('active', b.dataset.val === (target.lon < 0 ? 'W' : 'E')); });
    }
    if (target === F && view) { placeMarker(); if (from !== 'map') view.goTo({ center: [F.lon, F.lat], zoom: Math.max(view.zoom, 15) }).catch(function () {}); }
    if (target === F && F.phase && !F.sub && cur().section === 'where') { autoPickSegment(); renderSegments(); }   // re-sort nearest-first
  }
  // Drone SCAT (Caleb 2026-11-30: "the scat app should use drone location instead of use my location"):
  // in drone mode every location button takes the selected drone's ground point (the spot UNDER it).
  var LOC_LABEL = DRONE ? '🚁 Use drone position' : '📍 Use My Location';
  function locate(btnId, onFix) {
    if (!DRONE) { gps(btnId, function (la, lo, acc) { onFix(la, lo, acc, 'gps'); }); return; }
    var d = droneCur(), b = $(btnId);
    if (!d) { A.toast(droneMsg || 'No drone is reporting for this incident. Click the map instead.', 5000); return; }
    b.classList.add('ok'); b.textContent = '🚁 Drone position used ✓ (click to update)';
    onFix(d.lat, d.lon, null, 'drone');
    A.toast('Point set under the drone. Click the map to move it to what the camera shows.', 4000);
  }
  // B3 (QA run 3): a Cancel while looking, a ~10 s limit, and the moment it fails (or is cancelled) a plain line
  // right under the button saying what to do instead -- not a toast over the controls. A map tap cancels too.
  var GPS_WAIT_MS = 10000, gpsJob = null;
  var GPS_FAIL = {
    scGps: 'No GPS — tap the map or search for your segment.',
    scZGps: 'No GPS — tap the map, use “Same as my survey point”, or just Next (the segment places it).',
    scZEndGps: 'No GPS — tap the map, or leave the end unmarked.',
    scEndGps: 'No GPS — tap the map, or just pick how much you covered.'
  };
  function gpsMsg(btnId, html) {
    var id = btnId + 'Msg', el = $(id), b = $(btnId);
    if (!el) { if (!html || !b) return; el = document.createElement('div'); el.id = id; el.className = 'gpsmsg'; b.parentNode.insertBefore(el, b.nextSibling); }
    el.innerHTML = html || ''; el.classList.toggle('hidden', !html);
  }
  function clearGpsMsgs() { Object.keys(GPS_FAIL).forEach(function (id) { gpsMsg(id, ''); }); }
  function cancelGps(say) {
    var j = gpsJob; if (!j) return;
    j.done = true; gpsJob = null; clearTimeout(j.t);
    A.busy(j.b, false);
    gpsMsg(j.btnId, say ? A.esc(GPS_FAIL[j.btnId] || 'No GPS — tap the map.') : '');
  }
  function gps(btnId, onFix) {
    var b = $(btnId);
    cancelGps(false); gpsMsg(btnId, '');
    var job = gpsJob = { btnId: btnId, b: b, done: false };
    var fail = function (why) {
      if (job.done) return; job.done = true; gpsJob = null; clearTimeout(job.t); A.busy(b, false);
      gpsMsg(btnId, A.esc(GPS_FAIL[btnId] || 'No GPS — tap the map.') + (why ? ' <small>(' + A.esc(why) + ')</small>' : ''));
    };
    var ok = function (la, lo, acc) {
      if (job.done) return; job.done = true; gpsJob = null; clearTimeout(job.t); A.busy(b, false); gpsMsg(btnId, '');
      b.classList.add('ok'); b.textContent = '📍 Location captured ✓ (tap to refresh)';
      onFix(la, lo, acc);
    };
    A.busy(b, true, 'Getting location…');
    gpsMsg(btnId, 'Looking for GPS (up to ' + Math.round(GPS_WAIT_MS / 1000) + ' s)… <button class="link" type="button" data-gpscancel="1">Cancel</button>');
    if (CONFIG.QA_GPS) { job.t = setTimeout(function () { ok(CONFIG.QA_GPS.lat, CONFIG.QA_GPS.lon, 8); }, 1200); return; }   // QA fake GPS (config.js)
    if (!navigator.geolocation) { fail('this browser has no location access'); return; }
    // our own limit as well: while the browser's permission prompt is open its own timeout does not run
    job.t = setTimeout(function () { fail(''); }, GPS_WAIT_MS + 1000);
    navigator.geolocation.getCurrentPosition(function (p) { ok(p.coords.latitude, p.coords.longitude, p.coords.accuracy); },
      function (e) { fail(e && e.code === 1 ? 'location is blocked for this page' : ''); },
      { enableHighAccuracy: true, timeout: GPS_WAIT_MS, maximumAge: 30000 });
  }
  function hemi(id) { return (document.querySelector('#' + id + ' .active') || {}).dataset.val; }
  function typed() {
    var la = Math.abs(parseFloat($('scLat').value)), lo = Math.abs(parseFloat($('scLon').value));
    if (hemi('scLatHemi') === 'S') la = -la;
    if (hemi('scLonHemi') === 'W') lo = -lo;
    if (isFinite(la) && isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180) setLoc(F, la, lo, null, 'typed', 'scCoords');
  }
  /** Zone / pit location screen: GPS for the start, optional end. */
  // map clicks set zone / pit / end points (Caleb 2026-11-20: desktop has no useful GPS). Zone: 1st click =
  // upstream start, 2nd = downstream end, later clicks move the nearer of the two. Pit: one point.
  var workLyr = null;
  function mapPoint(sec, la, lo) {
    if (sec === 'extent') { F.end_lat = la; F.end_lon = lo; $('scEndGps').textContent = '📍 End marked ✓'; renderExtent(); return; }
    var d = data(), isPit = F.sub && F.sub.items === 'pits';
    var setStart = function () { d.start_lat = la; d.start_lon = lo; d.start_acc = null; };
    var setEnd = function () { d.end_lat = la; d.end_lon = lo; };
    if (isPit || d.start_lat == null) setStart();
    else if (d.end_lat == null) setEnd();
    else if (Math.hypot(la - d.start_lat, lo - d.start_lon) <= Math.hypot(la - d.end_lat, lo - d.end_lon)) setStart();
    else setEnd();
    renderZoneGps();
  }
  function drawWorkPts() {
    if (!workLyr || !AG) return;
    workLyr.removeAll();
    if (!F || !F.phase) return;
    var sec = cur().section;
    var add = function (la, lo, rgb) {
      if (la == null) return;
      workLyr.add(new AG.Graphic({ geometry: { type: 'point', longitude: lo, latitude: la },
        symbol: { type: 'simple-marker', size: 12, color: rgb, outline: { color: [255, 255, 255], width: 2 } } }));
    };
    if (sec === 'zonegps') { var d = data(); add(d.start_lat, d.start_lon, [46, 204, 113]); add(d.end_lat, d.end_lon, [236, 35, 41]); }
    if (sec === 'extent') add(F.end_lat, F.end_lon, [236, 35, 41]);
  }
  function renderZoneGps() {
    var d = data(), isPit = F.sub.items === 'pits';
    // B1 (QA run 3): never blocked on GPS -- the map, the survey point, or no point at all (the segment places it)
    var noGps = '<small>No GPS? Tap the map, use your survey point, or just Next: the segment places it.</small>';
    $('scZq').innerHTML = isPit ? 'Where is the pit?' + (SPLIT ? '<small>Click the map, or ' + (DRONE ? 'use the drone position' : 'use your location') + '.</small>' : '') + noGps
      : 'Where does the oiled zone start?' + (SPLIT ? '<small>Click the map at the upstream end, then at the downstream end (optional). Or ' + (DRONE ? 'use the drone position' : 'use your location') + '.</small>'
                                                     : '<small>Stand at the upstream end and tap, or tap the map: first tap = start, second = downstream end.</small>') + noGps;
    var same = F.lat != null && !(d.start_lat === F.lat && d.start_lon === F.lon);
    $('scZSame').classList.toggle('hidden', F.lat == null);
    $('scZSame').textContent = same || d.start_lat == null ? '📌 Same as my survey point' : '📌 Survey point used ✓';
    drawWorkPts();
    $('scZCoords').textContent = d.start_lat != null ? d.start_lat.toFixed(6) + ', ' + d.start_lon.toFixed(6) + (d.start_acc != null ? '  ± ' + d.start_acc + ' m' : '') : 'No location yet';
    $('scZGps').textContent = d.start_lat != null ? (DRONE ? '🚁 Start set ✓ (click to use the drone again)' : '📍 Start captured ✓ (tap to refresh)') : LOC_LABEL;
    $('scZGps').classList.toggle('ok', d.start_lat != null);
    $('scZEndBox').classList.toggle('hidden', isPit);
    $('scZEndCoords').textContent = d.end_lat != null ? d.end_lat.toFixed(6) + ', ' + d.end_lon.toFixed(6) : 'Not marked (uses the start)';
    // typed coordinates box: label + end row follow zone / pit; fields show the current points unless being typed in
    $('scZStartLbl').textContent = isPit ? 'Pit location (latitude, longitude)' : 'Start (latitude, longitude)';
    $('scZEndTxtRow').classList.toggle('hidden', isPit);
    var fmt = function (la, lo) { return la != null ? la.toFixed(6) + ', ' + lo.toFixed(6) : ''; };
    if (document.activeElement !== $('scZStartTxt')) $('scZStartTxt').value = fmt(d.start_lat, d.start_lon);
    if (document.activeElement !== $('scZEndTxt')) $('scZEndTxt').value = fmt(d.end_lat, d.end_lon);
  }
  /** "46.87412, -113.99360" -> [lat, lon], or null. Also takes a space or semicolon between them. */
  function parseLatLon(t) {
    var m = /^\s*(-?\d+(?:\.\d+)?)\s*[,; ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(String(t || ''));
    if (!m) return null;
    var la = Number(m[1]), lo = Number(m[2]);
    return Math.abs(la) <= 90 && Math.abs(lo) <= 180 ? [la, lo] : null;
  }
  function typedZone(which) {
    var el = $(which === 'end' ? 'scZEndTxt' : 'scZStartTxt'), v = el.value.trim(), d = data(), p = parseLatLon(v);
    el.classList.toggle('bad', !!v && !p);
    $('scZTypeHint').textContent = v && !p ? 'Not read yet: type latitude, longitude in decimal degrees (e.g. 46.87412, -113.99360).'
                                           : 'Decimal degrees, latitude first. West longitudes are negative.';
    if (which === 'end') { if (p) { d.end_lat = p[0]; d.end_lon = p[1]; } else if (!v) { d.end_lat = null; d.end_lon = null; } }
    else if (p) { d.start_lat = p[0]; d.start_lon = p[1]; d.start_acc = null; }
    else return;
    renderZoneGps();
  }

  // ---------- extent / team ----------
  function renderExtent() {
    var opts = [50, 100, 250, 500, 800].map(function (v) { return { code: String(v), label: v + ' m' }; }).concat([{ code: 'whole', label: 'The whole segment' }, { code: '__other', label: 'Other…' }]);
    var v = F.length_surveyed_m, picked = F.whole_segment === 'yes' ? 'whole' : (v == null ? '' : ([50, 100, 250, 500, 800].indexOf(Number(v)) >= 0 ? String(v) : '__other'));
    tiles($('scExtentTiles'), opts, picked, false, { whole: 'green' }, 'blue');
    $('scExtentNumBox').classList.toggle('hidden', picked !== '__other');
    if (picked === '__other') $('scExtentNum').value = v == null ? '' : v;
    $('scEndCoords').textContent = F.end_lat != null ? F.end_lat.toFixed(6) + ', ' + F.end_lon.toFixed(6) : (SPLIT ? 'Not marked yet (or click the map)' : 'Not marked yet');
    drawWorkPts();
  }
  function onExtentTile(code) {
    if (code === 'whole') { F.whole_segment = 'yes'; F.length_surveyed_m = null; }
    else if (code === '__other') { F.whole_segment = ''; F.length_surveyed_m = ''; renderExtent(); $('scExtentNum').focus(); return; }
    else { F.whole_segment = ''; F.length_surveyed_m = Number(code); }
    renderExtent();
  }
  function renderTeam() { $('scTeamId').value = F.team_id; $('scTeamMembers').value = F.team_members; }

  // ---------- items (zones, pits) ----------
  function itemTitle(items, it, i) {
    if (items === 'zones') return 'Zone ' + zoneId(i) + (it.bank_zone ? ' · ' + label('bank_zone', it.bank_zone) : '') +
      (it.distribution_band ? ' · ' + label('distribution_band', it.distribution_band).split(':')[0] : it.count_per_m2 != null ? ' · ' + it.count_per_m2 + '/m²' : '') +
      (it.thickness ? ' · ' + label('thickness', it.thickness).split(':')[0] : '');
    return 'Pit ' + (i + 1) + (it.zone_ref && it.zone_ref !== 'none' ? ' in zone ' + it.zone_ref : '') + (it.pit_depth_cm != null ? ' · ' + it.pit_depth_cm + ' cm deep' : '') +
      (it.subsurface_character ? ' · ' + label('subsurface_character', it.subsurface_character).split(':')[0] : '');
  }
  // A4 (QA run 3): a zone / pit with none of these answered is empty and is never kept (pre-fills don't count)
  var ITEM_DATA = { zones: ['substrate_type', 'oil_on', 'length_m', 'width_m', 'distribution_mode', 'distribution_band', 'count_per_m2', 'avg_size_cm', 'thickness',
                            'oil_character', 'oil_height_on_plants_cm', 'plant_part', 'mobile', 'sticky', 'notes'],
                    pits: ['substrate_surface', 'pit_depth_cm', 'oiled_top_cm', 'oiled_bottom_cm', 'subsurface_character', 'sheen_color', 'clean_below', 'notes'] };
  function itemEmpty(items, it) {
    if (!it || it.review_of) return false;   // an endpoint re-dig of a surveyed pit is kept
    return !ITEM_DATA[items].some(function (k) {
      var v = it[k], pre = it._pre && it._pre[k];
      if (pre && String(pre.v) === String(v)) return false;
      return Array.isArray(v) ? v.length > 0 : (v != null && v !== '');
    });
  }
  /** Copy of an item for the record: no UI-only keys. */
  function itemOut(o) { delete o.skipped_map; delete o._pre; return o; }
  function renderItems(s) {
    var arr = F[s.items];
    $('scItemsQ').innerHTML = A.esc(s.q) + '<small>' + A.esc(s.sub) + '</small>';
    var none = s.key === 'pits' && F.phase === 'survey' && !arr.length;   // C3
    $('scItemsNone').classList.toggle('hidden', !none);
    if (none) tiles($('scItemsNone'), [{ code: 'yes', label: 'No pits dug' }], F.no_pits_dug, false, null, 'green');
    $('scItemsList').innerHTML = arr.map(function (it, i) {
      return '<button type="button" class="tile seg t-blue" data-i="' + i + '"><span>' + A.esc(itemTitle(s.items, it, i)) + '<small>Tap to edit</small></span></button>';
    }).join('') || '<div class="hint">None yet.</div>';
    $('scItemsAdd').textContent = '+ Add ' + (arr.length ? 'another ' : (/^[aeiou]/i.test(s.label) ? 'an ' : 'a ')) + s.label;
  }
  function openItem(items, i, at, fromReview) {   // at: the step to open on; fromReview: a step tapped on 'Check and save' (QA run 4)
    var arr = F[items];
    var isNew = i == null;
    if (isNew) { arr.push(items === 'zones' ? newZone() : { zone_ref: '', bank_zone: '', start_lat: null, start_lon: null, notes: '', _pre: {} }); i = arr.length - 1; }
    if (items === 'pits') F.no_pits_dug = '';
    F.sub = { items: items, index: i, data: arr[i], i: 0, skipped: arr[i].skipped_map || {}, isNew: isNew, fromReview: !!fromReview };
    go(at || 0);
  }
  /** D8 (QA run 3): a new zone starts with what the record already says -- its bank from the segment, what the
   *  oil is on from 'Which of these have oil on them?' (one type) or the bank type. Every question is still asked. */
  function newZone() {
    var z = { bank_side: '', bank_zone: '', start_lat: null, start_lon: null, oil_character: [], plant_part: [], notes: '', _pre: {} };
    var seg = segments().filter(function (x) { return x.segment_id === F.segment; })[0];
    var bank = F.bank || (seg && seg.bank) || '';
    if (bank) { z.bank_side = bank; z._pre.bank_side = { v: bank, why: F.bank && !F._bankAuto ? 'the bank you picked' : 'the segment' }; }
    var oiled = F.bank_types_oiled || [], sub = oiled.length === 1 ? oiled[0] : (!oiled.length && F.bank_type_primary) || '';
    if (sub) { z.substrate_type = sub; z._pre.substrate_type = { v: sub, why: oiled.length ? 'the oiled bank type you picked' : 'the bank type' }; }
    return z;
  }
  function closeItem(keep) {
    var sub = F.sub; if (!sub) return;
    if (keep && itemEmpty(sub.items, sub.data)) {   // A4: nothing about the oil recorded -> not kept
      keep = false;
      A.toast('Nothing about the ' + (sub.items === 'pits' ? 'pit' : 'oil') + ' was recorded, so this ' + (sub.items === 'pits' ? 'pit' : 'zone') + ' was not kept.', 4500);
    }
    if (!keep) F[sub.items].splice(sub.index, 1);
    else { sub.data.skipped = Object.keys(sub.skipped); sub.data.skipped_map = sub.skipped; }
    F.sub = null;
    go(F.i);
  }

  // ---------- STR ----------
  function worse(a, b) { var o = ['A', 'B', 'C', 'D']; if (o.indexOf(a) < 0) return b; if (o.indexOf(b) < 0) return a; return o[Math.max(o.indexOf(a), o.indexOf(b))]; }
  function shift(letter, n) { var o = ['A', 'B', 'C', 'D'], i = o.indexOf(letter); if (i < 0) return letter; return o[Math.max(0, Math.min(3, i + n))]; }
  var CONDITIONS = {
    '': function () { return true; },
    flowing_water: function () { return flowing(); },
    flowing_no_containment: function () { return flowing() && F.containment !== 'yes'; },
    sheltered_bank: function () { return F.current_dominated !== 'yes'; },
    riparian_bank: function () { return ['vegetated_bank', 'wooded_bank', 'marsh_wetland'].indexOf(F.bank_type_primary) >= 0; }
  };
  /** Per-method scores for a shoreline type code and oil category. */
  function strScores(code, cat) {
    var xw = ((cfg && cfg.crosswalk) || []).filter(function (r) { return r.code === code; })[0];
    if (!xw || !cfg.matrix) return null;
    var habs = [xw.primary].concat(xw.rule === 'worst_of' && xw.secondary ? [xw.secondary] : []).filter(function (h) { return cfg.matrix[h]; });
    if (!habs.length) return null;
    var methods = {};
    habs.forEach(function (h) { Object.keys(cfg.matrix[h]).forEach(function (m) { methods[m] = 1; }); });
    return Object.keys(methods).map(function (m) {
      var base = habs.reduce(function (acc, h) { var v = (cfg.matrix[h][m] || {})[cat] || '-'; return acc == null ? v : worse(acc, v); }, null);
      var adj = base, why = [];
      ((cfg && cfg.overrides) || []).forEach(function (o) {
        if (o.method !== m) return;
        if (o.habitat !== '*' && habs.indexOf(o.habitat) < 0) return;
        if (o.oil_category !== '*' && o.oil_category !== cat) return;
        var test = CONDITIONS[o.condition]; if (!test || !test()) return;
        if (o.adjust === 'na') adj = '-'; else if (o.adjust === '+1') adj = shift(adj, 1); else if (o.adjust === '-1') adj = shift(adj, -1);
        else if (o.adjust.indexOf('set:') === 0) adj = o.adjust.slice(4);
        why.push(o.rationale);
      });
      var absence = ((cfg.absence || {})[habs[0]] || {})[m] || '';
      return { method: m, base: base, adjusted: adj, why: why, habitats: habs, absence: absence };
    }).sort(function (a, b) {
      var o = { A: 0, B: 1, C: 2, D: 3, I: 4, '-': 5 };
      return (o[a.adjusted] - o[b.adjusted]) || (o[a.base] - o[b.base]) || a.method.localeCompare(b.method);
    });
  }
  /** An inland shoreline type (the app's own typing list) whose crosswalk row lands on a NOAA (coastal) habitat. */
  function isInlandShore(code) {
    var xw = ((cfg && cfg.crosswalk) || []).filter(function (r) { return r.code === code; })[0];
    return !!(xw && xw.primary && shoreTypes().some(function (t) { return t.code === code; }) && String(xw.primary) !== code);
  }
  function strOilHtml() { return '<div class="subq">What kind of oil is it? <span class="hint" style="display:inline">Needed to rank the methods.</span></div><div class="tiles" id="scStrOil"></div>'; }
  var OIL_KEY = 'wri_scat_oilcat_';   // + incident id: the oil type last used for this incident on this phone (D1)
  function prefillOil() {
    if (F.phase !== 'survey' || F.oil_category || F._oilPreDone || !S.incident) return;
    F._oilPreDone = true;
    var v = A.lsGet(OIL_KEY + S.incident.incident_id);
    if (v) { F.oil_category = v; F._pre = F._pre || {}; F._pre.oil_category = { v: v, why: 'your last survey on this incident' }; }
  }
  function renderStr() {
    var code = F.bank_type_primary || (F.zones[0] && F.zones[0].substrate_type) || '', cat = F.oil_category;
    var rows = code && cat ? strScores(code, cat) : null;
    // D1 (QA run 3): no dead end -- the oil type is asked right here, and a missing bank type links to its question
    $('scStrHead').innerHTML = !code ? '<div class="hint">Pick the bank type (or a zone substrate) and the oil type first, then this screen ranks the treatment options.</div>' +
        '<button class="link stypelink" type="button" data-jump="bank_type">Answer \u201cWhat is the bank mostly made of?\u201d</button>' + (cat ? '' : strOilHtml())
      : !cat ? strOilHtml()
      : !rows ? '<div class="hint">No NOAA habitat is mapped for ' + A.esc(shoreLabel(code)) + ' yet.</div>'
      : '<div class="hint">For <b>' + A.esc(shoreLabel(code)) + '</b>, scored by NOAA as <b>' + A.esc(rows[0].habitats.join(' / ')) + '</b>, with ' + A.esc(label('oil_category', cat).toLowerCase()) +
        '. A = least harm to the bank, D = most. Tap the methods you recommend.</div>' +
        // A7b (QA run 3, P6-01): the crew types are inland; the NOAA matrix rows are coastal habitats -- say so plainly
        (isInlandShore(code) ? '<div class="hint map-prefill">NOAA has no inland matrix: ratings shown are for the closest coastal habitat (' + A.esc(rows[0].habitats.join(' / ')) + ').</div>' : '');
    if (!cat) tiles($('scStrOil'), list('oil_category'), '', false, { I: 'amber', II: 'amber', III: 'orange', IV: 'red', V: 'red' });
    F.str.scores = rows || [];
    F.str.shore_code = code; F.str.habitats = rows ? rows[0].habitats : [];
    var MEANING = { A: 'Least harm to the bank', B: 'Some harm to the bank', C: 'Significant harm to the bank', D: 'Most harm to the bank', I: 'No guidance for this oil here' };
    var ABSENCE = { C: 'Doing this damages a clean bank', D: 'Doing this badly damages a clean bank' };
    $('scStrList').innerHTML = (rows || []).filter(function (r) { return r.adjusted !== '-'; }).map(function (r) {
      var on = F.str.recommended.indexOf(r.method) >= 0;
      var badge = '<span class="badge t-' + LETTER_TONE[r.adjusted] + '">' + A.esc(r.adjusted) + '</span>';
      var lines = [MEANING[r.adjusted] || ''];
      if (r.adjusted !== r.base) lines.push('NOAA says ' + r.base + '; here ' + r.adjusted + ' because ' + r.why.join('; '));
      var ab = String(r.absence || '').replace('*', '');
      if (ABSENCE[ab]) lines.push(ABSENCE[ab] + (r.absence.indexOf('*') >= 0 ? ' (worse when birds are nesting)' : ''));
      return '<button type="button" class="tile seg' + (on ? ' sel t-green' : '') + '" data-m="' + A.esc(r.method) + '">' + badge + '<span>' + A.esc(r.method) +
        '<small>' + A.esc(lines.filter(Boolean).join(' · ')) + '</small></span>' + (on ? '<span class="ck">✓</span>' : '') + '</button>';
    }).join('');
    $('scStrNA').textContent = rows ? (rows.filter(function (r) { return r.adjusted === '-'; }).length + ' methods not applicable here are hidden.') : '';
    $('scStrRefBtn').classList.toggle('hidden', !(rows && window.ScatRef && ScatRef.has('methods')));
    $('scStrNotes').value = F.str.rationale || '';
  }

  // ---------- Endpoint Review screens ----------
  function renderPacketBar() {
    var el = $('scPacketBar'), p = window.ScatPacket && ScatPacket.current(), err = window.ScatPacket && ScatPacket.lastError();
    var n = p ? Object.keys(p.segments || {}).length : 0, warn = p && p.criteria_warnings && p.criteria_warnings.length;
    var line = ScatPacket.isSyncing() ? 'Pulling the segment packet…'
      : p ? '<b>Segment packet:</b> ' + n + ' segment' + (n === 1 ? '' : 's') + ', ' + (p.criteria || []).length + ' criteria, synced ' + fmtDate(new Date(p.synced_at || 0).toISOString())
      : '<b>No segment packet on this phone yet.</b> It holds the surveys, treatment recommendations and criteria for this incident.';
    if (err) line += '<div style="color:#ff9a9d;margin-top:4px">' + A.esc(err.message || String(err)) + '</div>';
    if (warn) line += '<div style="color:#ffd27a;margin-top:4px">⚠ ' + warn + ' criteria tie in the config; tell the SCAT Coordinator.</div>';
    el.innerHTML = line + ' <button class="link" id="scPacketSync" type="button"' + (ScatPacket.isSyncing() ? ' disabled' : '') + '>' + (p ? 'Sync now' : 'Pull it now') + '</button>';
  }
  function syncPacket() {
    if (!S.incident) { A.toast('Pick the incident at the top first.'); return; }
    renderPacketBar();
    ScatPacket.sync(S.incident.incident_id).then(function () { A.toast('Segment packet updated.'); }, function (e) {
      if (e.code === 'pin_missing') { var pin = $('scPinInput'); window.scrollTo(0, 0); if (pin) pin.focus(); }
    }).then(function () { renderPacketBar(); renderSegments(); });
  }
  function thumbsHtml(ids) { return (ids || []).slice(0, 3).map(function (id) { return '<img class="th" data-file="' + A.esc(id) + '" alt="">'; }).join(''); }
  function loadThumbs(container) {
    [].forEach.call(container.querySelectorAll('img.th[data-file]:not([src])'), function (img) {
      ScatPacket.thumb(img.dataset.file).then(function (t) { img.src = 'data:' + t.mime + ';base64,' + t.base64; }, function () { img.classList.add('miss'); });
    });
  }
  function zoneSummary(z) {
    var f = (z && z.fields) || {};
    return [f.bank_zone && label('bank_zone', f.bank_zone), f.bank_side && label('bank_side', f.bank_side).split(' (')[0],
      f.distribution_band ? label('distribution_band', f.distribution_band).split(':')[0] : (f.count_per_m2 != null ? f.count_per_m2 + '/m²' : ''),
      f.thickness && label('thickness', f.thickness).split(':')[0], (f.oil_character || []).map(function (c) { return label('oil_character', c); }).join(', '),
      f.substrate_type && ('on ' + shoreLabel(f.substrate_type).toLowerCase()), f.length_m != null && f.length_m + ' m long'].filter(Boolean).join(' · ');
  }
  function pitSummary(f) {
    f = f || {};
    return [f.bank_zone && label('bank_zone', f.bank_zone), f.pit_depth_cm != null && f.pit_depth_cm + ' cm deep',
      f.oiled_top_cm != null && f.oiled_bottom_cm != null && ('oil ' + f.oiled_top_cm + '–' + f.oiled_bottom_cm + ' cm'),
      f.subsurface_character && label('subsurface_character', f.subsurface_character).split(':')[0], f.sheen_color && f.sheen_color !== 'none' && (f.sheen_color + ' sheen')].filter(Boolean).join(' · ');
  }
  function renderRecommended() {
    var pk = packet(), st = pkStr(pk), b = pkBasis(pk), html = '';
    var latest = pk && pk.latest_survey && b && pk.latest_survey.uuid !== b.uuid ? pk.latest_survey : null;
    var status = window.ScatPacket && ScatPacket.status(F.segment);
    if (!pk) {
      html = '<div class="pk"><div class="pk-h">Nothing on this phone for ' + A.esc(segName(F.segment)) + '</div><div class="pk-note">No survey or treatment recommendation has been pulled down for this segment. Go back and pull the packet (needs signal and the incident PIN), or carry on: the generic criteria still apply.</div></div>';
    } else {
      html += '<div class="pk-meta" style="margin-bottom:8px">Segment status: <b>' + A.esc(segStatusLabel(F.segment)) + '</b></div>';
      if (st) {
        var sf = st.fields || {};
        html += '<div class="pk"><div class="pk-h">Treatment recommendation <span class="pk-tag">rev ' + st.str_revision + '</span></div>' +
          '<div class="pk-big">' + ((sf.recommended || []).length ? (sf.recommended || []).map(A.esc).join(' · ') : 'No method recorded') + '</div>' +
          (sf.rationale ? '<div class="pk-note">' + A.esc(sf.rationale) + '</div>' : '') +
          '<div class="pk-meta">' + [sf.oil_category && label('oil_category', sf.oil_category), b && ('written from the survey of ' + fmtDate(b.captured_at)), st.team && ('by ' + st.team)].filter(Boolean).join(' · ') + '</div></div>';
      } else {
        html += '<div class="pk"><div class="pk-h">No treatment recommendation</div><div class="pk-note">The survey has no STR yet. Review against the criteria alone.</div></div>';
      }
      if (b) {
        var bf = b.fields || {}, zs = basisZones(pk), ps = basisPits(pk);
        html += '<div class="pk"><div class="pk-h">Survey ' + fmtDate(b.captured_at) + (bf.survey_kind ? ' <span class="pk-tag grey">' + A.esc(label('survey_kind', bf.survey_kind).split(':')[0]) + '</span>' : '') + '</div>' +
          '<div class="pk-meta">' + [b.team && ('team ' + b.team), bf.bank_type_primary && shoreLabel(bf.bank_type_primary), bf.water_level && ('water ' + label('water_level', bf.water_level).split(':')[0].toLowerCase()), bf.water_trend && label('water_trend', bf.water_trend).toLowerCase(),
            bf.whole_segment === 'yes' ? 'whole segment' : (bf.length_surveyed_m ? bf.length_surveyed_m + ' m surveyed' : '')].filter(Boolean).join(' · ') + '</div>' +
          (b.attachments && b.attachments.length ? '<div class="thumbs-row">' + thumbsHtml(b.attachments) + '</div>' : '') +
          (zs.length ? zs.map(function (z) { return '<div class="pk-zone"><b>Zone ' + A.esc((z.fields || {}).zone_id || '') + '</b>' + A.esc(zoneSummary(z)) + '</div>'; }).join('') : '<div class="pk-zone"><b>No oiled zones recorded</b></div>') +
          (ps.length ? '<div class="pk-zone"><b>' + ps.length + ' pit' + (ps.length === 1 ? '' : 's') + '</b>' + ps.map(function (x) { return A.esc(((x.fields || {}).pit_id || '') + ' ' + pitSummary(x.fields)); }).join('<br>') + '</div>' : '') +
          '</div>';
      }
      if (pk.recon && pk.recon.attachments && pk.recon.attachments.length) {
        html += '<div class="pk"><div class="pk-h">Recon photos ' + fmtDate(pk.recon.captured_at) + '</div><div class="pk-meta">' +
          [(pk.recon.fields || {}).oil_present && ('oil: ' + label('oil_present', pk.recon.fields.oil_present).split(':')[0].toLowerCase()), (pk.recon.fields || {}).oil_extent && label('oil_extent', pk.recon.fields.oil_extent).split(':')[0]].filter(Boolean).join(' · ') +
          '</div><div class="thumbs-row">' + thumbsHtml(pk.recon.attachments) + '</div></div>';
      }
      if (latest) html += '<div class="pk"><div class="pk-h">Later survey ' + fmtDate(latest.captured_at) + '</div><div class="pk-meta">' + [((latest.fields || {}).survey_kind) && label('survey_kind', latest.fields.survey_kind), ((latest.children || {}).zone || []).length + ' zone(s)'].filter(Boolean).join(' · ') + '. The criteria below are against the STR\'s survey; keep this one in mind.</div></div>';
      if (pk.reviews && pk.reviews.length) {
        var rv = pk.reviews[0], rf = rv.fields || {};
        html += '<div class="pk"><div class="pk-h">Last review ' + fmtDate(rv.captured_at) + ' <span class="pk-tag ' + ({ met: 'green', not_met: 'red', another_look: 'amber' }[rf.decision] || 'grey') + '">' + A.esc(label('endpoint_decision', rf.decision)) + '</span></div>' +
          (rf.what_is_left ? '<div class="pk-note">' + A.esc(rf.what_is_left) + '</div>' : '') + (rv.team ? '<div class="pk-meta">by ' + A.esc(rv.team) + '</div>' : '') + '</div>';
      }
    }
    $('scRecBody').innerHTML = html;
    loadThumbs($('scRecBody'));
  }
  function critItem(c) {
    return F.items[c.criterion_id] = F.items[c.criterion_id] || { criterion_id: c.criterion_id, group: c.group, criterion: c.criterion, method: c.method, placeholder: !!c.placeholder, answer: '', bank_zone: '', oil_extent: '', not_checked_reason: '', note: '' };
  }
  function photosTagged(tag) { return F.photos.filter(function (p) { return p.tag === tag; }).length; }
  function renderCrit(s) {
    var c = s.crit, it = critItem(c);
    $('scCritN').textContent = 'Criterion ' + (s.n + 1) + ' of ' + s.of;
    $('scCritQ').innerHTML = A.esc(c.criterion) + (c.placeholder && MANAGER ? ' <span class="pk-tag amber">placeholder</span>' : '') + (c.method ? '<small>How to check: ' + A.esc(c.method) + '</small>' : '');
    tiles($('scCritTiles'), list('endpoint_answer'), it.answer, false, { meets: 'green', not_met: 'red', not_checked: 'amber' });
    $('scCritNotMet').classList.toggle('hidden', it.answer !== 'not_met');
    if (it.answer === 'not_met') {
      tiles($('scCritWhere'), list('bank_zone'), it.bank_zone, false, null, 'blue');
      tiles($('scCritHow'), list('oil_extent'), it.oil_extent, false, { trace: 'green', sporadic: 'amber', patchy: 'amber', broken: 'orange', continuous: 'red' });
    }
    $('scCritWhy').classList.toggle('hidden', it.answer !== 'not_checked');
    if (it.answer === 'not_checked') tiles($('scCritReason'), list('not_checked_reason'), it.not_checked_reason, false, null, 'amber');
    // one free-text note per criterion (QA 2026-12-01 P4-02/P4-08): 'where exactly' when not met, the description when 'Other'
    var otherBox = it.answer === 'not_checked' && it.not_checked_reason === 'other';
    $('scCritOtherBox').classList.toggle('hidden', !otherBox);
    $('scCritNote').value = it.answer === 'not_met' ? it.note : '';
    $('scCritOther').value = otherBox ? it.note : '';
    var n = photosTagged('crit:' + c.criterion_id);
    $('scCritPhotoN').textContent = n ? n + ' photo' + (n === 1 ? '' : 's') + ' of this' : '';
  }
  function onCritTile(which, code) {
    var s = cur(); if (s.section !== 'crit') return;
    if (tapGuarded()) return;
    var it = critItem(s.crit);
    if (which === 'answer') {
      if (it.answer !== code) it.note = '';   // the note belongs to the answer it was written under
      it.answer = code; delete F.skipped[s.key];
      renderCrit(s);
      if (code !== 'meets') showFollowUp(code === 'not_met' ? 'scCritNotMet' : 'scCritWhy');   // QA run 4: Meets stays here (Photo of this / Next)
      return;
    }
    it[which] = it[which] === code ? '' : code;
    if (which === 'not_checked_reason' && it.not_checked_reason !== 'other') it.note = '';
    renderCrit(s);
    if (which === 'not_checked_reason' && it.not_checked_reason === 'other') $('scCritOther').focus();
  }
  function zoneReview(z) {
    var f = z.fields || {};
    return F.zone_reviews[z.uuid] = F.zone_reviews[z.uuid] || { review_of: z.uuid, zone_id: f.zone_id || '', bank_side: f.bank_side || '', bank_zone: f.bank_zone || '',
      start_lat: f.start_lat != null ? f.start_lat : null, start_lon: f.start_lon != null ? f.start_lon : null, result: '', thickness: '', oil_character: [], notes: '' };
  }
  function renderRZone(s) {
    var z = s.zone, zr = zoneReview(z), pk = packet(), b = pkBasis(pk);
    $('scRZq').innerHTML = 'Zone ' + A.esc((z.fields || {}).zone_id || String(s.n + 1)) + ' now?<small>Surveyed ' + A.esc(b ? fmtDate(b.captured_at) : '') + ': ' + A.esc(zoneSummary(z) || 'no detail recorded') + '</small>';
    $('scRZThumbs').innerHTML = thumbsHtml(z.attachments && z.attachments.length ? z.attachments : []);
    loadThumbs($('scRZThumbs'));
    tiles($('scRZTiles'), list('review_zone_result'), zr.result, false, { clean: 'green', residual: 'red', not_visited: 'grey' });
    $('scRZResidual').classList.toggle('hidden', zr.result !== 'residual');
    if (zr.result === 'residual') {
      tiles($('scRZThick'), list('thickness'), zr.thickness, false, { thick: 'red', cover: 'orange', coat: 'amber', stain: 'blue', film: 'green' }, null, TILE_HINTS.thickness);
      tiles($('scRZChar'), list('oil_character'), zr.oil_character, true, null, 'red');
      $('scRZRefBtn').classList.toggle('hidden', !(window.ScatRef && ScatRef.has('thickness')));
    }
    var n = photosTagged('zone:' + z.uuid);
    $('scRZPhotoN').textContent = n ? n + ' photo' + (n === 1 ? '' : 's') + ' of this zone' : '';
  }
  function onRZoneTile(which, code) {
    var s = cur(); if (s.section !== 'rzone') return;
    if (tapGuarded()) return;
    var zr = zoneReview(s.zone);
    if (which === 'result') {
      zr.result = code; delete F.skipped[s.key]; renderRZone(s);
      if (code === 'residual') showFollowUp('scRZResidual');
      return;
    }
    if (which === 'oil_character') { var i = zr.oil_character.indexOf(code); if (i >= 0) zr.oil_character.splice(i, 1); else zr.oil_character.push(code); }
    else zr[which] = zr[which] === code ? '' : code;
    renderRZone(s);
  }
  function myPitFor(uuid) { return F.pits.filter(function (x) { return x.review_of === uuid; })[0] || null; }
  function renderRPit(s) {
    var x = s.pit, f = x.fields || {}, mine = myPitFor(x.uuid), ans = F.pit_again[x.uuid] || '';
    $('scRPq').innerHTML = 'Dig again at pit ' + A.esc(f.pit_id || String(s.n + 1)) + '?<small>Surveyed: ' + A.esc(pitSummary(f) || 'no detail recorded') + '</small>';
    tiles($('scRPTiles'), [{ code: 'yes', label: 'Yes, dig it again' }, { code: 'no', label: 'No' }], ans, false, { yes: 'blue', no: 'grey' });
    $('scRPDone').innerHTML = mine ? '<div class="picked">Dug: ' + A.esc(itemTitle('pits', mine, F.pits.indexOf(mine))) + ' <button class="link" type="button" id="scRPEdit">edit</button></div>'
      : ans === 'yes' ? '<div class="hint">Tap Next to record what you find in the pit.</div>' : '';
  }
  function onRPitTile(code) {
    var s = cur(); if (s.section !== 'rpit') return;
    if (tapGuarded()) return;
    var x = s.pit;
    F.pit_again[x.uuid] = code; delete F.skipped[s.key];
    renderRPit(s);   // QA run 4: a tap only selects; Next opens the pit (yes) or moves on (no)
  }
  /** 'Yes, dig it again' + Next: the pit opens, pre-filled from the survey's pit. */
  function openRPit(s) {
    var x = s.pit, f = x.fields || {};
    var mine = myPitFor(x.uuid);
    if (!mine) {   // prefilled from the survey's pit so the record is comparable; the reviewer changes what differs
      F.pits.push({ review_of: x.uuid, zone_ref: f.zone_ref || '', bank_zone: f.bank_zone || '', substrate_surface: f.substrate_surface || '',
        start_lat: f.start_lat != null ? f.start_lat : (f.lat != null ? f.lat : null), start_lon: f.start_lon != null ? f.start_lon : (f.lon != null ? f.lon : null),
        pit_depth_cm: f.pit_depth_cm != null ? f.pit_depth_cm : null, oiled_top_cm: null, oiled_bottom_cm: null, notes: '' });
      mine = F.pits[F.pits.length - 1];
    }
    openItem('pits', F.pits.indexOf(mine));
  }
  function strMethods() { var st = pkStr(packet()); return (st && st.fields && st.fields.recommended) || []; }
  /** D3 (QA run 3): the criteria answered 'Does not meet' (screen order). */
  function critsNotMet() {
    return screens().filter(function (x) { return x.section === 'crit'; }).map(function (x) { return F.items[x.crit.criterion_id]; })
      .filter(function (it) { return it && it.answer === 'not_met'; });
  }
  function renderDecision() {
    var nm = critsNotMet();
    if (!F.decision && !F._decTouched && nm.length) { F.decision = 'not_met'; F._decPre = true; delete F.skipped.decision; }   // pre-pick, once
    if (F.decision === 'not_met' && !F.what_is_left && !F._wilTouched) {   // 'What is left?' from the criterion notes (Ray typed it 4x)
      F.what_is_left = nm.filter(function (it) { return it.note; }).map(function (it) {
        return it.criterion + (it.bank_zone ? ' (' + label('bank_zone', it.bank_zone).toLowerCase() + ')' : '') + ': ' + it.note;
      }).join('\n');
    }
    var pre = F._decPre && F.decision === 'not_met' && !F._decTouched;
    $('scDecPre').classList.toggle('hidden', !pre);
    if (pre) $('scDecPre').textContent = 'Pre-picked: ' + nm.length + ' criteri' + (nm.length === 1 ? 'on does' : 'a do') + ' not meet. Tap another answer if you decide otherwise.' + (F.what_is_left ? ' \u201cWhat is left?\u201d is filled from your criterion notes.' : '');
    tiles($('scDecTiles'), list('endpoint_decision'), F.decision, false, { met: 'green', not_met: 'red', another_look: 'amber' });
    $('scDecNotMet').classList.toggle('hidden', F.decision !== 'not_met');
    if (F.decision === 'not_met') {
      $('scWhatLeft').value = F.what_is_left;
      var ms = strMethods(), picked = F.followup_methods === null ? ms.slice() : F.followup_methods;
      var opts = ms.map(function (m) { return { code: m, label: m }; });
      (picked || []).forEach(function (m) { if (ms.indexOf(m) < 0) opts.push({ code: m, label: m }); });
      if (opts.length) tiles($('scDecMethods'), opts, picked, true, null, 'blue');
      else $('scDecMethods').innerHTML = '<div class="hint">No STR methods on this phone for this segment. Say what is needed in the box above.</div>';
      var same = ms.length && (picked || []).length === ms.length && ms.every(function (m) { return picked.indexOf(m) >= 0; });
      $('scDecSame').textContent = ms.length ? (same ? 'Same as the STR. Tap to change.' : 'Changed from the STR.') : '';
      tiles($('scDecPriority'), list('priority'), F.priority, false, { high: 'red', medium: 'amber', low: 'blue', none: 'grey' });
    }
    $('scDecLook').classList.toggle('hidden', F.decision !== 'another_look');
    if (F.decision === 'another_look') {
      tiles($('scLookTiles'), list('another_look_condition'), F.another_look_condition, false, null, 'amber');
      $('scLookDateBox').classList.toggle('hidden', F.another_look_condition !== 'date');
      $('scLookDate').value = F.another_look_date || '';
    }
  }
  function onDecisionTile(which, code) {
    if (cur().section !== 'decision') return;
    if (tapGuarded()) return;
    if (which === 'decision') {
      F.decision = code; F._decTouched = true; delete F.skipped.decision; renderDecision();
      if (code !== 'met') showFollowUp(code === 'not_met' ? 'scDecNotMet' : 'scDecLook');
      return;
    }
    if (which === 'followup_methods') { var arr = F.followup_methods === null ? strMethods().slice() : F.followup_methods; var i = arr.indexOf(code); if (i >= 0) arr.splice(i, 1); else arr.push(code); F.followup_methods = arr; }
    else F[which] = F[which] === code ? '' : code;
    renderDecision();
  }

  // ---------- hallway ----------
  function check1() {
    if (!S.incident) return 'Pick the incident at the top first.';
    if (F.phase === 'endpoint') return F.segment ? '' : 'Tap the segment you are reviewing.';
    if (F.segment) return '';
    if (F.no_segment_reason) return F.lat == null ? 'Drop your point first: with no segment, the point is all that places this record.' : '';
    return 'Pick the segment you are on (confirm the suggested one, or tap another). Off the mapped shoreline? Tap "Not on a mapped segment?" and say why.';
  }
  function hasData(s, d) {
    if (s.section === 'where' || s.section === 'recommended') return true;
    if (s.section === 'crit') { var ci = d.items[s.crit.criterion_id]; return !!(ci && ci.answer); }
    if (s.section === 'rzone') { var zr = d.zone_reviews[s.zone.uuid]; return !!(zr && zr.result); }
    if (s.section === 'rpit') return !!d.pit_again[s.pit.uuid];
    if (s.section === 'decision') return !!d.decision;
    if (s.section === 'team') return !!(d.team_id || d.team_members);
    if (s.section === 'extent') return d.whole_segment === 'yes' || (d.length_surveyed_m != null && d.length_surveyed_m !== '') || d.end_lat != null;
    if (s.section === 'zonegps') return d.start_lat != null;
    if (s.section === 'items') return d[s.items].length > 0 || (s.key === 'pits' && d.no_pits_dug === 'yes');
    if (s.section === 'photos') return d.photos.length > 0;
    // methods to choose from -> at least one (Natural Recovery = leave it); none mapped -> a note explaining the plan
    if (s.section === 'str') return (d.str.scores && d.str.scores.length) ? d.str.recommended.length > 0 : !!d.str.rationale;
    if (s.section === 'notes' || s.section === 'itemnotes') return !!d.notes;
    if (s.key === 'hazards') return !!((d.hazards || []).length || d.hazard_note || d.hazardNote);
    var v = d[s.field];
    return Array.isArray(v) ? v.length > 0 : (v != null && v !== '');
  }
  function go(i) {
    otherOpen = '';
    var scr = screens(), d = data(), last = scr.length - 1;
    i = Math.max(0, Math.min(last, i));
    while (i < last && scr[i].when && !scr[i].when(d)) i++;
    if (i === last && scr[i].when && !scr[i].when(d)) { if (F.sub) { closeItem(true); return; } i = last; }
    setIdx(i); lastGo = Date.now();
    prefillOil();
    if (scr[i].section === 'notes' && !F.team && F.team_id) F.team = F.team_id;   // D2: the team named on 'Who is surveying?'
    var s = scr[i], vis = scr.filter(function (x) { return !x.when || x.when(d); });
    $('scPhaseBar').classList.toggle('hidden', !F.phase);
    [].forEach.call(document.querySelectorAll('.sstep'), function (el) { el.classList.toggle('active', el.dataset.skey === s.section); });
    $('scProg').style.width = ((vis.indexOf(s) + 1) / vis.length * 100) + '%';
    var isReview = s.key === 'review';
    if (isReview && !F.sub) F._fromReview = false;   // back on 'Check and save': the jump is over
    var first = firstShown(scr, d);   // a zone's 'Which bank?' is hidden on still water: its first screen is then 'Where on the bank?'
    $('scBack').classList.toggle('hidden', !F.sub && i <= first);
    $('scBack').textContent = F.sub && i <= first ? 'Cancel' : 'Back';
    $('scSkip').classList.toggle('hidden', !!s.required || isReview);
    $('scNext').classList.toggle('hidden', isReview);
    $('scSave').classList.toggle('hidden', !isReview);
    render();   // first: the map pre-fill sets the answer while rendering (QA 2026-11-30: label said 'Tap an answer' over a ticked pre-fill)
    navLabel();
    window.scrollTo(0, 0);
    var dr = document.querySelector('.dright'); if (dr) dr.scrollTop = 0;
    syncPhaseTabs();
    placeMap(s.section);
    drawWorkPts();   // zone/pit points only show on their own steps
    saveDraftSoon();
  }
  /** Phones (QA run 3 B1): the one map follows the location steps -- Where, a zone / pit point, the survey end --
   *  so a crew with no GPS can tap it. The desktop split already shows it on every step. */
  function placeMap(sec) {
    if (SPLIT) return;
    var mw = document.querySelector('.map-wrap'); if (!mw) return;
    var slot = $(sec === 'zonegps' && F.sub ? 'scZMapSlot' : sec === 'extent' && !F.sub ? 'scEndMapSlot' : 'scWhereMapSlot');
    if (!slot || mw.parentNode === slot) return;
    slot.appendChild(mw);
    if (sec !== 'zonegps' && sec !== 'extent') return;
    initMap();
    if (view) {
      var d = data(), la = sec === 'zonegps' && d.start_lat != null ? d.start_lat : F.lat, lo = sec === 'zonegps' && d.start_lat != null ? d.start_lon : F.lon;
      setTimeout(function () { if (la != null) view.goTo({ center: [lo, la], zoom: Math.max(view.zoom, 16) }).catch(function () {}); else if (F.segment) zoomToSeg(F.segment); }, 120);
    }
  }
  /** The Next button's words: 'Tap an answer' on an unanswered single choice; 'Done' / 'Back to check' after a jump from the review. */
  function navLabel() {
    if (!F || !F.phase) return;
    var s = cur(), b = $('scNext'); if (!s) return;
    var back = F.sub ? !!F.sub.fromReview : !!F._fromReview && s.key !== 'review', subLast = !!F.sub && idx() === screens().length - 1;
    b.classList.remove('nudge');
    b.textContent = s.single && !s.preset && !hasData(s, data()) ? 'Tap an answer' : F.sub && (subLast || back) ? 'Done' : back ? 'Back to check' : 'Next';
  }
  /** QA run 4: 'pick an answer' is said on the Next button itself (a toast sat over the bottom answers). */
  function nudgeNext(text) {
    var b = $('scNext'); b.textContent = text;
    b.classList.remove('nudge'); void b.offsetWidth; b.classList.add('nudge');
  }
  /** QA run 4 (R4-R-03 / R4-A-03): after a line tapped on 'Check and save', Next / Skip go straight back to it. */
  function backToReview() {
    if (F.sub) { if (!F.sub.fromReview) return false; closeItem(true); return true; }   // the main flow still stands on the review: closing returns there
    if (!F._fromReview) return false;
    var k = screens().map(function (x) { return x.key; }).indexOf('review');
    if (k < 0) { F._fromReview = false; return false; }
    go(k); return true;
  }
  function firstShown(scr, d) { for (var k = 0; k < scr.length; k++) if (!scr[k].when || scr[k].when(d)) return k; return 0; }
  function prev() {
    var i = idx(), scr = screens(), d = data();
    if (F.sub && i <= firstShown(scr, d)) { closeItem(!F.sub.isNew); return; }   // A4: Cancel on a new zone / pit discards it; an existing one is kept
    i--; while (i > 0 && scr[i].when && !scr[i].when(d)) i--;
    go(i);
  }
  function next() {
    var s = cur(), d = data(), skipped = F.sub ? F.sub.skipped : F.skipped;
    if (s.section === 'where') { var m = check1(); if (m) { A.toast(m); return; } }
    if (s.required && !hasData(s, d) && s.section === 'tiles') { nudgeNext('Tap an answer'); return; }
    if (s.required && !hasData(s, d)) { A.toast(s.section === 'str' ? ((d.str.scores && d.str.scores.length) ? 'Tap at least one method you recommend (Natural Recovery = leave it to recover).' : 'No methods are mapped here: write the treatment plan in the notes.') : s.section === 'zonegps' ? (SPLIT ? (DRONE ? 'Click the map or use the drone position: a ' : 'Click the map or use your location: a ') : 'Tap Use My Location: a ') + (F.sub.items === 'pits' ? 'pit' : 'zone') + ' needs a point.' : s.section === 'decision' ? 'The decision is the record: tap one of the three.' : 'Tap an answer.'); return; }
    if (s.single && !s.preset && !hasData(s, d)) { nudgeNext('Tap an answer, or Skip'); return; }
    // Next on an empty optional screen counts as a skip: "skipped, not empty" holds either way
    if (hasData(s, d)) delete skipped[s.key]; else if (!s.required && s.key !== 'review' && s.section !== 'where') skipped[s.key] = true;
    if (s.section === 'rpit' && F.pit_again[s.pit.uuid] === 'yes' && !myPitFor(s.pit.uuid)) { openRPit(s); return; }   // 'Yes, dig it again' + Next
    if (backToReview()) return;
    if (F.sub && idx() === screens().length - 1) { closeItem(true); return; }
    go(idx() + 1);
  }
  function skip() {
    var s = cur(), d = data(), skipped = F.sub ? F.sub.skipped : F.skipped;
    if (s.required || s.key === 'review') return;
    if (!hasData(s, d)) skipped[s.key] = true;
    if (backToReview()) return;
    if (F.sub && idx() === screens().length - 1) { closeItem(true); return; }
    go(idx() + 1);
  }
  function render() {
    if (!F) return;
    if (DRONE) { renderDroneBar(); autoDroneWhere(); }
    var s = cur();
    if (!F.phase) { showPhase(); return; }
    $('scPhaseName').textContent = F.phase === 'recon' ? 'Recon SCAT' : F.phase === 'endpoint' ? 'Endpoint Review' : 'SCAT Survey';
    if (s.section === 'where') renderWhere();
    if (s.section === 'tiles') renderTileScreen(s);
    if (s.section === 'team') renderTeam();
    if (s.section === 'extent') renderExtent();
    if (s.section === 'items') renderItems(s);
    if (s.section === 'zonegps') renderZoneGps();
    if (s.section === 'itemnotes') { $('scItemNotes').value = data().notes || ''; $('scItemNotesQ').textContent = F.sub.items === 'pits' ? 'Anything else about this pit?' : 'Anything else about this zone?'; }
    if (s.section === 'photos') renderPhotos();
    if (s.section === 'str') renderStr();
    if (s.section === 'recommended') renderRecommended();
    if (s.section === 'crit') renderCrit(s);
    if (s.section === 'rzone') renderRZone(s);
    if (s.section === 'rpit') renderRPit(s);
    if (s.section === 'decision') renderDecision();
    if (s.section === 'notes') { $('scNotes').value = F.notes; $('scTeam').value = F.team || F.team_id || ''; $('scOrg').value = F.org; }
    if (s.section === 'review') renderReview();
  }
  function showPhase() {
    [].forEach.call(document.querySelectorAll('.sstep'), function (el) { el.classList.toggle('active', el.dataset.skey === 'phase'); });
    $('scPhaseBar').classList.add('hidden');
    ['scBack', 'scSkip', 'scNext', 'scSave'].forEach(function (id) { $(id).classList.add('hidden'); });
    syncPhaseTabs();
  }
  function setPhase(p) { A.lsSet(PHASE_KEY, p); F = null; reset(); }
  // ---------- survey type tabs in the header (Caleb 2026-11-20; replace the 'change' link) ----------
  var PHASE_LABEL = { recon: 'Recon SCAT', survey: 'SCAT Survey', endpoint: 'Endpoint Review' };
  function syncPhaseTabs() {
    var p = (F && F.phase) || '';
    $('scPhaseTabs').classList.toggle('hidden', !p);
    document.body.setAttribute('data-phase', p);   // progress bar colour follows the survey type
    [].forEach.call(document.querySelectorAll('#scPhaseTabs .ptab'), function (b) { b.classList.toggle('on', b.dataset.code === p); });
  }
  function startedRecord() { return !!(F && F.phase && (idx() > 0 || F.segment || F.lat != null || (F.photos && F.photos.length))); }
  function onPhaseTab(e) {
    var b = e.target.closest('.ptab'); if (!b || !F || b.dataset.code === F.phase) return;
    if (startedRecord()) {
      var go2 = true;
      try { go2 = window.confirm('Switch to ' + PHASE_LABEL[b.dataset.code] + '? The ' + (PHASE_LABEL[F.phase] || 'record') + ' you started will be discarded.'); } catch (x) {}
      if (!go2) return;
      clearDraft();
    }
    setPhase(b.dataset.code);
  }
  function screensFor(d) { return screens(); }
  /** Test hook (also handy in the console): tap a tile on the current screen by code, or press a nav button. */
  window.__scatTap = function (code) { var b = document.querySelector('.sstep.active .tile[data-code="' + code + '"]'); if (b) b.click(); return !!b; };

  // ---------- photos ----------
  function addPhotos(input) {
    var files = [].slice.call(input.files || []); input.value = '';
    if (!files.length) { F._photoTag = ''; return; }
    var room = CONFIG.MAX_PHOTOS - F.photos.length;
    var tag = F._photoTag || '';   // QA run 4 (R4-L-02): bound to the criterion / zone that was showing when the camera opened
    if (files.length > room) A.toast('Up to ' + CONFIG.MAX_PHOTOS + ' photos per record. Save another record for more.');
    files.slice(0, Math.max(0, room)).reduce(function (p, f) {
      return p.then(function () { return A.downscale(f); }).then(function (blob) {
        // where and when the photo was taken rides along as the attachment's description
        var meta = JSON.stringify({ t: f.lastModified || Date.now(), lat: F.lat, lon: F.lon, segment: F.segment, seg_name: F.segment ? segName(F.segment) : '', phase: F.phase, tag: tag });
        F.photos.push({ blob: blob, name: f.name || 'photo.jpg', url: URL.createObjectURL(blob), meta: meta, tag: tag }); renderPhotos();
        if (tag) { A.toast('Photo added.'); render(); }
      }).catch(function (e) { A.toast(e.message); });
    }, Promise.resolve()).then(function () { F._photoTag = ''; });
  }
  // QA mode (CONFIG.QA): every camera button (main, zone, criterion) makes a labelled fake photo instead of
  // opening a file picker, so test agents never need files. Same path as a real photo after that.
  var qaN = 0;
  function qaPhoto() {
    if (!F) return;
    if (F.photos.length >= CONFIG.MAX_PHOTOS) { A.toast('Up to ' + CONFIG.MAX_PHOTOS + ' photos per record.'); F._photoTag = ''; return; }
    var c = document.createElement('canvas'); c.width = 1600; c.height = 1200;
    var x = c.getContext('2d'), hue = (qaN++ * 67) % 360;
    var gr = x.createLinearGradient(0, 0, 1600, 1200);
    gr.addColorStop(0, 'hsl(' + hue + ',45%,35%)'); gr.addColorStop(1, 'hsl(' + ((hue + 60) % 360) + ',45%,20%)');
    x.fillStyle = gr; x.fillRect(0, 0, 1600, 1200);
    x.fillStyle = '#fff'; x.font = 'bold 110px sans-serif'; x.fillText('QA TEST PHOTO #' + qaN, 80, 220);
    x.font = '56px sans-serif';
    var tag = F._photoTag || '';
    [(F.phase || '') + (tag ? ' · ' + tag : ''), 'segment: ' + (F.segment ? segName(F.segment) : '(none)'), new Date().toLocaleString(),
     F.lat != null ? F.lat.toFixed(5) + ', ' + F.lon.toFixed(5) : 'no location'].forEach(function (t, i) { x.fillText(t, 80, 400 + i * 90); });
    c.toBlob(function (blob) {
      if (!blob) { A.toast('Could not make the test photo'); return; }
      var meta = JSON.stringify({ t: Date.now(), lat: F.lat, lon: F.lon, segment: F.segment, seg_name: F.segment ? segName(F.segment) : '', phase: F.phase, tag: tag, src: 'qa' });
      F.photos.push({ blob: blob, name: 'qa-test-' + qaN + '.jpg', url: URL.createObjectURL(blob), meta: meta, tag: tag });
      F._photoTag = '';
      renderPhotos(); if (tag) render();
      A.toast('Test photo #' + qaN + ' added.');
    }, 'image/jpeg', 0.8);
  }
  function setupQaPhotos() {
    if (!CONFIG.QA) return;
    $('scCamInput').click = qaPhoto;   // the camera buttons all call this input's click()
    $('scCam').textContent = '🧪 Add test photo (QA)';
    $('scCam').classList.remove('hidden');
  }
  function renderPhotos() {
    $('scPhotoCount').textContent = F.photos.length ? F.photos.length + ' of ' + CONFIG.MAX_PHOTOS + ' photos' : 'No photos yet';
    saveDraftSoon();
    $('scPhotoGrid').innerHTML = F.photos.map(function (p, i) {
      return '<div class="ph"><img src="' + p.url + '" alt=""><button type="button" class="rm" data-i="' + i + '">×</button></div>';
    }).join('');
  }

  // ---------- review + save ----------
  // QA run 4 (R4-R-03 / R4-A-03): every line is tappable -- it opens that question (a zone / pit line opens its steps,
  // each step tappable), and after the change Next comes straight back here.
  function row(k, v, skipped, jump, extra) {
    return '<div class="r' + (jump ? ' rj' : '') + '"' + (jump ? ' data-jump="' + A.esc(jump) + '"' : '') + '><div class="k">' + A.esc(k) + '</div><div class="v">' +
      (skipped ? '<span class="skipped">skipped</span>' : extra && !v ? '' : A.esc(v || '—')) + (extra || '') + '</div>' + (jump ? '<span class="chev" aria-hidden="true">›</span>' : '') + '</div>';
  }
  function short(t, n) { t = String(t || ''); return t.length > n ? t.slice(0, n - 1).trim() + '…' : t; }
  function revBtn(attr, val, text) { return '<button type="button" class="ritem" ' + attr + '="' + A.esc(val) + '">' + text + '</button>'; }
  /** A zone / pit on the review: its title; tapped, its steps (each opens that step). */
  function revItems(items, idxs, title) {
    return idxs.map(function (i) {
      var it = F[items][i], key = items + ':' + i, open = F._revOpen === key, sk = it.skipped_map || {};
      var h = revBtn('data-item', key, A.esc(title ? title(it, i) : itemTitle(items, it, i)) + ' <small>' + (open ? 'close' : 'tap to change') + '</small>');
      if (open) h += '<div class="rsteps">' + ITEM_HALLWAY[items].map(function (st, k) {
        if (st.when && !st.when(it)) return '';
        var name = st.section === 'zonegps' ? 'Location' : st.section === 'itemnotes' ? 'Notes' : st.q, val;
        if (st.section === 'zonegps') val = it.start_lat != null ? 'point set' : 'no point (the segment places it)';
        else if (st.section === 'itemnotes') val = it.notes || '—';
        else {
          var v = it[st.field];
          if (Array.isArray(v)) val = v.map(function (c) { return String(labelFor(st, c)).split(':')[0]; }).join(', ');
          else if (v != null && v !== '') val = st.preset ? v + ' ' + st.unit : String(labelFor(st, v)).split(':')[0];
          val = val || (sk[st.key] ? 'skipped' : '—');
        }
        return revBtn('data-istep', key + ':' + k, '<span class="rk">' + A.esc(name) + '</span> ' + A.esc(val));
      }).join('') + '</div>';
      return h;
    }).join('');
  }
  function idxsOf(arr, keep) { var out = []; arr.forEach(function (x, i) { if (!keep || keep(x)) out.push(i); }); return out; }
  function renderReview() {
    var sk = F.skipped, html = row('Incident', S.incident ? S.incident.project_key + ' · ' + S.incident.client_name : '') +
      row('Segment', (F.segment ? segName(F.segment) : 'not on a mapped segment' + (F.no_segment_reason ? ' (' + F.no_segment_reason + ')' : '')) +
          (F.bank ? ' · ' + label('bank_side', F.bank) : ''), false, 'where') +
      row('Location', F.lat != null ? F.lat.toFixed(6) + ', ' + F.lon.toFixed(6) + (F.acc != null ? ' ± ' + F.acc + ' m' : '') : '', false, 'where');
    if (F.phase === 'recon') {
      html += row('Oil', F.oil ? label('oil_present', F.oil) : '', sk.oil, 'oil') +
        (F.oil === 'yes' ? row('How much', F.extent ? label('oil_extent', F.extent) : '', sk.extent, 'extent') : '') +
        row('Water', F.trend ? label('water_trend', F.trend) : '', sk.trend, 'trend') +
        row('Access', F.access ? label('access', F.access) : '', sk.access, 'access') +
        row('Hazards', F.hazards.map(function (h) { return label('hazard', h); }).concat(F.hazardNote ? [F.hazardNote] : []).join(' · '), sk.hazards, 'hazards') +
        row('Photos', String(F.photos.length), sk.photos, 'photos') +
        row('Priority', F.priority ? label('priority', F.priority) : '', sk.priority, 'priority');
    } else if (F.phase === 'endpoint') {
      var pk = packet(), st = pkStr(pk), scr = screens();
      var crits = scr.filter(function (x) { return x.section === 'crit'; }), zs = scr.filter(function (x) { return x.section === 'rzone'; }), ps = scr.filter(function (x) { return x.section === 'rpit'; });
      var answered = crits.map(function (x) { return F.items[x.crit.criterion_id]; }).filter(function (i) { return i && i.answer; });
      var dec = F.decision ? label('endpoint_decision', F.decision) : '';
      if (F.decision === 'not_met') dec += [F.what_is_left, (F.followup_methods === null ? strMethods() : F.followup_methods).join(', '), F.priority && (label('priority', F.priority).split(':')[0] + ' priority')].filter(Boolean).map(function (t) { return ' · ' + t; }).join('');
      if (F.decision === 'another_look') dec += F.another_look_condition ? ' · ' + (F.another_look_condition === 'date' ? F.another_look_date || 'date not set' : label('another_look_condition', F.another_look_condition)) : '';
      var critBtns = crits.map(function (x, n) {
        var i = F.items[x.crit.criterion_id];
        var a = i && i.answer ? label('endpoint_answer', i.answer) + (i.answer === 'not_met' && i.bank_zone ? ' (' + label('bank_zone', i.bank_zone).toLowerCase() + ')' : i.answer === 'not_checked' && i.not_checked_reason ? ' (' + label('not_checked_reason', i.not_checked_reason).toLowerCase() + ')' : '') : 'skipped';
        return revBtn('data-jump', x.key, '<span class="rk">' + (n + 1) + '. ' + A.esc(short(x.crit.criterion, 48)) + '</span> ' + A.esc(a));
      }).join('');
      var zoneBtns = zs.map(function (x) { var zr = F.zone_reviews[x.zone.uuid]; return revBtn('data-jump', x.key, A.esc('Zone ' + ((x.zone.fields || {}).zone_id || '') + ': ' + (zr && zr.result ? label('review_zone_result', zr.result) + (zr.thickness ? ', ' + label('thickness', zr.thickness).split(':')[0].toLowerCase() : '') : 'skipped'))); }).join('') +
        revItems('zones', idxsOf(F.zones), function (z, i) { return 'New ' + itemTitle('zones', z, i).toLowerCase(); });
      var newPits = idxsOf(F.pits, function (x) { return !x.review_of; });
      var pitBtns = ps.map(function (x) { var mine = myPitFor(x.pit.uuid); return revBtn('data-jump', x.key, A.esc('Pit ' + ((x.pit.fields || {}).pit_id || '') + ': ' + (mine ? 'dug again' + (mine.subsurface_character ? ', ' + label('subsurface_character', mine.subsurface_character).split(':')[0].toLowerCase() : '') : F.pit_again[x.pit.uuid] === 'no' ? 'not dug' : 'skipped'))); }).join('') +
        revItems('pits', newPits, function (x, i) { return 'New pit ' + (newPits.indexOf(i) + 1) + (x.pit_depth_cm != null ? ' · ' + x.pit_depth_cm + ' cm' : ''); });
      html += row('Against', st ? 'STR rev ' + st.str_revision + ': ' + ((st.fields || {}).recommended || []).join(', ') : 'no treatment recommendation on this phone', false, 'recommended') +
        row('Water', [F.water_level && label('water_level', F.water_level).split(':')[0], F.water_trend && label('water_trend', F.water_trend)].filter(Boolean).join(' · '), sk.water_level && sk.water_trend, 'water_level') +
        row('Criteria', '', !answered.length && crits.length > 0, crits.length ? crits[0].key : '', critBtns) +
        row('Zones', '', !zs.length && !F.zones.length, 'new_zones', zoneBtns) +
        row('Pits', '', !ps.length && !F.pits.length, 'new_pits', pitBtns) +
        row('Photos', String(F.photos.length), sk.photos, 'photos') +
        row('Decision', dec, false, 'decision');
    } else {
      html += row('Survey', [F.survey_kind && label('survey_kind', F.survey_kind), F.water_body && label('water_body', F.water_body)].filter(Boolean).join(' · '), sk.survey_kind && sk.water_body, 'survey_kind') +
        row('Water', [F.water_level && label('water_level', F.water_level), F.water_trend && label('water_trend', F.water_trend)].filter(Boolean).join(' · '), sk.water_level && sk.water_trend, 'water_level') +
        row('Surveyed', F.whole_segment === 'yes' ? 'Whole segment' : (F.length_surveyed_m ? F.length_surveyed_m + ' m' : ''), sk.extent, 'extent') +
        row('Bank', [F.bank_type_primary && shoreLabel(F.bank_type_primary), F.overbank_type && ('above: ' + label('overbank_type', F.overbank_type))].filter(Boolean).join(' · '), sk.bank_type, 'bank_type') +
        row('Oiled types', F.bank_types_oiled.map(shoreLabel).join(' · '), sk.bank_oiled, 'bank_oiled') +
        row('Access', [F.backshore_access && ('land side ' + F.backshore_access), F.alongshore_access && label('alongshore_access', F.alongshore_access), F.staging_suitable && ('staging ' + F.staging_suitable), F.current_dominated === 'yes' && 'strong current'].filter(Boolean).join(' · '), false, 'backshore_access') +
        row('Hazards', F.hazards.map(function (h) { return label('hazard', h); }).concat(F.hazard_note ? [F.hazard_note] : []).join(' · '), sk.hazards, 'hazards') +
        row('Zones', '', sk.zones && !F.zones.length, 'zones', revItems('zones', idxsOf(F.zones))) +
        row('Pits', F.pits.length ? '' : F.no_pits_dug === 'yes' ? 'None dug' : '', sk.pits && F.no_pits_dug !== 'yes' && !F.pits.length, 'pits', revItems('pits', idxsOf(F.pits))) +
        row('Photos', String(F.photos.length), sk.photos, 'photos') +
        row('Wildlife', F.wildlife.map(function (w) { return label('wildlife', w); }).join(' · ') + (F.wildlife_oiled === 'yes' ? ' · OILED' : ''), sk.wildlife, 'wildlife') +
        row('Issues', F.issues.map(function (w) { return label('issues', w); }).join(' · '), sk.issues, 'issues') +
        row('Oil type', F.oil_category ? label('oil_category', F.oil_category) : '', sk.oil_category, 'oil_category') +
        row('Recommend', F.str.recommended.join(' · ') + (F.str.rationale ? ' · ' + F.str.rationale : ''), sk.str, 'str');
    }
    var who = (window.Auth && Auth.current && Auth.current()) || null;
    html += row('Notes', F.notes, sk.notes, 'notes') + row('Who', [who && who.username ? who.username.replace(/_wrienviro$/i, '') + ' (signed in)' : '', F.team, F.org].filter(Boolean).join(' · '), false, 'notes');
    $('scReview').innerHTML = html;
  }
  /** A tap on 'Check and save': a zone / pit title opens its steps here; a step or a line opens that question. */
  function onReviewTap(e) {
    if (!F || F.sub || cur().key !== 'review') return;
    var t = e.target.closest('[data-istep]');
    if (t) { var p = t.dataset.istep.split(':'); openItem(p[0], Number(p[1]), Number(p[2]), true); return; }   // closing it lands back here (F.i)
    t = e.target.closest('[data-item]');
    if (t) { F._revOpen = F._revOpen === t.dataset.item ? '' : t.dataset.item; renderReview(); return; }
    t = e.target.closest('[data-jump]'); if (!t) return;
    var k = screens().map(function (x) { return x.key; }).indexOf(t.dataset.jump);
    if (k < 0) return;
    F._fromReview = true; go(k);
  }
  function save() {
    try { saveInner(); } catch (e) { saving = false; A.busy($('scSave'), false); A.toast('Could not save: ' + (e && e.message ? e.message : e), 8000); }
  }
  function saveInner() {
    var m = check1(); if (m) { A.toast(m); F.sub = null; go(0); return; }
    var b = $('scSave'); A.busy(b, true, 'Saving…');
    saving = true; clearTimeout(draftT);   // A2: no autosave from here on; the draft is cleared once the record is on the phone
    if (F.team) A.lsSet('wri_scat_team', F.team);
    if (F.org) A.lsSet('wri_scat_org', F.org);
    var fields = { record_type: F.phase === 'recon' ? 'recon' : F.phase === 'endpoint' ? 'endpoint_review' : 'scat_survey', schema_version: '1',
      segment_id: F.segment, no_segment_reason: F.segment ? '' : F.no_segment_reason,
      seg_name: F.segment ? segName(F.segment) : '',   // A8: what crews see (Saved list); segment_id stays the key
      bank_side: F.bank, lat: F.lat, lon: F.lon, gps_acc_m: F.acc, captured_at: F.captured,
      team: F.team, organization: F.org, notes: F.notes, skipped: Object.keys(F.skipped) };
    if (F.phase === 'recon') {
      Object.assign(fields, { oil_present: F.oil, oil_extent: F.extent, water_trend: F.trend, access: F.access, hazards: F.hazards.slice(), hazard_note: F.hazardNote, priority: F.priority });
    } else if (F.phase === 'endpoint') {
      var st0 = sticky(); st0.water_level = F.water_level; st0.water_trend = F.water_trend; A.lsSet(STICKY_KEY, JSON.stringify(st0));
      var pk = packet(), st = pkStr(pk), basis = pkBasis(pk), curPk = window.ScatPacket && ScatPacket.current(), scr = screens(), ms = strMethods();
      var follow = F.decision === 'not_met' ? (F.followup_methods === null ? ms.slice() : F.followup_methods.slice()) : [];
      Object.assign(fields, {
        decision: F.decision, water_level: F.water_level, water_trend: F.water_trend,
        str_uuid: st ? st.uuid : '', str_revision: st ? st.str_revision : null, basis_survey_uuid: basis ? basis.uuid : '',
        latest_survey_uuid: pk && pk.latest_survey ? pk.latest_survey.uuid : (basis ? basis.uuid : ''),
        criteria_version: (curPk && curPk.criteria_version) || (cfg && cfg.criteria_version) || '', packet_fetched_at: (curPk && curPk.fetched_at) || '',
        shore_code: epShoreCode(pk), oil_category: epOilCat(pk),
        what_is_left: F.what_is_left, followup_methods: follow, followup_same_as_str: F.decision === 'not_met' ? (ms.length > 0 && follow.length === ms.length && ms.every(function (m) { return follow.indexOf(m) >= 0; })) : null,
        priority: F.decision === 'not_met' ? F.priority : '', another_look_condition: F.decision === 'another_look' ? F.another_look_condition : '',
        another_look_date: F.decision === 'another_look' && F.another_look_condition === 'date' ? F.another_look_date : '',
        items: scr.filter(function (x) { return x.section === 'crit'; }).map(function (x) { var it = Object.assign({}, critItem(x.crit)); if (!it.answer) it.skipped = true; return it; }),
        zones: scr.filter(function (x) { return x.section === 'rzone'; }).map(function (x) { var zr = Object.assign({}, zoneReview(x.zone)); if (!zr.result) zr.skipped = true; return zr; })
          .concat(F.zones.map(function (z, i) { return itemOut(Object.assign({ zone_id: 'N' + (i + 1), review_of: '' }, z)); }).filter(function (o) { return !itemEmpty('zones', o); })),
        pits: F.pits.map(function (x, i) { return itemOut(Object.assign({ pit_id: (x.review_of ? 'R' : 'N') + (i + 1) }, x)); }).filter(function (o) { return !itemEmpty('pits', o); }),
        pits_not_dug: scr.filter(function (x) { return x.section === 'rpit' && F.pit_again[x.pit.uuid] === 'no'; }).map(function (x) { return x.pit.uuid; })
      });
    } else {
      var st = sticky();
      SURVEY.forEach(function (s) { if (s.sticky && s.field && !(DRONE && s.field === 'survey_method')) st[s.field] = F[s.field]; });
      st.team_id = F.team_id; st.team_members = F.team_members; A.lsSet(STICKY_KEY, JSON.stringify(st));
      if (F.oil_category && S.incident) A.lsSet(OIL_KEY + S.incident.incident_id, F.oil_category);   // D1
      var skipKeys = ['i', 'sub', 'segment', 'segmentLabel', 'bank', 'lat', 'lon', 'acc', 'captured', 'photos', 'skipped', 'team', 'name', 'org', 'notes', 'phase', 'zones', 'pits', 'str', 'rid'];
      Object.keys(F).forEach(function (k) { if (skipKeys.indexOf(k) < 0 && k.charAt(0) !== '_') fields[k] = F[k]; });   // '_' keys are the UI's own
      // ids from the on-screen order first (pits refer to zones by letter), then the empty ones go (A4)
      fields.zones = F.zones.map(function (z, i) { return itemOut(Object.assign({ zone_id: zoneId(i) }, z)); }).filter(function (o) { return !itemEmpty('zones', o); });
      fields.pits = F.pits.map(function (p, i) { return itemOut(Object.assign({ pit_id: 'P' + (i + 1) }, p)); }).filter(function (o) { return !itemEmpty('pits', o); });
      if (fields.pits.length) fields.no_pits_dug = '';
      fields.str = { oil_category: F.oil_category, containment: F.containment, shore_code: F.str.shore_code, habitats: F.str.habitats,
        recommended: F.str.recommended.slice(), rationale: F.str.rationale,
        scores: (F.str.scores || []).map(function (r) { return { method: r.method, base: r.base, adjusted: r.adjusted, why: r.why }; }),
        matrix_source: cfg && cfg.matrix_source };
    }
    var rec = { recon_id: F.rid || A.uuid(), kind: 'scat', incident: S.incident, fields: fields };   // rid: a draft of a saved record is never offered back
    Outbox.enqueue(rec, F.photos.map(function (p) { return { blob: p.blob, name: p.name, meta: p.meta || '' }; })).then(function () {
      A.busy(b, false); clearDraft(); saving = false;
      try { navigator.serviceWorker && navigator.serviceWorker.ready.then(function (r) { return r.sync && r.sync.register('wri-scat-outbox'); }).catch(function () {}); } catch (e) {}
      showDone(rec.recon_id, { segment: F.segment, segmentLabel: F.segmentLabel, bank: F.bank, lat: F.lat, lon: F.lon, acc: F.acc });
    }, function (e) { saving = false; A.busy(b, false); A.toast('Could not save on this phone: ' + e.message + '. Free up storage and try again.', 8000); });
  }
  // ---------- saved screen ----------
  var done = null;   // { id, keep } while the Saved screen is up
  function showDone(id, keep) {
    done = { id: id, keep: keep };
    [].forEach.call(document.querySelectorAll('.sstep'), function (el) { el.classList.toggle('active', el.dataset.skey === 'done'); });
    ['scBack', 'scSkip', 'scNext', 'scSave'].forEach(function (k) { $(k).classList.add('hidden'); });
    $('scProg').style.width = '100%';
    lastGo = Date.now();   // a second tap on Save must not land on 'New record'
    renderDone();
    window.scrollTo(0, 0);
  }
  function renderDone() {
    if (!done) return;
    Outbox.list().then(function (rs) {
      var r = rs.filter(function (x) { return x.recon_id === done.id; })[0];
      var st = !r ? '' : r.status === 'sent' ? 'Uploaded' + (r.photos_failed ? ', ' + r.photos_failed + ' photo(s) failed' : '') + '.'
        : r.status === 'needs_pin' ? 'Waiting for the incident PIN (enter it at the top of this tab).'
        : r.status === 'failed' ? 'Could not upload: ' + (r.last_error || '') + ' See "Saved" at the top.'
        : !navigator.onLine ? 'No signal: it uploads by itself when you are back in coverage.'
        : r.last_error && r.last_error !== 'No signal' ? (r.submitted ? 'Record is up; a photo upload failed, retrying by itself…' : 'Upload failed, retrying by itself…')
        : 'Uploading now…' + (r.submitted ? ' record is up, photos sending.' : '');
      $('scDoneSub').textContent = st;
    });
  }
  function reset(keep) {
    if (F) F.photos.forEach(function (p) { URL.revokeObjectURL(p.url); });
    done = null;
    F = fresh();
    if (keep) { F.segment = keep.segment; F.segmentLabel = keep.segmentLabel; F.bank = keep.bank; F.lat = keep.lat; F.lon = keep.lon; F.acc = keep.acc; }
    resetUi();
    go(keep ? 1 : 0);   // same segment: straight to the first question
    checkDraft();
  }
  function resetUi() {
    cancelGps(false); clearGpsMsgs();
    ['scSegSearch', 'scLat', 'scLon', 'scNotes', 'scTileNote', 'scTileNum', 'scItemNotes', 'scStrNotes', 'scExtentNum', 'scWhatLeft', 'scLookDate', 'scNoSegNote'].forEach(function (id) { $(id).value = ''; });
    if (F.lat != null) setLoc(F, F.lat, F.lon, F.acc, 'restore', 'scCoords', 'scLat', 'scLon');
    else { $('scCoords').textContent = 'No location yet'; $('scGps').textContent = LOC_LABEL; $('scGps').classList.remove('ok'); placeMarker(); }
    var ended = F.end_lat != null;
    $('scEndGps').textContent = ended ? '📍 End marked ✓' : DRONE ? '🚁 Mark the end at the drone' : '📍 Mark the end'; $('scEndGps').classList.toggle('ok', ended);
    $('scLocBox').classList.add('hidden');
  }

  // ---------- unfinished record survives a reload (QA run 3 A2) ----------
  // The record in progress (F) is written to the phone's IndexedDB on every step / answer (debounced), photos
  // apart and only when they change. On open, a draft for this incident is offered back: Carry on / Discard.
  // Save and Discard clear it; a draft whose id is already in the outbox (saved) is dropped, never offered.
  var DRAFT_KEY = 'scat_draft', DRAFT_PH_KEY = 'scat_draft_photos', draftT = null, saving = false, draftOffer = null, draftPhSig = '';
  // _touched = the crew did something on this record (a tap, typing, a location) -- 'Another record on this segment' alone is no draft
  function draftable() { return !!(F && F.phase && F._touched && !done && !saving && !draftOffer && S.incident && window.Store && startedRecord()); }
  function saveDraftSoon() { clearTimeout(draftT); draftT = setTimeout(saveDraft, 400); }
  function saveDraft() {
    clearTimeout(draftT);
    if (!draftable()) return;
    var o = {};
    Object.keys(F).forEach(function (k) { if (k !== '_screens' && k !== 'photos') o[k] = F[k]; });
    try { o = JSON.parse(JSON.stringify(o)); } catch (e) { return; }
    Store.kvSet(DRAFT_KEY, { incident_id: S.incident.incident_id, rid: F.rid, at: Date.now(), seg_name: F.segment ? segName(F.segment) : '', F: o }).catch(function () {});
    var sig = F.rid + '|' + F.photos.map(function (p) { return p.name + p.meta; }).join('|');
    if (sig !== draftPhSig) {
      draftPhSig = sig;
      Store.kvSet(DRAFT_PH_KEY, { rid: F.rid, photos: F.photos.map(function (p) { return { blob: p.blob, name: p.name, meta: p.meta || '', tag: p.tag || '', droneId: p.droneId || '' }; }) }).catch(function () {});
    }
  }
  function clearDraft() {
    clearTimeout(draftT); draftOffer = null; draftPhSig = ''; $('scDraftBox').classList.add('hidden');
    if (window.Store) { Store.kvSet(DRAFT_KEY, null).catch(function () {}); Store.kvSet(DRAFT_PH_KEY, null).catch(function () {}); }
  }
  function checkDraft() {
    if (!F || done || draftOffer || !S.incident || !window.Store || startedRecord()) return;
    var inc = S.incident.incident_id;
    Store.kvGet(DRAFT_KEY).then(function (d) {
      if (!d || !d.F || !d.F.phase || String(d.incident_id) !== String(inc) || startedRecord() || done) return;
      return Outbox.list().then(function (rs) {
        if (rs.some(function (r) { return r.recon_id === d.rid; })) { clearDraft(); return; }   // saved already: never resurrect it
        draftOffer = d;
        var what = { recon: 'recon', survey: 'survey', endpoint: 'endpoint review' }[d.F.phase] || 'record';
        $('scDraftMsg').textContent = 'Carry on with your unfinished ' + what + (d.seg_name ? ' on ' + d.seg_name : '') + '?';
        $('scDraftSub').textContent = 'Started ' + fmtDate(new Date(d.F.captured || d.at).toISOString()) + ', last changed ' + fmtDate(new Date(d.at).toISOString()) + '.';
        $('scDraftBox').classList.remove('hidden');
      });
    }).catch(function () {});
  }
  function restoreDraft() {
    var d = draftOffer; if (!d) return;
    draftOffer = null; $('scDraftBox').classList.add('hidden');
    Store.kvGet(DRAFT_PH_KEY).catch(function () { return null; }).then(function (ph) {
      if (F) F.photos.forEach(function (p) { URL.revokeObjectURL(p.url); });
      done = null;
      A.lsSet(PHASE_KEY, d.F.phase);
      F = d.F; F._screens = null;
      if (!F.rid) F.rid = d.rid || A.uuid();
      F.photos = ((ph && ph.rid === F.rid && ph.photos) || []).map(function (p) { return Object.assign({}, p, { url: URL.createObjectURL(p.blob) }); });
      draftPhSig = F.rid + '|' + F.photos.map(function (p) { return p.name + p.meta; }).join('|');
      if (F.sub) { F.sub.data = (F[F.sub.items] || [])[F.sub.index]; if (!F.sub.data) F.sub = null; }
      resetUi();
      go(idx());
      A.toast('Carried on where you left off.');
    });
  }

  // ---------- my records ----------
  function renderMine() {
    Outbox.list().then(function (rs) {
      var mine = rs.filter(function (r) { return r.kind === 'scat'; }).slice(0, 10);
      $('scList').innerHTML = mine.length ? mine.map(function (r) {
        var st = r.status === 'sent' ? '<span class="s green">Uploaded' + (r.photos_failed ? ' · ' + r.photos_failed + ' photo(s) failed' : '') + '</span>'
          : r.status === 'needs_pin' ? '<span class="s red">Waiting for the incident PIN</span>'
          : r.status === 'failed' ? '<span class="s red">' + A.esc(r.last_error || 'Could not upload') + '</span>'
          : '<span class="s amber">' + (r.submitted ? 'Record uploaded · photos sending' : navigator.onLine ? 'Uploading' : 'Waiting for signal') +
            (navigator.onLine && r.last_error && r.last_error !== 'No signal' ? ' · failed (' + A.esc(r.last_error) + '), retrying' : '') + '</span>';
        return '<div class="item"><div class="t">' + A.esc(A.recordTitle(r)) + '</div><div>' + new Date(r.created_at).toLocaleString() +
          ' · ' + A.esc(r.incident ? r.incident.project_key : '') + (r.photo_count ? ' · ' + r.photo_count + ' photo(s)' : '') + '</div><div>' + st + '</div></div>';
      }).join('') : '<div class="hint">Nothing yet.</div>';
    });
  }

  // ---------- SCAT's own PIN (FORM_KINDS.scat.pin_scope) ----------
  // The incident Gateway PIN never goes to the SCAT API. While the API is a sandbox it has its own
  // PIN, asked for here; records wait (needs_pin, SCAT only) until it is right.
  var SCOPE = (window.FORM_KINDS && FORM_KINDS.scat && FORM_KINDS.scat.pin_scope) || '';
  function checkPin() {
    if (!SCOPE || !CONFIG.SCAT_API) { $('scPinBox').classList.add('hidden'); return; }
    Promise.all([Outbox.scopedPinFor(SCOPE), Outbox.needsScopedPin(SCOPE)]).then(function (a) {
      var have = !!a[0], waiting = a[1] || 0, show = !have || waiting > 0;
      $('scPinBox').classList.toggle('hidden', !show);
      // QA run 5 (R5-P2-01): no PIN = no segments (they load with sign-in + PIN), so nothing else is usable yet --
      // the PIN is the first step after signing in, not something discovered at the end of a record
      var main = $('scPinBox').closest('main'); if (main) main.classList.toggle('needpin', !have);
      if (!show) return;
      // R5-P2-02: "wrong or has changed" only when a PIN WAS entered and the server refused it
      $('scPinMsg').textContent = !have
        ? (waiting ? 'Enter the incident PIN: ' + waiting + ' saved record(s) are waiting for it.' : 'Enter the incident PIN to start.')
        : 'The incident PIN is wrong or has changed: ' + waiting + ' record(s) are waiting. Enter the current incident PIN.';
      $('scPinSub').textContent = have ? 'Ask your crew lead for the current PIN.'
        : 'Your crew lead has it. It unlocks this incident\u2019s segments and sends your records.';
      if (!have) { var inp = $('scPinInput'); if (inp && document.activeElement !== inp) try { inp.focus({ preventScroll: true }); } catch (e) {} }
    });
  }
  function submitScatPin() {
    var pin = $('scPinInput').value.trim(), b = $('scPinBtn'); if (!pin) return;
    var done = function () { $('scPinInput').value = ''; return Outbox.setScopedPin(SCOPE, pin).then(checkPin); };
    if (!navigator.onLine) { done(); A.toast('PIN saved. It is checked when you are back in signal.'); return; }
    A.busy(b, true, 'Checking…');
    Store.deviceId().then(function (device) { return Api.post('pin', { pin: pin, device: device }, 20000, CONFIG.SCAT_API); }).then(function () {
      A.busy(b, false); A.toast('Incident PIN accepted.');
      return done().then(function () { loadIncidentMap(); if (F && F.phase === 'endpoint' && S.incident) syncPacket(); });
    }, function (e) {
      A.busy(b, false);
      if (e.code === 'pin_invalid' || e.code === 'pin_locked') { $('scPinMsg').textContent = e.message; return; }
      // the API did not answer as itself: say so and keep the box, rather than saving a PIN that was never checked
      $('scPinMsg').textContent = 'Could not reach the SCAT API (' + (e.message || e.code) + '). Check the signal, or the link that switched the tab on, and try again.';
    });
  }

  // ---------- Drone photos (Caleb 2026-11-30: "photos from the drone should be able to be added to the survey") ----------
  // The WRI Drone Cloud keeps every photo Pilot 2 uploads for the incident; its inbox (POST /api/inbox, the
  // incident Gateway PIN, CORS-open to this site) lists them with 6 h signed links. Picked photos are downloaded
  // here and go through the SAME path as camera photos (downscale -> record -> outbox -> scat_photo), carrying
  // the drone's position + time in their description. Thumbnails = the JPEG's embedded EXIF preview, read with
  // a 64 KB range request (a full drone JPEG is 5-10 MB). We never mark photos filed: the inbox is Field Forms'
  // workflow, and a photo can serve a SCAT record and a recon both.
  var dph = { items: [], sel: {}, busy: false };
  function dphOpen() {
    if (!S.incident) { A.toast('Pick the incident at the top first.'); return; }
    if (!navigator.onLine) { A.toast('Drone photos need signal.'); return; }
    $('scDphSheet').classList.remove('hidden');
    $('scDphSheet').classList.toggle('dph-center', SPLIT);
    dph.sel = {};
    dphLoad();
  }
  function dphClose() { $('scDphSheet').classList.add('hidden'); }
  function dphHad() {
    var had = {};
    (F && F.photos || []).forEach(function (p) { if (p.droneId) had[p.droneId] = true; });
    return had;
  }
  function dphLoad() {
    $('scDphMsg').textContent = 'Loading the drone photos…';
    $('scDphGrid').innerHTML = '';
    Promise.all([Outbox.scopedPinFor(SCOPE), Store.deviceId()]).then(function (a) {
      if (!a[0]) throw new Error('Enter the incident PIN first.');
      return fetch(CONFIG.DRONE_SERVER + '/api/inbox', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ incident_id: S.incident.incident_id, pin: a[0], device: a[1] }) });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.message || ('Drone server ' + r.status));
        return j;
      });
    }).then(function (j) {
      dph.items = (j.items || []).filter(function (m) { return m && m.url; }).sort(function (x, y) { return (y.taken || 0) - (x.taken || 0); });
      dphRender();
    }, function (e) { $('scDphMsg').textContent = 'Could not load the drone photos: ' + (e && e.message ? e.message : e); });
  }
  function dphWhen(t) {
    if (!t) return '';
    var d = new Date(t), mins = Math.round((Date.now() - t) / 60000);
    var hm = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return mins < 60 ? hm + ' (' + Math.max(0, mins) + ' min ago)' : mins < 24 * 60 ? hm + ' today' : d.toLocaleDateString() + ' ' + hm;
  }
  function dphRender() {
    var had = dphHad(), n = Object.keys(dph.sel).length;
    $('scDphMsg').textContent = !dph.items.length ? 'No drone photos for this incident yet. They show up a few minutes after the pilot uploads them.'
      : dph.items.length + ' photo' + (dph.items.length === 1 ? '' : 's') + ', newest first. Click to pick.' + (n ? '  ' + n + ' picked.' : '');
    $('scDphGrid').innerHTML = dph.items.map(function (m, i) {
      var cls = 'dph' + (had[m.id] ? ' had' : dph.sel[m.id] ? ' on' : '');
      var alt = m.rel_alt != null ? ' · ' + Math.round(m.rel_alt * 3.28084) + ' ft' : '';
      return '<button type="button" class="' + cls + '" data-i="' + i + '"><img alt="" data-i="' + i + '"><span class="cap">' +
        A.esc(dphWhen(m.taken)) + A.esc(alt) + (m.pilot ? '<br>' + A.esc(m.pilot) : '') + (had[m.id] ? '<br>already in this record' : '') + '</span></button>';
    }).join('');
    [].forEach.call($('scDphGrid').querySelectorAll('img'), function (img) { dphThumb(dph.items[Number(img.dataset.i)], img); });
    var room = CONFIG.MAX_PHOTOS - ((F && F.photos) || []).length;
    $('scDphAdd').disabled = !n || dph.busy;
    $('scDphAdd').textContent = dph.busy ? 'Adding…' : n > room ? 'Add ' + room + ' (record holds ' + CONFIG.MAX_PHOTOS + ')' : 'Add ' + (n || '') + ' selected';
  }
  var dphThumbs = {};
  function dphThumb(m, img) {
    if (!m) return;
    if (dphThumbs[m.id]) { img.src = dphThumbs[m.id]; return; }
    fetch(m.url, { headers: { Range: 'bytes=0-65535' } }).then(function (r) { return r.arrayBuffer(); }).then(function (buf) {
      var b = new Uint8Array(buf), start = -1, end = -1;
      for (var i = 4; i < b.length - 3; i++) {   // the embedded preview: a second JPEG (FFD8FF) inside the EXIF block
        if (start < 0 && b[i] === 0xFF && b[i + 1] === 0xD8 && b[i + 2] === 0xFF) start = i;
        else if (start >= 0 && b[i] === 0xFF && b[i + 1] === 0xD9) { end = i + 2; break; }
      }
      if (start < 0 || end < 0) throw new Error('no preview');
      dphThumbs[m.id] = URL.createObjectURL(new Blob([b.slice(start, end)], { type: 'image/jpeg' }));
      img.src = dphThumbs[m.id];
    }).catch(function () { img.loading = 'lazy'; img.src = m.url; });   // no preview: the full photo
  }
  function dphPick(i) {
    var m = dph.items[i]; if (!m || dph.busy || dphHad()[m.id]) return;
    if (dph.sel[m.id]) delete dph.sel[m.id]; else dph.sel[m.id] = true;
    dphRender();
  }
  function dphAdd() {
    if (!F || dph.busy) return;
    var want = dph.items.filter(function (m) { return dph.sel[m.id]; });
    var room = CONFIG.MAX_PHOTOS - F.photos.length;
    if (room <= 0) { A.toast('Up to ' + CONFIG.MAX_PHOTOS + ' photos per record. Save another record for more.'); return; }
    if (want.length > room) A.toast('Adding the first ' + room + ': a record holds ' + CONFIG.MAX_PHOTOS + ' photos.');
    want = want.slice(0, room);
    dph.busy = true; dphRender();
    var added = 0, tag = F._photoTag || '';
    want.reduce(function (p, m) {
      return p.then(function () {
        $('scDphMsg').textContent = 'Downloading ' + (added + 1) + ' of ' + want.length + '…';
        return fetch(m.url).then(function (r) { if (!r.ok) throw new Error('download failed (' + r.status + ')'); return r.blob(); })
          .then(function (blob) { return A.downscale(blob); })
          .then(function (small) {
            var meta = JSON.stringify({ t: m.taken || Date.now(), lat: m.lat, lon: m.lng, segment: F.segment, phase: F.phase, tag: tag,
                                        src: 'drone', drone_photo: m.id, rel_alt: m.rel_alt, yaw: m.yaw, pilot: m.pilot || '', aircraft: m.aircraft || '' });
            F.photos.push({ blob: small, name: m.name || 'drone.jpg', url: URL.createObjectURL(small), meta: meta, tag: tag, droneId: m.id });
            added++;
          });
      }).catch(function (e) { A.toast((m.name || 'A photo') + ': ' + (e && e.message ? e.message : e), 5000); });
    }, Promise.resolve()).then(function () {
      dph.busy = false; dph.sel = {}; F._photoTag = '';
      renderPhotos(); render();
      if (added) { A.toast(added + ' drone photo' + (added === 1 ? '' : 's') + ' added.'); dphClose(); } else dphRender();
    });
  }
  function setupDronePhotos() {
    // desk (drone mode or the desktop layout): the drone's photos are the main source; phones keep the camera
    if (!SPLIT) return;
    $('scDronePh').classList.remove('hidden');
    if (DRONE) { $('scCam').classList.add('hidden'); $('scGal').textContent = '🖼️ Add from this computer'; $('scGal').style.marginTop = '10px'; }
    $('scDronePh').addEventListener('click', dphOpen);
    $('scDphClose').addEventListener('click', dphClose);
    $('scDphReload').addEventListener('click', dphLoad);
    $('scDphAdd').addEventListener('click', dphAdd);
    $('scDphGrid').addEventListener('click', function (e) { var b = e.target.closest('.dph'); if (b) dphPick(Number(b.dataset.i)); });
    $('scDphSheet').addEventListener('click', function (e) { if (e.target === this && !dph.busy) dphClose(); });
  }

  // ---------- desktop split (Caleb 2026-11-20): big map left on every step, the questions on the right ----------
  // Same media query as the desktop CSS; decided once at load (phones never match). The Where step's map
  // is moved into the left column before the map is created, so there is still exactly one map.
  var SPLIT = DRONE || !!(window.matchMedia && matchMedia('(min-width: 900px) and (hover: hover) and (pointer: fine)').matches);
  function deskSplit() {
    var main = document.querySelector('main.view[data-view="scat"]'), mw = main && main.querySelector('.map-wrap');
    if (!SPLIT || !mw) { SPLIT = false; return; }
    var wrap = document.createElement('div'), left = document.createElement('div'), right = document.createElement('div');
    wrap.className = 'dsplit'; left.className = 'dleft'; right.className = 'dright';
    while (main.firstChild) right.appendChild(main.firstChild);
    left.appendChild(mw); wrap.appendChild(left); wrap.appendChild(right); main.appendChild(wrap);
    document.body.classList.add('split');
    if (DRONE) document.body.classList.add('drone');   // stacked: map on top, questions below (narrow column)
    var fit = function () { document.documentElement.style.setProperty('--dtop', Math.round(wrap.getBoundingClientRect().top + (window.scrollY || 0)) + 'px'); };
    fit(); window.addEventListener('resize', fit); setTimeout(fit, 400);
    window.addEventListener('outbox:changed', function () { setTimeout(fit, 50); });   // banner above can come and go
  }

  // ---------- API status line (what the phone sees) ----------
  var apiState = { ok: null, msg: '', at: 0 };
  function renderApiStatus() {
    var el = $('scApiStatus'); if (!el) return;
    if (!CONFIG.SCAT_API) { el.textContent = ''; return; }
    var n = segments().length, lists = cfg && cfg.lists ? Object.keys(cfg.lists).length : 0;
    var tail = String(CONFIG.SCAT_API).replace(/^.*\/s\//, '…/').slice(0, 14) + '…' + String(CONFIG.SCAT_API).slice(-5);
    // success stays quiet (Caleb 2026-11-20: crews don't need 'Lists loaded'); only a failure shows
    if (apiState.ok === true) el.innerHTML = imapMsg ? '<span style="color:#ff9a9d">' + A.esc(imapMsg) + '</span>' : '';
    else if (apiState.ok === false) el.innerHTML = '<span style="color:#ff9a9d">Could not load the SCAT lists from ' + A.esc(tail) + ': ' + A.esc(apiState.msg) + '</span> <button class="link" id="scApiRetry" type="button">Retry</button>';
    else el.innerHTML = cfg ? '' : 'Loading the SCAT lists…';
  }

  // ---------- cached config ----------
  function loadCfg() {
    return Store.kvGet('cfg_scat').then(function (c) {
      if (c) { cfg = c; render(); }
      if (!navigator.onLine || !CONFIG.SCAT_API) { renderApiStatus(); return; }
      apiState.at = Date.now();
      return fetch(String(CONFIG.SCAT_API).trim() + '?api=config', { redirect: 'follow' }).then(function (r) {
        return r.text().then(function (t) {
          var j = null; try { j = JSON.parse(t.replace(/^﻿/, '')); } catch (e) {}
          if (!j) throw new Error('HTTP ' + r.status + ', not JSON (' + t.slice(0, 40).replace(/\s+/g, ' ') + '…)');
          if (!j.ok) throw new Error(j.message || j.error || 'API error');
          return j;
        });
      }).then(function (j) {
        apiState.ok = true; apiState.msg = '';
        if (!c || j.data.version !== c.version) { cfg = j.data; render(); return Store.kvSet('cfg_scat', j.data).then(renderApiStatus); }
        renderApiStatus();
      }).catch(function (e) { apiState.ok = false; apiState.msg = e && e.message ? e.message : String(e); renderApiStatus(); });
    }).catch(function () {});
  }

  /** This incident's segments + map (signed in + incident PIN). Cached per incident in IndexedDB for offline use. */
  function loadIncidentMap() {
    if (!S.incident || !CONFIG.SCAT_API) return Promise.resolve();
    var id = String(S.incident.incident_id);
    var apply = function (d) {
      if (!S.incident || String(S.incident.incident_id) !== id) return;
      var changed = !imap || imap.incident_id !== id || imap.version !== d.version;
      imap = d;
      if (!changed) return;
      if (view) { addContextLayers(); drawSegLines(); }
      if (F && F.phase && !F.sub && cur().section === 'where') renderSegments();
    };
    return Store.kvGet('imap_' + id).then(function (c) {
      if (c) apply(c);
      if (!navigator.onLine || imapBusy) return;
      return Promise.all([Outbox.scopedPinFor(SCOPE), Store.deviceId()]).then(function (a) {
        if (!a[0]) { imapMsg = segments().length ? '' : 'Enter the incident PIN to load this incident’s segments.'; return; }
        imapBusy = true;
        return Api.post('scat_config', { pin: a[0], device: a[1], incident_id: id }, 60000, CONFIG.SCAT_API).then(function (d) {
          imapMsg = ''; apply(d); return Store.kvSet('imap_' + id, d);
        }, function (e) {
          imapMsg = e.code === 'auth_required' ? 'Sign in with ArcGIS to load this incident’s segments.'
            : e.code === 'pin_invalid' ? 'The incident PIN is wrong or has changed. Enter the current PIN to load the segments.'
            : 'Could not load this incident’s segments: ' + (e.message || e.code);
        }).then(function () { imapBusy = false; });
      });
    }).catch(function () {}).then(renderApiStatus);
  }

  // ---------- Drone SCAT (Caleb 2026-11-24) ----------
  // The WRI drone server writes each aircraft's position to WRI_Incident_Ops Drone_Position (~5 s); the SCAT API
  // (scat_drones) hands this incident's rows to us. Drawn on the map: aircraft = arrow turned to its heading,
  // dashed line = the current flight. 'Use drone position' drops the aircraft's ground point on the current
  // step (Where / zone / pit / survey end) -- the spot UNDER the drone, not where the camera points.
  var droneLyr = null, droneData = { drones: [], tracks: [] }, droneTimer = null, droneFollow = true, droneSel = '', droneMsg = '';
  var DRONE_POLL_MS = 5000;
  function liveDrones() { return droneData.drones.filter(function (d) { return d.live; }); }
  function droneCur() {
    var live = liveDrones();
    return live.filter(function (d) { return d.sn === droneSel; })[0] || live.filter(function (d) { return d.flying; })[0] || live[0] || null;
  }
  function setFollow(on) { droneFollow = !!on; var c = $('scDroneFollow'); if (c) c.checked = droneFollow; }
  function dronePoll() {
    clearTimeout(droneTimer);
    if (!DRONE) return;
    if (document.visibilityState !== 'visible' || !S.incident || !CONFIG.SCAT_API) { droneTimer = setTimeout(dronePoll, DRONE_POLL_MS); return; }
    Promise.all([Outbox.scopedPinFor(SCOPE), Store.deviceId()]).then(function (a) {
      if (!a[0]) throw new Error('Enter the incident PIN to see the drones.');
      return Api.post('scat_drones', { pin: a[0], device: a[1], incident_id: S.incident.incident_id }, 15000, CONFIG.SCAT_API);
    }).then(function (d) {
      droneData = { drones: d.drones || [], tracks: d.tracks || [] }; droneMsg = '';
    }, function (e) { droneMsg = 'Drone positions: ' + (e && e.message ? e.message : String(e)); }).then(function () {
      drawDrones(); renderDroneBar(); autoDroneWhere();
      clearTimeout(droneTimer); droneTimer = setTimeout(dronePoll, DRONE_POLL_MS);
    });
  }
  function drawDrones() {
    if (!view || !AG || !map) return;
    if (!droneLyr) { droneLyr = new AG.GraphicsLayer({ title: 'Drones' }); map.add(droneLyr); }
    droneLyr.removeAll();
    var sr = { wkid: 4326 }, sel = droneCur();
    droneData.tracks.forEach(function (t) {
      droneLyr.add(new AG.Graphic({ geometry: { type: 'polyline', paths: t.paths, spatialReference: sr },
        symbol: { type: 'simple-line', color: [236, 35, 41, 0.85], width: 2.5, style: 'short-dash' } }));
    });
    droneData.drones.forEach(function (d) {
      var pt = { type: 'point', longitude: d.lon, latitude: d.lat }, on = d === sel;
      droneLyr.add(new AG.Graphic({ geometry: pt, symbol: { type: 'simple-marker', style: 'path',
        path: 'M0 -12 L8 10 L0 5 L-8 10 Z', size: on ? 28 : 22, angle: d.heading || 0,
        color: d.live ? (on ? [236, 35, 41] : [255, 140, 140]) : [150, 150, 150], outline: { color: [255, 255, 255], width: 1.5 } } }));
      var ft = d.alt_m != null ? ' · ' + Math.round(d.alt_m * 3.28084) + ' ft' : '';
      droneLyr.add(new AG.Graphic({ geometry: pt, symbol: { type: 'text', text: (d.model || 'Drone') + (d.live ? ft : ' · offline'),
        color: [255, 255, 255], haloColor: [0, 0, 0, 0.85], haloSize: 1.5, yoffset: -24, font: { size: 11, weight: 'bold' } } }));
    });
    // follow: recentre only when the aircraft nears the edge (no jitter every 5 s)
    if (droneFollow && sel && AG.Point) {
      var sp = view.toScreen(new AG.Point({ longitude: sel.lon, latitude: sel.lat }));
      if (!sp || sp.x < view.width * 0.2 || sp.x > view.width * 0.8 || sp.y < view.height * 0.2 || sp.y > view.height * 0.8)
        view.goTo({ center: [sel.lon, sel.lat] }, { animate: true }).catch(function () {});
    }
  }
  function renderDroneBar() {
    var bar = $('scDroneBar'); if (!bar || !DRONE) return;
    bar.classList.remove('hidden');
    var live = liveDrones(), d = droneCur();
    var txt = droneMsg ? droneMsg : !live.length ? 'No drone reporting for this incident.'
      : (d.model || 'Drone') + (d.pilot ? ' · ' + d.pilot : '') + (d.alt_m != null ? ' · ' + Math.round(d.alt_m * 3.28084) + ' ft' : '') +
        (d.battery != null ? ' · ' + d.battery + '%' : '');
    $('scDroneTxt').textContent = txt;
    $('scDroneTxt').classList.toggle('err', !!droneMsg);
    var pick = $('scDronePick');
    if (live.length > 1) {
      var h = live.map(function (x) { return '<option value="' + A.esc(x.sn) + '"' + (x === d ? ' selected' : '') + '>' + A.esc((x.model || 'Drone') + (x.pilot ? ' · ' + x.pilot : '')) + '</option>'; }).join('');
      if (pick.dataset.h !== h) { pick.innerHTML = h; pick.dataset.h = h; }
      pick.classList.remove('hidden');
    } else pick.classList.add('hidden');
  }
  /** Drone mode: a fresh record's Where point starts under the selected drone (once per record; a click on
   *  the map or the button moves it). Runs on render and whenever drone positions arrive. */
  function autoDroneWhere() {
    if (!DRONE || !F || !F.phase || F.sub || F.lat != null || F._droneAuto) return;
    if (cur().section !== 'where') return;
    var d = droneCur(); if (!d) return;
    F._droneAuto = true;
    $('scGps').classList.add('ok'); $('scGps').textContent = '🚁 Drone position used ✓ (click to update)';
    setLoc(F, d.lat, d.lon, null, 'drone', 'scCoords', 'scLat', 'scLon');
  }
  // header button: Drone (desktop) <-> Exit drone. Embedded in the SCAT Shoreline page = ask it to swap its frame
  // (it holds the session + PIN); on its own = open drone.html here with this incident + the saved PIN.
  function setupDroneBtn() {
    var b = $('droneBtn'); if (!b) return;
    var desk = !!(window.matchMedia && matchMedia('(hover: hover) and (pointer: fine)').matches);
    if (!DRONE && !desk) return;
    b.textContent = DRONE ? 'Exit drone' : 'Drone';
    b.classList.remove('hidden');
    b.addEventListener('click', function () {
      if (DRONE) { try { window.parent.postMessage({ type: 'scat:drone', on: false }, location.origin); } catch (e) {} return; }
      if (window.parent !== window && /[?&]embed=1(&|$)/.test(location.search)) { try { window.parent.postMessage({ type: 'scat:drone', on: true }, '*'); } catch (e) {} return; }
      if (!S.incident) { A.toast('Pick the incident at the top first.'); return; }
      Outbox.scopedPinFor(SCOPE).then(function (pin) {
        location.href = 'drone.html?incident=' + encodeURIComponent(S.incident.incident_id) + (pin ? '#pin=' + encodeURIComponent(pin) : '');
      });
    });
  }
  function setupDrone() {
    setupDroneBtn();
    if (!DRONE) return;
    $('scGps').textContent = LOC_LABEL; $('scZGps').textContent = LOC_LABEL;
    $('scZEndGps').textContent = '🚁 Mark the downstream end at the drone (optional)';
    $('scEndGps').textContent = '🚁 Mark the end at the drone';
    $('scDroneFollow').addEventListener('change', function () { setFollow(this.checked); if (droneFollow) drawDrones(); });
    $('scDronePick').addEventListener('change', function () { droneSel = this.value; setFollow(true); drawDrones(); renderDroneBar(); });
    window.addEventListener('incident:changed', function () { droneData = { drones: [], tracks: [] }; dronePoll(); });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') dronePoll(); });
    renderDroneBar();
    dronePoll();
  }

  // ---------- boot ----------
  function boot() {
    A = window.WRIApp; $ = A.$; S = A.S;
    if (!$('scSegSearch')) return;
    F = fresh();
    $('scPhaseTabs').addEventListener('click', onPhaseTab);
    $('scPhaseTiles').addEventListener('click', function (e) { var b = e.target.closest('.tile'); if (b) setPhase(b.dataset.code); });
    $('scPhaseChange').addEventListener('click', function () { A.lsSet(PHASE_KEY, ''); F.phase = ''; showPhase(); });
    $('scSegSearch').addEventListener('input', renderSegments);
    $('scSegList').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-id]'); if (!b) return;
      if (Date.now() - (F._locAt || 0) < 450) return;   // D4: the list just re-sorted under the finger (GPS landed)
      pickSegment(b.dataset.id);
    });
    $('scSegAsk').addEventListener('click', function (e) { var b = e.target.closest('button[data-ans]'); if (b) answerSegAsk(b.dataset.ans); });
    $('scNoSegBtn').addEventListener('click', function () { F._noSegOpen = !F._noSegOpen; if (!F._noSegOpen) clearNoSeg(); renderWhere(); });
    $('scNoSegReasons').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-r]'); if (!b) return;
      var base = String(F.no_segment_reason || '').split(' — ')[0];
      setNoSegReason(base === b.dataset.r ? '' : b.dataset.r); renderWhere();
    });
    $('scNoSegNote').addEventListener('input', function () {
      F._noSegNote = this.value;   // A3: kept on the record, so a map tap / re-sort / reload can't wipe it
      var base = String(F.no_segment_reason || '').split(' — ')[0];
      if (base) setNoSegReason(base);
    });
    // A5 (QA run 3): typed text that is not a segment never becomes a segment_id ("32 ROAD" reached Ops as work).
    // An exact segment ID / name picks it; anything else is filed as 'Not on a mapped segment' (Other) with the text.
    $('scSegTyped').addEventListener('click', function () {
      var v = $('scSegSearch').value.trim(); if (!v) return;
      var lv = v.toLowerCase(), hit = incidentSegs().filter(function (x) { return x.segment_id.toLowerCase() === lv || String(x.name || '').toLowerCase() === lv; })[0];
      if (hit) { pickSegment(hit.segment_id); return; }
      if (F.phase === 'endpoint') { A.toast('"' + v + '" is not a segment of this incident. Pick one from the list.'); return; }
      F._noSegOpen = true;
      if (!F._noSegNote) F._noSegNote = v; else if (F._noSegNote.indexOf(v) < 0) F._noSegNote += '; ' + v;
      setNoSegReason('Other');
      $('scSegSearch').value = '';
      renderWhere();
      if (F.lat == null) A.toast('Filed as "Not on a mapped segment" with your note. Tap your spot on the map too: the point is what places it.', 6000);
      setTimeout(function () { try { $('scNoSegBox').scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) {} }, 60);
    });
    $('scSegPicked').addEventListener('click', function (e) { if (e.target.id === 'scSegClear') { F.segment = ''; F.segmentLabel = ''; renderWhere(); } });
    $('scBank').addEventListener('click', function (e) { var b = e.target.closest('.tile'); if (b) { F.bank = F.bank === b.dataset.code ? '' : b.dataset.code; renderWhere(); } });
    $('scGps').addEventListener('click', function () { locate('scGps', function (la, lo, acc, from) { setLoc(F, la, lo, acc, from, 'scCoords', 'scLat', 'scLon'); }); });
    $('scTypeLoc').addEventListener('click', function () { $('scLocBox').classList.toggle('hidden'); });
    $('scLat').addEventListener('input', typed); $('scLon').addEventListener('input', typed);
    ['scLatHemi', 'scLonHemi'].forEach(function (id) {
      $(id).addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; [].forEach.call($(id).children, function (x) { x.classList.toggle('active', x === b); }); typed(); });
    });
    $('scTiles').addEventListener('click', function (e) { var b = e.target.closest('.tile'); if (b) onTile(b.dataset.code); });
    // Reference photos: open the sheet for the current screen; a tapped photo picks its tile (single) or toggles it (multi).
    $('scRefBtn').addEventListener('click', function () {
      var s = cur(); if (!s || s.section !== 'tiles') return;
      ScatRef.open(refKey(s), s.q, function (c) { return labelFor(s, c); }, function (c) { lastGo = 0; onTile(c); });
    });
    $('scStrRefBtn').addEventListener('click', function () { ScatRef.open('methods', 'Treatment methods', null, null); });
    $('scRZRefBtn').addEventListener('click', function () {
      ScatRef.open('thickness', 'How thick is what is left?', function (c) { return label('thickness', c); }, function (c) { onRZoneTile('thickness', c); });
    });
    window.addEventListener('ref:ready', function () { if (F && F.phase) render(); });
    $('scTileNum').addEventListener('input', function () { var s = cur(); if (s.preset) data()[s.field] = this.value === '' ? '' : Number(this.value); });
    $('scTileNote').addEventListener('input', function () { var s = cur(); if (s.note) data()[s.note.field] = this.value; });
    $('scTeamId').addEventListener('input', function () {   // D2: remembered on this phone as it is typed; fills 'Your team' at the end
      var v = this.value.trim();
      if (!F.team || F.team === F.team_id) F.team = v;
      F.team_id = v; A.lsSet('wri_scat_team', v);
    });
    $('scTeamMembers').addEventListener('input', function () { F.team_members = this.value; });
    $('scExtentTiles').addEventListener('click', function (e) { var b = e.target.closest('.tile'); if (b) onExtentTile(b.dataset.code); });
    $('scExtentNum').addEventListener('input', function () { F.length_surveyed_m = this.value === '' ? '' : Number(this.value); });
    $('scEndGps').addEventListener('click', function () { locate('scEndGps', function (la, lo) { F.end_lat = la; F.end_lon = lo; $('scEndGps').textContent = '📍 End marked ✓'; renderExtent(); }); });
    $('scItemsAdd').addEventListener('click', function () { openItem(cur().items, null); });
    $('scItemsNone').addEventListener('click', function (e) {   // C3: 'No pits dug' is an answer, not a skip
      if (!e.target.closest('.tile') || tapGuarded()) return;
      F.no_pits_dug = F.no_pits_dug === 'yes' ? '' : 'yes';
      if (F.no_pits_dug) delete F.skipped.pits;
      renderItems(cur());
    });
    $('scZSame').addEventListener('click', function () {   // B1: the zone / pit at the survey's own point
      if (F.lat == null || !F.sub) return;
      var d = data(); d.start_lat = F.lat; d.start_lon = F.lon; d.start_acc = F.acc; cancelGps(false); clearGpsMsgs(); renderZoneGps();
    });
    $('scStrHead').addEventListener('click', function (e) {   // D1: oil type answered on the treatment screen; jump to the bank type
      var j = e.target.closest('[data-jump]');
      if (j) { var k = screens().map(function (x) { return x.key; }).indexOf(j.dataset.jump); if (k >= 0) go(k); return; }
      var t = e.target.closest('#scStrOil .tile'); if (!t) return;
      F.oil_category = t.dataset.code; delete F.skipped.oil_category; renderStr();
    });
    document.addEventListener('click', function (e) { if (e.target.closest('[data-gpscancel]')) cancelGps(true); });
    $('scDraftGo').addEventListener('click', restoreDraft);
    $('scDraftDrop').addEventListener('click', function () {
      var b = this;
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Tap again to discard it'; setTimeout(function () { b.dataset.armed = ''; b.textContent = 'Discard'; }, 4000); return; }
      b.dataset.armed = ''; b.textContent = 'Discard'; clearDraft();
    });
    $('scItemsList').addEventListener('click', function (e) { var b = e.target.closest('button[data-i]'); if (b) openItem(cur().items, Number(b.dataset.i)); });
    $('scZGps').addEventListener('click', function () { locate('scZGps', function (la, lo, acc) { var d = data(); d.start_lat = la; d.start_lon = lo; d.start_acc = acc == null ? null : Math.round(acc); renderZoneGps(); }); });
    $('scZEndGps').addEventListener('click', function () { locate('scZEndGps', function (la, lo) { var d = data(); d.end_lat = la; d.end_lon = lo; renderZoneGps(); }); });
    $('scZTypeLoc').addEventListener('click', function () { var b = $('scZLocBox'); b.classList.toggle('hidden'); if (!b.classList.contains('hidden')) $('scZStartTxt').focus(); });
    $('scZStartTxt').addEventListener('input', function () { typedZone('start'); });
    $('scZEndTxt').addEventListener('input', function () { typedZone('end'); });
    $('scItemNotes').addEventListener('input', function () { data().notes = this.value; });
    $('scItemRemove').addEventListener('click', function () { if (F.sub) closeItem(false); });
    $('scStrList').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-m]'); if (!b) return;
      var i = F.str.recommended.indexOf(b.dataset.m); if (i >= 0) F.str.recommended.splice(i, 1); else F.str.recommended.push(b.dataset.m);
      renderStr();
    });
    $('scStrNotes').addEventListener('input', function () { F.str.rationale = this.value; });
    $('scCam').addEventListener('click', function () { $('scCamInput').click(); });
    $('scGal').addEventListener('click', function () { $('scGalInput').click(); });
    $('scCamInput').addEventListener('change', function () { addPhotos(this); });
    $('scGalInput').addEventListener('change', function () { addPhotos(this); });
    $('scPhotoGrid').addEventListener('click', function (e) {
      var b = e.target.closest('.rm'); if (!b) return;
      var p = F.photos.splice(Number(b.dataset.i), 1)[0]; if (p) URL.revokeObjectURL(p.url); renderPhotos();
    });
    $('scNotes').addEventListener('input', function () { F.notes = this.value; });
    // D2: team / name / organisation are remembered on this phone as they are typed (not only on Save)
    $('scTeam').addEventListener('input', function () { F.team = this.value.trim(); A.lsSet('wri_scat_team', F.team); });
    $('scOrg').addEventListener('input', function () { F.org = this.value.trim(); A.lsSet('wri_scat_org', F.org); });
    // Endpoint Review screens
    $('scPacketBar').addEventListener('click', function (e) { if (e.target.id === 'scPacketSync') syncPacket(); });
    $('scSegAll').addEventListener('click', function () { F._allSegs = !F._allSegs; renderSegments(); });
    $('scEpFilter').addEventListener('click', function (e) {
      var b = e.target.closest('[data-ep]'); if (!b || !F) return;
      F._epFilter = b.dataset.ep; F._epFilterPicked = true; F._segDecided = F._segDecided || !!F.segment;
      autoPickSegment();   // no-op once decided; otherwise the 'nearest' message follows the new pool (P4-03)
      renderSegments();
    });
    $('scRecBody').addEventListener('click', function (e) { var img = e.target.closest('img.th'); if (img && img.src) window.open(img.src, '_blank'); });
    $('scCritTiles').addEventListener('click', function (e) { var b = e.target.closest('.tile'); if (b) onCritTile('answer', b.dataset.code); });
    $('scCritWhere').addEventListener('click', function (e) { var b = e.target.closest('.tile'); if (b) onCritTile('bank_zone', b.dataset.code); });
    $('scCritHow').addEventListener('click', function (e) { var b = e.target.closest('.tile'); if (b) onCritTile('oil_extent', b.dataset.code); });
    $('scCritReason').addEventListener('click', function (e) { var b = e.target.closest('.tile'); if (b) onCritTile('not_checked_reason', b.dataset.code); });
    $('scCritCam').addEventListener('click', function () { var s = cur(); if (s.section === 'crit') { F._photoTag = 'crit:' + s.crit.criterion_id; $('scCamInput').click(); } });
    $('scRZTiles').addEventListener('click', function (e) { var b = e.target.closest('.tile'); if (b) onRZoneTile('result', b.dataset.code); });
    $('scRZThick').addEventListener('click', function (e) { var b = e.target.closest('.tile'); if (b) onRZoneTile('thickness', b.dataset.code); });
    $('scRZChar').addEventListener('click', function (e) { var b = e.target.closest('.tile'); if (b) onRZoneTile('oil_character', b.dataset.code); });
    $('scRZCam').addEventListener('click', function () { var s = cur(); if (s.section === 'rzone') { F._photoTag = 'zone:' + s.zone.uuid; $('scCamInput').click(); } });
    $('scRPTiles').addEventListener('click', function (e) { var b = e.target.closest('.tile'); if (b) onRPitTile(b.dataset.code); });
    $('scRPDone').addEventListener('click', function (e) { if (e.target.id === 'scRPEdit') { var s = cur(), mine = myPitFor(s.pit.uuid); if (mine) openItem('pits', F.pits.indexOf(mine)); } });
    $('scDecTiles').addEventListener('click', function (e) { var b = e.target.closest('.tile'); if (b) onDecisionTile('decision', b.dataset.code); });
    $('scDecMethods').addEventListener('click', function (e) { var b = e.target.closest('.tile'); if (b) onDecisionTile('followup_methods', b.dataset.code); });
    $('scDecPriority').addEventListener('click', function (e) { var b = e.target.closest('.tile'); if (b) onDecisionTile('priority', b.dataset.code); });
    $('scLookTiles').addEventListener('click', function (e) { var b = e.target.closest('.tile'); if (b) onDecisionTile('another_look_condition', b.dataset.code); });
    $('scLookDate').addEventListener('input', function () { F.another_look_date = this.value; });
    $('scWhatLeft').addEventListener('input', function () { F.what_is_left = this.value; F._wilTouched = true; });
    ['scCritNote', 'scCritOther'].forEach(function (id) {
      $(id).addEventListener('input', function () { var s = cur(); if (s.section === 'crit') critItem(s.crit).note = this.value; });
    });
    window.addEventListener('packet:changed', function () {
      if (!F || F.phase !== 'endpoint') return;
      // re-run the auto-pick too: a GPS fix that landed before the packet saw an empty 'ready' pool and said 'no segment within 150 m' (QA 2026-12-01 P4-03)
      if (!F.sub && cur().section === 'where') { renderPacketBar(); autoPickSegment(); renderSegments(); }
      else if (!F.sub && cur().section === 'recommended') render();
    });
    $('scReview').addEventListener('click', onReviewTap);
    // QA run 4 tap guard (see TAP_GUARD_MS): capture phase, so no tile / nav handler ever sees a tap in the guard window
    document.addEventListener('click', function (e) {
      if (!tapGuarded() || !e.target || !e.target.closest) return;
      if (!e.target.closest('main .snav .btn, main .sstep.active .tile, main .sstep.active .ritem, main .sstep.active .rj, #scCritCam, #scRZCam, #scItemsAdd, #scItemRemove')) return;
      e.stopPropagation(); e.preventDefault();
    }, true);
    $('scNext').addEventListener('click', next);
    $('scSkip').addEventListener('click', skip);
    $('scBack').addEventListener('click', prev);
    $('scSave').addEventListener('click', save);
    $('scDoneSame').addEventListener('click', function () { reset(done && done.keep); });
    $('scDoneNew').addEventListener('click', function () { reset(); });
    var onOutbox = function () { if (F && F.phase && !F.sub && cur().section === 'where') renderMine(); if (done) renderDone(); checkPin(); };
    window.addEventListener('outbox:changed', onOutbox);
    if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', function (e) { if (e.data && e.data.type === 'outbox:changed') onOutbox(); });
    $('scPinBtn').addEventListener('click', submitScatPin);
    $('scPinInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') submitScatPin(); });
    checkPin();
    window.addEventListener('incident:changed', function () { if (F && F.phase && !F.sub && cur().section === 'where') renderSegments(); checkDraft(); loadIncidentMap(); });
    window.addEventListener('auth:renewed', function () { loadIncidentMap(); });
    window.addEventListener('online', function () { loadIncidentMap(); });
    window.addEventListener('online', loadCfg);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible') return;
      if (apiState.ok !== true && Date.now() - apiState.at > 15000) loadCfg();
      if (imapMsg || !segments().length) loadIncidentMap();
    });
    $('scApiStatus').addEventListener('click', function (e) { if (e.target.id === 'scApiRetry') { apiState.ok = null; renderApiStatus(); loadCfg(); } });
    // survey type tabs live at the top of the questions (desktop: top of the right panel), not in the header
    var mainEl = document.querySelector('main.view[data-view="scat"]');
    if (mainEl) mainEl.insertBefore($('scPhaseTabs'), mainEl.firstChild);
    // A2: any answer / typing / map tap on a record marks it touched and schedules the autosave
    var touch = function (e) {
      if (!F || !F.phase || done || e.target.closest('#scDoneSame, #scDoneNew, #scDraftBox, #scPhaseTabs, #scPhaseTiles, #scSave, #scPinBox')) return;
      F._touched = true; saveDraftSoon();
    };
    if (mainEl) { mainEl.addEventListener('click', touch); mainEl.addEventListener('input', touch); }
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') saveDraft(); });   // pocketed / app switched
    window.addEventListener('pagehide', saveDraft);
    deskSplit();
    setupDrone();
    setupDronePhotos();
    setupQaPhotos();
    loadCfg().then(function () { return loadIncidentMap(); }).then(function () { if (SPLIT) { initMap(); drawSegLines(); } });
    window.addEventListener('online', function () { if (SPLIT) setTimeout(function () { initMap(); drawSegLines(); }, 1500); });
    go(0);
    checkDraft();
  }
  window.ScatUI = { render: function () { render(); }, segName: function (id) { return id ? segName(id) : ''; } };
  // AGOL sign-in first (js/auth.js): boot only once signed in
  document.addEventListener('DOMContentLoaded', function () { Auth.whenSignedIn(boot); });
})();
