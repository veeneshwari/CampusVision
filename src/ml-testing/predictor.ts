import { tokenize, type PriorityClass } from '../ml-training/datasets.ts';
import { mlModelState } from '../ml-training/modelState.ts';

function sigmoid(z: number): number {
  if (z > 35) return 1;
  if (z < -35) return 0;
  return 1 / (1 + Math.exp(-z));
}

export function predictLatecomerRisk(input: {
  priorLateCount: number;
  avgMinutesLate: number;
  morningFlag: number;
  commuteKm: number;
  attendancePct: number;
  idHoldCount: number;
}): { probability: number; riskTier: 'Low' | 'Moderate' | 'High'; topFactors: Array<{ label: string; impact: number }> } {
  const raw = [
    input.priorLateCount,
    input.avgMinutesLate,
    input.morningFlag,
    input.commuteKm,
    input.attendancePct,
    input.idHoldCount,
  ];
  const labels = [
    'Prior Late Frequency',
    'Minutes Late Severity',
    'Morning Arrival Window',
    'Commute Distance',
    'Attendance Standing',
    'ID Card Hold History',
  ];

  let z = mlModelState.lateBias;
  const contributions: Array<{ label: string; impact: number }> = [];
  for (let j = 0; j < raw.length; j++) {
    const normalized = (raw[j] - mlModelState.lateMeans[j]) / mlModelState.lateStds[j];
    const contrib = mlModelState.lateWeights[j] * normalized;
    z += contrib;
    contributions.push({ label: labels[j], impact: Math.round(contrib * 100) / 100 });
  }
  const prob = Math.round(sigmoid(z) * 1000) / 10;
  const riskTier = prob >= 65 ? 'High' : prob >= 35 ? 'Moderate' : 'Low';
  contributions.sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));
  return { probability: prob, riskTier, topFactors: contributions.slice(0, 3) };
}

export function predictComplaintTriage(
  title: string,
  description: string,
  category: string,
  room: string
): {
  predictedPriority: PriorityClass;
  confidence: number;
  estimatedHours: number;
  matchedKeywords: string[];
} {
  const rawTokens = tokenize(`${title} ${description}`);
  const tokens = [
    ...rawTokens,
    ...tokenize(category).map((t) => `cat_${t}`),
    ...tokenize(room).map((t) => `room_${t}`),
  ];

  const logScores: Record<PriorityClass, number> = { Low: 0, Medium: 0, High: 0, Critical: 0 };
  for (const cls of mlModelState.classes) {
    let score = mlModelState.classPriors[cls];
    const map = mlModelState.tokenLogProbs[cls];
    const def = mlModelState.classDefaultLogProb[cls];
    for (const tok of tokens) {
      score += map.get(tok) ?? def;
    }
    logScores[cls] = score;
  }

  const maxLog = Math.max(...Object.values(logScores));
  const exps: Record<PriorityClass, number> = {
    Low: Math.exp(logScores.Low - maxLog),
    Medium: Math.exp(logScores.Medium - maxLog),
    High: Math.exp(logScores.High - maxLog),
    Critical: Math.exp(logScores.Critical - maxLog),
  };
  const sumExp = exps.Low + exps.Medium + exps.High + exps.Critical;

  let bestClass: PriorityClass = 'Medium';
  let bestProb = -1;
  for (const cls of mlModelState.classes) {
    const p = exps[cls] / sumExp;
    if (p > bestProb) {
      bestProb = p;
      bestClass = cls;
    }
  }

  const priorityMap: Record<PriorityClass, number> = { Critical: 4, High: 3, Medium: 2, Low: 1 };
  const complex = category.includes('HVAC') || category.includes('Civil') ? 1 : 0;
  const estHours = Math.max(
    1.5,
    Math.round(
      (mlModelState.resolutionWeights[0] +
        mlModelState.resolutionWeights[1] * priorityMap[bestClass] +
        mlModelState.resolutionWeights[2] * complex) *
        10
    ) / 10
  );

  const signalWords = [
    'spark',
    'smoke',
    'short',
    'circuit',
    'flood',
    'leak',
    'fire',
    'projector',
    'wifi',
    'ac',
    'broken',
    'overheating',
    'lock',
    'water',
    'outage',
  ];
  const matchedKeywords = rawTokens.filter((t) => signalWords.includes(t)).slice(0, 4);

  return {
    predictedPriority: bestClass,
    confidence: Math.round(bestProb * 1000) / 10,
    estimatedHours: estHours,
    matchedKeywords,
  };
}

export function predictEventTurnout(
  category: string,
  maxParticipants: number,
  eventDate: string
): { predictedAttendance: number; utilizationPct: number; recommendedHall: string } {
  const dt = new Date(eventDate);
  const isWeekend = !isNaN(dt.getTime()) && (dt.getDay() === 0 || dt.getDay() === 6) ? 1 : 0;
  const cb = category === 'Cultural' ? 28 : category === 'Technical' ? 16 : category === 'Sports' ? 12 : 4;
  const raw =
    mlModelState.eventWeights[0] * maxParticipants +
    mlModelState.eventWeights[1] * cb +
    mlModelState.eventWeights[2] * isWeekend +
    mlModelState.eventWeights[3];
  const predictedAttendance = Math.max(12, Math.min(maxParticipants, Math.round(raw)));
  const utilizationPct = Math.round((predictedAttendance / Math.max(1, maxParticipants)) * 100);
  const recommendedHall =
    predictedAttendance > 280
      ? 'Main Auditorium (500 cap)'
      : predictedAttendance > 110
        ? 'Seminar Hall A (180 cap)'
        : 'CSE Seminar Room 204 (90 cap)';
  return { predictedAttendance, utilizationPct, recommendedHall };
}
