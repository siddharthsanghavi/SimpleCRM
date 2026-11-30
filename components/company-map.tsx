'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import { mapThreads, type Thread } from '@/app/network-actions';

/**
 * One pin: a single located place. A company with three plants is three pins
 * that all open the same company page, which is the whole point of
 * supabase/migrations/015_company_locations.sql — the map used to show a
 * manufacturer at its head office and nowhere else.
 */
export type MapPin = {
  /** The location's id, not the company's. Unique per pin. */
  id: string;
  companyId: string;
  name: string;
  /** "Plant 2", when this company has more than one place. */
  place: string | null;
  city: string | null;
  county: string | null;
  area: string | null;
  region: string | null;
  country: string | null;
  type: string | null;
  status: string;
  latitude: number;
  longitude: number;
  precise: boolean;
};

/** Below this zoom you get one bubble per state or country; above it, individual companies. */
const AREA_ZOOM = 6;

// Coloured by how far the relationship has got, warmest first. A bubble or
// cluster takes the colour of the warmest company inside it, so the places you
// have a foot in the door stand out from a distance.
const LEGEND = [
  { label: 'Connected', colour: '#059669' },
  { label: 'In conversation', colour: '#7c3aed' },
  { label: 'Reached out', colour: '#0284c7' },
  { label: 'Not yet', colour: '#64748b' },
] as const;
// Threads drawn from a clicked company to what it is tied to. Kept apart from
// the status colours above so a thread never reads as a relationship stage.
const THREADS: Record<Thread['kind'], { label: string; colour: string; dash?: string }> = {
  facility: { label: 'Other sites', colour: '#0d9488', dash: '4 6' },
  owner: { label: 'Owner or parent', colour: '#ea580c' },
  investor: { label: 'Investors', colour: '#db2777' },
  portfolio: { label: 'Backs', colour: '#ca8a04' },
};

const statusRank = (s: string | null | undefined) =>
  s === 'committed' ? 1 : s === 'in_conversation' ? 2 : s === 'contacted' ? 3 : 4;
const colourForRank = (r: number) => LEGEND[r - 1].colour;
const colourFor = (status: string) => colourForRank(statusRank(status));

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );

type Group = {
  key: string;
  label: string;
  lat: number;
  lon: number;
  /** Distinct companies, not pins: two plants in one region are one company. */
  total: number;
  pins: number;
  best: number;
  warm: number;
  names: string[];
};

/**
 * Group by state or province within a country rather than by pixel proximity.
 * Proximity clustering at low zoom produced a pile of overlapping bubbles over
 * the nearest big city; a named region is a stable unit, so the bubbles stay
 * put as you pan and each one means something. A place with no region falls
 * back to its country, then its city.
 */
function groupByArea(pins: MapPin[]): Group[] {
  const map = new Map<
    string,
    Group & { sumLat: number; sumLon: number; seen: Set<string> }
  >();

  for (const c of pins) {
    const key =
      (c.region && c.country ? `${c.region}, ${c.country}` : null) ??
      c.region ??
      c.country ??
      c.city ??
      'Unknown';
    let g = map.get(key);
    if (!g) {
      g = {
        key,
        label: key,
        lat: 0,
        lon: 0,
        sumLat: 0,
        sumLon: 0,
        total: 0,
        pins: 0,
        best: 4,
        warm: 0,
        names: [],
        seen: new Set(),
      };
      map.set(key, g);
    }
    g.pins += 1;
    // The bubble reads "12 companies", so a company with two plants in the
    // same region has to count once — the warm tally and the name list follow
    // the same rule, or the numbers under the bubble disagree with it.
    const first = !g.seen.has(c.companyId);
    if (first) {
      g.seen.add(c.companyId);
      g.total += 1;
      if (statusRank(c.status) <= 2) g.warm += 1;
      if (g.names.length < 6) g.names.push(c.name);
    }
    // The centroid is over pins: it is where the places are, not where the
    // companies are filed.
    g.sumLat += c.latitude;
    g.sumLon += c.longitude;
    g.best = Math.min(g.best, statusRank(c.status));
  }

  return [...map.values()].map((g) => ({ ...g, lat: g.sumLat / g.pins, lon: g.sumLon / g.pins }));
}

export function CompanyMap({ pins }: { pins: MapPin[] }) {
  const holder = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);

  useEffect(() => {
    if (!holder.current || mapRef.current) return;

    const map = L.map(holder.current, { scrollWheelZoom: true });
    // Open on wherever the pins are, not on a fixed home state.
    if (pins.length) {
      map.fitBounds(L.latLngBounds(pins.map((p) => [p.latitude, p.longitude] as [number, number])), {
        padding: [30, 30],
        maxZoom: 10,
      });
    } else {
      map.setView([20, 0], 2);
    }
    mapRef.current = map;

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    // ---- region bubbles (low zoom) -----------------------------------------
    const areaLayer = L.layerGroup();

    for (const g of groupByArea(pins)) {
      const colour = colourForRank(g.best);
      const size = Math.round(Math.min(58, 26 + Math.sqrt(g.total) * 1.5));

      const marker = L.marker([g.lat, g.lon], {
        icon: L.divIcon({
          html:
            `<div class="ez-area" style="--c:${colour};width:${size}px;height:${size}px">` +
            `<span>${g.total}</span></div>`,
          className: '',
          iconSize: L.point(size, size),
        }),
      });

      const badges = g.warm
        ? `<span class="b" style="--c:#7c3aed">${g.warm} in conversation or connected</span>`
        : '';

      marker.bindPopup(
        `<div class="pop">
           <strong>${escapeHtml(g.label)}</strong>
           <div class="sub">${g.total} compan${g.total === 1 ? 'y' : 'ies'}</div>
           ${badges ? `<div class="badges">${badges}</div>` : ''}
           <ul>${g.names.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}${
             g.total > g.names.length
               ? `<li class="more">+ ${g.total - g.names.length} more</li>`
               : ''
           }</ul>
           <div class="approx">Zoom in for individual sites</div>
         </div>`,
        { maxWidth: 260 },
      );

      // Clicking a region bubble drops you into it.
      marker.on('click', () => map.flyTo([g.lat, g.lon], AREA_ZOOM + 1, { duration: 0.6 }));
      areaLayer.addLayer(marker);
    }

    // ---- threads: what a clicked company is tied to -------------------------
    const threadLayer = L.layerGroup().addTo(map);
    let drawnFor = '';
    const showThreads = async (co: MapPin) => {
      drawnFor = co.id;
      threadLayer.clearLayers();
      const threads = await mapThreads(co.companyId, co.id);
      if (drawnFor !== co.id) return; // another pin was clicked meanwhile
      const from = L.latLng(co.latitude, co.longitude);
      for (const t of threads) {
        const style = THREADS[t.kind];
        const to = L.latLng(t.lat, t.lon);
        // A gentle arc, so threads to the same city don't sit on one another.
        const mid = L.latLng(
          (from.lat + to.lat) / 2 + (to.lng - from.lng) * 0.15,
          (from.lng + to.lng) / 2 - (to.lat - from.lat) * 0.15,
        );
        L.polyline([from, mid, to], {
          color: style.colour,
          weight: 2,
          opacity: 0.8,
          dashArray: style.dash,
          smoothFactor: 2,
          interactive: false,
        }).addTo(threadLayer);
        L.circleMarker(to, { radius: 5, color: '#fff', weight: 1.5, fillColor: style.colour, fillOpacity: 1 })
          .bindTooltip(`${escapeHtml(t.name)}${t.place ? ` · ${escapeHtml(t.place)}` : ''}<br><small>${style.label}</small>`)
          .on('click', () => {
            window.location.href = `/companies/${t.companyId}`;
          })
          .addTo(threadLayer);
      }
    };
    map.on('click', () => {
      drawnFor = '';
      threadLayer.clearLayers();
    });

    // ---- individual companies (higher zoom) --------------------------------
    const companyLayer = L.markerClusterGroup({
      // NO disableClusteringAtZoom. It used to be 13, which was actively
      // hiding companies: the library sets `_maxZoom = disableClusteringAtZoom
      // - 1`, so clustering stopped at zoom 12 and every marker above that was
      // placed individually. Every company here is geocoded to its town centre
      // (`geo_precision` is 'city' for all of them), so 1,248 companies sit on
      // just 224 distinct points — 87 of them on Atlanta's. Unclustered, those
      // 87 markers drew on the same pixel and only the last one was clickable.
      //
      // Keeping clustering on at every zoom means that stack stays a cluster
      // you can click, and spiderfyOnMaxZoom fans it out. maxClusterRadius is
      // small enough that genuinely separate places still decluster normally.
      spiderfyOnMaxZoom: true,
      // 87 markers in one spiral needs more room than the default.
      spiderfyDistanceMultiplier: 1.6,
      showCoverageOnHover: false,
      maxClusterRadius: 28,
      chunkedLoading: true,
      iconCreateFunction: (cluster) => {
        const kids = cluster.getAllChildMarkers() as unknown as (L.CircleMarker & {
          _status?: string;
        })[];
        let best = 4;
        for (const k of kids) best = Math.min(best, statusRank(k._status));
        const n = cluster.getChildCount();
        const size = n < 10 ? 30 : n < 50 ? 36 : 42;
        return L.divIcon({
          html:
            `<div class="ez-cluster" style="--c:${colourForRank(best)};width:${size}px;height:${size}px">` +
            `<span>${n}</span></div>`,
          className: '',
          iconSize: L.point(size, size),
        });
      },
    });

    for (const co of pins) {
      const marker = L.circleMarker([co.latitude, co.longitude], {
        radius: statusRank(co.status) <= 2 ? 7.5 : 5.5,
        fillColor: colourFor(co.status),
        color: '#ffffff',
        weight: 1.5,
        opacity: 1,
        // Hollow = pinned to the town centre, solid = real street address.
        fillOpacity: co.precise ? 0.9 : 0.35,
      }) as L.CircleMarker & { _status?: string };

      marker._status = co.status;

      // `place` leads: on a company with several sites, "Plant 2" is the thing
      // that tells you which pin you just clicked.
      const meta = [co.place, co.type, co.city, co.region, co.country]
        .filter((x): x is string => Boolean(x))
        .map(escapeHtml)
        .join(' · ');

      marker.bindPopup(
        `<div class="pop">
           <a class="title" href="/companies/${co.companyId}">${escapeHtml(co.name)}</a>
           <div class="sub">${meta}</div>
           <div class="badges">
             <span class="b b-status">${escapeHtml(co.status.replace(/_/g, ' '))}</span>
           </div>
           ${co.precise ? '' : '<div class="approx">Approximate — pinned to town centre</div>'}
           <a class="go" href="/companies/${co.companyId}">Open company &rarr;</a>
         </div>`,
        { maxWidth: 260 },
      );

      marker.on('click', () => void showThreads(co));
      companyLayer.addLayer(marker);
    }

    // ---- swap layers on zoom -----------------------------------------------
    const sync = () => {
      const zoomedIn = map.getZoom() >= AREA_ZOOM;
      if (zoomedIn) {
        if (map.hasLayer(areaLayer)) map.removeLayer(areaLayer);
        if (!map.hasLayer(companyLayer)) map.addLayer(companyLayer);
      } else {
        if (map.hasLayer(companyLayer)) map.removeLayer(companyLayer);
        if (!map.hasLayer(areaLayer)) map.addLayer(areaLayer);
      }
    };

    map.on('zoomend', sync);
    sync();

    return () => {
      map.off('zoomend', sync);
      map.remove();
      mapRef.current = null;
    };
  }, [pins]);

  const areas = new Set(pins.map((c) => c.region ?? c.country).filter(Boolean)).size;
  const companyCount = new Set(pins.map((c) => c.companyId)).size;

  return (
    <div className="space-y-3">
      <div ref={holder} className="h-[72vh] w-full rounded-lg border border-black/10" />

      <div className="flex flex-wrap items-center gap-4 text-xs text-black/60">
        {LEGEND.map((l) => (
          <span key={l.label} className="flex items-center gap-1.5">
            <i className="h-3 w-3 rounded-full" style={{ background: l.colour }} />
            {l.label}
          </span>
        ))}
        <span className="text-black/30">|</span>
        {Object.values(THREADS).map((t) => (
          <span key={t.label} className="flex items-center gap-1.5">
            <i className="h-0.5 w-4" style={{ background: t.colour }} />
            {t.label}
          </span>
        ))}
        <span className="ml-auto">
          {companyCount.toLocaleString()} companies · {pins.length.toLocaleString()} locations ·{' '}
          {areas} regions
        </span>
      </div>

      <p className="text-xs text-black/45">
        Zoomed out you get one bubble per region — click it to drop in. Past zoom {AREA_ZOOM} it
        switches to individual companies, grouping nearby ones as you go; click any pin to see threads to its other sites, owners and investors.{' '}
        <Link href="/companies" className="underline">
          Browse the list
        </Link>
        .
      </p>
    </div>
  );
}
