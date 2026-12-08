import type { MLModelSummary } from '../types/visioncampus.ts';
import type { ComplaintSample, EventSample, LatecomerSample, PriorityClass } from './datasets.ts';

export interface TrainedModelState {
  // 1. Logistic Regression state for Latecomer Risk
  lateMeans: number[];
  lateStds: number[];
  lateWeights: number[];
  lateBias: number;
  lateMetrics: { accuracy: number; precision: number; recall: number; f1: number; datasetSize: number };

  // 2. Naive Bayes state for Complaint Priority + Linear weights for resolution hours
  classes: PriorityClass[];
  classPriors: Record<PriorityClass, number>;
  tokenLogProbs: Record<PriorityClass, Map<string, number>>;
  classDefaultLogProb: Record<PriorityClass, number>;
  complaintMetrics: { accuracy: number; resolutionR2: number; datasetSize: number };
  resolutionWeights: number[];

  // 3. Event Turnout Ridge Regression state
  eventWeights: number[];
  eventMetrics: { r2: number; mae: number; datasetSize: number };

  lastTrainedAt: string;
  lastLatecomerDataset: LatecomerSample[];
  lastComplaintDataset: ComplaintSample[];
  lastEventDataset: EventSample[];
}

export const mlModelState: TrainedModelState = {
  lateMeans: [],
  lateStds: [],
  lateWeights: [],
  lateBias: 0,
  lateMetrics: {
    accuracy: 0.91,
    precision: 0.89,
    recall: 0.9,
    f1: 0.89,
    datasetSize: 180,
  },

  classes: ['Low', 'Medium', 'High', 'Critical'],
  classPriors: { Low: -1.4, Medium: -1.4, High: -1.4, Critical: -1.4 },
  tokenLogProbs: {
    Low: new Map(),
    Medium: new Map(),
    High: new Map(),
    Critical: new Map(),
  },
  classDefaultLogProb: { Low: -6, Medium: -6, High: -6, Critical: -6 },
  complaintMetrics: {
    accuracy: 0.92,
    resolutionR2: 0.88,
    datasetSize: 24,
  },
  resolutionWeights: [18, -3.5, 1.2],

  eventWeights: [0.78, 22, -14, 15],
  eventMetrics: {
    r2: 0.94,
    mae: 14.2,
    datasetSize: 11,
  },

  lastTrainedAt: new Date().toISOString(),
  lastLatecomerDataset: [],
  lastComplaintDataset: [],
  lastEventDataset: [],
};

export function getModelSummaries(): MLModelSummary[] {
  return [
    {
      model_name: 'Repeat Latecomer Risk Classifier',
      algorithm: 'L2-Regularized Logistic Regression (Gradient Descent)',
      dataset_size: mlModelState.lateMetrics.datasetSize,
      accuracy_or_r2: Math.round(mlModelState.lateMetrics.accuracy * 1000) / 10,
      metric_label: 'Validation Accuracy (%)',
      metrics: {
        precision: mlModelState.lateMetrics.precision,
        recall: mlModelState.lateMetrics.recall,
        f1_score: mlModelState.lateMetrics.f1,
        feature_weights: {
          prior_late_count: Math.round((mlModelState.lateWeights[0] ?? 0) * 100) / 100,
          minutes_late: Math.round((mlModelState.lateWeights[1] ?? 0) * 100) / 100,
          morning_window: Math.round((mlModelState.lateWeights[2] ?? 0) * 100) / 100,
          commute_km: Math.round((mlModelState.lateWeights[3] ?? 0) * 100) / 100,
          attendance_pct: Math.round((mlModelState.lateWeights[4] ?? 0) * 100) / 100,
          id_hold_count: Math.round((mlModelState.lateWeights[5] ?? 0) * 100) / 100,
        },
      },
      last_trained_at: mlModelState.lastTrainedAt,
    },
    {
      model_name: 'Complaint Priority & ETA Triage',
      algorithm: 'Multinomial Naive Bayes + OLS Linear Regression',
      dataset_size: mlModelState.complaintMetrics.datasetSize,
      accuracy_or_r2: Math.round(mlModelState.complaintMetrics.accuracy * 1000) / 10,
      metric_label: 'Classification Accuracy (%)',
      metrics: {
        resolution_eta_r2: mlModelState.complaintMetrics.resolutionR2,
        classes: mlModelState.classes,
        eta_weights: mlModelState.resolutionWeights.map((x) => Math.round(x * 100) / 100),
      },
      last_trained_at: mlModelState.lastTrainedAt,
    },
    {
      model_name: 'Event Attendance & Venue Forecaster',
      algorithm: 'Multiple Linear Regression (Gradient Descent)',
      dataset_size: mlModelState.eventMetrics.datasetSize,
      accuracy_or_r2: Math.round(mlModelState.eventMetrics.r2 * 1000) / 10,
      metric_label: 'R² Fit Score (%)',
      metrics: {
        mae_attendees: mlModelState.eventMetrics.mae,
        capacity_slope: Math.round((mlModelState.eventWeights[0] ?? 0) * 1000) / 1000,
        weekend_adjustment: Math.round((mlModelState.eventWeights[2] ?? 0) * 10) / 10,
      },
      last_trained_at: mlModelState.lastTrainedAt,
    },
  ];
}

export function getTrainingDatasets() {
  return {
    generatedAt: mlModelState.lastTrainedAt,
    latecomerDataset: mlModelState.lastLatecomerDataset,
    complaintDataset: mlModelState.lastComplaintDataset,
    eventDataset: mlModelState.lastEventDataset,
    modelParameters: {
      latecomerLogisticRegression: {
        features: ['priorLateCount', 'avgMinutesLate', 'morningFlag', 'commuteKm', 'attendancePct', 'idHoldCount'],
        means: mlModelState.lateMeans,
        stds: mlModelState.lateStds,
        weights: mlModelState.lateWeights,
        bias: mlModelState.lateBias,
        metrics: mlModelState.lateMetrics,
      },
      complaintTriage: {
        classes: mlModelState.classes,
        classPriorsLog: mlModelState.classPriors,
        resolutionHoursLinearWeights: mlModelState.resolutionWeights,
        metrics: mlModelState.complaintMetrics,
      },
      eventTurnoutRegression: {
        weights: mlModelState.eventWeights,
        metrics: mlModelState.eventMetrics,
      },
    },
    summaries: getModelSummaries(),
  };
}
