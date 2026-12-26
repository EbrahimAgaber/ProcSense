/**
 * Phase 3: Real-Time Dynamic Process Equipment Simulators (Pure TypeScript).
 * 1. Binary Distillation Column (T-201): 12 coupled tags with tray temperature profile,
 *    overhead/bottoms purity, differential pressure, PI reboiler loop, and 5 fault modes.
 * 2. Exothermic CSTR Reactor (CSTR-101): 9 coupled tags matching Unit 100 P&ID with 4 fault modes.
 */
import { roundTo, SeededRandom } from './mathStats.ts';

export interface LiveTickSample {
  timestamp: string;
  simMinute: number;
  fault: string;
  tags: Record<string, number | string | null>;
}

export interface CustomFlowsheetTagSpec {
  tagId: string;
  nominal: number;
  noiseStd?: number;
  units?: string;
  kind?: string;
}

export interface DynamicEquipmentSimulator {
  readonly kind: 'simulator_column' | 'simulator_cstr' | 'simulator_flowsheet';
  readonly availableFaults: string[];
  setFault(faultName: string): void;
  getFault(): string;
  step(): LiveTickSample;
}

export class BinaryDistillationSimulator implements DynamicEquipmentSimulator {
  readonly kind = 'simulator_column' as const;
  readonly availableFaults = [
    'Normal',
    'Column_Flooding',
    'Reboiler_Fouling',
    'Feed_Comp_Disturbance',
    'Reflux_Pump_Trip',
    'Tray_Sensor_Freeze',
  ];

  private rng: SeededRandom;
  private minute = 0;
  private activeFault = 'Normal';
  private faultAge = 0;

  // Dynamic state variables
  private tTop = 68.5;
  private tMid = 89.2;
  private tBot = 112.6;
  private deltaP = 22.4;
  private lDrum = 52.0;
  private lSump = 54.0;
  private tcOp = 52.0;
  private tcIntegral = 52.0;
  private purityTop = 98.3;
  private impurityBot = 2.8;
  private frozenTT202: number | null = null;

  constructor(seed = 202612) {
    this.rng = new SeededRandom(seed);
  }

  setFault(faultName: string): void {
    const clean = this.availableFaults.includes(faultName) ? faultName : 'Normal';
    if (clean !== this.activeFault) {
      this.activeFault = clean;
      this.faultAge = 0;
      this.frozenTT202 = clean === 'Tray_Sensor_Freeze' ? this.tMid : null;
    }
  }

  getFault(): string {
    return this.activeFault;
  }

  step(): LiveTickSample {
    this.minute += 1;
    if (this.activeFault !== 'Normal') this.faultAge += 1;
    const ramp = Math.min(1, this.faultAge / 18);

    // Feed flow with slight upstream oscillation
    const feedFlow = 5240 + 45 * Math.sin(this.minute / 15) + this.rng.normal(0, 18);

    // Reflux flow (collapses on Reflux_Pump_Trip)
    const refluxTarget =
      this.activeFault === 'Reflux_Pump_Trip'
        ? 5320 * (1 - 0.58 * ramp)
        : 5320 + 0.35 * (feedFlow - 5240);
    const refluxFlow = Math.max(800, refluxTarget + this.rng.normal(0, 22));

    // Reboiler fouling reduces effective heat-transfer efficiency -> controller winds up OP
    const foulingEff = this.activeFault === 'Reboiler_Fouling' ? 1 - 0.32 * ramp : 1.0;
    const feedHeavyShift = this.activeFault === 'Feed_Comp_Disturbance' ? 4.2 * ramp : 0.0;
    const floodingSeverity = this.activeFault === 'Column_Flooding' ? ramp : 0.0;

    // PI Reboiler temperature controller (P + I with anti-windup) targeting Bottoms Temp = 112.6 C
    const errBot = 112.6 - this.tBot;
    const kpBot = 1.6;
    const kiBot = 0.55;
    this.tcIntegral = Math.max(
      12,
      Math.min(
        98,
        this.tcIntegral + kiBot * errBot + (this.activeFault === 'Reboiler_Fouling' ? 1.4 * ramp : 0)
      )
    );
    this.tcOp = Math.max(
      12,
      Math.min(98, this.tcIntegral + kpBot * errBot + this.rng.normal(0, 0.25))
    );
    const reboilerSteam = Math.max(
      900,
      1850 * (this.tcOp / 52.0) * (this.activeFault === 'Reboiler_Fouling' ? 1 + 0.16 * ramp : 1) +
        this.rng.normal(0, 14)
    );
    const effectiveDuty = reboilerSteam * foulingEff;

    // Coupled tray temperature dynamics
    const tBotTarget =
      112.6 +
      0.011 * (effectiveDuty - 1850) +
      0.85 * feedHeavyShift -
      5.5 * (1 - foulingEff) -
      1.8 * floodingSeverity;
    this.tBot = 0.78 * this.tBot + 0.22 * tBotTarget + this.rng.normal(0, 0.18);

    const tMidTarget =
      89.2 +
      0.48 * (this.tBot - 112.6) -
      0.0022 * (refluxFlow - 5320) +
      0.95 * feedHeavyShift +
      2.6 * floodingSeverity;
    this.tMid = 0.76 * this.tMid + 0.24 * tMidTarget + this.rng.normal(0, 0.22);

    const tTopTarget =
      68.5 +
      0.32 * (this.tMid - 89.2) -
      0.0034 * (refluxFlow - 5320) +
      3.8 * floodingSeverity;
    this.tTop = 0.74 * this.tTop + 0.26 * tTopTarget + this.rng.normal(0, 0.16);

    // Column differential pressure (climbs sharply during Flooding)
    const dpTarget =
      22.4 +
      0.004 * (reboilerSteam - 1850) +
      19.5 * floodingSeverity +
      (floodingSeverity > 0.3 ? 1.6 * Math.sin(this.minute * 1.4) : 0);
    this.deltaP = Math.max(8, 0.72 * this.deltaP + 0.28 * dpTarget + this.rng.normal(0, 0.35));

    // Levels (Drum rises if reflux pump trips; Sump rises & oscillates during flooding)
    const drumTarget =
      52.0 +
      (this.activeFault === 'Reflux_Pump_Trip' ? 34.0 * ramp : 0) -
      6.0 * floodingSeverity;
    this.lDrum = Math.max(5, Math.min(98, 0.8 * this.lDrum + 0.2 * drumTarget + this.rng.normal(0, 0.45)));

    const sumpTarget =
      54.0 + 26.0 * floodingSeverity + (this.activeFault === 'Reboiler_Fouling' ? 8.5 * ramp : 0);
    this.lSump = Math.max(5, Math.min(98, 0.8 * this.lSump + 0.2 * sumpTarget + this.rng.normal(0, 0.45)));

    // Distillate purity & Bottoms impurity analyzers
    const topPurityTarget =
      98.3 -
      0.62 * Math.max(0, this.tTop - 68.5) -
      3.8 * floodingSeverity -
      0.28 * feedHeavyShift;
    this.purityTop = Math.max(
      82,
      Math.min(99.9, 0.75 * this.purityTop + 0.25 * topPurityTarget + this.rng.normal(0, 0.08))
    );

    const botImpTarget =
      2.8 +
      0.55 * Math.max(0, 112.6 - this.tBot) +
      0.65 * feedHeavyShift +
      2.4 * floodingSeverity;
    this.impurityBot = Math.max(
      0.2,
      Math.min(18, 0.75 * this.impurityBot + 0.25 * botImpTarget + this.rng.normal(0, 0.09))
    );

    const reportedTT202 =
      this.activeFault === 'Tray_Sensor_Freeze' && this.frozenTT202 !== null
        ? this.frozenTT202
        : this.tMid;

    return {
      timestamp: new Date().toISOString(),
      simMinute: this.minute,
      fault: this.activeFault,
      tags: {
        timestamp_min: this.minute,
        'FT-201': roundTo(feedFlow, 2),
        'PT-201': roundTo(this.deltaP, 3),
        'TT-201': roundTo(this.tTop, 3),
        'TT-202': roundTo(reportedTT202, 3),
        'TT-203': roundTo(this.tBot, 3),
        'LT-201': roundTo(this.lDrum, 2),
        'FT-202': roundTo(refluxFlow, 2),
        'AT-201': roundTo(this.purityTop, 3),
        'FT-203': roundTo(reboilerSteam, 2),
        'TC-201.OP': roundTo(this.tcOp, 2),
        'LT-202': roundTo(this.lSump, 2),
        'AT-202': roundTo(this.impurityBot, 3),
        fault_label: this.activeFault,
      },
    };
  }
}

export class ExothermicCstrLiveSimulator implements DynamicEquipmentSimulator {
  readonly kind = 'simulator_cstr' as const;
  readonly availableFaults = [
    'Normal',
    'Jacket_Fouling',
    'Cooling_Valve_Stuck',
    'Feed_Temp_Disturbance',
    'Level_Sensor_Drift',
  ];

  private rng: SeededRandom;
  private minute = 0;
  private activeFault = 'Normal';
  private faultAge = 0;

  private tt101 = 350.0;
  private tt102 = 316.8;
  private lt101 = 60.0;
  private tcOp = 50.0;
  private tcIntegral = 50.0;
  private lcOp = 50.0;
  private levelBias = 0.0;

  constructor(seed = 202611) {
    this.rng = new SeededRandom(seed);
  }

  setFault(faultName: string): void {
    const clean = this.availableFaults.includes(faultName) ? faultName : 'Normal';
    if (clean !== this.activeFault) {
      this.activeFault = clean;
      this.faultAge = 0;
      if (clean === 'Normal') {
        this.levelBias = 0;
        this.tcIntegral = 50.0;
      }
    }
  }

  getFault(): string {
    return this.activeFault;
  }

  step(): LiveTickSample {
    this.minute += 1;
    if (this.activeFault !== 'Normal') this.faultAge += 1;
    const ramp = Math.min(1, this.faultAge / 15);

    const ft101 = 100.0 + 1.4 * Math.sin(this.minute / 16) + this.rng.normal(0, 0.45);
    const feedDist = this.activeFault === 'Feed_Temp_Disturbance' ? 11.5 * ramp : 0;
    const foulingHeat = this.activeFault === 'Jacket_Fouling' ? 14.0 * ramp : 0;
    const valveStuckHeat = this.activeFault === 'Cooling_Valve_Stuck' ? 16.5 * ramp : 0;

    const ttTarget = 350.0 + 0.08 * (ft101 - 100) + feedDist + foulingHeat + valveStuckHeat;
    this.tt101 = 0.74 * this.tt101 + 0.26 * ttTarget + this.rng.normal(0, 0.28);

    // Direct-acting PI cooling controller: when TT-101 rises (including during Cooling_Valve_Stuck),
    // controller output TC-101.OP winds UP toward 98% demanding maximum cooling while physical FT-102 stays stuck.
    const errTemp = this.tt101 - 350.0;
    this.tcIntegral = Math.max(10, Math.min(98, this.tcIntegral + 0.9 * errTemp));
    this.tcOp = Math.max(
      10,
      Math.min(98, this.tcIntegral + 2.4 * errTemp + this.rng.normal(0, 0.35))
    );

    const ft102 =
      this.activeFault === 'Cooling_Valve_Stuck'
        ? 58.0 + this.rng.normal(0, 0.3)
        : Math.max(20, 80 + 0.48 * (this.tcOp - 50) - (this.activeFault === 'Jacket_Fouling' ? 14 * ramp : 0) + this.rng.normal(0, 0.4));

    const tjTarget = 316.8 + 0.58 * (this.tt101 - 350.0) - 0.11 * (ft102 - 80);
    this.tt102 = 0.75 * this.tt102 + 0.25 * tjTarget + this.rng.normal(0, 0.22);

    if (this.activeFault === 'Level_Sensor_Drift') {
      this.levelBias = Math.min(26, this.levelBias + 1.15);
    } else {
      this.levelBias = Math.max(0, this.levelBias - 2.0);
    }
    this.lt101 = Math.max(5, Math.min(99, 60.0 + 0.05 * (ft101 - 100) + this.levelBias + this.rng.normal(0, 0.32)));
    this.lcOp = Math.max(10, Math.min(95, 50.0 + 1.15 * (this.lt101 - 60.0) + this.rng.normal(0, 0.3)));

    const pt101 = 2.1 + 0.015 * (this.tt101 - 350.0) + this.rng.normal(0, 0.015);
    const at101 = Math.max(
      0.04,
      0.262 - 0.0082 * (this.tt101 - 350.0) + 0.0011 * (ft101 - 100) + this.rng.normal(0, 0.003)
    );

    return {
      timestamp: new Date().toISOString(),
      simMinute: this.minute,
      fault: this.activeFault,
      tags: {
        timestamp_min: this.minute,
        'TT-101': roundTo(this.tt101, 3),
        'TT-102': roundTo(this.tt102, 3),
        'LT-101': roundTo(this.lt101, 2),
        'FT-101': roundTo(ft101, 2),
        'FT-102': roundTo(ft102, 2),
        'PT-101': roundTo(pt101, 3),
        'AT-101': roundTo(at101, 4),
        'TC-101.OP': roundTo(this.tcOp, 2),
        'LC-101.OP': roundTo(this.lcOp, 2),
        fault_label: this.activeFault,
      },
    };
  }
}

/**
 * Generic Dynamic Equipment Twin Simulator for any imported Aspen Plus / HYSYS
 * flowsheet or custom P&ID. Uses each tag's steady-state operating point (nominal)
 * and evolves coupled first-order AR(1) dynamics + classroom fault injection.
 */
export class FlowsheetDynamicSimulator implements DynamicEquipmentSimulator {
  readonly kind = 'simulator_flowsheet' as const;
  readonly availableFaults = [
    'Normal',
    'Feed_Disturbance',
    'Sensor_Drift',
    'Valve_Stiction',
    'Fouling_Ramp',
    'Sensor_Freeze',
  ];

  private rng: SeededRandom;
  private minute = 0;
  private activeFault = 'Normal';
  private faultAge = 0;
  private readonly specs: Array<{
    tagId: string;
    nominal: number;
    noiseStd: number;
    category: 'temp' | 'pres' | 'flow' | 'other';
  }>;
  private stateVals: number[];
  private frozenPrimaryVal: number | null = null;

  constructor(customTags: CustomFlowsheetTagSpec[], seed = 202615) {
    this.rng = new SeededRandom(seed);
    const cleaned = customTags.filter((t) => t.tagId.trim().length > 0 && Number.isFinite(t.nominal));
    if (cleaned.length === 0) {
      throw new Error('FlowsheetDynamicSimulator requires at least one valid tag baseline.');
    }
    this.specs = cleaned.map((t) => {
      const idUpper = t.tagId.toUpperCase();
      const unitsLower = (t.units ?? '').toLowerCase();
      let category: 'temp' | 'pres' | 'flow' | 'other' = 'other';
      if (idUpper.startsWith('TT') || idUpper.includes('_T') || unitsLower.includes('c') || unitsLower === 'k') {
        category = 'temp';
      } else if (idUpper.startsWith('PT') || idUpper.includes('_P') || unitsLower.includes('bar') || unitsLower.includes('psi')) {
        category = 'pres';
      } else if (idUpper.startsWith('FT') || idUpper.includes('_F') || unitsLower.includes('kg/h') || unitsLower.includes('kmol')) {
        category = 'flow';
      }
      const defaultNoise = Math.max(Math.abs(t.nominal) * 0.006, 0.05);
      return {
        tagId: t.tagId.trim(),
        nominal: t.nominal,
        noiseStd: t.noiseStd !== undefined && t.noiseStd >= 0 ? t.noiseStd : defaultNoise,
        category,
      };
    });
    this.stateVals = this.specs.map((s) => s.nominal);
  }

  setFault(faultName: string): void {
    const clean = this.availableFaults.includes(faultName) ? faultName : 'Normal';
    if (clean !== this.activeFault) {
      this.activeFault = clean;
      this.faultAge = 0;
      this.frozenPrimaryVal = null;
    }
  }

  getFault(): string {
    return this.activeFault;
  }

  step(): LiveTickSample {
    this.minute += 1;
    this.faultAge += 1;

    const tags: Record<string, number | string | null> = {
      timestamp_min: this.minute,
    };

    const tau = 0.25; // first-order relaxation speed
    const ramp = Math.min(1, this.faultAge / 12);

    for (let i = 0; i < this.specs.length; i++) {
      const spec = this.specs[i];
      const scale = Math.max(Math.abs(spec.nominal), 1);
      let target = spec.nominal;

      if (this.activeFault === 'Feed_Disturbance') {
        const shift = spec.category === 'flow' ? 0.14 : spec.category === 'temp' ? 0.08 : 0.06;
        target = spec.nominal + scale * shift * ramp;
      } else if (this.activeFault === 'Sensor_Drift' && i === 0) {
        target = spec.nominal + scale * 0.015 * Math.min(this.faultAge, 20);
      } else if (this.activeFault === 'Valve_Stiction') {
        const oscAmp = spec.category === 'flow' || spec.category === 'pres' ? 0.1 : 0.04;
        target = spec.nominal + scale * oscAmp * Math.sin(this.faultAge * 0.65);
      } else if (this.activeFault === 'Fouling_Ramp') {
        const foulShift = spec.category === 'temp' ? 0.012 : 0.004;
        target = spec.nominal + scale * foulShift * Math.min(this.faultAge, 25);
      }

      const nextVal =
        this.stateVals[i] +
        tau * (target - this.stateVals[i]) +
        this.rng.normal(0, spec.noiseStd);
      this.stateVals[i] = nextVal;

      let emitted = nextVal;
      if (this.activeFault === 'Sensor_Freeze' && i === 0) {
        if (this.frozenPrimaryVal === null) this.frozenPrimaryVal = nextVal;
        emitted = this.frozenPrimaryVal;
      }
      tags[spec.tagId] = roundTo(emitted, 3);
    }

    tags.fault_label = this.activeFault;

    return {
      timestamp: new Date().toISOString(),
      simMinute: this.minute,
      fault: this.activeFault,
      tags,
    };
  }
}

