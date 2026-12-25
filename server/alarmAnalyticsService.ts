/**
 * Phase 3: ISA-18.2 / EEMUA 191 Alarm Rationalization & Performance KPIs.
 *
 * Computes industry-standard alarm system health metrics from a live stream's
 * Alarm Journal and active alarm register:
 * - Alarms per 10-minute period (EEMUA 191 benchmark <= 1)
 * - Alarm Flood episodes (> 10 alarms in any 10-minute sliding window)
 * - Chattering alarm tags (>= 3 transitions on same tag within 60 seconds)
 * - Standing / stale alarms (active longer than staleThresholdMinutes)
 * - Top-10 Bad Actors (% of total alarm load)
 * - Overall ISA-18.2 maturity grade
 */

import type { LiveAlarmRecord } from './liveMonitorService.ts';
import { roundTo } from './mathStats.ts';

export interface AlarmJournalEntry {
  timestamp: string;
  tagId: string;
  column?: string;
  severity?: string;
  event?: string;
  message?: string;
}

export interface BadActorSummary {
  tagId: string;
  count: number;
  pct_of_total: number;
  chattering: boolean;
}

export interface AlarmRationalizationReport {
  total_events: number;
  observation_minutes: number;
  alarms_per_10min: number;
  alarms_per_hour: number;
  alarms_per_day_projected: number;
  peak_10min_count: number;
  flood_episodes: number;
  pct_time_in_flood: number;
  chattering_tags: string[];
  standing_alarm_count: number;
  standing_tags: string[];
  top_bad_actors: BadActorSummary[];
  eemua_191_grade: 'Predictable' | 'Robust' | 'Stable' | 'Reactive' | 'Overloaded';
  recommendations: string[];
}

export function computeAlarmRationalization(
  journal: AlarmJournalEntry[],
  activeAlarms: LiveAlarmRecord[],
  options: { nowMs?: number; staleThresholdMinutes?: number } = {}
): AlarmRationalizationReport {
  const nowMs = options.nowMs ?? Date.now();
  const staleMs = (options.staleThresholdMinutes ?? 60) * 60_000;

  // Filter to alarm activation events (exclude pure ACK/CLEAR/SHELVE if event field present)
  const activations = journal
    .filter((e) => {
      const ev = (e.event ?? 'RAISED').toUpperCase();
      return !ev.includes('ACK') && !ev.includes('SHELV') && !ev.includes('CLEAR') && !ev.includes('RTN');
    })
    .map((e) => ({
      ts: Date.parse(e.timestamp),
      tagId: e.tagId || e.column || 'UNKNOWN',
    }))
    .filter((e) => Number.isFinite(e.ts))
    .sort((a, b) => a.ts - b.ts);

  const totalEvents = activations.length;
  const spanMs =
    totalEvents >= 2
      ? Math.max(60_000, activations[totalEvents - 1].ts - activations[0].ts)
      : 600_000;
  const obsMinutes = spanMs / 60_000;

  const alarmsPer10Min = (totalEvents / obsMinutes) * 10;
  const alarmsPerHour = alarmsPer10Min * 6;
  const alarmsPerDay = alarmsPerHour * 24;

  // Sliding 10-minute window for peak rate & flood episodes (> 10 alarms / 10 min)
  const WINDOW_10M = 600_000;
  let peak10Min = 0;
  let floodEpisodes = 0;
  let inFlood = false;
  let floodStartTs = 0;
  let totalFloodMs = 0;

  let left = 0;
  for (let right = 0; right < totalEvents; right++) {
    while (activations[right].ts - activations[left].ts > WINDOW_10M) {
      left++;
    }
    const count = right - left + 1;
    if (count > peak10Min) peak10Min = count;

    if (!inFlood && count > 10) {
      inFlood = true;
      floodEpisodes++;
      floodStartTs = activations[right].ts;
    } else if (inFlood && count < 5) {
      inFlood = false;
      totalFloodMs += Math.max(0, activations[right].ts - floodStartTs);
    }
  }
  if (inFlood && totalEvents > 0) {
    totalFloodMs += Math.max(0, activations[totalEvents - 1].ts - floodStartTs);
  }
  const pctTimeInFlood = Math.min(100, (totalFloodMs / spanMs) * 100);

  // Per-tag counts & chattering detection (>= 3 transitions within 60s)
  const tagTimes = new Map<string, number[]>();
  for (const ev of activations) {
    const arr = tagTimes.get(ev.tagId) ?? [];
    arr.push(ev.ts);
    tagTimes.set(ev.tagId, arr);
  }

  const chatteringSet = new Set<string>();
  for (const [tag, times] of tagTimes.entries()) {
    let l = 0;
    for (let r = 0; r < times.length; r++) {
      while (times[r] - times[l] > 60_000) l++;
      if (r - l + 1 >= 3) {
        chatteringSet.add(tag);
        break;
      }
    }
  }

  const topBadActors: BadActorSummary[] = Array.from(tagTimes.entries())
    .map(([tagId, times]) => ({
      tagId,
      count: times.length,
      pct_of_total: totalEvents > 0 ? roundTo((times.length / totalEvents) * 100, 1) : 0,
      chattering: chatteringSet.has(tagId),
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  // Standing / stale alarms
  const standingTags: string[] = [];
  for (const a of activeAlarms) {
    if (a.state === 'NORMAL') continue;
    const t0 = Date.parse(a.triggeredAt);
    if (Number.isFinite(t0) && nowMs - t0 >= staleMs) {
      standingTags.push(a.tagId);
    }
  }

  // EEMUA 191 / ISA-18.2 Maturity Grade
  let grade: AlarmRationalizationReport['eemua_191_grade'] = 'Predictable';
  if (alarmsPer10Min > 10 || pctTimeInFlood > 10) {
    grade = 'Overloaded';
  } else if (alarmsPer10Min > 5 || floodEpisodes >= 2) {
    grade = 'Reactive';
  } else if (alarmsPer10Min > 2 || chatteringSet.size >= 2) {
    grade = 'Stable';
  } else if (alarmsPer10Min > 1 || chatteringSet.size === 1 || standingTags.length > 0) {
    grade = 'Robust';
  }

  const recommendations: string[] = [];
  if (chatteringSet.size > 0) {
    recommendations.push(
      `Increase ISA-18.2 hysteresis deadband (2–5% of span) or on/off-delay timer on chattering tags: ${Array.from(chatteringSet).join(', ')}.`
    );
  }
  if (floodEpisodes > 0) {
    recommendations.push(
      `${floodEpisodes} alarm flood episode(s) detected (peak ${peak10Min} alarms / 10 min). Implement state-based suppression or first-out interlock grouping.`
    );
  }
  if (standingTags.length > 0) {
    recommendations.push(
      `${standingTags.length} standing/stale alarm(s) active (${standingTags.join(', ')}). Review shelving/out-of-service maintenance workflow.`
    );
  }
  if (topBadActors.length > 0 && topBadActors[0].pct_of_total >= 25 && totalEvents >= 5) {
    recommendations.push(
      `Top bad actor '${topBadActors[0].tagId}' accounts for ${topBadActors[0].pct_of_total}% of all alarms — prioritize limit rationalization.`
    );
  }
  if (recommendations.length === 0) {
    recommendations.push('Alarm load complies with ISA-18.2 / EEMUA 191 steady-state benchmarks (≤ 1 alarm per 10 min).');
  }

  return {
    total_events: totalEvents,
    observation_minutes: roundTo(obsMinutes, 2),
    alarms_per_10min: roundTo(alarmsPer10Min, 2),
    alarms_per_hour: roundTo(alarmsPerHour, 2),
    alarms_per_day_projected: roundTo(alarmsPerDay, 1),
    peak_10min_count: peak10Min,
    flood_episodes: floodEpisodes,
    pct_time_in_flood: roundTo(pctTimeInFlood, 2),
    chattering_tags: Array.from(chatteringSet),
    standing_alarm_count: standingTags.length,
    standing_tags: standingTags,
    top_bad_actors: topBadActors,
    eemua_191_grade: grade,
    recommendations,
  };
}
