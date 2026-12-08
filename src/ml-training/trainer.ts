import type { MLModelSummary } from '../types/visioncampus.ts';
import {
  BASE_COMPLAINT_SAMPLES,
  BASE_EVENT_SAMPLES,
  buildHistoricalLatecomerData,
  sigmoid,
  tokenize,
  type ComplaintSample,
  type EventSample,
  type LatecomerSample,
  type PriorityClass,
} from './datasets.ts';
import { getModelSummaries, mlModelState } from './modelState.ts';
import {
  evaluateComplaintModel,
  evaluateEventModel,
  evaluateLatecomerHoldout,
} from '../ml-testing/evaluator.ts';

export function trainLatecomerModel(
  liveLatecomers: Array<{ minutes_late: number; repeat_count: number; id_card_collected: number; attendance_pct?: number }>
) {
  const data = buildHistoricalLatecomerData(liveLatecomers);
  mlModelState.lastLatecomerDataset = data;
  const extract = (s: LatecomerSample) => [
    s.priorLateCount,
    s.avgMinutesLate,
    s.morningFlag,
    s.commuteKm,
    s.attendancePct,
    s.idHoldCount,
  ];
  const numFeatures = 6;
  const rawX = data.map(extract);
  const y = data.map((d) => d.isRepeatRisk);

  const splitIdx = Math.floor(data.length * 0.8);
  const trainX = rawX.slice(0, splitIdx);
  const trainY = y.slice(0, splitIdx);
  const valX = rawX.slice(splitIdx);
  const valY = y.slice(splitIdx);

  const means = new Array(numFeatures).fill(0);
  const stds = new Array(numFeatures).fill(1);
  for (let j = 0; j < numFeatures; j++) {
    means[j] = trainX.reduce((acc, row) => acc + row[j], 0) / trainX.length;
    const variance = trainX.reduce((acc, row) => acc + (row[j] - means[j]) ** 2, 0) / trainX.length;
    stds[j] = Math.sqrt(variance) || 1;
  }

  const norm = (row: number[]) => row.map((v, j) => (v - means[j]) / stds[j]);
  const X = trainX.map(norm);

  const w = new Array(numFeatures).fill(0);
  let b = 0;
  const lr = 0.12;
  const l2 = 0.01;
  const epochs = 450;

  for (let epoch = 0; epoch < epochs; epoch++) {
    const gradW = new Array(numFeatures).fill(0);
    let gradB = 0;
    for (let i = 0; i < X.length; i++) {
      let z = b;
      for (let j = 0; j < numFeatures; j++) z += w[j] * X[i][j];
      const pred = sigmoid(z);
      const err = pred - trainY[i];
      gradB += err;
      for (let j = 0; j < numFeatures; j++) gradW[j] += err * X[i][j];
    }
    b -= (lr * gradB) / X.length;
    for (let j = 0; j < numFeatures; j++) {
      w[j] -= lr * (gradW[j] / X.length + l2 * w[j]);
    }
  }

  mlModelState.lateMeans = means;
  mlModelState.lateStds = stds;
  mlModelState.lateWeights = w;
  mlModelState.lateBias = b;

  mlModelState.lateMetrics = evaluateLatecomerHoldout(valX, valY, data.length);
}

export function trainComplaintModels(
  liveComplaints: Array<{
    title: string;
    description: string;
    category: string;
    location_room: string;
    priority: PriorityClass;
    created_at?: string;
    resolved_at?: string | null;
  }>
) {
  const samples: ComplaintSample[] = [...BASE_COMPLAINT_SAMPLES];
  for (const c of liveComplaints) {
    const estHours = c.priority === 'Critical' ? 2.5 : c.priority === 'High' ? 6 : c.priority === 'Medium' ? 14 : 32;
    samples.push({
      text: `${c.title} ${c.description}`,
      category: c.category,
      room: c.location_room,
      priority: c.priority,
      resolutionHours: estHours,
    });
  }
  mlModelState.lastComplaintDataset = samples;

  const vocab = new Set<string>();
  const docTokensByClass: Record<PriorityClass, string[][]> = {
    Low: [],
    Medium: [],
    High: [],
    Critical: [],
  };

  for (const s of samples) {
    const roomTokens = tokenize(s.room).map((t) => `room_${t}`);
    const catTokens = tokenize(s.category).map((t) => `cat_${t}`);
    const tokens = [...tokenize(s.text), ...catTokens, ...roomTokens];
    tokens.forEach((t) => vocab.add(t));
    docTokensByClass[s.priority].push(tokens);
  }

  const vocabSize = Math.max(1, vocab.size);
  const totalDocs = samples.length;

  for (const cls of mlModelState.classes) {
    const docs = docTokensByClass[cls];
    mlModelState.classPriors[cls] = Math.log((docs.length + 0.5) / (totalDocs + 2));
    const counts = new Map<string, number>();
    let totalWords = 0;
    for (const doc of docs) {
      for (const tok of doc) {
        counts.set(tok, (counts.get(tok) || 0) + 1);
        totalWords++;
      }
    }
    const denom = totalWords + vocabSize;
    const map = new Map<string, number>();
    for (const word of vocab) {
      map.set(word, Math.log(((counts.get(word) || 0) + 1) / denom));
    }
    mlModelState.tokenLogProbs[cls] = map;
    mlModelState.classDefaultLogProb[cls] = Math.log(1 / denom);
  }

  // Fit resolution hours linear weights via gradient descent on [1, priorityNumeric, isInfraOrHVAC]
  const priorityMap: Record<PriorityClass, number> = { Critical: 4, High: 3, Medium: 2, Low: 1 };
  const rw = [36, -8.5, 2.5];
  const lr = 0.015;
  for (let ep = 0; ep < 300; ep++) {
    let g0 = 0;
    let g1 = 0;
    let g2 = 0;
    for (const s of samples) {
      const pNum = priorityMap[s.priority];
      const complex = s.category.includes('HVAC') || s.category.includes('Civil') ? 1 : 0;
      const pred = rw[0] + rw[1] * pNum + rw[2] * complex;
      const err = pred - s.resolutionHours;
      g0 += err;
      g1 += err * pNum;
      g2 += err * complex;
    }
    rw[0] -= (lr * g0) / samples.length;
    rw[1] -= (lr * g1) / samples.length;
    rw[2] -= (lr * g2) / samples.length;
  }
  mlModelState.resolutionWeights = rw;

  mlModelState.complaintMetrics = evaluateComplaintModel(samples);
}

export function trainEventModel(
  liveEvents: Array<{ category: string; max_participants: number; event_date: string; registered_count?: number }>
) {
  const samples: EventSample[] = [...BASE_EVENT_SAMPLES];
  for (const ev of liveEvents) {
    if ((ev.registered_count ?? 0) > 10) {
      const dt = new Date(ev.event_date);
      const isWeekend = dt.getDay() === 0 || dt.getDay() === 6 ? 1 : 0;
      samples.push({
        category: ev.category,
        maxParticipants: ev.max_participants,
        deptShare: 0.85,
        isWeekend,
        actualAttendance: Math.round((ev.registered_count ?? 50) * 0.88),
      });
    }
  }
  mlModelState.lastEventDataset = samples;

  const catBonus = (c: string) => (c === 'Cultural' ? 28 : c === 'Technical' ? 16 : c === 'Sports' ? 12 : 4);
  const w = [0.82, 1.0, -16, 8]; // [capacity_slope, category_bonus_scale, weekend_penalty, intercept]
  const lr = 0.000004;
  for (let ep = 0; ep < 400; ep++) {
    let g0 = 0;
    let g1 = 0;
    let g2 = 0;
    let g3 = 0;
    for (const s of samples) {
      const cb = catBonus(s.category);
      const pred = w[0] * s.maxParticipants + w[1] * cb + w[2] * s.isWeekend + w[3];
      const err = pred - s.actualAttendance;
      g0 += err * s.maxParticipants;
      g1 += err * cb;
      g2 += err * s.isWeekend;
      g3 += err;
    }
    w[0] -= (lr * g0) / samples.length;
    w[1] -= (0.002 * g1) / samples.length;
    w[2] -= (0.05 * g2) / samples.length;
    w[3] -= (0.05 * g3) / samples.length;
  }
  mlModelState.eventWeights = w;

  mlModelState.eventMetrics = evaluateEventModel(samples);
}

export function trainAllModels(
  liveLatecomers: Array<{ minutes_late: number; repeat_count: number; id_card_collected: number; attendance_pct?: number }>,
  liveComplaints: Array<{
    title: string;
    description: string;
    category: string;
    location_room: string;
    priority: PriorityClass;
    created_at?: string;
    resolved_at?: string | null;
  }>,
  liveEvents: Array<{ category: string; max_participants: number; event_date: string; registered_count?: number }>
): MLModelSummary[] {
  trainLatecomerModel(liveLatecomers);
  trainComplaintModels(liveComplaints);
  trainEventModel(liveEvents);
  mlModelState.lastTrainedAt = new Date().toISOString();
  return getModelSummaries();
}

// Train baseline models on module initialization
trainAllModels([], [], []);
