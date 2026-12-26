/**
 * Phase 3 + ISA-18.2 / EEMUA 191 Alarm Rationalization, Flood Timeline & Bad-Actor Pareto Engine.
 *
 * Computes industry-standard alarm system health metrics from EITHER:
 * 1) A live stream's Alarm Journal and active alarm register, OR
 * 2) Any historical tabular dataset evaluated against P&ID ISA-18.2 tag limits
 *    (with hysteresis deadband and automatic fallback limit synthesis when needed).
 *
 * Metrics:
 * - Alarms per 10-minute period (EEMUA 191 benchmark <= 1)
 * - Alarm Flood episodes (> 10 alarms in any 10-minute sliding window)
 * - 10-minute rolling alarm rate timeline (for Flood Rate chart + synced cursor)
 * - Chattering alarm tags (>= 3 transitions on same tag within 60 seconds)
 * - Standing / stale alarms (active longer than staleThresholdMinutes)
 * - Priority distribution (Critical / Warning / Bad Quality vs ISA-18.2 targets)
 * - Top-10 Bad Actors (% of total alarm load + cumulative Pareto %)
 * - Overall ISA-18.2 / EEMUA 191 maturity grade
 */

import type { LiveAlarmRecord } from './liveMonitorService.ts';
import { roundTo } from './mathStats.ts';
import type { TabularDataset, TagAlarmLimit } from './types.ts';

export interface AlarmJournalEntry {
  timestamp: string;
  tagId: string;
  column?: string;
  severity?: string;
  event?: string;
  message?: string;
  value?: number | null;
  limit?: number | null;
  rowIndex?: number;
}

export interface BadActorSummary {
  tagId: string;
  count: number;
  pct_of_total: number;
  cumulative_pct: number;
  chattering: boolean;
}

export interface AlarmRateBucket {
  window_label: string;
  row_index: number;
  count_10min: number;
  is_flood: boolean;
}

export interface PriorityDistribution {
  critical: number;
  warning: number;
  bad_quality: number;
  total: number;
  critical_pct: number;
  warning_pct: number;
  bad_quality_pct: number;
}

export interface AlarmEventRecord {
  row_index: number;
  timestamp: string;
  tagId: string;
  severity: string;
  value: number | null;
  limit: number | null;
  message: string;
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
  alarm_rate_timeline: AlarmRateBucket[];
  priority_distribution: PriorityDistribution;
  recent_events: AlarmEventRecord[];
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

  // Filter to alarm activation events (exclude pure ACK/CLEAR/SHELVE/RTN if event field present)
  const activations = journal
    .filter((e) => {
      const ev = (e.event ?? 'RAISED').toUpperCase();
      return !ev.includes('ACK') && !ev.includes('SHELV') && !ev.includes('CLEAR') && !ev.includes('RTN');
    })
    .map((e, idx) => ({
      ts: Date.parse(e.timestamp),
      rawTimestamp: e.timestamp,
      tagId: e.tagId || e.column || 'UNKNOWN',
      severity: (e.severity ?? 'hi').toLowerCase(),
      value: e.value ?? null,
      limit: e.limit ?? null,
      message: e.message ?? `${e.tagId || e.column || 'Tag'} alarm`,
      rowIndex: e.rowIndex ?? idx,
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

  // Build 10-minute bucketed alarm rate timeline (up to 150 buckets for crisp Plotly rendering)
  const alarmRateTimeline: AlarmRateBucket[] = [];
  if (totalEvents > 0) {
    const startTs = activations[0].ts;
    const endTs = activations[totalEvents - 1].ts;
    const bucketStepMs = Math.max(WINDOW_10M, Math.ceil((endTs - startTs + 1) / 120));
    const nBuckets = Math.max(1, Math.min(120, Math.ceil((endTs - startTs + 1) / bucketStepMs)));
    let cursor = 0;
    for (let b = 0; b < nBuckets; b++) {
      const wStart = startTs + b * bucketStepMs;
      const wEnd = wStart + WINDOW_10M;
      while (cursor < totalEvents && activations[cursor].ts < wStart) cursor++;
      let count = 0;
      let firstRowIdx = activations[Math.min(cursor, totalEvents - 1)].rowIndex;
      for (let k = cursor; k < totalEvents && activations[k].ts < wEnd; k++) {
        if (count === 0) firstRowIdx = activations[k].rowIndex;
        count++;
      }
      const minsFromStart = Math.round((wStart - startTs) / 60_000);
      alarmRateTimeline.push({
        window_label: `${minsFromStart}m`,
        row_index: firstRowIdx,
        count_10min: count,
        is_flood: count > 10,
      });
    }
  }

  // Priority distribution (Critical = HIHI/LOLO, Warning = HI/LO, Bad Quality = bad_quality/frozen)
  let criticalCount = 0;
  let warningCount = 0;
  let badQualityCount = 0;
  for (const ev of activations) {
    if (ev.severity === 'hihi' || ev.severity === 'lolo' || ev.severity === 'critical') {
      criticalCount++;
    } else if (ev.severity === 'bad_quality' || ev.severity === 'frozen') {
      badQualityCount++;
    } else {
      warningCount++;
    }
  }
  const priorityDistribution: PriorityDistribution = {
    critical: criticalCount,
    warning: warningCount,
    bad_quality: badQualityCount,
    total: totalEvents,
    critical_pct: totalEvents > 0 ? roundTo((criticalCount / totalEvents) * 100, 1) : 0,
    warning_pct: totalEvents > 0 ? roundTo((warningCount / totalEvents) * 100, 1) : 0,
    bad_quality_pct: totalEvents > 0 ? roundTo((badQualityCount / totalEvents) * 100, 1) : 0,
  };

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

  let runningCumPct = 0;
  const topBadActors: BadActorSummary[] = Array.from(tagTimes.entries())
    .map(([tagId, times]) => ({
      tagId,
      count: times.length,
      pct_of_total: totalEvents > 0 ? roundTo((times.length / totalEvents) * 100, 1) : 0,
      chattering: chatteringSet.has(tagId),
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10)
    .map((item) => {
      runningCumPct = Math.min(100, roundTo(runningCumPct + item.pct_of_total, 1));
      return {
        ...item,
        cumulative_pct: runningCumPct,
      };
    });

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
  if (priorityDistribution.critical_pct > 15 && totalEvents >= 5) {
    recommendations.push(
      `Critical (HIHI/LOLO) alarms make up ${priorityDistribution.critical_pct}% of events (ISA-18.2 target ≤ 5%). Rebalance priority tiers.`
    );
  }
  if (recommendations.length === 0) {
    recommendations.push('Alarm load complies with ISA-18.2 / EEMUA 191 steady-state benchmarks (≤ 1 alarm per 10 min).');
  }

  const recentEvents: AlarmEventRecord[] = activations.slice(-150).map((e) => ({
    row_index: e.rowIndex,
    timestamp: e.rawTimestamp,
    tagId: e.tagId,
    severity: e.severity,
    value: e.value,
    limit: e.limit,
    message: e.message,
  }));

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
    alarm_rate_timeline: alarmRateTimeline,
    priority_distribution: priorityDistribution,
    recent_events: recentEvents,
    eemua_191_grade: grade,
    recommendations,
  };
}

// ---------------------------------------------------------------------------
// Historical Dataset ISA-18.2 Alarm Audit (Evaluates CSV/Excel vs Tag Limits)
// ---------------------------------------------------------------------------

export interface DatasetAlarmAuditOptions {
  deadbandPct?: number; // Hysteresis deadband as % of span (default 1.0%)
  samplePeriodSec?: number; // Fallback sample spacing when numeric time axis has no explicit unit (default 60s)
  staleThresholdMinutes?: number;
}

function resolveRowTimestampMs(
  row: Record<string, unknown>,
  rowIndex: number,
  timeCol: string | null,
  baseMs: number,
  samplePeriodSec: number
): number {
  if (timeCol) {
    const raw = row[timeCol];
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      const multiplier = /sec|_s\b/i.test(timeCol) ? 1000 : /hr|hour/i.test(timeCol) ? 3_600_000 : 60_000;
      return baseMs + raw * multiplier;
    }
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = Date.parse(raw);
      if (Number.isFinite(parsed)) return parsed;
      const asNum = Number(raw);
      if (Number.isFinite(asNum)) {
        const multiplier = /sec|_s\b/i.test(timeCol) ? 1000 : 60_000;
        return baseMs + asNum * multiplier;
      }
    }
  }
  return baseMs + rowIndex * samplePeriodSec * 1000;
}

/**
 * Evaluates a historical plant dataset against ISA-18.2 tag alarm limits with
 * deadband hysteresis, logs every state-transition alarm activation, and returns
 * a full ISA-18.2 / EEMUA 191 Flood & Bad-Actor Pareto Report.
 */
export function evaluateDatasetAlarmHistory(
  table: TabularDataset,
  tagLimits: TagAlarmLimit[],
  options: DatasetAlarmAuditOptions = {}
): AlarmRationalizationReport {
  const deadbandFrac = Math.max(0, Math.min(0.2, (options.deadbandPct ?? 1.0) / 100));
  const samplePeriodSec = Math.max(1, options.samplePeriodSec ?? 60);
  const timeCol =
    table.columns.find((c) => /time|date|stamp|^ts$/i.test(c)) ?? null;

  // If caller did not pass explicit tag limits, derive ±2.5σ / ±3.5σ limits from the first 25% baseline
  let effectiveLimits = tagLimits.filter(
    (l) =>
      table.columns.includes(l.column) &&
      (l.lo != null || l.hi != null || l.lolo != null || l.hihi != null)
  );

  if (effectiveLimits.length === 0) {
    const baseEnd = Math.max(10, Math.min(table.rows.length, Math.floor(table.rows.length * 0.25)));
    const candidateCols = table.columns.filter(
      (c) => c !== timeCol && !/fault|label|class|batch|id/i.test(c)
    );
    const derived: TagAlarmLimit[] = [];
    for (const col of candidateCols.slice(0, 20)) {
      const vals: number[] = [];
      for (let i = 0; i < baseEnd; i++) {
        const v = table.rows[i]?.[col];
        if (typeof v === 'number' && Number.isFinite(v)) vals.push(v);
      }
      if (vals.length < 5) continue;
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const variance = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, vals.length - 1);
      const sd = Math.sqrt(variance);
      if (sd <= 1e-9) continue;
      derived.push({
        column: col,
        tag_id: col,
        lo: roundTo(mean - 2.5 * sd, 3),
        hi: roundTo(mean + 2.5 * sd, 3),
        lolo: roundTo(mean - 3.5 * sd, 3),
        hihi: roundTo(mean + 3.5 * sd, 3),
      });
    }
    effectiveLimits = derived;
  }

  const baseMs = Date.UTC(2026, 0, 1, 0, 0, 0);
  const prevState = new Map<string, { severity: string; triggeredAtMs: number; value: number | null; limit: number | null }>();
  const journal: AlarmJournalEntry[] = [];
  let lastTsMs = baseMs;

  for (let i = 0; i < table.rows.length; i++) {
    const row = table.rows[i];
    const tsMs = resolveRowTimestampMs(row, i, timeCol, baseMs, samplePeriodSec);
    lastTsMs = tsMs;
    const isoTs = new Date(tsMs).toISOString();

    for (const lim of effectiveLimits) {
      const raw = row[lim.column];
      const val = typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
      const prev = prevState.get(lim.tag_id)?.severity ?? 'normal';

      const hiRef = lim.hihi ?? lim.hi ?? null;
      const loRef = lim.lolo ?? lim.lo ?? null;
      const span =
        hiRef !== null && loRef !== null && hiRef > loRef
          ? hiRef - loRef
          : Math.max(Math.abs(hiRef ?? loRef ?? 1), 1);
      const db = span * deadbandFrac;

      let nextSev = 'normal';
      let hitLimit: number | null = null;
      if (val === null) {
        nextSev = 'bad_quality';
      } else if (lim.hihi != null && val >= (prev === 'hihi' ? lim.hihi - db : lim.hihi)) {
        nextSev = 'hihi';
        hitLimit = lim.hihi;
      } else if (lim.lolo != null && val <= (prev === 'lolo' ? lim.lolo + db : lim.lolo)) {
        nextSev = 'lolo';
        hitLimit = lim.lolo;
      } else if (lim.hi != null && val >= (prev === 'hi' || prev === 'hihi' ? lim.hi - db : lim.hi)) {
        nextSev = 'hi';
        hitLimit = lim.hi;
      } else if (lim.lo != null && val <= (prev === 'lo' || prev === 'lolo' ? lim.lo + db : lim.lo)) {
        nextSev = 'lo';
        hitLimit = lim.lo;
      }

      if (nextSev !== prev) {
        if (nextSev !== 'normal') {
          journal.push({
            timestamp: isoTs,
            tagId: lim.tag_id,
            column: lim.column,
            severity: nextSev,
            event: 'RAISED',
            value: val,
            limit: hitLimit,
            rowIndex: i,
            message:
              nextSev === 'bad_quality'
                ? `${lim.tag_id} bad / missing signal`
                : `${lim.tag_id} ${nextSev.toUpperCase()} (${val !== null ? val.toFixed(2) : 'BAD'} vs ${hitLimit})`,
          });
          prevState.set(lim.tag_id, { severity: nextSev, triggeredAtMs: tsMs, value: val, limit: hitLimit });
        } else {
          prevState.delete(lim.tag_id);
        }
      }
    }
  }

  // Remaining active alarms at end of dataset count toward standing alarms
  const standingActive: LiveAlarmRecord[] = Array.from(prevState.entries()).map(([tagId, st]) => ({
    id: `hist_${tagId}`,
    tagId,
    column: tagId,
    severity: st.severity as LiveAlarmRecord['severity'],
    state: 'UNACK_ALARM',
    value: st.value,
    limit: st.limit,
    message: `${tagId} active ${st.severity.toUpperCase()} at end of dataset`,
    triggeredAt: new Date(st.triggeredAtMs).toISOString(),
    updatedAt: new Date(lastTsMs).toISOString(),
    acknowledgedAt: null,
    shelvedUntil: null,
  }));

  return computeAlarmRationalization(journal, standingActive, {
    nowMs: lastTsMs,
    staleThresholdMinutes: options.staleThresholdMinutes ?? 60,
  });
}
