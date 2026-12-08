export type PriorityClass = 'Low' | 'Medium' | 'High' | 'Critical';

export interface LatecomerSample {
  priorLateCount: number;
  avgMinutesLate: number;
  morningFlag: number; // 1 if before 09:30, else 0
  commuteKm: number;
  attendancePct: number;
  idHoldCount: number;
  isRepeatRisk: 0 | 1;
}

export interface ComplaintSample {
  text: string;
  category: string;
  room: string;
  priority: PriorityClass;
  resolutionHours: number;
}

export interface EventSample {
  category: string;
  maxParticipants: number;
  deptShare: number;
  isWeekend: number;
  actualAttendance: number;
}

export function sigmoid(z: number): number {
  if (z > 35) return 1;
  if (z < -35) return 0;
  return 1 / (1 + Math.exp(-z));
}

export function tokenize(input: string): string[] {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

// Deterministic pseudo-random generator for reproducible synthetic baseline records
export function seededRng(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function buildHistoricalLatecomerData(
  liveRecords: Array<{
    minutes_late: number;
    repeat_count: number;
    id_card_collected: number;
    attendance_pct?: number;
  }>
): LatecomerSample[] {
  const rand = seededRng(202604);
  const samples: LatecomerSample[] = [];
  for (let i = 0; i < 180; i++) {
    const priorLateCount = Math.floor(rand() * 8);
    const avgMinutesLate = Math.round(5 + rand() * 55);
    const morningFlag = rand() > 0.25 ? 1 : 0;
    const commuteKm = Math.round((1 + rand() * 26) * 10) / 10;
    const attendancePct = Math.round(58 + rand() * 40);
    const idHoldCount = Math.min(priorLateCount, Math.floor(rand() * 5));
    const logit =
      -2.35 +
      0.62 * priorLateCount +
      0.032 * avgMinutesLate +
      0.45 * morningFlag +
      0.045 * commuteKm -
      0.035 * (attendancePct - 75) +
      0.55 * idHoldCount;
    const prob = sigmoid(logit);
    const isRepeatRisk: 0 | 1 = prob > 0.5 ? 1 : 0;
    samples.push({
      priorLateCount,
      avgMinutesLate,
      morningFlag,
      commuteKm,
      attendancePct,
      idHoldCount,
      isRepeatRisk,
    });
  }

  for (const r of liveRecords) {
    const prior = Math.max(1, r.repeat_count || 1);
    const att = r.attendance_pct ?? 82;
    const risk: 0 | 1 = prior >= 3 || (r.minutes_late >= 25 && att < 78) ? 1 : 0;
    samples.push({
      priorLateCount: prior,
      avgMinutesLate: r.minutes_late,
      morningFlag: 1,
      commuteKm: 10,
      attendancePct: att,
      idHoldCount: r.id_card_collected ? 1 : 0,
      isRepeatRisk: risk,
    });
  }
  return samples;
}

export const BASE_COMPLAINT_SAMPLES: ComplaintSample[] = [
  { text: 'short circuit sparks smoking main panel breaker tripped fire hazard', category: 'Electrical', room: 'CSE Lab 201', priority: 'Critical', resolutionHours: 2.5 },
  { text: 'server rack overheating burning smell power distribution trip', category: 'Electrical', room: 'Data Center Lab', priority: 'Critical', resolutionHours: 2.0 },
  { text: 'water pipe burst flooding corridor near electrical board', category: 'Plumbing', room: 'Block A Ground', priority: 'Critical', resolutionHours: 3.0 },
  { text: 'gas odor valve leak in chemistry laboratory workbench', category: 'Plumbing', room: 'Chemistry Lab 102', priority: 'Critical', resolutionHours: 1.8 },
  { text: 'elevator stuck between floors emergency alarm ringing', category: 'Civil / Infrastructure', room: 'Main Block Lift', priority: 'Critical', resolutionHours: 2.2 },
  { text: 'ac unit heavy water condensation leaking onto lab computers', category: 'HVAC / AC', room: 'AI Lab 304', priority: 'High', resolutionHours: 6.5 },
  { text: 'ceiling projector lamp error hdmi cable disconnected before lecture', category: 'IT & Network', room: 'Lecture Hall 104', priority: 'High', resolutionHours: 4.0 },
  { text: 'campus core wifi router down entire department offline exam prep', category: 'IT & Network', room: 'CSE Wing 2F', priority: 'High', resolutionHours: 3.5 },
  { text: 'main auditorium microphone and amplifier feedback distortion', category: 'Electrical', room: 'Main Auditorium', priority: 'High', resolutionHours: 5.0 },
  { text: 'restroom drainage blocked overflow on second floor', category: 'Plumbing', room: 'Block B 2F', priority: 'High', resolutionHours: 6.0 },
  { text: 'lab chiller cooling failure temperature rising above 30c', category: 'HVAC / AC', room: 'Robotics Lab', priority: 'High', resolutionHours: 8.0 },
  { text: 'broken door lock security latch damaged in seminar hall', category: 'Civil / Infrastructure', room: 'Seminar Hall B', priority: 'High', resolutionHours: 5.5 },
  { text: 'flickering tube light and loose wall switch socket', category: 'Electrical', room: 'Classroom 205', priority: 'Medium', resolutionHours: 12.0 },
  { text: 'ethernet port intermittent packet loss on podium desk', category: 'IT & Network', room: 'Classroom 108', priority: 'Medium', resolutionHours: 10.0 },
  { text: 'tap dripping continuously in drinking water fountain', category: 'Plumbing', room: 'Quad Corridor', priority: 'Medium', resolutionHours: 14.0 },
  { text: 'split ac remote missing cooling weak afternoon classes', category: 'HVAC / AC', room: 'MBA Room 401', priority: 'Medium', resolutionHours: 16.0 },
  { text: 'broken desk hinge and wobbly bench arm in row three', category: 'Furniture', room: 'Classroom 302', priority: 'Medium', resolutionHours: 18.0 },
  { text: 'whiteboard frame loose mounting screw on right edge', category: 'Furniture', room: 'ECE Room 209', priority: 'Medium', resolutionHours: 15.0 },
  { text: 'window blinds cord snapped glare on screen', category: 'Furniture', room: 'Classroom 112', priority: 'Low', resolutionHours: 28.0 },
  { text: 'minor wall paint peeling near entrance notice board', category: 'Civil / Infrastructure', room: 'Library Lobby', priority: 'Low', resolutionHours: 42.0 },
  { text: 'chair squeaking needs lubrication and foot cap', category: 'Furniture', room: 'Faculty Cabin 4', priority: 'Low', resolutionHours: 32.0 },
  { text: 'dusty air vent grille cleaning requested', category: 'HVAC / AC', room: 'Classroom 101', priority: 'Low', resolutionHours: 36.0 },
  { text: 'notice board glass latch stiff slight rattle', category: 'Civil / Infrastructure', room: 'MECH Corridor', priority: 'Low', resolutionHours: 40.0 },
  { text: 'spare power extension cord requested for workshop table', category: 'Electrical', room: 'Design Studio', priority: 'Low', resolutionHours: 24.0 },
];

export const BASE_EVENT_SAMPLES: EventSample[] = [
  { category: 'Technical', maxParticipants: 300, deptShare: 0.9, isWeekend: 0, actualAttendance: 268 },
  { category: 'Technical', maxParticipants: 180, deptShare: 0.7, isWeekend: 0, actualAttendance: 154 },
  { category: 'Technical', maxParticipants: 120, deptShare: 0.6, isWeekend: 1, actualAttendance: 88 },
  { category: 'Cultural', maxParticipants: 600, deptShare: 1.0, isWeekend: 1, actualAttendance: 542 },
  { category: 'Cultural', maxParticipants: 400, deptShare: 0.95, isWeekend: 0, actualAttendance: 356 },
  { category: 'Workshop', maxParticipants: 80, deptShare: 0.65, isWeekend: 0, actualAttendance: 72 },
  { category: 'Workshop', maxParticipants: 100, deptShare: 0.55, isWeekend: 1, actualAttendance: 69 },
  { category: 'Seminar', maxParticipants: 150, deptShare: 0.75, isWeekend: 0, actualAttendance: 118 },
  { category: 'Seminar', maxParticipants: 200, deptShare: 0.5, isWeekend: 0, actualAttendance: 132 },
  { category: 'Sports', maxParticipants: 250, deptShare: 0.85, isWeekend: 1, actualAttendance: 214 },
  { category: 'Sports', maxParticipants: 160, deptShare: 0.8, isWeekend: 0, actualAttendance: 134 },
];
