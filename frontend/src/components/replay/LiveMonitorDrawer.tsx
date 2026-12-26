import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BellOff,
  Camera,
  Check,
  CheckCheck,
  Copy,
  Download,
  Flame,
  LineChart,
  Network,
  Radio,
  Send,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { api, type SavedModelMetadata } from '../../api/client';
import { SHEET_2_ID } from '../../data/defaultPlantFlowsheet';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { LiveAlarmRecord, LiveStreamKind, LiveTickEvent } from '../../types';
import { convertMeasurementToSystem } from '../../utils/unitConversion';
import { PlotlyChart } from '../common/PlotlyChart';

interface LiveMonitorDrawerProps {
  onNotify?: (kind: 'ok' | 'err', text: string) => void;
}

const TREND_COLORS = ['#2563EB', '#DC2626', '#059669', '#D97706'];

function buildTagAlarmLimitsFromRegistry() {
  const reg = useWorkbenchStore.getState().tagRegistry;
  return Object.values(reg)
    .filter(
      (spec) =>
        spec.lo !== undefined ||
        spec.hi !== undefined ||
        spec.lolo !== undefined ||
        spec.hihi !== undefined
    )
    .map((spec) => ({
      column: spec.mappedColumn ?? spec.tagId,
      tag_id: spec.tagId,
      lo: spec.lo ?? null,
      hi: spec.hi ?? null,
      lolo: spec.lolo ?? null,
      hihi: spec.hihi ?? null,
    }));
}

interface CustomTagBaseline {
  tagId: string;
  nominal: number;
  units?: string;
  lo: number;
  hi: number;
}

function buildCustomTagsFromActiveSheet(): CustomTagBaseline[] {
  const st = useWorkbenchStore.getState();
  const activeSheet = st.sheets.find((s) => s.id === st.activeSheetId) ?? st.sheets[0];
  const tags: CustomTagBaseline[] = [];
  const seen = new Set<string>();

  const pushTag = (tagId: string, nominal: number, units?: string, lo?: number, hi?: number) => {
    const clean = tagId.trim();
    if (!clean || seen.has(clean) || !Number.isFinite(nominal)) return;
    seen.add(clean);
    const span = Math.max(Math.abs(nominal) * 0.15, 2);
    tags.push({
      tagId: clean,
      nominal: Number(nominal.toFixed(3)),
      units,
      lo: lo ?? Number((nominal - span).toFixed(3)),
      hi: hi ?? Number((nominal + span).toFixed(3)),
    });
  };

  if (activeSheet) {
    for (const edge of activeSheet.edges) {
      const s = edge.data?.stream;
      if (!s) continue;
      const sid = (s.streamNo || s.name || edge.id).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 18);
      if (typeof s.temperatureC === 'number' && Number.isFinite(s.temperatureC)) {
        pushTag(`TT-${sid}`, s.temperatureC, '°C');
      }
      if (typeof s.pressureBar === 'number' && Number.isFinite(s.pressureBar)) {
        pushTag(`PT-${sid}`, s.pressureBar, 'bar');
      }
      if (typeof s.massFlowKgH === 'number' && Number.isFinite(s.massFlowKgH)) {
        pushTag(`FT-${sid}`, s.massFlowKgH, 'kg/h');
      }
      if (tags.length >= 16) break;
    }

    for (const node of activeSheet.nodes) {
      const tid = node.data.tagId;
      const spec = st.tagRegistry[tid];
      if (!spec) continue;
      if (spec.normalMin !== undefined && spec.normalMax !== undefined) {
        const nom = (spec.normalMin + spec.normalMax) / 2;
        pushTag(tid, nom, spec.units, spec.lo, spec.hi);
      } else if (spec.lo !== undefined && spec.hi !== undefined) {
        const nom = (spec.lo + spec.hi) / 2;
        pushTag(tid, nom, spec.units, spec.lo, spec.hi);
      }
      if (tags.length >= 20) break;
    }
  }

  if (tags.length === 0) {
    pushTag('TT-101', 120.0, '°C');
    pushTag('PT-101', 4.5, 'bar');
    pushTag('FT-101', 1000.0, 'kg/h');
  }
  return tags;
}

function formatAlarmCsv(alarms: LiveAlarmRecord[]): string {
  const header =
    'id,tagId,column,severity,state,value,limit,message,triggeredAt,acknowledgedAt,shelvedUntil';
  const formulaPrefixes = new Set(['=', '+', '-', '@', '\t', '\r']);
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (s.length > 0 && formulaPrefixes.has(s[0])) {
      s = `'${s}`;
    }
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [
    header,
    ...alarms.map((a) =>
      [
        a.id,
        a.tagId,
        a.column,
        a.severity,
        a.state,
        a.value,
        a.limit,
        a.message,
        a.triggeredAt,
        a.acknowledgedAt,
        a.shelvedUntil,
      ]
        .map(esc)
        .join(',')
    ),
  ].join('\n');
}

const MiniSparkline: React.FC<{ values: number[]; color?: string }> = ({
  values,
  color = '#2563eb',
}) => {
  if (values.length < 2) {
    return <span className="text-[10px] text-slate-400">—</span>;
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, 1e-6);
  const w = 84;
  const h = 22;
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - 2 - ((v - min) / span) * (h - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={w} height={h} className="overflow-visible">
      <polyline fill="none" stroke={color} strokeWidth={1.6} points={pts} />
    </svg>
  );
};

export const LiveMonitorDrawer: React.FC<LiveMonitorDrawerProps> = ({ onNotify }) => {
  const liveDrawerOpen = useWorkbenchStore((s) => s.liveDrawerOpen);
  const setLiveDrawerOpen = useWorkbenchStore((s) => s.setLiveDrawerOpen);
  const setMonitorMode = useWorkbenchStore((s) => s.setMonitorMode);
  const liveStream = useWorkbenchStore((s) => s.liveStream);
  const setLiveStream = useWorkbenchStore((s) => s.setLiveStream);
  const liveConnected = useWorkbenchStore((s) => s.liveConnected);
  const setLiveConnected = useWorkbenchStore((s) => s.setLiveConnected);
  const liveBuffer = useWorkbenchStore((s) => s.liveBuffer);
  const setLiveBuffer = useWorkbenchStore((s) => s.setLiveBuffer);
  const liveLatestTick = useWorkbenchStore((s) => s.liveLatestTick);
  const pushLiveTick = useWorkbenchStore((s) => s.pushLiveTick);
  const liveAlarms = useWorkbenchStore((s) => s.liveAlarms);
  const setLiveAlarms = useWorkbenchStore((s) => s.setLiveAlarms);
  const clearLiveState = useWorkbenchStore((s) => s.clearLiveState);
  const setDataset = useWorkbenchStore((s) => s.setDataset);
  const setActiveModule = useWorkbenchStore((s) => s.setActiveModule);
  const loadTwoSheetPlantTemplate = useWorkbenchStore((s) => s.loadTwoSheetPlantTemplate);
  const setActiveSheet = useWorkbenchStore((s) => s.setActiveSheet);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const unitSystem = useWorkbenchStore((s) => s.unitSystem);

  const [busy, setBusy] = useState(false);
  const [savedModels, setSavedModels] = useState<SavedModelMetadata[]>([]);
  const [apiBaseUrl, setApiBaseUrl] = useState<string>('/api');
  const [copiedCurl, setCopiedCurl] = useState(false);

  // OT Connector Config Forms
  const [activeOtForm, setActiveOtForm] = useState<'none' | 'modbus' | 'opcua'>('none');
  const [pollIntervalMs, setPollIntervalMs] = useState('1000');
  const [bufferCapacity, setBufferCapacity] = useState('1200');

  // Modbus TCP config
  const [modbusHost, setModbusHost] = useState('127.0.0.1');
  const [modbusPort, setModbusPort] = useState('502');
  const [modbusUnitId, setModbusUnitId] = useState('1');
  const [modbusRegistersText, setModbusRegistersText] = useState(
    'TT-101:0:float32:1, PT-101:2:float32:1, FT-101:4:uint16:0.1'
  );

  // OPC-UA REST / Gateway config
  const [opcuaEndpointUrl, setOpcuaEndpointUrl] = useState('http://127.0.0.1:4840/opcua/read');
  const [opcuaNodesText, setOpcuaNodesText] = useState(
    'TT-101=ns=2;s=Reactor.TT101, LT-101=ns=2;s=Reactor.LT101, FT-101=ns=2;s=Feed.FT101'
  );
  const [opcuaAuthHeader, setOpcuaAuthHeader] = useState('');

  // Rolling Trend Buffer controls
  const [trendWindow, setTrendWindow] = useState<number>(180);
  const [selectedTrendTags, setSelectedTrendTags] = useState<string[]>([]);
  const [showTrendChart, setShowTrendChart] = useState(true);

  useEffect(() => {
    if (!liveDrawerOpen) return;
    api
      .listSavedModels()
      .then((res) => setSavedModels(res.models ?? []))
      .catch(() => {});
  }, [liveDrawerOpen]);

  // Maintain live SSE subscription whenever a liveStream is active (even if drawer is collapsed)
  useEffect(() => {
    if (!liveStream?.streamId) {
      setLiveConnected(false);
      return;
    }
    let closed = false;
    let es: EventSource | null = null;

    api
      .getLiveEventsUrl(liveStream.streamId)
      .then(({ url, apiBase }) => {
        if (closed) return;
        setApiBaseUrl(apiBase);
        es = new EventSource(url);
        es.onopen = () => {
          if (!closed) setLiveConnected(true);
        };
        es.addEventListener('init', (ev) => {
          if (closed) return;
          try {
            const payload = JSON.parse((ev as MessageEvent).data) as {
              recentRows?: Record<string, unknown>[];
            };
            if (Array.isArray(payload.recentRows) && payload.recentRows.length > 0) {
              setLiveBuffer(payload.recentRows);
            }
            setLiveConnected(true);
          } catch {
            // ignore malformed init payload
          }
        });
        es.addEventListener('tick', (ev) => {
          if (closed) return;
          try {
            const tick = JSON.parse((ev as MessageEvent).data) as LiveTickEvent;
            pushLiveTick(tick);
          } catch {
            // ignore malformed tick
          }
        });
        es.onerror = () => {
          if (!closed) setLiveConnected(false);
        };
      })
      .catch(() => {
        if (!closed) setLiveConnected(false);
      });

    return () => {
      closed = true;
      es?.close();
      setLiveConnected(false);
    };
  }, [liveStream?.streamId, pushLiveTick, setLiveBuffer, setLiveConnected]);

  const startStream = useCallback(
    async (kind: LiveStreamKind) => {
      setBusy(true);
      try {
        const existing = useWorkbenchStore.getState().liveStream;
        if (existing) {
          await api.stopLiveStream(existing.streamId).catch(() => {});
        }

        if (kind === 'simulator_column') {
          const sheets = useWorkbenchStore.getState().sheets;
          const colSheet = sheets.find((s) => s.id === SHEET_2_ID);
          if (!colSheet) {
            loadTwoSheetPlantTemplate();
          }
          setActiveSheet(SHEET_2_ID);
        } else if (kind === 'simulator_cstr') {
          const sheets = useWorkbenchStore.getState().sheets;
          if (sheets.length > 0) setActiveSheet(sheets[0].id);
        }

        const alarmLimits = buildTagAlarmLimitsFromRegistry();
        let customTags: Array<{ tagId: string; nominal: number; units?: string }> | undefined;
        let modbusConfig: Parameters<typeof api.createLiveStream>[0]['modbus_config'];
        let opcuaConfig: Parameters<typeof api.createLiveStream>[0]['opcua_config'];
        let streamName: string | undefined;

        const parsedInterval = Math.max(250, Math.min(30_000, Number(pollIntervalMs) || 1000));
        const parsedMaxBuffer = Math.max(60, Math.min(2000, Number(bufferCapacity) || 1200));

        if (kind === 'simulator_flowsheet') {
          const st = useWorkbenchStore.getState();
          const activeSheet = st.sheets.find((s) => s.id === st.activeSheetId) ?? st.sheets[0];
          const baselines = buildCustomTagsFromActiveSheet();
          customTags = baselines.map((b) => ({
            tagId: b.tagId,
            nominal: b.nominal,
            units: b.units,
          }));
          for (const b of baselines) {
            if (!alarmLimits.some((a) => a.tag_id === b.tagId)) {
              alarmLimits.push({
                column: b.tagId,
                tag_id: b.tagId,
                lo: b.lo,
                hi: b.hi,
                lolo: null,
                hihi: null,
              });
            }
          }
          streamName = `Live Twin: ${activeSheet?.name || 'Active Flowsheet'}`;
        } else if (kind === 'modbus_tcp') {
          const registers = modbusRegistersText
            .split(',')
            .map((part) => part.trim())
            .filter(Boolean)
            .map((part) => {
              const [tag, addrStr, dtype, scaleStr] = part.split(':').map((s) => s.trim());
              const address = Number(addrStr);
              const scale = scaleStr ? Number(scaleStr) : 1;
              const dataType: 'int16' | 'uint16' | 'float32' =
                dtype === 'int16' || dtype === 'float32' ? dtype : 'uint16';
              if (!tag || !Number.isInteger(address) || address < 0) {
                throw new Error(
                  `Invalid Modbus register mapping "${part}". Use TAG:ADDR:TYPE:SCALE.`
                );
              }
              return {
                tag,
                address,
                functionCode: 3 as const,
                dataType,
                scale: Number.isFinite(scale) ? scale : 1,
                offset: 0,
              };
            });
          if (registers.length === 0) {
            throw new Error(
              'Specify at least one Modbus register mapping (e.g. TT-101:0:float32:1).'
            );
          }
          modbusConfig = {
            host: modbusHost.trim() || '127.0.0.1',
            port: Math.max(1, Math.min(65535, Number(modbusPort) || 502)),
            unitId: Math.max(0, Math.min(255, Number(modbusUnitId) || 1)),
            pollIntervalMs: parsedInterval,
            registers,
          };
          streamName = `Modbus TCP (${modbusConfig.host}:${modbusConfig.port})`;
        } else if (kind === 'opcua_rest') {
          const endpoint = opcuaEndpointUrl.trim();
          if (!endpoint) {
            throw new Error('Provide an OPC-UA REST/Gateway endpoint URL (LAN or localhost).');
          }
          const nodes = opcuaNodesText
            .split(',')
            .map((part) => part.trim())
            .filter(Boolean)
            .map((part) => {
              const eqIdx = part.indexOf('=');
              if (eqIdx <= 0) {
                return { tag: part, nodeId: part, scale: 1, offset: 0 };
              }
              const tag = part.slice(0, eqIdx).trim();
              const rest = part.slice(eqIdx + 1).trim();
              if (!tag || !rest) {
                throw new Error(
                  `Invalid OPC-UA node mapping "${part}". Use TAG=ns=2;s=NodePath.`
                );
              }
              return { tag, nodeId: rest, scale: 1, offset: 0 };
            });
          if (nodes.length === 0) {
            throw new Error('Specify at least one OPC-UA node mapping (e.g. TT-101=ns=2;s=TT101).');
          }
          opcuaConfig = {
            endpointUrl: endpoint,
            pollIntervalMs: parsedInterval,
            timeoutMs: 3000,
            ...(opcuaAuthHeader.trim() ? { authHeader: opcuaAuthHeader.trim() } : {}),
            nodes,
          };
          streamName = `OPC-UA Gateway (${new URL(endpoint).hostname})`;
        }

        const res = await api.createLiveStream({
          name: streamName,
          kind,
          interval_ms: parsedInterval,
          max_buffer: parsedMaxBuffer,
          alarm_limits: alarmLimits,
          custom_tags: customTags,
          modbus_config: modbusConfig,
          opcua_config: opcuaConfig,
        });
        setLiveBuffer([]);
        setLiveAlarms([]);
        setSelectedTrendTags([]);
        setLiveStream(res.stream);
        setMonitorMode('live');
        setActiveOtForm('none');
        onNotify?.(
          'ok',
          `Started ${res.stream.name} (polling ${(1000 / parsedInterval).toFixed(2)} Hz, buffer ${parsedMaxBuffer} pts).`
        );
      } catch (err) {
        onNotify?.('err', err instanceof Error ? err.message : 'Failed to start live stream.');
      } finally {
        setBusy(false);
      }
    },
    [
      bufferCapacity,
      loadTwoSheetPlantTemplate,
      modbusHost,
      modbusPort,
      modbusRegistersText,
      modbusUnitId,
      onNotify,
      opcuaAuthHeader,
      opcuaEndpointUrl,
      opcuaNodesText,
      pollIntervalMs,
      setActiveSheet,
      setLiveAlarms,
      setLiveBuffer,
      setLiveStream,
      setMonitorMode,
    ]
  );

  const handleStopStream = async () => {
    if (!liveStream) return;
    setBusy(true);
    try {
      await api.stopLiveStream(liveStream.streamId);
      clearLiveState();
      onNotify?.('ok', 'Live monitoring stream stopped.');
    } catch (err) {
      onNotify?.('err', err instanceof Error ? err.message : 'Failed to stop stream.');
    } finally {
      setBusy(false);
    }
  };

  const handleInjectFault = async (fault: string) => {
    if (!liveStream) return;
    try {
      const res = await api.injectLiveFault(liveStream.streamId, fault);
      setLiveStream(res.stream);
      onNotify?.('ok', `Active equipment state set to: ${fault.replace(/_/g, ' ')}`);
    } catch (err) {
      onNotify?.('err', err instanceof Error ? err.message : 'Fault injection failed.');
    }
  };

  const handleBindModel = async (kind: 'pca' | 'pls', modelId: string) => {
    if (!liveStream) return;
    try {
      const patch =
        kind === 'pca'
          ? { pca_model_id: modelId || null }
          : { pls_model_id: modelId || null };
      const res = await api.bindLiveModels(liveStream.streamId, patch);
      setLiveStream(res.stream);
      onNotify?.(
        'ok',
        modelId
          ? `Bound saved ${kind.toUpperCase()} model for live online scoring.`
          : `Cleared live ${kind.toUpperCase()} model.`
      );
    } catch (err) {
      onNotify?.('err', err instanceof Error ? err.message : 'Failed to bind model.');
    }
  };

  const handleAck = async (tagId?: string) => {
    if (!liveStream) return;
    try {
      const res = await api.ackLiveAlarm(liveStream.streamId, tagId);
      setLiveAlarms(res.active_alarms);
    } catch (err) {
      onNotify?.('err', err instanceof Error ? err.message : 'Failed to acknowledge alarm.');
    }
  };

  const handleShelve = async (tagId: string, minutes = 15) => {
    if (!liveStream) return;
    try {
      const res = await api.shelveLiveAlarm(liveStream.streamId, tagId, minutes);
      setLiveAlarms(res.active_alarms);
    } catch (err) {
      onNotify?.('err', err instanceof Error ? err.message : 'Failed to shelve alarm.');
    }
  };

  const handleSnapshot = async () => {
    if (!liveStream) return;
    setBusy(true);
    try {
      const res = await api.snapshotLiveStream(liveStream.streamId);
      setDataset(res.dataset_info, res.rows);
      setActiveModule('worksheet');
      onNotify?.(
        'ok',
        `Captured ${res.dataset_info.rows} live samples into Worksheet (${res.dataset_info.filename}).`
      );
    } catch (err) {
      onNotify?.('err', err instanceof Error ? err.message : 'Snapshot failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendTestPulse = async () => {
    if (!liveStream) return;
    try {
      const baselines = buildCustomTagsFromActiveSheet().slice(0, 6);
      const tags: Record<string, number> = {};
      for (const b of baselines) {
        const jitter = Math.max(Math.abs(b.nominal) * 0.02, 0.25);
        tags[b.tagId] = Number((b.nominal + (Math.random() - 0.5) * 2 * jitter).toFixed(2));
      }
      await api.ingestLiveSamples(liveStream.streamId, { tags });
    } catch (err) {
      onNotify?.('err', err instanceof Error ? err.message : 'Test push failed.');
    }
  };

  const handleExportAlarms = () => {
    if (liveAlarms.length === 0) return;
    const csv = formatAlarmCsv(liveAlarms);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `procsense_alarms_${liveStream?.streamId ?? 'live'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const pcaModels = useMemo(() => savedModels.filter((m) => m.modelType === 'pca'), [savedModels]);
  const plsModels = useMemo(() => savedModels.filter((m) => m.modelType === 'pls'), [savedModels]);

  // All numeric live tags present in the latest tick
  const availableLiveTags = useMemo(() => {
    if (!liveLatestTick) return [];
    const preferred =
      liveStream?.kind === 'simulator_column'
        ? ['PT-201', 'TT-201', 'TT-202', 'TT-203', 'AT-201', 'FT-202']
        : liveStream?.kind === 'simulator_cstr'
          ? ['TT-101', 'TT-102', 'LT-101', 'FT-101', 'AT-101', 'TC-101.OP']
          : Object.keys(liveLatestTick.tags).filter(
              (k) => k !== 'timestamp' && k !== 'timestamp_min' && k !== 'fault_label'
            );

    const rest = Object.keys(liveLatestTick.tags).filter(
      (k) =>
        k !== 'timestamp' &&
        k !== 'timestamp_min' &&
        k !== 'fault_label' &&
        !preferred.includes(k) &&
        Number.isFinite(Number(liveLatestTick.tags[k]))
    );
    return [...preferred.filter((k) => k in liveLatestTick.tags), ...rest];
  }, [liveLatestTick, liveStream?.kind]);

  // Active tags plotted on the rolling multi-tag trend chart
  const activeTrendTags = useMemo(() => {
    const validSelected = selectedTrendTags.filter((t) => availableLiveTags.includes(t));
    if (validSelected.length > 0) return validSelected;
    return availableLiveTags.slice(0, 3);
  }, [availableLiveTags, selectedTrendTags]);

  const toggleTrendTag = (tag: string) => {
    setSelectedTrendTags((prev) => {
      const current = prev.length > 0 ? prev : availableLiveTags.slice(0, 3);
      if (current.includes(tag)) {
        return current.length > 1 ? current.filter((t) => t !== tag) : current;
      }
      return [...current.slice(-3), tag];
    });
  };

  // Key tags to display in live sparkline strip (with unit conversion)
  const sparklineTags = useMemo(() => {
    if (!liveLatestTick) return [];
    return availableLiveTags.slice(0, 6).map((tag) => {
      const spec = tagRegistry[tag];
      const rawUnits = spec?.units ?? '';
      const rawVals = liveBuffer
        .slice(-45)
        .map((r) => Number(r[tag]))
        .filter((n) => Number.isFinite(n));
      const vals = rawVals.map((v) =>
        rawUnits ? convertMeasurementToSystem(v, rawUnits, unitSystem).value : v
      );
      const displayUnit = rawUnits
        ? convertMeasurementToSystem(rawVals[rawVals.length - 1] ?? 0, rawUnits, unitSystem).unit
        : '';
      const latest = vals.length > 0 ? vals[vals.length - 1] : null;
      return { tag, vals, latest, unit: displayUnit };
    });
  }, [availableLiveTags, liveBuffer, liveLatestTick, tagRegistry, unitSystem]);

  // Rolling Trend Buffer Plotly traces
  const trendTraces = useMemo(() => {
    if (!showTrendChart || liveBuffer.length === 0 || activeTrendTags.length === 0) return [];
    const windowed = trendWindow > 0 ? liveBuffer.slice(-trendWindow) : liveBuffer;
    const xVals = windowed.map((row, idx) => {
      const ts = row.timestamp;
      if (typeof ts === 'string' && ts.includes('T')) {
        return ts.slice(11, 19);
      }
      return idx + 1;
    });

    return activeTrendTags.map((tag, idx) => {
      const spec = tagRegistry[tag];
      const rawUnits = spec?.units ?? '';
      let unitLabel = rawUnits;
      const yVals = windowed.map((row) => {
        const n = Number(row[tag]);
        if (!Number.isFinite(n)) return null;
        if (!rawUnits) return n;
        const conv = convertMeasurementToSystem(n, rawUnits, unitSystem);
        unitLabel = conv.unit;
        return conv.value === null ? null : Number(conv.value.toFixed(3));
      });

      return {
        type: 'scatter' as const,
        mode: 'lines' as const,
        name: unitLabel ? `${tag} (${unitLabel})` : tag,
        x: xVals,
        y: yVals,
        line: {
          color: TREND_COLORS[idx % TREND_COLORS.length],
          width: 1.9,
        },
        yaxis: idx === 0 ? 'y' : idx === 1 ? 'y2' : 'y',
      };
    });
  }, [activeTrendTags, liveBuffer, showTrendChart, tagRegistry, trendWindow, unitSystem]);

  const curlSnippet = useMemo(() => {
    if (!liveStream) return '';
    const origin =
      typeof window !== 'undefined' && apiBaseUrl.startsWith('/')
        ? `${window.location.origin}${apiBaseUrl}`
        : apiBaseUrl;
    const sampleTags: Record<string, number> = {};
    for (const b of buildCustomTagsFromActiveSheet().slice(0, 3)) {
      sampleTags[b.tagId] = b.nominal;
    }
    return `curl -X POST "${origin}/live/streams/${liveStream.streamId}/ingest" \\\n  -H "Content-Type: application/json" \\\n  -H "X-Stream-Key: ${liveStream.streamKey}" \\\n  -d '${JSON.stringify({ tags: sampleTags })}'`;
  }, [apiBaseUrl, liveStream]);

  if (!liveDrawerOpen) return null;

  const bufferPct =
    liveStream && liveStream.maxBuffer > 0
      ? Math.min(100, Math.round((liveBuffer.length / liveStream.maxBuffer) * 100))
      : 0;

  return (
    <div className="shrink-0 border-t border-slate-300 bg-slate-50/95 px-4 py-2.5 text-xs shadow-inner">
      {/* Drawer Header */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Radio
            className={`h-4 w-4 ${liveConnected ? 'animate-pulse text-emerald-600' : 'text-slate-400'}`}
          />
          <span className="font-semibold text-slate-800">
            Live Equipment Monitoring, OT Polling &amp; Rolling Trend Console
          </span>
          {liveStream && (
            <span className="rounded bg-emerald-100 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-emerald-800">
              {liveStream.name} · {liveStream.sampleCount} ticks · {(1000 / Math.max(liveStream.intervalMs, 1)).toFixed(1)} Hz
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {liveStream && (
            <>
              <button
                type="button"
                onClick={() => setShowTrendChart((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition ${
                  showTrendChart
                    ? 'border-blue-300 bg-blue-50 text-blue-700'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                }`}
              >
                <LineChart className="h-3.5 w-3.5" />
                Trend Chart
              </button>
              <button
                type="button"
                disabled={busy || liveStream.sampleCount === 0}
                onClick={handleSnapshot}
                className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                title="Capture live rolling buffer as a Worksheet dataset for offline PCA/PLS/SPC analysis"
              >
                <Camera className="h-3.5 w-3.5" />
                Snapshot → Worksheet
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleStopStream}
                className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
              >
                <Square className="h-3 w-3 fill-current" />
                Stop Stream
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setLiveDrawerOpen(false)}
            aria-label="Close live monitor drawer"
            className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {!liveStream ? (
        /* Quick-Start Launchers + OT Polling Config */
        <div className="space-y-2.5">
          <div className="grid grid-cols-1 gap-2 md:grid-cols-6">
            <button
              type="button"
              disabled={busy}
              onClick={() => startStream('simulator_flowsheet')}
              className="flex flex-col items-start rounded-lg border border-emerald-300 bg-emerald-50/60 p-2.5 text-left transition hover:border-emerald-500 hover:shadow-xs disabled:opacity-50"
            >
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-emerald-900">
                <Radio className="h-3.5 w-3.5 text-emerald-700" />
                Live Twin: Flowsheet
              </div>
              <p className="mt-1 text-[10.5px] text-emerald-800/80">
                Auto-simulates active P&amp;ID H&amp;MB streams with live fault injection.
              </p>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => startStream('simulator_column')}
              className="flex flex-col items-start rounded-lg border border-slate-200 bg-white p-2.5 text-left transition hover:border-blue-400 hover:shadow-xs disabled:opacity-50"
            >
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-900">
                <Activity className="h-3.5 w-3.5 text-blue-600" />
                Distillation (T-201)
              </div>
              <p className="mt-1 text-[10.5px] text-slate-500">
                12 coupled tray T, ΔP, reflux &amp; purity tags with flooding faults.
              </p>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => startStream('simulator_cstr')}
              className="flex flex-col items-start rounded-lg border border-slate-200 bg-white p-2.5 text-left transition hover:border-emerald-400 hover:shadow-xs disabled:opacity-50"
            >
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-900">
                <Flame className="h-3.5 w-3.5 text-emerald-600" />
                Exothermic CSTR
              </div>
              <p className="mt-1 text-[10.5px] text-slate-500">
                9 reactor tags (core/jacket T, level, flow) with runaway faults.
              </p>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => startStream('http_push')}
              className="flex flex-col items-start rounded-lg border border-slate-200 bg-white p-2.5 text-left transition hover:border-violet-400 hover:shadow-xs disabled:opacity-50"
            >
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-900">
                <Send className="h-3.5 w-3.5 text-violet-600" />
                HTTP/JSON Push
              </div>
              <p className="mt-1 text-[10.5px] text-slate-500">
                Receive tags from Python, Aspen Dynamics, or Node-RED via REST.
              </p>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => setActiveOtForm((v) => (v === 'opcua' ? 'none' : 'opcua'))}
              className={`flex flex-col items-start rounded-lg border p-2.5 text-left transition hover:border-blue-500 hover:shadow-xs disabled:opacity-50 ${
                activeOtForm === 'opcua'
                  ? 'border-blue-500 bg-blue-50/70'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-900">
                <Network className="h-3.5 w-3.5 text-blue-600" />
                OPC-UA Gateway
              </div>
              <p className="mt-1 text-[10.5px] text-slate-500">
                Read-only OPC-UA REST/edge gateway polling (LAN/RFC1918 safe).
              </p>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => setActiveOtForm((v) => (v === 'modbus' ? 'none' : 'modbus'))}
              className={`flex flex-col items-start rounded-lg border p-2.5 text-left transition hover:border-amber-400 hover:shadow-xs disabled:opacity-50 ${
                activeOtForm === 'modbus'
                  ? 'border-amber-400 bg-amber-50/70'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-900">
                <Radio className="h-3.5 w-3.5 text-amber-600" />
                Modbus TCP PLC
              </div>
              <p className="mt-1 text-[10.5px] text-slate-500">
                Read-only FC03/FC04 register polling from local PLC or RTU.
              </p>
            </button>
          </div>

          {activeOtForm === 'opcua' && (
            <div className="flex flex-wrap items-end gap-2 rounded-lg border border-blue-200 bg-blue-50/50 p-2.5 text-[11px]">
              <label className="flex min-w-[230px] flex-1 flex-col gap-0.5">
                <span className="font-semibold text-slate-700">
                  OPC-UA REST / Edge Gateway URL (Localhost / RFC1918 LAN)
                </span>
                <input
                  type="text"
                  value={opcuaEndpointUrl}
                  onChange={(e) => setOpcuaEndpointUrl(e.target.value)}
                  placeholder="http://192.168.1.50:4840/opcua/read"
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px]"
                />
              </label>
              <label className="flex min-w-[260px] flex-1 flex-col gap-0.5">
                <span className="font-semibold text-slate-700">
                  Node Mapping (TAG=ns=2;s=NodeId, comma-separated)
                </span>
                <input
                  type="text"
                  value={opcuaNodesText}
                  onChange={(e) => setOpcuaNodesText(e.target.value)}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px]"
                />
              </label>
              <label className="flex w-24 flex-col gap-0.5">
                <span className="font-semibold text-slate-700">Poll (ms)</span>
                <input
                  type="number"
                  min={250}
                  max={30000}
                  value={pollIntervalMs}
                  onChange={(e) => setPollIntervalMs(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px]"
                />
              </label>
              <label className="flex w-24 flex-col gap-0.5">
                <span className="font-semibold text-slate-700">Buffer Pts</span>
                <input
                  type="number"
                  min={60}
                  max={2000}
                  value={bufferCapacity}
                  onChange={(e) => setBufferCapacity(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px]"
                />
              </label>
              <label className="flex w-40 flex-col gap-0.5">
                <span className="font-semibold text-slate-700">Auth Header (Optional)</span>
                <input
                  type="password"
                  value={opcuaAuthHeader}
                  onChange={(e) => setOpcuaAuthHeader(e.target.value)}
                  placeholder="Bearer ..."
                  className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px]"
                />
              </label>
              <button
                type="button"
                disabled={busy}
                onClick={() => startStream('opcua_rest')}
                className="rounded-md bg-blue-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                Connect OPC-UA
              </button>
            </div>
          )}

          {activeOtForm === 'modbus' && (
            <div className="flex flex-wrap items-end gap-2 rounded-lg border border-amber-200 bg-amber-50/50 p-2.5 text-[11px]">
              <label className="flex flex-col gap-0.5">
                <span className="font-semibold text-slate-600">PLC Host / IP</span>
                <input
                  type="text"
                  value={modbusHost}
                  onChange={(e) => setModbusHost(e.target.value)}
                  className="w-32 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px]"
                />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="font-semibold text-slate-600">Port</span>
                <input
                  type="number"
                  value={modbusPort}
                  onChange={(e) => setModbusPort(e.target.value)}
                  className="w-20 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px]"
                />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="font-semibold text-slate-600">Unit ID</span>
                <input
                  type="number"
                  value={modbusUnitId}
                  onChange={(e) => setModbusUnitId(e.target.value)}
                  className="w-16 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px]"
                />
              </label>
              <label className="flex w-20 flex-col gap-0.5">
                <span className="font-semibold text-slate-600">Poll (ms)</span>
                <input
                  type="number"
                  min={250}
                  max={30000}
                  value={pollIntervalMs}
                  onChange={(e) => setPollIntervalMs(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px]"
                />
              </label>
              <label className="flex w-20 flex-col gap-0.5">
                <span className="font-semibold text-slate-600">Buffer</span>
                <input
                  type="number"
                  min={60}
                  max={2000}
                  value={bufferCapacity}
                  onChange={(e) => setBufferCapacity(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px]"
                />
              </label>
              <label className="flex min-w-[220px] flex-1 flex-col gap-0.5">
                <span className="font-semibold text-slate-600">
                  Registers (TAG:ADDR:TYPE:SCALE)
                </span>
                <input
                  type="text"
                  value={modbusRegistersText}
                  onChange={(e) => setModbusRegistersText(e.target.value)}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px]"
                />
              </label>
              <button
                type="button"
                disabled={busy}
                onClick={() => startStream('modbus_tcp')}
                className="rounded-md bg-amber-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                Connect Modbus TCP
              </button>
            </div>
          )}
        </div>
      ) : (
        /* Active Live Operations Console */
        <div className="space-y-2.5">
          {/* Interactive Multi-Tag Rolling Trend Buffer */}
          {showTrendChart && (
            <div className="rounded-lg border border-slate-200 bg-white p-2.5">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                    Rolling Trend Buffer
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    {availableLiveTags.slice(0, 8).map((tag) => {
                      const activeIdx = activeTrendTags.indexOf(tag);
                      const isActive = activeIdx !== -1;
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => toggleTrendTag(tag)}
                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold transition ${
                            isActive
                              ? 'border-slate-300 bg-slate-900 text-white'
                              : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {isActive && (
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{
                                backgroundColor: TREND_COLORS[activeIdx % TREND_COLORS.length],
                              }}
                            />
                          )}
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1 text-[10px] text-slate-500">
                    <span>Window:</span>
                    {[60, 180, 600, 0].map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => setTrendWindow(w)}
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                          trendWindow === w
                            ? 'bg-blue-600 text-white'
                            : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {w === 0 ? 'All' : `${w}s`}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
                    <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full bg-blue-600 transition-all"
                        style={{ width: `${bufferPct}%` }}
                      />
                    </div>
                    <span className="font-mono tabular-nums">
                      {liveBuffer.length}/{liveStream.maxBuffer}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLiveBuffer([])}
                    title="Clear rolling trend buffer"
                    className="inline-flex items-center gap-1 rounded border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-600 hover:bg-slate-100"
                  >
                    <Trash2 className="h-3 w-3" />
                    Clear
                  </button>
                </div>
              </div>

              {liveBuffer.length < 2 ? (
                <div className="flex h-36 items-center justify-center rounded border border-dashed border-slate-200 bg-slate-50/70 text-[11px] text-slate-500">
                  Buffering live samples... ({liveBuffer.length} ticks received)
                </div>
              ) : (
                <div className="h-[176px] w-full overflow-hidden">
                  <PlotlyChart
                    height={172}
                    data={trendTraces}
                    layout={{
                      margin: { l: 48, r: 48, t: 22, b: 26 },
                      showlegend: true,
                      legend: { orientation: 'h', y: 1.18, x: 0, font: { size: 10 } },
                      xaxis: { title: { text: '' }, tickfont: { size: 9 } },
                      yaxis: { tickfont: { size: 9 } },
                      ...(activeTrendTags.length >= 2
                        ? {
                            yaxis2: {
                              overlaying: 'y',
                              side: 'right',
                              showgrid: false,
                              tickfont: { size: 9 },
                            },
                          }
                        : {}),
                    }}
                    className="h-full w-full"
                  />
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-12">
            {/* Column 1: Live Telemetry & Fault Injector / Push Snippet */}
            <div className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-2.5 lg:col-span-5">
              {liveStream.availableFaults.length > 0 ? (
                <div>
                  <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                    Live Equipment Fault Injector
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {liveStream.availableFaults.map((f) => {
                      const active = liveStream.activeFault === f;
                      const isNormal = f === 'Normal';
                      return (
                        <button
                          key={f}
                          type="button"
                          onClick={() => handleInjectFault(f)}
                          className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                            active
                              ? isNormal
                                ? 'bg-emerald-600 text-white'
                                : 'bg-red-600 text-white'
                              : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {f.replace(/_/g, ' ')}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                      {liveStream.kind === 'opcua_rest'
                        ? 'OPC-UA Gateway Poller Active'
                        : liveStream.kind === 'modbus_tcp'
                          ? 'Modbus TCP Poller Active'
                          : 'HTTP/JSON Telemetry Push Endpoint'}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={handleSendTestPulse}
                        className="rounded border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10.5px] font-semibold text-violet-700 hover:bg-violet-100"
                      >
                        Send Test Pulse
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(curlSnippet);
                          setCopiedCurl(true);
                          setTimeout(() => setCopiedCurl(false), 1500);
                        }}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-0.5 text-[10.5px] text-slate-600 hover:bg-slate-100"
                      >
                        {copiedCurl ? (
                          <Check className="h-3 w-3 text-emerald-600" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        {copiedCurl ? 'Copied' : 'Copy cURL'}
                      </button>
                    </div>
                  </div>
                  <pre className="max-h-20 overflow-auto rounded bg-slate-900 p-2 font-mono text-[10px] text-emerald-300">
                    {curlSnippet}
                  </pre>
                </div>
              )}

              {/* Live Tag Sparklines */}
              {sparklineTags.length > 0 && (
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {sparklineTags.map(({ tag, vals, latest, unit }) => (
                    <div
                      key={tag}
                      className="flex flex-col rounded border border-slate-100 bg-slate-50/70 px-2 py-1"
                    >
                      <div className="flex items-center justify-between text-[10.5px]">
                        <span className="font-mono font-semibold text-slate-700">{tag}</span>
                        <span className="font-mono tabular-nums text-slate-900">
                          {latest !== null ? latest.toFixed(2) : '—'}
                          {unit ? <span className="ml-0.5 text-[9px] text-slate-400">{unit}</span> : null}
                        </span>
                      </div>
                      <MiniSparkline values={vals.filter((v): v is number => v !== null)} />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Column 2: Online Saved PCA / PLS Model Scoring */}
            <div className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-2.5 lg:col-span-3">
              <div className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                Online Multivariate Scoring
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                <label className="flex flex-col gap-0.5 text-[10.5px] text-slate-600">
                  <span>Saved PCA / DPCA Model</span>
                  <select
                    value={liveStream.pcaModelId ?? ''}
                    onChange={(e) => handleBindModel('pca', e.target.value)}
                    className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-800"
                  >
                    <option value="">None (Univariate Alarms Only)</option>
                    {pcaModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.nComponents} PCs)
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-0.5 text-[10.5px] text-slate-600">
                  <span>Saved PLS Soft-Sensor Model</span>
                  <select
                    value={liveStream.plsModelId ?? ''}
                    onChange={(e) => handleBindModel('pls', e.target.value)}
                    className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-800"
                  >
                    <option value="">None</option>
                    {plsModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} → {m.targetCol}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="mt-auto grid grid-cols-2 gap-1.5 font-mono text-[10.5px]">
                <div
                  className={`rounded border px-2 py-1 ${
                    liveLatestTick?.score?.pca?.isAlarmed
                      ? 'border-red-300 bg-red-50 text-red-800'
                      : 'border-slate-200 bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="text-[9.5px] uppercase text-slate-500">PCA T² / SPE</div>
                  {liveLatestTick?.score?.pca ? (
                    <div>
                      {liveLatestTick.score.pca.t2.toFixed(1)}/
                      {liveLatestTick.score.pca.t2Limit.toFixed(1)} ·{' '}
                      {liveLatestTick.score.pca.spe.toFixed(2)}
                      {liveLatestTick.score.pca.topSensor && (
                        <div className="truncate text-[9.5px] font-semibold">
                          Top: {liveLatestTick.score.pca.topSensor}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-slate-400">Not bound</div>
                  )}
                </div>

                <div
                  className={`rounded border px-2 py-1 ${
                    liveLatestTick?.score?.pls?.extrapolating
                      ? 'border-amber-300 bg-amber-50 text-amber-900'
                      : 'border-slate-200 bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="text-[9.5px] uppercase text-slate-500">PLS Soft-Sensor</div>
                  {liveLatestTick?.score?.pls ? (
                    <div>
                      ŷ = {liveLatestTick.score.pls.predicted.toFixed(3)}
                      {liveLatestTick.score.pls.extrapolating && (
                        <div className="text-[9.5px] font-semibold text-amber-700">
                          Extrapolating
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-slate-400">Not bound</div>
                  )}
                </div>
              </div>
            </div>

            {/* Column 3: ISA-18.2 Active Alarm Console */}
            <div className="flex flex-col gap-1.5 rounded-lg border border-slate-200 bg-white p-2.5 lg:col-span-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                  ISA-18.2 Active Alarms ({liveAlarms.length})
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={liveAlarms.length === 0}
                    onClick={() => handleAck()}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                  >
                    <CheckCheck className="h-3 w-3" />
                    Ack All
                  </button>
                  <button
                    type="button"
                    disabled={liveAlarms.length === 0}
                    onClick={handleExportAlarms}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                    title="Export active alarms CSV"
                  >
                    <Download className="h-3 w-3" />
                    CSV
                  </button>
                </div>
              </div>

              {liveAlarms.length === 0 ? (
                <div className="flex flex-1 items-center justify-center rounded bg-emerald-50/60 py-4 text-[11px] font-medium text-emerald-700">
                  All monitored tags within ISA-18.2 normal limits
                </div>
              ) : (
                <div className="max-h-36 overflow-auto rounded border border-slate-100">
                  <table className="w-full border-collapse text-left text-[10.5px]">
                    <thead className="sticky top-0 bg-slate-100 text-[9.5px] uppercase text-slate-500">
                      <tr>
                        <th className="px-1.5 py-1">Tag</th>
                        <th className="px-1.5 py-1">State</th>
                        <th className="px-1.5 py-1">Val</th>
                        <th className="px-1.5 py-1 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {liveAlarms.map((a) => {
                        const isUnack = a.state === 'UNACK_ALARM' || a.state === 'RTN_UNACK';
                        const isCrit =
                          a.severity === 'hihi' || a.severity === 'lolo' || a.severity === 'frozen';
                        const shelved = Boolean(
                          a.shelvedUntil && new Date(a.shelvedUntil).getTime() > Date.now()
                        );
                        return (
                          <tr
                            key={a.tagId}
                            className={
                              shelved
                                ? 'bg-slate-50 text-slate-400'
                                : isUnack
                                  ? isCrit
                                    ? 'bg-red-50/90 text-red-900'
                                    : 'bg-amber-50/90 text-amber-900'
                                  : 'bg-white text-slate-700'
                            }
                          >
                            <td className="px-1.5 py-1 font-mono font-semibold">
                              {a.tagId}
                              <span className="ml-1 rounded bg-black/10 px-1 text-[9px] uppercase">
                                {a.severity}
                              </span>
                            </td>
                            <td className="px-1.5 py-1 font-mono text-[9.5px]">
                              {shelved ? 'SHELVED' : a.state}
                            </td>
                            <td className="px-1.5 py-1 font-mono tabular-nums">
                              {a.value !== null ? a.value.toFixed(2) : 'BAD'}
                            </td>
                            <td className="whitespace-nowrap px-1.5 py-1 text-right">
                              {isUnack && (
                                <button
                                  type="button"
                                  onClick={() => handleAck(a.tagId)}
                                  className="mr-1 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[9.5px] font-semibold text-slate-800 hover:bg-slate-100"
                                >
                                  Ack
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleShelve(a.tagId, shelved ? 0 : 15)}
                                title={shelved ? 'Unshelve alarm' : 'Shelve alarm for 15 minutes'}
                                className="inline-flex items-center gap-0.5 rounded border border-slate-300 bg-white px-1 py-0.5 text-[9.5px] text-slate-600 hover:bg-slate-100"
                              >
                                <BellOff className="h-2.5 w-2.5" />
                                {shelved ? 'Unsh' : '15m'}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
