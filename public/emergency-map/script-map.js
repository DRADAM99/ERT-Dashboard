// Firebase config — same emergency-locator RTDB so share-location pins still appear
const firebaseConfig = {
  apiKey: "AIzaSyANnCy_sWB1j8tNsqQFz-VXtY_8ejfWlI8",
  authDomain: "emergency-locator-585a5.firebaseapp.com",
  databaseURL: "https://emergency-locator-585a5-default-rtdb.firebaseio.com",
  projectId: "emergency-locator-585a5",
  storageBucket: "emergency-locator-585a5.firebasestorage.app",
  messagingSenderId: "1044762436700",
  appId: "1:1044762436700:web:c659c52661785f4c27b299"
};

if (!firebase.apps.length) {
  firebase.initializeApp(firebaseConfig);
}
const db = firebase.database();

window.__emergencyLocatorCopy = function (url) {
  if (window.parent !== window) {
    window.parent.postMessage({ type: 'COPY_LOCATION', url }, window.location.origin);
  } else {
    navigator.clipboard.writeText(url);
    alert('הקישור הועתק');
  }
};

window.__emergencyLocatorWhatsApp = function (url) {
  const text = encodeURIComponent(`מיקום חירום: ${url}`);
  window.open(`https://wa.me/?text=${text}`, '_blank');
};

let map;
let markers = [];
let sharedPinMarker = null;
let sharedPinInfoWindow = null;
let addPinListener = null;

function parseCoord(raw, min, max) {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < min || num > max) return null;
  return num;
}

function cleanParam(raw) {
  if (raw === null || raw === undefined) return '';
  return String(raw).trim();
}

function parseSharedPinParams() {
  const params = new URLSearchParams(window.location.search);
  const lat = parseCoord(params.get('pinLat'), -90, 90);
  const lng = parseCoord(params.get('pinLng'), -180, 180);
  if (lat === null || lng === null) return null;
  return {
    lat,
    lng,
    label: cleanParam(params.get('pinLabel') || params.get('label')),
    address: cleanParam(params.get('pinAddress') || params.get('address')),
    sender: cleanParam(params.get('pinSender') || params.get('sender')),
    conversationId: cleanParam(params.get('conversationId')),
  };
}

function parseMapParams(sharedPin) {
  const params = new URLSearchParams(window.location.search);
  const lat = parseCoord(params.get('lat'), -90, 90);
  const lng = parseCoord(params.get('lng'), -180, 180);
  const zoomRaw = params.get('zoom');
  const zoom = zoomRaw !== null && String(zoomRaw).trim() !== '' ? Number(zoomRaw) : NaN;
  const mapTypeRaw = (params.get('mapType') || 'roadmap').toUpperCase();
  const allowedTypes = ['ROADMAP', 'SATELLITE', 'HYBRID', 'TERRAIN'];
  return {
    lat: lat !== null ? lat : (sharedPin ? sharedPin.lat : 32.0853),
    lng: lng !== null ? lng : (sharedPin ? sharedPin.lng : 34.7818),
    zoom: Number.isFinite(zoom) && zoom > 0 ? zoom : (sharedPin ? 17 : 12),
    mapTypeId: allowedTypes.includes(mapTypeRaw) ? mapTypeRaw.toLowerCase() : 'roadmap',
  };
}

function clearMarkers() {
  markers.forEach(m => m.setMap(null));
  markers = [];
}

function clearSharedPin() {
  if (sharedPinInfoWindow) {
    sharedPinInfoWindow.close();
    sharedPinInfoWindow = null;
  }
  if (sharedPinMarker) {
    sharedPinMarker.setMap(null);
    sharedPinMarker = null;
  }
}

function createSharedPinIcon() {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="44" height="54" viewBox="0 0 44 54">' +
    '<defs><filter id="s" x="-20%" y="-10%" width="140%" height="140%"><feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="#0f172a" flood-opacity="0.35"/></filter></defs>' +
    '<path filter="url(#s)" d="M22 3C12.6 3 5 10.6 5 20c0 12.2 15.1 28.6 16.2 29.8a1.1 1.1 0 0 0 1.6 0C23.9 48.6 39 32.2 39 20 39 10.6 31.4 3 22 3z" fill="#dc2626" stroke="#ffffff" stroke-width="3"/>' +
    '<circle cx="22" cy="20" r="7.5" fill="#ffffff"/>' +
    '<circle cx="22" cy="20" r="3.5" fill="#1b3a78"/>' +
    '</svg>';
  return {
    url: 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg),
    scaledSize: new google.maps.Size(44, 54),
    anchor: new google.maps.Point(22, 50),
  };
}

function openWhatsAppConversation(conversationId) {
  if (!conversationId) return;
  if (window.parent !== window) {
    window.parent.postMessage(
      { type: 'OPEN_WHATSAPP_CONVERSATION', conversationId },
      window.location.origin
    );
  } else {
    window.location.href = `/whatsapp?open=${encodeURIComponent(conversationId)}`;
  }
}

function buildSharedPinContent(pin) {
  const container = document.createElement('div');
  container.className = 'shared-pin-popup';
  container.setAttribute('dir', 'rtl');

  const badge = document.createElement('div');
  badge.className = 'shared-pin-badge';
  badge.textContent = 'מיקום משותף מוואטסאפ';
  container.appendChild(badge);

  const headingText = pin.sender || pin.label || 'מיקום משותף';
  const title = document.createElement('h3');
  title.className = 'shared-pin-title';
  title.textContent = headingText;
  container.appendChild(title);

  if (pin.label && pin.label !== headingText) {
    const labelEl = document.createElement('div');
    labelEl.className = 'shared-pin-meta';
    labelEl.style.fontWeight = '600';
    labelEl.textContent = pin.label;
    container.appendChild(labelEl);
  }

  if (pin.address && pin.address !== pin.label && pin.address !== headingText) {
    const addressEl = document.createElement('div');
    addressEl.className = 'shared-pin-meta';
    addressEl.textContent = pin.address;
    container.appendChild(addressEl);
  }

  const coordsEl = document.createElement('div');
  coordsEl.className = 'shared-pin-coords';
  coordsEl.textContent = `${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}`;
  container.appendChild(coordsEl);

  const actions = document.createElement('div');
  actions.className = 'shared-pin-actions';

  if (pin.conversationId) {
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'shared-pin-btn shared-pin-btn-primary';
    backBtn.textContent = 'חזרה לשיחת וואטסאפ';
    backBtn.addEventListener('click', () => openWhatsAppConversation(pin.conversationId));
    actions.appendChild(backBtn);
  }

  const mapsUrl = `https://www.google.com/maps?q=${pin.lat},${pin.lng}`;
  const mapsLink = document.createElement('a');
  mapsLink.className = 'shared-pin-btn';
  mapsLink.href = mapsUrl;
  mapsLink.target = '_blank';
  mapsLink.rel = 'noopener noreferrer';
  mapsLink.textContent = 'Google Maps';
  actions.appendChild(mapsLink);

  const wazeLink = document.createElement('a');
  wazeLink.className = 'shared-pin-btn';
  wazeLink.href = `https://waze.com/ul?ll=${pin.lat},${pin.lng}&navigate=yes`;
  wazeLink.target = '_blank';
  wazeLink.rel = 'noopener noreferrer';
  wazeLink.textContent = 'Waze';
  actions.appendChild(wazeLink);

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'shared-pin-btn';
  copyBtn.textContent = 'העתק';
  copyBtn.addEventListener('click', () => window.__emergencyLocatorCopy(mapsUrl));
  actions.appendChild(copyBtn);

  container.appendChild(actions);
  return container;
}

function showSharedPin(rawPin, { recenter = true } = {}) {
  if (!map || !rawPin) return;
  const lat = parseCoord(rawPin.lat ?? rawPin.latitude, -90, 90);
  const lng = parseCoord(rawPin.lng ?? rawPin.longitude, -180, 180);
  if (lat === null || lng === null) return;

  const pin = {
    lat,
    lng,
    label: cleanParam(rawPin.label || rawPin.name),
    address: cleanParam(rawPin.address),
    sender: cleanParam(rawPin.sender),
    conversationId: cleanParam(rawPin.conversationId),
  };

  clearSharedPin();

  sharedPinMarker = new google.maps.Marker({
    position: { lat: pin.lat, lng: pin.lng },
    map,
    title: pin.sender || pin.label || 'מיקום משותף',
    icon: createSharedPinIcon(),
    zIndex: 9999,
    animation: google.maps.Animation.DROP,
  });

  sharedPinInfoWindow = new google.maps.InfoWindow({
    content: buildSharedPinContent(pin),
  });

  sharedPinMarker.addListener('click', () => {
    sharedPinInfoWindow.open({
      anchor: sharedPinMarker,
      map,
      shouldFocus: false,
    });
  });

  if (recenter) {
    map.panTo({ lat: pin.lat, lng: pin.lng });
    if ((map.getZoom() || 0) < 17) {
      map.setZoom(17);
    }
  }

  sharedPinInfoWindow.open({
    anchor: sharedPinMarker,
    map,
    shouldFocus: false,
  });
}

function addMarker(lat, lng, name) {
  const marker = new google.maps.Marker({
    position: { lat, lng },
    map,
    title: name,
    icon: {
      url: "https://maps.google.com/mapfiles/ms/icons/red-dot.png"
    }
  });

  const mapsUrl = `https://www.google.com/maps?q=${lat},${lng}`;

  const contentString = `
    <div style="display: flex; align-items: center; gap: 8px;">
      <span style="font-size: 1em; font-weight: bold;">${name}</span>
      <button onclick="window.__emergencyLocatorCopy('${mapsUrl.replace(/'/g, "\\'")}')" style="background: none; border: none; cursor: pointer; padding: 0; line-height: 0;" title="העתק קישור">
        <img src="https://icongr.am/clarity/copy.svg?size=20&color=currentColor" alt="Copy Link" width="20" height="20">
      </button>
      <button onclick="window.__emergencyLocatorWhatsApp('${mapsUrl.replace(/'/g, "\\'")}')" style="background: none; border: none; cursor: pointer; padding: 0; line-height: 0;" title="שלח בוואטסאפ">
        <img src="https://icongr.am/fontawesome/whatsapp.svg?size=20&color=25D366" alt="WhatsApp" width="20" height="20">
      </button>
    </div>
  `;

  const infowindow = new google.maps.InfoWindow({
    content: contentString,
  });

  marker.addListener("click", () => {
    infowindow.open({
      anchor: marker,
      map,
      shouldFocus: false,
    });
  });

  markers.push(marker);
}

function showLocations(snapshot) {
  clearMarkers();
  const now = Date.now();
  const SIXTY_MIN = 60 * 60 * 1000;
  snapshot.forEach(child => {
    const data = child.val();
    if (data.lat && data.lng && data.name && data.timestamp && (now - data.timestamp < SIXTY_MIN)) {
      addMarker(data.lat, data.lng, data.name);
    }
  });
}

const BASEMAP_OPTIONS = [
  { id: 'roadmap', label: 'מפה' },
  { id: 'satellite', label: 'לווין' },
  { id: 'hybrid', label: 'היברידי' },
  { id: 'terrain', label: 'טופוגרפיה' },
];

function createBasemapControl(map, initialTypeId) {
  const controlDiv = document.createElement('div');
  controlDiv.className = 'basemap-control';
  controlDiv.setAttribute('role', 'group');
  controlDiv.setAttribute('aria-label', 'סוג מפה');

  const buttons = BASEMAP_OPTIONS.map((option) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = option.label;
    button.dataset.mapType = option.id;
    button.setAttribute('aria-pressed', option.id === initialTypeId ? 'true' : 'false');
    if (option.id === initialTypeId) button.classList.add('active');
    button.addEventListener('click', () => {
      map.setMapTypeId(option.id);
      buttons.forEach((btn) => {
        const active = btn.dataset.mapType === option.id;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    });
    controlDiv.appendChild(button);
    return button;
  });

  map.addListener('maptypeid_changed', () => {
    const current = String(map.getMapTypeId() || '').toLowerCase();
    buttons.forEach((btn) => {
      const active = btn.dataset.mapType === current;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (window.parent !== window) {
      window.parent.postMessage({ type: 'MAP_TYPE_CHANGED', mapType: current }, window.location.origin);
    }
  });

  return controlDiv;
}

function createDropPinControl(map) {
  const controlDiv = document.createElement('div');
  controlDiv.style.margin = '10px';
  controlDiv.style.cursor = 'pointer';

  const controlUI = document.createElement('div');
  controlUI.style.backgroundColor = '#fff';
  controlUI.style.border = '2px solid #fff';
  controlUI.style.borderRadius = '3px';
  controlUI.style.boxShadow = '0 2px 6px rgba(0,0,0,.3)';
  controlUI.style.textAlign = 'center';
  controlUI.style.padding = '8px';
  controlDiv.appendChild(controlUI);

  const controlText = document.createElement('div');
  controlText.style.color = 'rgb(25,25,25)';
  controlText.style.fontFamily = 'Roboto,Arial,sans-serif';
  controlText.style.fontSize = '16px';
  controlText.innerHTML = 'הוסף סימון';
  controlUI.appendChild(controlText);

  controlUI.addEventListener('click', () => {
    if (addPinListener) {
      disableAddPinMode(map, controlUI, controlText);
    } else {
      enableAddPinMode(map, controlUI, controlText);
    }
  });

  return controlDiv;
}

function enableAddPinMode(map, controlUI, controlText) {
  if (addPinListener) return;

  map.setOptions({ draggableCursor: 'crosshair' });
  controlUI.style.backgroundColor = '#e6e6e6';
  controlText.innerHTML = 'לחץ על המפה...';

  addPinListener = map.addListener('click', (e) => {
    const lat = e.latLng.lat();
    const lng = e.latLng.lng();

    // Slight delay to ensure UI updates before prompt
    setTimeout(() => {
      const name = prompt('הכנס שם לסימון:', '');
      if (name) {
        const timestamp = Date.now();
        db.ref('locations').push({ name, lat, lng, timestamp })
          .then(() => alert('המיקום נשמר בהצלחה'))
          .catch(err => console.error(err));
      }
      disableAddPinMode(map, controlUI, controlText);
    }, 10);
  });
}

function disableAddPinMode(map, controlUI, controlText) {
  if (addPinListener) {
    google.maps.event.removeListener(addPinListener);
    addPinListener = null;
  }
  map.setOptions({ draggableCursor: null });
  controlUI.style.backgroundColor = '#fff';
  controlText.innerHTML = 'הוסף סימון';
}

window.addEventListener('message', (event) => {
  if (event.origin !== window.location.origin) return;
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'SET_MAP_TYPE' && data.mapType && map) {
    const nextType = String(data.mapType).toLowerCase();
    if (BASEMAP_OPTIONS.some((o) => o.id === nextType)) {
      map.setMapTypeId(nextType);
    }
  } else if (data.type === 'FOCUS_SHARED_LOCATION' && data.location && map) {
    showSharedPin(data.location, { recenter: true });
  } else if (data.type === 'CLEAR_SHARED_LOCATION' && map) {
    clearSharedPin();
  }
});

function initMap() {
  const sharedPin = parseSharedPinParams();
  const { lat, lng, zoom, mapTypeId } = parseMapParams(sharedPin);

  map = new google.maps.Map(document.getElementById('map'), {
    center: { lat, lng },
    zoom,
    mapTypeId,
    // Custom Hebrew basemap bar below — default Google control hides Hybrid/Terrain.
    mapTypeControl: false,
  });

  const basemapControlDiv = createBasemapControl(map, mapTypeId);
  map.controls[google.maps.ControlPosition.TOP_LEFT].push(basemapControlDiv);

  const dropPinControlDiv = createDropPinControl(map);
  map.controls[google.maps.ControlPosition.TOP_CENTER].push(dropPinControlDiv);

  if (sharedPin) {
    showSharedPin(sharedPin, { recenter: false });
  }

  db.ref('locations').on('value', showLocations);
}

window.initMap = initMap;

document.addEventListener('DOMContentLoaded', () => {
  if (typeof google !== 'undefined' && google.maps) {
    initMap();
  } else {
    // Google Maps API will call window.initMap
  }
});
