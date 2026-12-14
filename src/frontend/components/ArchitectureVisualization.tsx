import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Cpu,
  Database,
  FlaskConical,
  Globe,
  RefreshCw,
  Server,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { apiFetch, downloadAuthenticatedFile } from '../lib/api.ts';
import type { MLModelSummary, UserRole } from '../../types/visioncampus.ts';
import { DonutBreakdownChart, VerticalBarChart, type BarDatum, type DonutSegment } from './DashboardCharts.tsx';
import { MLSimulationLab } from './MLSimulationLab.tsx';

type LayerId = 'frontend' | 'backend' | 'database' | 'ml_training' | 'ml_testing';

interface EvaluationTestCase {
  name: string;
  passed: boolean;
  details: string;
}

interface EvaluationReport {
  passedAll: boolean;
  summaries: MLModelSummary[];
  testCases: EvaluationTestCase[];
}

interface LayerSpec {
  id: LayerId;
  title: string;
  subtitle: string;
  tech: string;
  files: string[];
  responsibilities: string[];
  securityControl: string;
  icon: React.ComponentType<{ className?: string }>;
}

const LAYER_SPECS: LayerSpec[] = [
  {
    id: 'frontend',
    title: 'Frontend',
    subtitle: 'HTML, CSS, JavaScript',
    tech: 'HTML5, CSS3, JavaScript + Browser Geolocation API',
    files: [
      'frontend/index.html',
      'frontend/css/styles.css',
      'frontend/js/api.js',
      'frontend/js/app.js',
    ],
    responsibilities: [
      'Corporate role-scoped portal across 8 institutional roles',
      'SVG analytical charts for attendance, gate passes, complaints & events',
      'Browser navigator.geolocation GPS capture for campus geo-fence verification',
      'In-memory Bearer JWT handling with automatic 25-minute session refresh',
    ],
    securityControl: 'Strict output escaping + zero localStorage token persistence',
    icon: Globe,
  },
  {
    id: 'backend',
    title: 'Backend',
    subtitle: 'Python + FastAPI',
    tech: 'Python + FastAPI + PyJWT + Python QR library',
    files: [
      'backend/main.py',
      'requirements.txt',
      'render.yaml / Procfile',
    ],
    responsibilities: [
      'REST API endpoints for auth, latecomers, bookings, gate passes, events & repairs',
      'JWT token signing, /api/auth/refresh renewal, and role-based access guards',
      'Server-side QR code PNG generation via Python qrcode library',
      'Haversine campus perimeter distance verification & audit logging',
    ],
    securityControl: 'HS256 JWT validation + server-side RBAC on every route',
    icon: Server,
  },
  {
    id: 'database',
    title: 'Database',
    subtitle: 'SQLite + Argon2',
    tech: 'SQLite (WAL mode) + Argon2 password hashing',
    files: [
      'database/db.py',
      'visioncampus.db (auto-initialized)',
    ],
    responsibilities: [
      '12 relational tables: users, departments, latecomers, classrooms, bookings, gate passes, events, registrations, complaints, notifications, audit_logs, settings',
      'Argon2 password hashing and constant-time verification via argon2-cffi',
      'Live SQLite record aggregation feeding model retraining',
    ],
    securityControl: '100% parameterized SQL queries + Argon2 salted password hashes',
    icon: Database,
  },
  {
    id: 'ml_training',
    title: 'ML Training',
    subtitle: 'Datasets & Trainers',
    tech: 'Gradient Descent Logistic Regression, Multinomial Naive Bayes, OLS Regression',
    files: [
      'ml_training/datasets.py',
      'ml_training/model_state.py',
      'ml_training/trainer.py',
      'ml_training/datasets/*.csv',
    ],
    responsibilities: [
      '80/20 train/holdout feature standardization for repeat latecomer risk',
      'Tokenization & Laplace-smoothed log-probabilities for complaint triage',
      'Multiple regression fitting for event turnout & venue recommendation',
    ],
    securityControl: 'Deterministic baseline seeding + live DB-driven parameter updates',
    icon: Cpu,
  },
  {
    id: 'ml_testing',
    title: 'ML Testing',
    subtitle: 'Evaluator & Predictors',
    tech: 'Holdout Validation, Regression R²/MAE & Automated Unittest Suite',
    files: [
      'ml_testing/evaluator.py',
      'ml_testing/predictor.py',
      'ml_testing/test_models.py',
      'ml_testing/trained_model_weights_and_metrics.json',
    ],
    responsibilities: [
      'Computes validation Accuracy, Precision, Recall, F1, R², and MAE',
      'Runs automated separation & boundary test cases across all 3 models',
      'Exposes live /api/ml/evaluate and /api/ml/predict/* inference endpoints',
    ],
    securityControl: 'Authenticated inference endpoints + automated pass/fail test gates',
    icon: FlaskConical,
  },
];

const TECH_STACK_ROWS = [
  { component: 'Frontend', technology: 'HTML, CSS, JavaScript', detail: 'Corporate 8-role UI, SVG charts, Browser Geolocation capture' },
  { component: 'Backend', technology: 'Python + FastAPI', detail: 'Typed REST endpoints, RBAC middleware, static asset serving' },
  { component: 'Database', technology: 'SQLite', detail: '12 relational tables with WAL mode & parameterized queries' },
  { component: 'Password security', technology: 'Argon2', detail: 'Salted memory-hard Argon2 password hashes via argon2-cffi' },
  { component: 'Authentication', technology: 'JWT', detail: '24-hour signed tokens with /api/auth/refresh silent renewal' },
  { component: 'QR generation', technology: 'Python QR library', detail: 'Dynamic Gate Pass & Event check-in QR images via qrcode' },
  { component: 'Maps / GPS', technology: 'Browser Geolocation API', detail: 'Live coordinate capture & Haversine campus perimeter check' },
  { component: 'Deployment', technology: 'Free-tier hosting options', detail: 'Ready for Render (render.yaml), Railway, or Koyeb (Procfile)' },
];

interface ArchitectureVisualizationProps {
  currentUserRole: UserRole;
  stats: {
    totalStudents: number;
    totalStaff: number;
    activePasses: number;
    openComplaints: number;
    upcomingEvents: number;
  };
}

export const ArchitectureVisualization: React.FC<ArchitectureVisualizationProps> = ({
  currentUserRole,
  stats,
}) => {
  const [selectedLayer, setSelectedLayer] = useState<LayerId>('frontend');
  const [evalReport, setEvalReport] = useState<EvaluationReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [retraining, setRetraining] = useState(false);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadEvaluation = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<EvaluationReport>('/api/ml/evaluate');
      setEvalReport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load evaluation metrics');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEvaluation();
  }, [loadEvaluation]);

  const handleRetrainAndEvaluate = async () => {
    setRetraining(true);
    setError(null);
    try {
      await apiFetch('/api/ml/retrain', { method: 'POST' });
      await loadEvaluation();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retraining failed');
    } finally {
      setRetraining(false);
    }
  };

  const handleDownloadZip = async () => {
    setDownloadingZip(true);
    setError(null);
    try {
      await downloadAuthenticatedFile('/api/export/bundle.zip', 'visioncampus_code_and_datasets.zip');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed');
    } finally {
      setDownloadingZip(false);
    }
  };

  const activeSpec = LAYER_SPECS.find((l) => l.id === selectedLayer) || LAYER_SPECS[0];
  const summaries = evalReport?.summaries || [];

  const modelScoreBars: BarDatum[] = summaries.map((m) => ({
    label: m.model_name.split(' ').slice(0, 2).join(' '),
    value: m.accuracy_or_r2,
    hint: `${m.metric_label} (n=${m.dataset_size})`,
    color: '#1E3A8A',
  }));

  const lateWeightsObj = (summaries[0]?.metrics?.feature_weights || {}) as Record<string, number>;
  const featureWeightBars: BarDatum[] = Object.entries(lateWeightsObj).map(([key, val]) => ({
    label: key.replace(/_/g, ' '),
    value: Math.round(Math.abs(Number(val)) * 100),
    hint: `Signed weight: ${val}`,
    color: Number(val) >= 0 ? '#1E3A8A' : '#0F766E',
  }));

  const datasetSegments: DonutSegment[] = [
    {
      label: 'Latecomer Classifier Samples',
      value: summaries[0]?.dataset_size ?? 0,
      color: '#1E3A8A',
    },
    {
      label: 'Complaint Triage Samples',
      value: summaries[1]?.dataset_size ?? 0,
      color: '#0F766E',
    },
    {
      label: 'Event Turnout Samples',
      value: summaries[2]?.dataset_size ?? 0,
      color: '#B45309',
    },
  ];

  const canRetrain = ['super_admin', 'campus_admin', 'hod'].includes(currentUserRole);

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900">
            System Architecture &amp; ML Evaluation Visualizer
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Interactive 5-layer code topology, technical stack specification, and live ML training &amp; testing metrics.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {canRetrain && (
            <button
              type="button"
              disabled={retraining || loading}
              onClick={() => void handleRetrainAndEvaluate()}
              className="px-3.5 py-2 bg-white border border-blue-200 hover:bg-blue-50 disabled:opacity-60 text-[#1E3A8A] text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retraining ? 'animate-spin' : ''}`} />
              <span>{retraining ? 'Retraining & Testing...' : 'Re-run Training & Tests'}</span>
            </button>
          )}
          {currentUserRole === 'super_admin' && (
            <button
              type="button"
              disabled={downloadingZip}
              onClick={() => void handleDownloadZip()}
              className="px-3.5 py-2 bg-[#1E3A8A] hover:bg-[#172554] disabled:opacity-60 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5" />
              <span>{downloadingZip ? 'Preparing ZIP...' : 'Download 5-Layer ZIP'}</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs font-medium rounded-lg">
          {error}
        </div>
      )}

      {/* Interactive 5-Layer System Architecture Diagram */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900">
              5-Layer Codebase Flow Diagram
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Select any layer node below to inspect its files, responsibilities, and security controls.
            </p>
          </div>
          <div className="text-[11px] font-mono text-slate-600">
            Active Layer: <span className="font-semibold text-[#1E3A8A]">{activeSpec.title}</span>
          </div>
        </div>

        {/* SVG Architectural Topology */}
        <div className="bg-white border border-blue-200 rounded-lg p-4 overflow-x-auto">
          <svg
            viewBox="0 0 976 180"
            className="w-full min-w-[720px] h-44"
            role="img"
            aria-label="Visioncampus 5-Layer System Architecture Diagram"
          >
            <defs>
              <marker id="arrowHead" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,0 L8,4 L0,8 Z" fill="#64748B" />
              </marker>
              <marker id="arrowHeadActive" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,0 L8,4 L0,8 Z" fill="#1E3A8A" />
              </marker>
            </defs>

            {(
              [
                { from: 'frontend', to: 'backend', x1: 170, x2: 208 },
                { from: 'backend', to: 'database', x1: 368, x2: 406 },
                { from: 'database', to: 'ml_training', x1: 566, x2: 604 },
                { from: 'ml_training', to: 'ml_testing', x1: 764, x2: 802 },
              ] as const
            ).map((conn) => {
              const highlighted = selectedLayer === conn.from || selectedLayer === conn.to;
              return (
                <line
                  key={`${conn.from}-${conn.to}`}
                  x1={conn.x1}
                  y1="82"
                  x2={conn.x2}
                  y2="82"
                  stroke={highlighted ? '#1E3A8A' : '#94A3B8'}
                  strokeWidth={2}
                  markerEnd={highlighted ? 'url(#arrowHeadActive)' : 'url(#arrowHead)'}
                />
              );
            })}

            {/* Feedback dashed curve: ML Testing -> Backend Inference */}
            <path
              d="M 883 130 C 883 162, 289 162, 289 132"
              fill="none"
              stroke={selectedLayer === 'ml_testing' || selectedLayer === 'backend' ? '#1E3A8A' : '#CBD5E1'}
              strokeWidth={1.6}
              strokeDasharray="4 3"
              markerEnd={selectedLayer === 'ml_testing' || selectedLayer === 'backend' ? 'url(#arrowHeadActive)' : 'url(#arrowHead)'}
            />
            <text x="586" y="170" textAnchor="middle" className="fill-slate-500 text-[10px] font-mono">
              Real-time Predictions &amp; Evaluation Reports (/api/ml/*)
            </text>

            {(
              [
                { id: 'frontend', x: 12, title: '1. Frontend', sub: 'HTML / CSS / JS', foot: '8 Roles · GPS' },
                { id: 'backend', x: 210, title: '2. Backend', sub: 'Python + FastAPI', foot: 'JWT · Python QR' },
                { id: 'database', x: 408, title: '3. Database', sub: 'SQLite + Argon2', foot: `${stats.totalStudents + stats.totalStaff} Users · 12 Tables` },
                { id: 'ml_training', x: 606, title: '4. ML Training', sub: 'Trainers & CSV', foot: `${datasetSegments.reduce((a, b) => a + b.value, 0)} Training Rows` },
                { id: 'ml_testing', x: 804, title: '5. ML Testing', sub: 'Evaluator & Suite', foot: evalReport?.passedAll ? 'All Tests Pass' : 'Evaluating...' },
              ] as const
            ).map((n) => {
              const active = selectedLayer === n.id;
              return (
                <g key={n.id} onClick={() => setSelectedLayer(n.id)} className="cursor-pointer">
                  <rect
                    x={n.x}
                    y={32}
                    width={158}
                    height={96}
                    rx={8}
                    fill={active ? '#1E3A8A' : '#FFFFFF'}
                    stroke={active ? '#1E3A8A' : '#CBD5E1'}
                    strokeWidth={active ? 2 : 1.25}
                  />
                  <text x={n.x + 14} y={58} className={`text-[12px] font-bold ${active ? 'fill-white' : 'fill-slate-900'}`}>
                    {n.title}
                  </text>
                  <text x={n.x + 14} y={78} className={`text-[10.5px] ${active ? 'fill-blue-100' : 'fill-slate-600'}`}>
                    {n.sub}
                  </text>
                  <line x1={n.x + 14} y1={92} x2={n.x + 144} y2={92} stroke={active ? 'rgba(255,255,255,0.2)' : '#E2E8F0'} />
                  <text x={n.x + 14} y={110} className={`text-[10px] font-mono ${active ? 'fill-blue-200' : 'fill-slate-500'}`}>
                    {n.foot}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Interactive 5-Card Selector Grid (Clean Accessible Layout Matching the Topology) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {LAYER_SPECS.map((layer, index) => {
            const Icon = layer.icon;
            const active = selectedLayer === layer.id;
            return (
              <button
                key={layer.id}
                type="button"
                onClick={() => setSelectedLayer(layer.id)}
                className={`text-left p-3.5 rounded-lg border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#1E3A8A] border-[#1E3A8A] text-white'
                    : 'bg-white border-blue-200 hover:border-blue-300 text-slate-900'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-[11px] font-mono font-semibold ${active ? 'text-blue-200' : 'text-slate-400'}`}>
                    0{index + 1}
                  </span>
                  <Icon className={`w-4 h-4 ${active ? 'text-blue-200' : 'text-[#1E3A8A]'}`} />
                </div>
                <div className="font-display text-sm font-semibold mt-2">{layer.title}</div>
                <div className={`text-xs mt-0.5 ${active ? 'text-blue-100' : 'text-slate-500'}`}>
                  {layer.subtitle}
                </div>
              </button>
            );
          })}
        </div>

        {/* Selected Layer Detailed Inspector */}
        <div className="border border-blue-200 rounded-lg p-4 bg-white grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Selected Layer Technology
            </div>
            <div className="font-display text-sm font-bold text-slate-900 mt-1">{activeSpec.tech}</div>
            <div className="mt-3 flex items-start gap-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md p-2.5">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
              <span>{activeSpec.securityControl}</span>
            </div>
          </div>

          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Module Responsibilities
            </div>
            <ul className="mt-1.5 space-y-1.5 text-xs text-slate-700">
              {activeSpec.responsibilities.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-[2px] bg-[#1E3A8A] mt-1.5 shrink-0" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Organized Codebase Files
            </div>
            <div className="mt-1.5 space-y-1.5">
              {activeSpec.files.map((f) => (
                <div
                  key={f}
                  className="px-2.5 py-1.5 bg-[#EFF6FF]/70 border border-blue-200 rounded text-xs font-mono text-slate-800"
                >
                  {f}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Live ML Training & Testing Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <VerticalBarChart
          title="ML Model Evaluation Scores"
          subtitle="Live validation accuracy & R² fit score (%)"
          data={modelScoreBars}
          unit="%"
          thresholdValue={80}
          thresholdLabel="80% Target Baseline"
        />

        <VerticalBarChart
          title="Latecomer Model Feature Weights"
          subtitle="Learned standardized feature influence (x100)"
          data={featureWeightBars}
          primaryLegend="Positive Risk Driver"
        />

        <DonutBreakdownChart
          title="ML Training Dataset Composition"
          subtitle="Historical + live SQLite rows used during training"
          centerLabel="Total Rows"
          segments={datasetSegments}
        />
      </div>

      {/* Live Interactive ML What-If Inference Lab */}
      <MLSimulationLab />

      {/* Automated ML Test Cases + Technical Stack Table */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                ML Testing &amp; Validation Suite Results
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Live assertions executed via /api/ml/evaluate against trained weights.
              </p>
            </div>
            {evalReport && (
              <span
                className={`text-xs font-semibold px-2.5 py-1 rounded border ${
                  evalReport.passedAll
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-red-50 text-red-700 border-red-200'
                }`}
              >
                {evalReport.passedAll ? 'All Checks Passed' : 'Checks Attention'}
              </span>
            )}
          </div>

          {loading ? (
            <div className="py-8 text-center text-xs text-slate-500">Running evaluation suite...</div>
          ) : (
            <div className="bg-white rounded-lg border border-blue-200 px-3 divide-y divide-blue-100">
              {(evalReport?.testCases || []).map((tc) => (
                <div key={tc.name} className="py-3 flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    {tc.passed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <div className="text-xs font-semibold text-slate-900">{tc.name}</div>
                      <div className="text-xs text-slate-500 font-mono mt-0.5">{tc.details}</div>
                    </div>
                  </div>
                  <span className={`text-xs font-semibold ${tc.passed ? 'text-emerald-700' : 'text-red-700'}`}>
                    {tc.passed ? 'PASS' : 'FAIL'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900">
            Approved Technical Stack Specification
          </h3>
          <p className="text-xs text-slate-600 mt-0.5 mb-3">
            Exported architecture bundle structure inside visioncampus_code_and_datasets.zip.
          </p>
          <div className="overflow-x-auto bg-white rounded-lg border border-blue-200">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-blue-50/70 border-b border-blue-200 text-[11px] uppercase tracking-wider text-slate-600">
                  <th className="py-2 px-3 font-semibold">Component</th>
                  <th className="py-2 px-3 font-semibold">Technology</th>
                  <th className="py-2 px-3 font-semibold">Implementation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-blue-100">
                {TECH_STACK_ROWS.map((row) => (
                  <tr key={row.component}>
                    <td className="py-2 px-3 font-semibold text-slate-900 whitespace-nowrap">{row.component}</td>
                    <td className="py-2 px-3 font-mono text-[#1E3A8A] whitespace-nowrap">{row.technology}</td>
                    <td className="py-2 px-3 text-slate-600">{row.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
