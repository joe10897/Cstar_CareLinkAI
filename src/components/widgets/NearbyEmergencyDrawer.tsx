/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
/* Hallmark · pre-emit critique: P5 H5 E5 S5 R5 V5 */
import React, { useMemo, useState } from 'react';
import { BottomSheetDrawer } from '../overlays/BottomSheetDrawer';
import { PARTNER_CLINICS, type PartnerClinic } from '../../services/carelinkStore';

interface GeoCoords {
  lat: number;
  lng: number;
}

export interface NearbyClinicListProps {
  onSelectClinicForReferral?: (clinic: PartnerClinic) => void;
  onNotify?: (msg: string, detail?: string) => void;
}

function haversineKm(a: GeoCoords, b: GeoCoords): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

const CITY_OPTIONS = ['全部縣市', '台北市', '新北市', '桃園市', '新竹市', '台中市', '台南市', '高雄市'] as const;

export const NearbyClinicList: React.FC<NearbyClinicListProps> = ({
  onSelectClinicForReferral,
  onNotify,
}) => {
  const [coords, setCoords] = useState<GeoCoords | null>(null);
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<'24h' | 'cat' | 'all'>('24h');
  const [cityFilter, setCityFilter] = useState<string>('全部縣市');

  const requestLocation = (): void => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGeoError('此瀏覽器不支援 GPS 定位，可直接選擇縣市或點擊 Google Maps 搜尋。');
      return;
    }
    setLocating(true);
    setGeoError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const next = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setCoords(next);
        setCityFilter('全部縣市');
        setLocating(false);
        onNotify?.('已完成定位，已依距離由近到遠排序急診醫院');
      },
      () => {
        setLocating(false);
        setGeoError('無法取得定位權限，請改用下方縣市篩選或直接開啟 Google Maps 附近急診搜尋。');
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    );
  };

  const rankedClinics = useMemo(() => {
    const filtered = PARTNER_CLINICS.filter((clinic) => {
      if (filterMode === '24h' && !clinic.hasNightEmergency) return false;
      if (filterMode === 'cat' && !clinic.catFriendlyGold) return false;
      if (cityFilter !== '全部縣市' && clinic.city !== cityFilter) return false;
      return true;
    });

    return filtered
      .map((clinic) => ({
        clinic,
        distanceKm: coords ? haversineKm(coords, { lat: clinic.lat, lng: clinic.lng }) : null,
      }))
      .sort((a, b) => {
        if (a.distanceKm !== null && b.distanceKm !== null) {
          return a.distanceKm - b.distanceKm;
        }
        if (a.clinic.hasNightEmergency !== b.clinic.hasNightEmergency) {
          return a.clinic.hasNightEmergency ? -1 : 1;
        }
        return 0;
      });
  }, [coords, filterMode, cityFilter]);

  const liveMapsEmergencyUrl = coords
    ? `https://www.google.com/maps/search/24%E5%B0%8F%E6%99%82%E5%8B%95%E7%89%A9%E9%86%AB%E9%99%A2+%E6%80%A5%E8%A8%BA/@${coords.lat.toFixed(5)},${coords.lng.toFixed(5)},14z`
    : 'https://www.google.com/maps/search/24%E5%B0%8F%E6%99%82%E5%8B%95%E7%89%A9%E9%86%AB%E9%99%A2+%E6%80%A5%E8%A8%BA';

  const liveMapsCatSpecUrl = coords
    ? `https://www.google.com/maps/search/%E8%B2%93%E5%B0%88%E7%A7%91+%E5%8B%95%E7%89%A9%E9%86%AB%E9%99%A2/@${coords.lat.toFixed(5)},${coords.lng.toFixed(5)},14z`
    : 'https://www.google.com/maps/search/%E8%B2%93%E5%B0%88%E7%A7%91+%E5%8B%95%E7%89%A9%E9%86%AB%E9%99%A2';

  return (
    <div className="emergency-finder">
      {/* Top GPS & Instant Maps Action Row */}
      <div className="emergency-finder__hero">
        <div className="emergency-finder__hero-head">
          <div className="emergency-finder__badge">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
              <path d="M12 2L2 7l10 5 10-5-10-5z" />
              <path d="M12 22V12" />
              <circle cx="12" cy="12" r="2" />
            </svg>
            <span>緊急就醫即時定位</span>
          </div>
          {coords && (
            <span className="status-chip status-chip--green mono-val">
              GPS 已鎖定
            </span>
          )}
        </div>

        <div className="split-grid-2">
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={locating}
            onClick={requestLocation}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
            </svg>
            {locating ? '定位中...' : coords ? '重新 GPS 定位' : '定位最近 24H 急診'}
          </button>

          <a
            href={liveMapsEmergencyUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn--sm emergency-finder__maps-btn"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
              <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
              <circle cx="12" cy="10" r="3" />
            </svg>
            地圖搜附近 24H 急診
          </a>
        </div>

        <a
          href={liveMapsCatSpecUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="emergency-finder__sublink"
        >
          或直接於 Google Maps 搜尋附近「貓專科動物醫院」→
        </a>

        {geoError && <p className="emergency-finder__warn">{geoError}</p>}
      </div>

      {/* Filter Bar */}
      <div className="emergency-finder__filters">
        <div className="stitch-segment-3" role="tablist" aria-label="醫院類型篩選">
          {[
            { id: '24h' as const, label: '24H 急診' },
            { id: 'cat' as const, label: '貓友善專科' },
            { id: 'all' as const, label: '全部院所' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filterMode === tab.id}
              className={filterMode === tab.id ? 'stitch-seg-option is-active' : 'stitch-seg-option'}
              onClick={() => setFilterMode(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <select
          className="select-field emergency-finder__city"
          aria-label="選擇縣市篩選"
          value={cityFilter}
          onChange={(e) => setCityFilter(e.target.value)}
        >
          {CITY_OPTIONS.map((city) => (
            <option key={city} value={city}>
              {city}
            </option>
          ))}
        </select>
      </div>

      {/* Ranked Clinic Cards */}
      <div className="emergency-finder__list">
        {rankedClinics.length === 0 ? (
          <div className="stitch-subbox">
            <strong>此縣市目前無內建配合院所</strong>
            <p className="brand-subtitle">
              請直接點擊上方「地圖搜附近 24H 急診」，立即由 Google Maps 顯示您身邊所有營業中急診醫院。
            </p>
          </div>
        ) : (
          rankedClinics.map(({ clinic, distanceKm }) => {
            const mapsQuery = encodeURIComponent(`${clinic.name} ${clinic.address}`);
            const telHref = `tel:${clinic.phone.replace(/[^0-9+]/g, '')}`;
            return (
              <article key={clinic.id} className="emergency-clinic-card">
                <div className="emergency-clinic-card__head">
                  <div style={{ minWidth: 0 }}>
                    <strong className="emergency-clinic-card__name">{clinic.name}</strong>
                    <div className="brand-subtitle">
                      {clinic.district} ‧ {clinic.hours}
                    </div>
                  </div>
                  <div className="emergency-clinic-card__badges">
                    {distanceKm !== null && (
                      <span className="status-chip status-chip--water mono-val">
                        {distanceKm < 1
                          ? `${Math.round(distanceKm * 1000)}m`
                          : `${distanceKm.toFixed(1)} km`}
                      </span>
                    )}
                    {clinic.hasNightEmergency && (
                      <span className="status-chip status-chip--red">24H</span>
                    )}
                    {clinic.catFriendlyGold && (
                      <span className="status-chip status-chip--green">貓專科</span>
                    )}
                  </div>
                </div>

                <div className="emergency-clinic-card__addr">{clinic.address}</div>

                <div className="emergency-clinic-card__tags">
                  {clinic.specialties.slice(0, 3).map((tag) => (
                    <span key={tag} className="emergency-clinic-card__tag">
                      {tag}
                    </span>
                  ))}
                </div>

                <div className="emergency-clinic-card__actions">
                  <a href={telHref} className="btn btn--primary btn--sm">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" />
                    </svg>
                    立即撥號
                  </a>
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${mapsQuery}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn--sm"
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                      <polygon points="3 11 22 2 13 21 11 13 3 11" />
                    </svg>
                    導航前往
                  </a>
                  {onSelectClinicForReferral && (
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => onSelectClinicForReferral(clinic)}
                    >
                      預傳病歷
                    </button>
                  )}
                </div>
              </article>
            );
          })
        )}
      </div>
    </div>
  );
};

export interface NearbyEmergencyDrawerProps {
  open: boolean;
  onClose: () => void;
  onSelectClinicForReferral?: (clinic: PartnerClinic) => void;
  onNotify?: (msg: string, detail?: string) => void;
}

export const NearbyEmergencyDrawer: React.FC<NearbyEmergencyDrawerProps> = ({
  open,
  onClose,
  onSelectClinicForReferral,
  onNotify,
}) => {
  return (
    <BottomSheetDrawer
      open={open}
      onClose={onClose}
      title="附近 24H 急診與貓專科醫院"
      subtitle="一鍵定位最近急診、直接撥號並開啟地圖導航，省去慌亂搜尋時間"
    >
      <NearbyClinicList
        onSelectClinicForReferral={(clinic) => {
          onClose();
          onSelectClinicForReferral?.(clinic);
        }}
        onNotify={onNotify}
      />
    </BottomSheetDrawer>
  );
};
