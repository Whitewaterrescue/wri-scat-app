/* WRI SCAT -- map overlays (Caleb 2026-11-30): weather, safety, crew radios on the SCAT maps.
 *
 * ONE file for both maps: the field app (index.html) and the SCAT Shoreline GAS page's Dashboard
 * map, which loads it from this Pages site. Needs ArcGIS JS 4.x (window.require) already loaded.
 *
 *   var h = ScatOverlays.attach(view, { fetch: function () { return Promise<{layers, at}> }, pollMs: 60000 });
 *   h.refresh();          // pull now (e.g. after the incident changed)
 *   h.popupAt(evt)        // field app: its view has popupEnabled:false -> open overlay popups on demand;
 *                         // resolves true when it opened one
 *
 * Server layers (safety, radios) come from the SCAT API -- scoped to the incident and field-
 * allowlisted there (gas/Overlays.gs). Weather is public and loads straight from the source:
 *   - NWS active alerts at the map centre (api.weather.gov, CORS-open); zone-based alerts get
 *     their zone outline; refreshed every 5 min.
 *   - METAR station wind (Esri Living Atlas, public), off by default.
 */
(function () {
  var NWS = 'https://api.weather.gov';
  var METAR_URL = 'https://services9.arcgis.com/RHVPKKiFTONKtxq3/ArcGIS/rest/services/NOAA_METAR_current_wind_speed_direction_v1/FeatureServer/0';
  var WX_POLL_MS = 5 * 60 * 1000;
  var SEV_COLORS = { Extreme: [128, 0, 64], Severe: [220, 30, 30], Moderate: [245, 140, 0], Minor: [240, 210, 0], Unknown: [150, 150, 150] };
  var FTYPE = { esriFieldTypeString: 'string', esriFieldTypeDouble: 'double', esriFieldTypeSingle: 'single',
                esriFieldTypeInteger: 'integer', esriFieldTypeSmallInteger: 'small-integer', esriFieldTypeDate: 'date',
                esriFieldTypeBigInteger: 'big-integer' };

  function load(cb) {
    window.require(['esri/layers/FeatureLayer', 'esri/layers/GroupLayer', 'esri/renderers/support/jsonUtils',
      'esri/widgets/LayerList', 'esri/widgets/Expand', 'esri/layers/support/LabelClass'],
    function (FeatureLayer, GroupLayer, rendererJson, LayerList, Expand, LabelClass) {
      cb({ FeatureLayer: FeatureLayer, GroupLayer: GroupLayer, rendererJson: rendererJson, LayerList: LayerList, Expand: Expand, LabelClass: LabelClass });
    });
  }

  function simpleRenderer(geom) {
    var line = function (w) { return { type: 'esriSLS', style: 'esriSLSSolid', color: [255, 80, 0, 255], width: w }; };
    if (geom === 'esriGeometryPolygon') return { type: 'simple', symbol: { type: 'esriSFS', style: 'esriSFSSolid', color: [255, 80, 0, 46], outline: line(1.5) } };
    if (geom === 'esriGeometryPolyline') return { type: 'simple', symbol: line(2) };
    return { type: 'simple', symbol: { type: 'esriSMS', style: 'esriSMSCircle', size: 9, color: [255, 80, 0, 255],
                                       outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [255, 255, 255, 255], width: 1 } } };
  }
  function geomType(g) {
    return g === 'esriGeometryPolygon' ? 'polygon' : g === 'esriGeometryPolyline' ? 'polyline' : 'point';
  }
  function toGeom(type, g) {
    var sr = { wkid: 4326 };
    if (type === 'polygon') return { type: 'polygon', rings: g.rings, spatialReference: sr };
    if (type === 'polyline') return { type: 'polyline', paths: g.paths, spatialReference: sr };
    return { type: 'point', x: g.x, y: g.y, spatialReference: sr };
  }
  function popupFor(title, fields) {
    return { title: title, outFields: ['*'], content: [{ type: 'fields', fieldInfos: fields.map(function (f) {
      return { fieldName: f.name, label: f.alias || f.name,
               format: f.type === 'date' ? { dateFormat: 'short-date-short-time' } : undefined };
    }) }] };
  }

  function labelsOf(M, di) {
    return ((di && di.labelingInfo) || []).map(function (l) { try { return M.LabelClass.fromJSON(l); } catch (e) { return null; } }).filter(Boolean);
  }
  /** One client-side FeatureLayer from a server overlay row (or an NWS/derived row in the same shape).
   *  drawingInfo = the source web map's renderer + labels (server-merged, gas/Overlays.gs). */
  function buildLayer(M, row, visible) {
    var type = geomType(row.geometryType);
    var fields = [{ name: '__oid', type: 'oid' }].concat((row.fields || []).map(function (f) {
      return { name: f.name, alias: f.alias || f.name, type: FTYPE[f.type] || 'string' };
    }));
    var names = {}; fields.forEach(function (f) { names[f.name] = f.type; });
    var renderer = null, rj = row.drawingInfo && row.drawingInfo.renderer;
    // a source renderer keyed on a field we don't send would draw nothing -- fall back to a plain one
    if (rj && (!rj.field1 && !rj.field || names[rj.field1 || rj.field])) { try { renderer = M.rendererJson.fromJSON(rj); } catch (e) {} }
    if (!renderer) { try { renderer = M.rendererJson.fromJSON(row.renderer || simpleRenderer(row.geometryType)); } catch (e2) {} }
    var src = (row.features || []).map(function (f, i) {
      var a = { __oid: i + 1 };
      Object.keys(f.a || {}).forEach(function (k) {
        var v = f.a[k];
        a[k] = names[k] === 'string' && v != null ? String(v) : v;
      });
      return { geometry: toGeom(type, f.g), attributes: a };
    });
    var title = row.title + (row.error ? ' (unavailable)' : !src.length ? ' (none)' : ' (' + src.length + ')');
    var labels = labelsOf(M, row.drawingInfo);
    return new M.FeatureLayer({
      title: title, objectIdField: '__oid', geometryType: type, spatialReference: { wkid: 4326 },
      fields: fields, source: src, renderer: renderer, visible: visible,
      labelingInfo: labels, labelsVisible: labels.length > 0,
      popupTemplate: popupFor(row.title, fields.slice(1)), popupEnabled: true
    });
  }

  // ---------- NWS alerts ----------
  function nwsJson(url) {
    return fetch(url, { headers: { Accept: 'application/geo+json' } }).then(function (r) {
      if (!r.ok) throw new Error('NWS ' + r.status);
      return r.json();
    });
  }
  function ringsOf(geo) {
    if (!geo) return null;
    if (geo.type === 'Polygon') return geo.coordinates;
    if (geo.type === 'MultiPolygon') return [].concat.apply([], geo.coordinates);
    return null;
  }
  function nwsRow(lat, lon) {
    var pt = lat.toFixed(4) + ',' + lon.toFixed(4);
    return nwsJson(NWS + '/alerts/active?point=' + pt).then(function (j) {
      var feats = j.features || [], zoneCache = {};
      return Promise.all(feats.map(function (f) {
        var p = f.properties || {}, rings = ringsOf(f.geometry);
        var zones = (p.affectedZones || []).slice(0, 4);
        var geomP = rings ? Promise.resolve(rings) : Promise.all(zones.map(function (z) {
          if (!zoneCache[z]) zoneCache[z] = nwsJson(z).then(function (zj) { return ringsOf(zj.geometry) || []; }, function () { return []; });
          return zoneCache[z];
        })).then(function (lists) { return [].concat.apply([], lists); });
        return geomP.then(function (r) {
          if (!r || !r.length) return null;
          return { g: { rings: r }, a: {
            event: p.event || '', severity: p.severity || 'Unknown', headline: p.headline || '',
            area: p.areaDesc || '', expires: p.expires ? Date.parse(p.expires) : null,
            instruction: String(p.instruction || '').slice(0, 1500), description: String(p.description || '').slice(0, 2500) } };
        });
      })).then(function (rows) {
        return {
          id: 'nws', title: 'NWS weather alerts', geometryType: 'esriGeometryPolygon',
          fields: [{ name: 'event', alias: 'Alert', type: 'esriFieldTypeString' }, { name: 'severity', alias: 'Severity', type: 'esriFieldTypeString' },
                   { name: 'headline', alias: 'Headline', type: 'esriFieldTypeString' }, { name: 'area', alias: 'Area', type: 'esriFieldTypeString' },
                   { name: 'expires', alias: 'Expires', type: 'esriFieldTypeDate' }, { name: 'instruction', alias: 'Instructions', type: 'esriFieldTypeString' },
                   { name: 'description', alias: 'Details', type: 'esriFieldTypeString' }],
          renderer: { type: 'uniqueValue', field1: 'severity', defaultSymbol: sevSym(SEV_COLORS.Unknown),
                      uniqueValueInfos: Object.keys(SEV_COLORS).map(function (k) { return { value: k, label: k, symbol: sevSym(SEV_COLORS[k]) }; }) },
          features: rows.filter(Boolean)
        };
      });
    });
  }
  function sevSym(c) {
    return { type: 'esriSFS', style: 'esriSFSSolid', color: c.concat([60]),
             outline: { type: 'esriSLS', style: 'esriSLSSolid', color: c.concat([255]), width: 2 } };
  }

  function attach(view, opts) {
    opts = opts || {};
    var h = { ready: false, layers: {}, groups: {}, _q: [] };
    var M = null, timer = null, wxTimer = null, lastSig = {};

    function group(name, visible) {
      if (!h.groups[name]) {
        h.groups[name] = new M.GroupLayer({ title: name, visibilityMode: 'independent', visible: visible !== false });
        view.map.add(h.groups[name]);
      }
      return h.groups[name];
    }
    function put(groupName, row, defVisible) {
      var sig = JSON.stringify([row.title, row.error, row.features]);
      if (lastSig[row.id] === sig) return;
      lastSig[row.id] = sig;
      var g = group(groupName), old = h.layers[row.id];
      var vis = old ? old.visible : defVisible !== false;
      var lyr = buildLayer(M, row, vis);
      if (old) { var i = g.layers.indexOf(old); g.layers.splice(i < 0 ? g.layers.length : i, i < 0 ? 0 : 1, lyr); }
      else g.layers.add(lyr);
      h.layers[row.id] = lyr;
    }

    function pullServer() {
      clearTimeout(timer);
      if (!opts.fetch) return;
      var go = document.visibilityState !== 'hidden';
      (go ? Promise.resolve().then(opts.fetch) : Promise.resolve(null)).then(function (d) {
        if (!d) return;
        (d.layers || []).forEach(function (row) { put(row.group || 'Incident', row, true); });
        // METAR stations load straight from Esri; only their look comes from the source web map
        var ms = d.styles && d.styles.metar, sig = JSON.stringify(ms || null);
        if (h.metar && ms && h._metarSig !== sig) {
          h._metarSig = sig;
          if (ms.renderer) { try { h.metar.renderer = M.rendererJson.fromJSON(ms.renderer); } catch (e) {} }
          var ml = labelsOf(M, ms);
          h.metar.labelingInfo = ml; h.metar.labelsVisible = ml.length > 0;
        }
      }).catch(function (e) { if (window.console) console.warn('overlays:', e && e.message || e); })
        .then(function () { timer = setTimeout(pullServer, opts.pollMs || 60000); });
    }
    function pullWeather() {
      clearTimeout(wxTimer);
      var c = view.center;
      var p = c && c.latitude != null && document.visibilityState !== 'hidden'
        ? nwsRow(c.latitude, c.longitude) : Promise.resolve(null);
      p.then(function (row) { if (row) put('Weather', row, true); }, function (e) {
        put('Weather', { id: 'nws', title: 'NWS weather alerts', geometryType: 'esriGeometryPolygon', fields: [], features: [], error: String(e && e.message || e) }, true);
      }).then(function () { wxTimer = setTimeout(pullWeather, WX_POLL_MS); });
    }

    h.refresh = function () { lastSig = {}; if (M) { pullServer(); pullWeather(); } };
    h.popupAt = function (evt) {
      if (!M) return Promise.resolve(false);
      var lyrs = Object.keys(h.layers).map(function (k) { return h.layers[k]; }).concat(h.metar ? [h.metar] : []);
      return view.hitTest(evt, { include: lyrs }).then(function (r) {
        var feats = (r.results || []).map(function (x) { return x.graphic; }).filter(Boolean);
        if (!feats.length) return false;
        view.openPopup({ features: feats, location: evt.mapPoint });
        return true;
      }, function () { return false; });
    };

    load(function (mods) {
      M = mods;
      group('Weather'); group('Safety'); group('Crew');
      h.metar = new M.FeatureLayer({ url: METAR_URL, title: 'Wind at weather stations (METAR)', visible: false });
      group('Weather').layers.add(h.metar);
      var list = new M.LayerList({ view: view, listItemCreatedFunction: function (ev) {
        var it = ev.item;
        if (it.layer && it.layer.type !== 'group' && it.layer.legendEnabled !== false && (it.layer.renderer || it.layer.url)) {
          it.panel = { content: 'legend', open: false };
        }
      } });
      view.ui.add(new M.Expand({ view: view, content: list, expandIcon: 'layers', expandTooltip: 'Map layers',
                                 group: 'top-right', mode: 'floating' }), opts.uiPosition || 'top-right');
      h.ready = true;
      view.when(function () { pullServer(); pullWeather(); });
      // weather follows the map: re-ask NWS when the user moves far (> ~25 km) from the last spot
      var last = null;
      view.watch('stationary', function (s) {
        if (!s || !view.center) return;
        var c = view.center;
        if (last && Math.abs(c.latitude - last[0]) < 0.25 && Math.abs(c.longitude - last[1]) < 0.3) return;
        last = [c.latitude, c.longitude];
        if (h.layers.nws) pullWeather();
      });
    });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && M) pullServer(); });
    return h;
  }

  window.ScatOverlays = { attach: attach };
})();
