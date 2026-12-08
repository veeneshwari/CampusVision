import React, { useState } from 'react';
import { Check, Compass, DoorOpen, MapPin, QrCode, X } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import type { AppSettings, GatePass, UserProfile } from '../../../types/visioncampus.ts';

interface GatePassModuleProps {
  currentUser: UserProfile;
  gatePasses: GatePass[];
  settings: AppSettings;
  onRefresh: () => void;
}

function calcGeoVector(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const dist = Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));

  const y = Math.sin(dLng) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLng);
  const angleRad = Math.atan2(y, x);
  return { dist, angleRad };
}

export const GatePassModule: React.FC<GatePassModuleProps> = ({
  currentUser,
  gatePasses,
  settings,
  onRefresh,
}) => {
  // Apply form
  const [passType, setPassType] = useState<GatePass['pass_type']>('Day Out');
  const [reason, setReason] = useState('');
  const [departureTime, setDepartureTime] = useState('13:30');
  const [expectedReturn, setExpectedReturn] = useState('17:30');

  // Security QR + Geo-fence Scanner
  const [qrInput, setQrInput] = useState(gatePasses.find((g) => g.status === 'Approved' || g.status === 'Exited')?.qr_token || '');
  const [scanLat, setScanLat] = useState<number>(settings.geofence_lat);
  const [scanLng, setScanLng] = useState<number>(settings.geofence_lng);
  const [geoStatus, setGeoStatus] = useState<string>('Using Main Gate preset coordinates');
  const [scanResult, setScanResult] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  const canApply = ['student', 'faculty', 'event_coordinator'].includes(currentUser.role);
  const canDecide = ['super_admin', 'campus_admin', 'hod'].includes(currentUser.role);
  const canScan = ['super_admin', 'campus_admin', 'security'].includes(currentUser.role);

  const geoVec = calcGeoVector(settings.geofence_lat, settings.geofence_lng, scanLat, scanLng);
  const insideFence = geoVec.dist <= settings.geofence_radius_m;
  const maxDisplayRadius = Math.max(settings.geofence_radius_m * 1.45, 500);
  const radarMaxPx = 76;
  const fenceRingPx = Math.min(radarMaxPx, (settings.geofence_radius_m / maxDisplayRadius) * radarMaxPx);
  const pinNorm = Math.min(radarMaxPx, (geoVec.dist / maxDisplayRadius) * radarMaxPx);
  const pinX = 110 + Math.sin(geoVec.angleRad) * pinNorm;
  const pinY = 110 - Math.cos(geoVec.angleRad) * pinNorm;

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    setScanError(null);
    await apiFetch('/api/gate-passes', {
      method: 'POST',
      body: JSON.stringify({
        pass_type: passType,
        reason,
        departure_time: departureTime,
        expected_return: expectedReturn,
      }),
    });
    setReason('');
    onRefresh();
  };

  const handleDecision = async (id: number, status: 'Approved' | 'Rejected') => {
    await apiFetch(`/api/gate-passes/${id}/decision`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    onRefresh();
  };

  const detectBrowserGps = () => {
    if (!navigator.geolocation) {
      setGeoStatus('Browser Geolocation API unavailable; using campus gate coordinates.');
      return;
    }
    setGeoStatus('Acquiring GPS fix...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setScanLat(Math.round(pos.coords.latitude * 100000) / 100000);
        setScanLng(Math.round(pos.coords.longitude * 100000) / 100000);
        setGeoStatus(`GPS locked (±${Math.round(pos.coords.accuracy)}m accuracy)`);
      },
      () => {
        setScanLat(settings.geofence_lat);
        setScanLng(settings.geofence_lng);
        setGeoStatus('Location permission declined; reset to Main Gate perimeter coordinates.');
      },
      { enableHighAccuracy: true, timeout: 6000 }
    );
  };

  const handleScanAction = async (action: 'verify' | 'exit' | 'return') => {
    setScanResult(null);
    setScanError(null);
    try {
      const res = await apiFetch<Record<string, unknown>>('/api/gate-passes/scan', {
        method: 'POST',
        body: JSON.stringify({
          qr_input: qrInput,
          action,
          lat: scanLat,
          lng: scanLng,
        }),
      });
      if (action === 'verify') {
        const pass = res.pass as GatePass;
        setScanResult(
          `Verified ${pass.qr_token} (${pass.student_name} · ${pass.status}) — Distance from gate: ${res.distanceMeters}m (${
            res.withinGeofence ? 'Inside Geo-Fence' : 'OUTSIDE GEO-FENCE'
          })`
        );
      } else {
        setScanResult(
          `Gate ${action.toUpperCase()} recorded at ${res.timeStr} -> Status: ${res.newStatus} (${res.distanceMeters}m from gate)`
        );
        onRefresh();
      }
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Scan error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Apply for Gate Pass */}
      {canApply && (
        <form onSubmit={handleApply} className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-blue-200 pb-3">
            <DoorOpen className="w-4 h-4 text-[#1E3A8A]" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              Apply for Geo-Fenced QR Gate Pass
            </h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <label className="block">
              <span className="text-slate-700">Pass Type</span>
              <select
                value={passType}
                onChange={(e) => setPassType(e.target.value as GatePass['pass_type'])}
                className="mt-1 w-full px-3 py-2 border border-blue-200 rounded-lg bg-white"
              >
                <option>Day Out</option>
                <option>Home Visit</option>
                <option>Medical</option>
                <option>Official</option>
              </select>
            </label>
            <label className="block sm:col-span-2">
              <span className="text-slate-700">Reason</span>
              <input
                type="text"
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reason for leaving campus"
                className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg"
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-slate-700">Exit Time</span>
                <input
                  type="time"
                  required
                  value={departureTime}
                  onChange={(e) => setDepartureTime(e.target.value)}
                  className="mt-1 w-full px-2 py-2 bg-white border border-blue-200 rounded-lg font-mono"
                />
              </label>
              <label className="block">
                <span className="text-slate-700">Return By</span>
                <input
                  type="time"
                  required
                  value={expectedReturn}
                  onChange={(e) => setExpectedReturn(e.target.value)}
                  className="mt-1 w-full px-2 py-2 bg-white border border-blue-200 rounded-lg font-mono"
                />
              </label>
            </div>
            <div className="pt-5">
              <button
                type="submit"
                className="w-full py-2 px-4 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg"
              >
                Submit Pass Request
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Security QR & Geo-Fence Scanner */}
      {canScan && (
        <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-blue-200 pb-3">
            <div className="flex items-center gap-2">
              <QrCode className="w-4 h-4 text-[#1E3A8A]" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                Main Gate QR Scanner &amp; GPS Geo-Fence Verifier
              </h2>
            </div>
            <span className="text-xs font-mono text-slate-600">
              Campus Center: {settings.geofence_lat}, {settings.geofence_lng} · Radius {settings.geofence_radius_m}m
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs items-center">
            <div className="lg:col-span-4 space-y-2.5">
              <label className="block">
                <span className="text-slate-700 font-medium">Gate Pass QR Token or JSON Payload</span>
                <input
                  type="text"
                  value={qrInput}
                  onChange={(e) => setQrInput(e.target.value)}
                  placeholder="VC-GP-2026-..."
                  className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg font-mono"
                />
              </label>
              <div className="flex flex-wrap gap-1.5">
                {gatePasses.slice(0, 4).map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setQrInput(g.qr_token)}
                    className="px-2 py-1 bg-white border border-blue-200 hover:border-[#1E3A8A] rounded text-[11px] font-mono text-slate-700 cursor-pointer"
                  >
                    {g.qr_token}
                  </button>
                ))}
              </div>
              <div className="pt-2 space-y-2">
                <button
                  type="button"
                  onClick={() => void handleScanAction('verify')}
                  className="w-full py-2 px-3 bg-white border border-blue-200 hover:bg-blue-50 text-[#1E3A8A] font-semibold rounded-lg cursor-pointer"
                >
                  Verify Validity &amp; Geo-Fence
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void handleScanAction('exit')}
                    className="py-2 px-3 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg cursor-pointer"
                  >
                    Record Exit
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleScanAction('return')}
                    className="py-2 px-3 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded-lg cursor-pointer"
                  >
                    Record Return
                  </button>
                </div>
              </div>
            </div>

            <div className="lg:col-span-4 space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-slate-700">Scanner Lat</span>
                  <input
                    type="number"
                    step="0.0001"
                    value={scanLat}
                    onChange={(e) => setScanLat(Number(e.target.value))}
                    className="mt-1 w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg font-mono tabular-nums"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-700">Scanner Lng</span>
                  <input
                    type="number"
                    step="0.0001"
                    value={scanLng}
                    onChange={(e) => setScanLng(Number(e.target.value))}
                    className="mt-1 w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg font-mono tabular-nums"
                  />
                </label>
              </div>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={detectBrowserGps}
                  className="inline-flex items-center gap-1 text-[#1E3A8A] font-medium hover:underline cursor-pointer"
                >
                  <Compass className="w-3.5 h-3.5" />
                  <span>Use Live Browser GPS</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScanLat(settings.geofence_lat + 0.0045);
                    setScanLng(settings.geofence_lng + 0.0045);
                    setGeoStatus('Simulated out-of-bounds GPS (~700m away)');
                  }}
                  className="text-slate-500 hover:text-slate-800 underline cursor-pointer"
                >
                  Test Outside Bounds
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setScanLat(settings.geofence_lat);
                    setScanLng(settings.geofence_lng);
                    setGeoStatus('Reset to Main Gate preset coordinates');
                  }}
                  className="text-[11px] text-slate-500 hover:text-slate-800 underline cursor-pointer"
                >
                  Reset to Main Gate
                </button>
                <span className={`text-[11px] font-mono font-semibold tabular-nums ${insideFence ? 'text-emerald-700' : 'text-red-700'}`}>
                  {geoVec.dist}m · {insideFence ? 'Inside Perimeter' : 'Outside Perimeter'}
                </span>
              </div>
              <div className="text-[11px] text-slate-500 flex items-center gap-1">
                <MapPin className="w-3 h-3 shrink-0" />
                <span>{geoStatus}</span>
              </div>
            </div>

            {/* Interactive SVG Perimeter Radar */}
            <div className="lg:col-span-4 bg-[#0B1220] border border-slate-800 rounded-xl p-3 flex items-center gap-4 text-white">
              <svg viewBox="0 0 220 220" className="w-36 h-36 shrink-0" role="img" aria-label="Campus geo-fence perimeter radar">
                <defs>
                  <radialGradient id="radarFenceFill" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor="#1E3A8A" stopOpacity="0.35" />
                    <stop offset="100%" stopColor="#1E3A8A" stopOpacity="0.08" />
                  </radialGradient>
                </defs>
                <circle cx="110" cy="110" r={radarMaxPx} fill="none" stroke="rgba(148,163,184,0.22)" strokeDasharray="3 3" />
                <circle
                  cx="110"
                  cy="110"
                  r={fenceRingPx}
                  fill="url(#radarFenceFill)"
                  stroke={insideFence ? '#34D399' : '#F87171'}
                  strokeWidth="1.5"
                  strokeDasharray="4 2"
                />
                <circle cx="110" cy="110" r={fenceRingPx * 0.5} fill="none" stroke="rgba(148,163,184,0.18)" />
                <line x1="26" y1="110" x2="194" y2="110" stroke="rgba(148,163,184,0.16)" />
                <line x1="110" y1="26" x2="110" y2="194" stroke="rgba(148,163,184,0.16)" />
                <text x="110" y="20" textAnchor="middle" className="fill-slate-400 text-[9px] font-mono">N</text>
                <text x="110" y="208" textAnchor="middle" className="fill-slate-400 text-[9px] font-mono">S</text>
                <text x="18" y="113" textAnchor="middle" className="fill-slate-400 text-[9px] font-mono">W</text>
                <text x="202" y="113" textAnchor="middle" className="fill-slate-400 text-[9px] font-mono">E</text>

                {/* Vector line from Gate origin to Scanner pin */}
                <line
                  x1="110"
                  y1="110"
                  x2={pinX}
                  y2={pinY}
                  stroke={insideFence ? '#34D399' : '#F87171'}
                  strokeWidth="1.5"
                />
                {/* Campus Center Origin */}
                <circle cx="110" cy="110" r="3.5" fill="#60A5FA" />
                {/* Live Scanner Coordinate Pin */}
                <circle cx={pinX} cy={pinY} r="7" fill={insideFence ? '#10B981' : '#EF4444'} opacity="0.28" />
                <circle cx={pinX} cy={pinY} r="4" fill={insideFence ? '#34D399' : '#F87171'} stroke="#0B1220" strokeWidth="1.2" />
              </svg>
              <div className="space-y-1.5 text-[11px] min-w-0">
                <div className="text-[10px] uppercase tracking-wider text-blue-300 font-semibold">
                  Geo-Fence Telemetry
                </div>
                <div className="font-mono text-lg font-bold tabular-nums">
                  {geoVec.dist} m
                </div>
                <div className={`font-semibold ${insideFence ? 'text-emerald-400' : 'text-red-400'}`}>
                  {insideFence ? 'Within Perimeter' : 'Out of Bounds'}
                </div>
                <div className="text-slate-400 font-mono text-[10px]">
                  Limit: {settings.geofence_radius_m} m
                </div>
              </div>
            </div>
          </div>

          {scanResult && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium rounded-lg">
              {scanResult}
            </div>
          )}
          {scanError && (
            <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs font-medium rounded-lg">
              {scanError}
            </div>
          )}
        </div>
      )}

      {/* Gate Passes List with QR Cards */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
        <h2 className="font-display text-base font-semibold text-slate-900">
          Gate Pass Registry &amp; Scannable QR Passes ({gatePasses.length})
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {gatePasses.map((g) => (
            <div key={g.id} className="bg-white border border-blue-200 rounded-lg p-4 flex items-start justify-between gap-4">
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-[#1E3A8A]">{g.qr_token}</span>
                  <span
                    className={`text-xs font-semibold ${
                      g.status === 'Late Return' || g.status === 'Rejected'
                        ? 'text-red-600'
                        : g.status === 'Returned' || g.status === 'Approved'
                          ? 'text-emerald-700'
                          : 'text-amber-700'
                    }`}
                  >
                    {g.status}
                  </span>
                </div>
                <div className="text-sm font-semibold text-slate-900">
                  {g.student_name} <span className="text-xs font-normal text-slate-500">· {g.department}</span>
                </div>
                <div className="text-xs text-slate-600">
                  {g.pass_type} — {g.reason}
                </div>
                <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                  Planned: {g.departure_time}–{g.expected_return}
                  {g.actual_exit_time ? ` · Out ${g.actual_exit_time}` : ''}
                  {g.actual_return_time ? ` · In ${g.actual_return_time}` : ''}
                </div>
                <div className="text-[11px] text-slate-500">
                  Geo-fence: {g.geofence_verified ? 'Verified inside boundary' : 'Pending gate scan'}
                </div>

                {canDecide && g.status === 'Pending' && (
                  <div className="pt-2 flex items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => void handleDecision(g.id, 'Approved')}
                      className="inline-flex items-center gap-1 text-emerald-700 font-semibold hover:underline"
                    >
                      <Check className="w-3.5 h-3.5" /> Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDecision(g.id, 'Rejected')}
                      className="inline-flex items-center gap-1 text-red-600 font-semibold hover:underline"
                    >
                      <X className="w-3.5 h-3.5" /> Reject
                    </button>
                  </div>
                )}
              </div>

              {g.qr_data_url && (
                <div className="shrink-0 text-center">
                  <img
                    src={g.qr_data_url}
                    alt={`Gate pass QR code for ${g.qr_token}`}
                    className="w-24 h-24 border border-slate-200 rounded-md bg-white p-1"
                  />
                  <div className="text-[10px] font-mono text-slate-400 mt-1">QR Pass</div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
