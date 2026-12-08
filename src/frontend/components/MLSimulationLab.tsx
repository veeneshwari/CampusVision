import React, { useCallback, useEffect, useState } from 'react';
import { Activity, CalendarDays, Cpu, Wrench } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';

type SimTab = 'latecomer' | 'complaint' | 'event';

interface LatecomerPrediction {
  probability: number;
  riskTier: 'Low' | 'Moderate' | 'High';
  topFactors: Array<{ label: string; impact: number }>;
}

interface ComplaintPrediction {
  predictedPriority: string;
  confidence: number;
  estimatedHours: number;
  matchedKeywords: string[];
}

interface EventPrediction {
  predictedAttendance: number;
  utilizationPct: number;
  recommendedHall: string;
}

export const MLSimulationLab: React.FC = () => {
  const [tab, setTab] = useState<SimTab>('latecomer');

  // Latecomer Logistic Regression state
  const [priorLateCount, setPriorLateCount] = useState(3);
  const [avgMinutesLate, setAvgMinutesLate] = useState(24);
  const [attendancePct, setAttendancePct] = useState(76);
  const [commuteKm, setCommuteKm] = useState(14);
  const [idHoldCount, setIdHoldCount] = useState(1);
  const [morningFlag, setMorningFlag] = useState(1);
  const [lateResult, setLateResult] = useState<LatecomerPrediction | null>(null);

  // Complaint Naive Bayes state
  const [compTitle, setCompTitle] = useState('Electrical panel sparking near Lab Server Rack');
  const [compDesc, setCompDesc] = useState('Smoke smell and repeated circuit tripping observed on 2nd floor.');
  const [compCategory, setCompCategory] = useState('Electrical');
  const [compRoom, setCompRoom] = useState('CSE-LAB-304');
  const [compResult, setCompResult] = useState<ComplaintPrediction | null>(null);

  // Event OLS Regression state
  const [evCategory, setEvCategory] = useState('Technical');
  const [evCapacity, setEvCapacity] = useState(220);
  const [evDate, setEvDate] = useState(() => new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
  const [evResult, setEvResult] = useState<EventPrediction | null>(null);

  const runLatecomerSim = useCallback(async () => {
    try {
      const res = await apiFetch<{ prediction: LatecomerPrediction }>('/api/ml/predict/latecomer', {
        method: 'POST',
        body: JSON.stringify({
          priorLateCount,
          avgMinutesLate,
          morningFlag,
          commuteKm,
          attendancePct,
          idHoldCount,
        }),
      });
      setLateResult(res.prediction);
    } catch {
      // ignore transient error while dragging slider
    }
  }, [priorLateCount, avgMinutesLate, morningFlag, commuteKm, attendancePct, idHoldCount]);

  const runComplaintSim = useCallback(async () => {
    try {
      const res = await apiFetch<{ prediction: ComplaintPrediction }>('/api/ml/predict/complaint', {
        method: 'POST',
        body: JSON.stringify({
          title: compTitle,
          description: compDesc,
          category: compCategory,
          room: compRoom,
        }),
      });
      setCompResult(res.prediction);
    } catch {
      // ignore
    }
  }, [compTitle, compDesc, compCategory, compRoom]);

  const runEventSim = useCallback(async () => {
    try {
      const res = await apiFetch<{ prediction: EventPrediction }>('/api/ml/predict/event', {
        method: 'POST',
        body: JSON.stringify({
          category: evCategory,
          maxParticipants: evCapacity,
          eventDate: evDate,
        }),
      });
      setEvResult(res.prediction);
    } catch {
      // ignore
    }
  }, [evCategory, evCapacity, evDate]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runLatecomerSim();
    }, 100);
    return () => window.clearTimeout(timer);
  }, [runLatecomerSim]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runComplaintSim();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [runComplaintSim]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runEventSim();
    }, 100);
    return () => window.clearTimeout(timer);
  }, [runEventSim]);

  // SVG gauge geometry for Latecomer Risk Probability
  const gaugeRadius = 56;
  const gaugeCircumference = Math.PI * gaugeRadius; // semicircle
  const prob = lateResult?.probability ?? 0;
  const strokeDashoffset = gaugeCircumference * (1 - Math.min(100, Math.max(0, prob)) / 100);
  const gaugeColor =
    lateResult?.riskTier === 'High'
      ? '#B91C1C'
      : lateResult?.riskTier === 'Moderate'
        ? '#B45309'
        : '#15803D';

  return (
    <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-blue-200 pb-4">
        <div className="flex items-start gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-white border border-blue-200 flex items-center justify-center shrink-0 mt-0.5">
            <Cpu className="w-4 h-4 text-[#1E3A8A]" />
          </div>
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Interactive ML Inference &amp; What-If Simulator
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Adjust inputs below to query live trained Logistic Regression, Naive Bayes, and OLS Regression endpoints in real time.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-white border border-blue-200 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setTab('latecomer')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              tab === 'latecomer' ? 'bg-[#1E3A8A] text-white shadow-xs' : 'text-slate-600 hover:text-[#1E3A8A]'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Latecomer Risk</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('complaint')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              tab === 'complaint' ? 'bg-[#1E3A8A] text-white shadow-xs' : 'text-slate-600 hover:text-[#1E3A8A]'
            }`}
          >
            <Wrench className="w-3.5 h-3.5" />
            <span>Complaint Triage</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('event')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              tab === 'event' ? 'bg-[#1E3A8A] text-white shadow-xs' : 'text-slate-600 hover:text-[#1E3A8A]'
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5" />
            <span>Event Turnout</span>
          </button>
        </div>
      </div>

      {tab === 'latecomer' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <label className="block space-y-1.5">
              <div className="flex justify-between font-medium text-slate-700">
                <span>Prior Late Arrivals</span>
                <span className="font-mono tabular-nums text-[#1E3A8A]">{priorLateCount}</span>
              </div>
              <input
                type="range"
                min={0}
                max={10}
                value={priorLateCount}
                onChange={(e) => setPriorLateCount(Number(e.target.value))}
                className="w-full accent-[#1E3A8A] cursor-pointer"
              />
            </label>

            <label className="block space-y-1.5">
              <div className="flex justify-between font-medium text-slate-700">
                <span>Avg Minutes Late</span>
                <span className="font-mono tabular-nums text-[#1E3A8A]">{avgMinutesLate} min</span>
              </div>
              <input
                type="range"
                min={5}
                max={60}
                value={avgMinutesLate}
                onChange={(e) => setAvgMinutesLate(Number(e.target.value))}
                className="w-full accent-[#1E3A8A] cursor-pointer"
              />
            </label>

            <label className="block space-y-1.5">
              <div className="flex justify-between font-medium text-slate-700">
                <span>Attendance Standing</span>
                <span className="font-mono tabular-nums text-[#1E3A8A]">{attendancePct}%</span>
              </div>
              <input
                type="range"
                min={45}
                max={100}
                value={attendancePct}
                onChange={(e) => setAttendancePct(Number(e.target.value))}
                className="w-full accent-[#1E3A8A] cursor-pointer"
              />
            </label>

            <label className="block space-y-1.5">
              <div className="flex justify-between font-medium text-slate-700">
                <span>Commute Distance</span>
                <span className="font-mono tabular-nums text-[#1E3A8A]">{commuteKm} km</span>
              </div>
              <input
                type="range"
                min={1}
                max={40}
                value={commuteKm}
                onChange={(e) => setCommuteKm(Number(e.target.value))}
                className="w-full accent-[#1E3A8A] cursor-pointer"
              />
            </label>

            <label className="block space-y-1.5">
              <div className="flex justify-between font-medium text-slate-700">
                <span>Confiscated ID Holds</span>
                <span className="font-mono tabular-nums text-[#1E3A8A]">{idHoldCount}</span>
              </div>
              <input
                type="range"
                min={0}
                max={6}
                value={idHoldCount}
                onChange={(e) => setIdHoldCount(Number(e.target.value))}
                className="w-full accent-[#1E3A8A] cursor-pointer"
              />
            </label>

            <label className="flex items-center gap-2.5 pt-4 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={morningFlag === 1}
                onChange={(e) => setMorningFlag(e.target.checked ? 1 : 0)}
                className="rounded border-slate-300"
              />
              <span>Peak 09:00–10:00 Morning Window</span>
            </label>
          </div>

          <div className="lg:col-span-5 bg-white border border-blue-200 rounded-xl p-4 flex flex-col items-center">
            <svg viewBox="0 0 160 95" className="w-48 h-28 overflow-visible" role="img" aria-label="Repeat latecomer probability gauge">
              <path
                d="M 24 80 A 56 56 0 0 1 136 80"
                fill="none"
                stroke="#E2E8F0"
                strokeWidth="12"
                strokeLinecap="round"
              />
              <path
                d="M 24 80 A 56 56 0 0 1 136 80"
                fill="none"
                stroke={gaugeColor}
                strokeWidth="12"
                strokeLinecap="round"
                strokeDasharray={gaugeCircumference}
                strokeDashoffset={strokeDashoffset}
                style={{ transition: 'stroke-dashoffset 220ms cubic-bezier(0.16, 1, 0.3, 1), stroke 200ms ease' }}
              />
              <text x="80" y="66" textAnchor="middle" className="fill-slate-900 font-display text-[20px] font-bold tabular-nums">
                {prob.toFixed(1)}%
              </text>
              <text x="80" y="84" textAnchor="middle" className="fill-slate-500 text-[10px] font-semibold">
                {lateResult ? `${lateResult.riskTier} Repeat Risk` : 'Calculating...'}
              </text>
            </svg>

            {lateResult && (
              <div className="w-full mt-2 pt-3 border-t border-blue-100 space-y-1.5 text-[11px]">
                <div className="font-semibold text-slate-600 uppercase tracking-wider text-[10px]">
                  Top Model Feature Drivers
                </div>
                {lateResult.topFactors.map((f) => (
                  <div key={f.label} className="flex items-center justify-between">
                    <span className="text-slate-700">{f.label}</span>
                    <span className={`font-mono font-semibold tabular-nums ${f.impact >= 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                      {f.impact >= 0 ? `+${f.impact}` : f.impact}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'complaint' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="block sm:col-span-2">
              <span className="font-medium text-slate-700">Issue Headline</span>
              <input
                type="text"
                value={compTitle}
                onChange={(e) => setCompTitle(e.target.value)}
                className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg"
              />
            </label>
            <label className="block">
              <span className="font-medium text-slate-700">Trade Category</span>
              <select
                value={compCategory}
                onChange={(e) => setCompCategory(e.target.value)}
                className="mt-1 w-full px-3 py-2 border border-blue-200 rounded-lg bg-white"
              >
                <option>Electrical</option>
                <option>HVAC / AC</option>
                <option>IT &amp; Network</option>
                <option>Plumbing</option>
                <option>Furniture</option>
                <option>Civil</option>
              </select>
            </label>
            <label className="block">
              <span className="font-medium text-slate-700">Room / Location</span>
              <input
                type="text"
                value={compRoom}
                onChange={(e) => setCompRoom(e.target.value)}
                className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg font-mono"
              />
            </label>
            <label className="block sm:col-span-2">
              <span className="font-medium text-slate-700">Description</span>
              <textarea
                rows={2}
                value={compDesc}
                onChange={(e) => setCompDesc(e.target.value)}
                className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg"
              />
            </label>
          </div>

          <div className="lg:col-span-5 bg-white border border-blue-200 rounded-xl p-4 space-y-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Naive Bayes Triage Prediction
            </div>
            {compResult ? (
              <>
                <div className="flex items-baseline justify-between">
                  <span
                    className={`font-display text-2xl font-bold ${
                      compResult.predictedPriority === 'Critical'
                        ? 'text-red-700'
                        : compResult.predictedPriority === 'High'
                          ? 'text-amber-700'
                          : 'text-[#1E3A8A]'
                    }`}
                  >
                    {compResult.predictedPriority} Priority
                  </span>
                  <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums">
                    {compResult.confidence}% confidence
                  </span>
                </div>
                <div className="h-2 bg-slate-200 rounded-xs overflow-hidden">
                  <div
                    className="h-full bg-[#1E3A8A] transition-all duration-200"
                    style={{ width: `${Math.min(100, compResult.confidence)}%` }}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-200 text-xs">
                  <div>
                    <div className="text-slate-500">Est. Resolution</div>
                    <div className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                      {compResult.estimatedHours} hours
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Signal Tokens</div>
                    <div className="font-mono text-slate-800 mt-0.5 truncate">
                      {compResult.matchedKeywords.length ? compResult.matchedKeywords.join(', ') : 'contextual baseline'}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="text-xs text-slate-500">Evaluating ticket text...</div>
            )}
          </div>
        </div>
      )}

      {tab === 'event' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <label className="block">
              <span className="font-medium text-slate-700">Event Category</span>
              <select
                value={evCategory}
                onChange={(e) => setEvCategory(e.target.value)}
                className="mt-1 w-full px-3 py-2 border border-blue-200 rounded-lg bg-white"
              >
                <option>Technical</option>
                <option>Cultural</option>
                <option>Workshop</option>
                <option>Seminar</option>
                <option>Sports</option>
              </select>
            </label>
            <label className="block">
              <span className="font-medium text-slate-700">Event Date</span>
              <input
                type="date"
                value={evDate}
                onChange={(e) => setEvDate(e.target.value)}
                className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg font-mono"
              />
            </label>
            <label className="block">
              <span className="font-medium text-slate-700">Max Capacity: {evCapacity}</span>
              <input
                type="range"
                min={40}
                max={550}
                step={10}
                value={evCapacity}
                onChange={(e) => setEvCapacity(Number(e.target.value))}
                className="mt-3 w-full accent-[#1E3A8A] cursor-pointer"
              />
            </label>
          </div>

          <div className="lg:col-span-5 bg-white border border-blue-200 rounded-xl p-4 space-y-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              OLS Turnout &amp; Venue Forecast
            </div>
            {evResult ? (
              <>
                <div className="flex items-baseline justify-between">
                  <span className="font-display text-2xl font-bold text-slate-900 tabular-nums">
                    {evResult.predictedAttendance} attendees
                  </span>
                  <span className="font-mono text-xs font-semibold text-[#1E3A8A] tabular-nums">
                    {evResult.utilizationPct}% fill rate
                  </span>
                </div>
                <div className="h-2 bg-blue-100 rounded-xs overflow-hidden">
                  <div
                    className="h-full bg-[#1E3A8A] transition-all duration-200"
                    style={{ width: `${Math.min(100, evResult.utilizationPct)}%` }}
                  />
                </div>
                <div className="pt-2 border-t border-blue-100 text-xs flex items-center justify-between">
                  <span className="text-slate-500">Recommended Venue</span>
                  <span className="font-semibold text-slate-900">{evResult.recommendedHall}</span>
                </div>
              </>
            ) : (
              <div className="text-xs text-slate-500">Calculating forecast...</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
