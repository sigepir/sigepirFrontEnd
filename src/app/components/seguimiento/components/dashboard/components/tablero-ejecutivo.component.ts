import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { SspV25FeaturesService, TableroDrillFilter } from '../../../core/api/ssp-v25-features.service';
import { SspAuthService } from '../../../core/auth/auth.service';
import { LayoutStore } from '../../../core/layout/layout.store';
import { SspDomainStore } from '../../cartera/data-access/ssp-domain.store';
import { formatMillions, isSegOk } from '../../cartera/domain/project-projection.rules';
import { ProyectoSsp, UnidadOperativa, UNIDADES_OPERATIVAS } from '../../cartera/models/ssp.models';
import { isActiveRisk, isCritRisk, nivelFromScore, scoreRisk } from '../../riesgos/domain/risk.rules';
import { IconComponent } from '../../shared/icons/icon.component';
import { IconName } from '../../shared/icons/icon-registry';
import { ExternalSourceBadgeComponent } from '../../shared/ui/external-source-badge/external-source-badge.component';

export type TableroKind = 'A' | 'B' | 'C';

interface SubTabCard<T extends string> {
  key: T;
  icon: IconName;
  title: string;
  subtitle: string;
}

@Component({
  selector: 'app-tablero-ejecutivo',
  standalone: true,
  imports: [FormsModule, IconComponent, ExternalSourceBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './tablero-ejecutivo.component.html',
})
export class TableroEjecutivoComponent {
  readonly store = inject(SspDomainStore);
  readonly v25 = inject(SspV25FeaturesService);
  readonly auth = inject(SspAuthService);
  private readonly layout = inject(LayoutStore);
  private readonly router = inject(Router);

  readonly activeTablero = signal<TableroKind>('A');
  readonly subTabA = signal<'inicio' | 'prio' | 'ejec' | 'par' | 'vmcs' | 'terr'>('inicio');
  readonly subTabB = signal<'inicio' | 'cad' | 'serv' | 'cal'>('inicio');
  readonly subTabC = signal<'inicio' | 'desf' | 'reg' | 'terr'>('inicio');
  readonly presentationMode = signal<boolean>(false);
  readonly selectedUo = signal<UnidadOperativa>('UTP');
  readonly responderQuery = signal<string>('');
  readonly unidades = UNIDADES_OPERATIVAS;
  readonly Math = Math;

  readonly externalBudgetSource = computed<{ source: string; updatedAt: string } | null>(() => {
    const ext = this.store
      .proyectos()
      .find(
        (p) =>
          p.fuentePresupuesto &&
          !['SSP', 'SSP_MVCS', 'SIGEPIR', 'SSCPI', 'LOCAL', 'PNSR_CAPTURA'].includes(
            p.fuentePresupuesto.toUpperCase()
          )
      );
    return ext?.fuentePresupuesto
      ? { source: ext.fuentePresupuesto, updatedAt: ext.fechaActualizacionPresupuesto ?? '' }
      : null;
  });

  private initializedForRole = '';

  readonly tabsA: ReadonlyArray<SubTabCard<'inicio' | 'prio' | 'ejec' | 'par' | 'vmcs' | 'terr'>> = [
    { key: 'inicio', icon: 'home', title: 'Inicio', subtitle: 'Responder y lo urgente' },
    { key: 'prio', icon: 'star', title: 'Prioridades de la gestión', subtitle: 'Priorizada, compromisos, contingencias' },
    { key: 'ejec', icon: 'bar-chart', title: 'Ejecución presupuestal', subtitle: 'Devengado frente a la meta' },
    { key: 'par', icon: 'pause-circle', title: 'Obras paralizadas', subtitle: 'Estado, causa y lugar' },
    { key: 'vmcs', icon: 'calendar', title: 'Compromisos ante el VMCS', subtitle: '¿Terminan a tiempo?' },
    { key: 'terr', icon: 'geo-alt', title: 'Territorio', subtitle: 'Por departamento' },
  ];

  readonly tabsB: ReadonlyArray<SubTabCard<'inicio' | 'cad' | 'serv' | 'cal'>> = [
    { key: 'inicio', icon: 'bar-chart', title: 'Unidades y Presupuesto', subtitle: 'PIM, devengado y registro' },
    { key: 'cad', icon: 'trend-up', title: 'Cadena de valor', subtitle: 'Etapas de la cartera' },
    { key: 'serv', icon: 'people', title: 'Servicio y beneficiarios', subtitle: 'Población y conexiones' },
    { key: 'cal', icon: 'shield-check', title: 'Calidad del dato', subtitle: 'Completitud SSP y registros' },
  ];

  readonly tabsC: ReadonlyArray<SubTabCard<'inicio' | 'desf' | 'reg' | 'terr'>> = [
    { key: 'inicio', icon: 'bell', title: 'Alerta temprana', subtitle: 'Cartera de la unidad' },
    { key: 'desf', icon: 'alert-triangle', title: 'Desfase físico vs. financiero', subtitle: 'Desviaciones significativas' },
    { key: 'reg', icon: 'clipboard-check', title: 'Cumplimiento semanal', subtitle: 'Por especialista responsable' },
    { key: 'terr', icon: 'geo-alt', title: 'Territorio', subtitle: 'Distribución regional' },
  ];

  constructor() {
    effect(() => {
      const me = this.auth.currentUser();
      const roleKey = `${me.id}|${me.rol}|${me.area}`;
      if (roleKey === this.initializedForRole) return;
      this.initializedForRole = roleKey;

      if (me.rol === 'upp') {
        this.activeTablero.set('B');
      } else if (me.rol === 'jefe') {
        this.activeTablero.set('C');
        if (me.area === 'UTP' || me.area === 'PIASAR' || me.area === 'AMAZONÍA RURAL') {
          this.selectedUo.set(me.area);
          this.store.uoFilter.set(me.area);
        }
      } else {
        this.activeTablero.set('A');
      }
    });
  }

  /** Los jefes de unidad solo ven el Tablero C (su unidad); DE, UPP, Admin y Lectura pueden cambiar entre A, B y C */
  readonly canSwitchTableros = computed<boolean>(() => !this.auth.isJefe());

  readonly anioFiscal = computed(() => (this.auth.fechaCorte() || '').slice(0, 4) || String(new Date().getFullYear()));

  readonly corteFormatted = computed<string>(() => {
    const raw = this.auth.fechaCorte();
    if (!raw || raw.length < 10) return raw || '—';
    const [y, m, d] = raw.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  });

  readonly scopedProjects = computed<ProyectoSsp[]>(() => {
    const uo = this.auth.isJefe() ? this.auth.currentUser().area : this.store.uoFilter();
    const list = this.v25.projectsEnriched();
    return uo && (uo === 'UTP' || uo === 'PIASAR' || uo === 'AMAZONÍA RURAL')
      ? list.filter((p) => p.uo === uo)
      : list;
  });

  readonly metrics = computed(() => {
    const projs = this.scopedProjects();
    const segs = this.store.seguimientos();
    const risks = this.store.riesgos();
    const params = this.store.parametros();
    const dtb = this.v25.destrabeMap();

    const invTotal = projs.reduce((acc, p) => acc + (p.inv || 0), 0);
    const pimTotal = projs.reduce((acc, p) => acc + (p.pim || 0), 0);
    const devTotal = projs.reduce((acc, p) => acc + (p.dev || 0), 0);
    const pctFin = pimTotal > 0 ? Math.round((devTotal / pimTotal) * 1000) / 10 : 0;
    const conPim = projs.filter((p) => (p.pim || 0) > 0).length;
    const enEjecucion = projs.filter((p) => p.etapa === 'Ejecución de obra').length;

    const paralizadas = projs.filter(
      (p) => (dtb[p.cui]?.es || p.eo || (p.par ? 'Paralizada' : '')) === 'Paralizada',
    );
    const reactivadas = projs.filter((p) => (dtb[p.cui]?.es || p.eo) === 'Reactivada');
    const destrabadas = projs.filter((p) => (dtb[p.cui]?.es || p.eo) === 'Destrabada');
    const culm2026 = projs.filter((p) => p.culm === 'Sí');
    const sinSeg = projs.filter((p) => !isSegOk(p, segs));

    const cuiSet = new Set(projs.map((p) => p.cui));
    const activeRisks = risks.filter((r) => isActiveRisk(r) && cuiSet.has(r.cui));
    const altosCrit = activeRisks.filter((r) => {
      const n = nivelFromScore(scoreRisk(r, params), params);
      return n === 'ALTA' || isCritRisk(r, params);
    });

    const critAlerts = this.store.visibleAlertas().filter((a) => a.sev === 'Crítica');
    const openComps = this.store.compromisos().filter((c) => cuiSet.has(c.cui) && c.est !== 'Cumplido');

    const vmcsList = projs.filter((p) => Boolean(p.pri));
    const vmcsComp = vmcsList.filter((p) => p.pri === 'Compromiso').length;
    const vmcsCont = vmcsList.filter((p) => p.pri === 'Contingencia').length;
    const vmcsCulm = vmcsList.filter((p) => (p.fis ?? 0) >= 100 || /culmin|liquid/i.test(p.estado)).length;

    const corteMonth = Math.max(1, Number((this.auth.fechaCorte() || '').slice(5, 7)) || new Date().getMonth() + 1);
    const ritmoAnual = Math.min(pimTotal, (devTotal / corteMonth) * 12);
    const ritmoPct = pimTotal > 0 ? Math.round((ritmoAnual / pimTotal) * 1000) / 10 : 0;
    const saldoParalizadas = paralizadas.reduce((acc, p) => acc + Math.max(0, (p.pim || 0) - (p.dev || 0)), 0);
    const conDestrabe = Math.min(pimTotal, ritmoAnual + saldoParalizadas * 0.7);
    const destrabePct = pimTotal > 0 ? Math.round((conDestrabe / pimTotal) * 1000) / 10 : 0;
    const fichasTecnicas = projs.filter((p) => p.etapa === 'Ficha técnica').length;
    const expedientesTecnicos = projs.filter((p) => p.etapa === 'Expediente técnico').length;

    return {
      total: projs.length,
      enEjecucion,
      fichasTecnicas,
      expedientesTecnicos,
      conPim,
      invFmt: formatMillions(invTotal),
      pimFmt: formatMillions(pimTotal),
      devFmt: formatMillions(devTotal),
      ritmoFmt: formatMillions(ritmoAnual),
      ritmoPct,
      destrabeFmt: formatMillions(conDestrabe),
      destrabePct,
      pctFin,
      paralizadas: paralizadas.length,
      reactivadas: reactivadas.length,
      destrabadas: destrabadas.length,
      culm2026: culm2026.length,
      sinSeg: sinSeg.length,
      cumplSegPct: projs.length ? Math.round(((projs.length - sinSeg.length) / projs.length) * 100) : 100,
      altosCrit: altosCrit.length,
      critAlerts: critAlerts.length,
      openComps: openComps.length,
      vmcsCount: vmcsList.length,
      vmcsComp,
      vmcsCont,
      vmcsCulm,
      benefTotal: projs.reduce((a, p) => a + (p.benef || 0), 0),
      conexTotal: projs.reduce((a, p) => a + (p.conex || 0), 0),
    };
  });

  readonly responderHits = computed<ProyectoSsp[]>(() => {
    const q = this.responderQuery().trim().toLowerCase();
    if (q.length < 2) return [];
    return this.scopedProjects()
      .filter((p) =>
        `${p.cui} ${p.corto} ${p.nombre} ${p.dep} ${p.prov} ${p.dist}`.toLowerCase().includes(q),
      )
      .slice(0, 6);
  });

  readonly topDepartments = computed(() =>
    this.territorialRows().slice(0, 6).map((r) => r.dep)
  );

  readonly resumenCorteText = computed<string>(() => {
    const m = this.metrics();
    const uoLabel = this.store.uoFilter()
      ? this.auth.formatAreaLabel(this.store.uoFilter())
      : 'toda la cartera del PNSR';
    return (
      `Corte al ${this.corteFormatted()} (${uoLabel}): ${m.total} inversiones por ${m.invFmt} (${m.enEjecucion} en ejecución de obra). ` +
      `Ejecución presupuestal ${this.anioFiscal()}: ${m.pctFin} % del PIM (${m.devFmt} de ${m.pimFmt}); proyección al ritmo del año: ${m.ritmoPct} % (${m.ritmoFmt}). ` +
      `Obras paralizadas: ${m.paralizadas} (${m.destrabadas} destrabadas, ${m.reactivadas} reactivadas). ` +
      `Compromisos ante el VMCS: ${m.vmcsCulm} culminados de ${m.vmcsCount}.`
    );
  });

  readonly attentionTop5 = computed(() => {
    const risks = this.store.riesgos();
    const params = this.store.parametros();
    return this.scopedProjects()
      .map((p) => {
        const pRisks = risks.filter((r) => r.cui === p.cui && isActiveRisk(r));
        const maxScore = pRisks.reduce((m, r) => Math.max(m, scoreRisk(r, params)), 0);
        const hasCrit = pRisks.some((r) => isCritRisk(r, params));
        const atraso = p.prog != null && p.fis != null ? Math.max(0, p.prog - p.fis) : 0;
        const motivos: string[] = [];
        if (hasCrit) motivos.push('Riesgo crítico');
        if (p.par) motivos.push('Obra paralizada');
        if (atraso > 10) motivos.push(`Atraso físico de ${atraso.toFixed(0)} pts`);
        return { p, maxScore, hasCrit, atraso, motivos, score: (hasCrit ? 100 : 0) + (p.par ? 60 : 0) + maxScore * 10 + atraso };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);
  });

  readonly uoBreakdown = computed(() => {
    const projs = this.v25.projectsEnriched();
    const segs = this.store.seguimientos();
    return UNIDADES_OPERATIVAS.map((uo) => {
      const sub = projs.filter((p) => p.uo === uo);
      const pim = sub.reduce((a, p) => a + (p.pim || 0), 0);
      const dev = sub.reduce((a, p) => a + (p.dev || 0), 0);
      const ok = sub.filter((p) => isSegOk(p, segs)).length;
      const par = sub.filter((p) => p.par).length;
      const benef = sub.reduce((a, p) => a + (p.benef || 0), 0);
      const conex = sub.reduce((a, p) => a + (p.conex || 0), 0);
      return {
        uo,
        label: this.auth.formatAreaLabel(uo),
        count: sub.length,
        pimFmt: formatMillions(pim),
        devFmt: formatMillions(dev),
        devPct: pim > 0 ? Math.round((dev / pim) * 100) : 0,
        segPct: sub.length > 0 ? Math.round((ok / sub.length) * 100) : 100,
        par,
        benef,
        conex,
      };
    });
  });

  readonly territorialRows = computed(() => {
    const map = new Map<string, { dep: string; count: number; pim: number; dev: number; par: number }>();
    for (const p of this.scopedProjects()) {
      const dep = p.dep || 'Sin departamento';
      const cur = map.get(dep) ?? { dep, count: 0, pim: 0, dev: 0, par: 0 };
      cur.count++;
      cur.pim += p.pim || 0;
      cur.dev += p.dev || 0;
      if (p.par) cur.par++;
      map.set(dep, cur);
    }
    return Array.from(map.values())
      .map((r) => ({
        ...r,
        pimFmt: formatMillions(r.pim),
        devPct: r.pim > 0 ? Math.round((r.dev / r.pim) * 100) : 0,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 14);
  });

  readonly vmcsProjects = computed(() =>
    this.scopedProjects().filter((p) => Boolean(p.pri)).slice(0, 15),
  );

  readonly cadenaValor = computed(() => {
    const projs = this.scopedProjects();
    const total = Math.max(1, projs.length);
    const preferredOrder = [
      'Ficha técnica',
      'Expediente técnico',
      'Ejecución de obra',
      'Obra (expediente de saldo)',
      'Obra (saldo)',
      'Destrabe',
      'Cierre',
    ];
    const counts = new Map<string, number>();
    for (const p of projs) {
      const label = (p.etapa || 'Sin etapa').trim();
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    const orderedKeys = [
      ...preferredOrder.filter((k) => counts.has(k) || preferredOrder.indexOf(k) < 5),
      ...Array.from(counts.keys())
        .filter((k) => !preferredOrder.includes(k))
        .sort((a, b) => a.localeCompare(b, 'es')),
    ];
    return orderedKeys.map((label) => {
      const count = counts.get(label) ?? 0;
      return { label, count, pct: Math.round((count / total) * 100) };
    });
  });

  readonly dataQualityStats = computed(() => {
    const projs = this.scopedProjects();
    const total = Math.max(1, projs.length);
    const items: Array<{ label: string; count: number; route: string; drill?: TableroDrillFilter }> = [
      { label: 'Sin coordenadas geográficas', count: projs.filter((p) => p.lat == null || p.lng == null).length, route: '/seguimiento/cartera' },
      { label: 'Sin avance físico registrado', count: projs.filter((p) => p.fis == null).length, route: '/seguimiento/cartera' },
      { label: 'Sin registrador asignado', count: projs.filter((p) => !p.asig).length, route: '/seguimiento/equipo' },
      { label: 'Sin hitos registrados', count: projs.filter((p) => !p.hitos?.length).length, route: '/seguimiento/cartera' },
      { label: 'Sin beneficiarios registrados', count: projs.filter((p) => !p.benef).length, route: '/seguimiento/cartera' },
    ];
    return items.map((i) => ({ ...i, pct: Math.round((i.count / total) * 100) }));
  });

  private getCumulativeFinancialPct(p: ProyectoSsp): number | null {
    const devAc = p.ssp?.devengadoAcumulado ?? p.dev;
    if (p.inv > 0 && devAc != null) {
      return Math.min(100, Math.max(0, Math.round((devAc / p.inv) * 100)));
    }
    if (p.pim > 0) {
      return Math.min(100, Math.max(0, Math.round((p.dev / p.pim) * 100)));
    }
    return null;
  }

  /** S-54: Desfase físico acumulado vs financiero acumulado sobre costo actualizado (SSI-MEF) */
  readonly desfaseRows = computed(() => {
    const uo = this.selectedUo();
    const thr = this.v25.dfPctThreshold();
    return this.v25
      .projectsEnriched()
      .filter((p) => p.uo === uo && p.fis != null)
      .map((p) => {
        const finPct = this.getCumulativeFinancialPct(p);
        if (finPct === null) return null;
        const diff = Math.round((p.fis ?? 0) - finPct);
        return { p, fis: p.fis ?? 0, finPct, diff, absDiff: Math.abs(diff) };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null && x.absDiff >= thr)
      .sort((a, b) => b.absDiff - a.absDiff)
      .slice(0, 12);
  });

  /** 1. Tendencia mensual real de avance financiero (solo a partir de puntos reales en p.cv) */
  readonly monthlyDevTrend = computed(() => {
    const byYm = new Map<string, { sumFin: number; count: number }>();
    for (const p of this.scopedProjects()) {
      for (const pt of p.cv ?? []) {
        if (!pt.f || pt.f.length < 7 || pt.fin == null) continue;
        const ym = pt.f.slice(0, 7);
        const cur = byYm.get(ym) ?? { sumFin: 0, count: 0 };
        cur.sumFin += pt.fin;
        cur.count++;
        byYm.set(ym, cur);
      }
    }
    const sorted = Array.from(byYm.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-12)
      .map(([ym, v]) => ({
        ym,
        label: ym.slice(5, 7) + '/' + ym.slice(2, 4),
        pct: Math.round((v.sumFin / Math.max(1, v.count)) * 10) / 10,
      }));
    if (sorted.length < 2) {
      return { points: [] as Array<{ ym: string; label: string; pct: number; x: number; y: number }>, polyline: '', areaPath: '' };
    }
    const padL = 36;
    const padR = 16;
    const padT = 16;
    const padB = 26;
    const w = 520 - padL - padR;
    const h = 160 - padT - padB;
    const pts = sorted.map((s, idx) => {
      const x = padL + (sorted.length === 1 ? w / 2 : (idx / (sorted.length - 1)) * w);
      const y = padT + h - (Math.min(100, Math.max(0, s.pct)) / 100) * h;
      return { ...s, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
    });
    const polyline = pts.map((p) => `${p.x},${p.y}`).join(' ');
    const baseY = padT + h;
    const areaPath = `M ${pts[0].x} ${baseY} L ${pts.map((p) => `${p.x} ${p.y}`).join(' L ')} L ${pts[pts.length - 1].x} ${baseY} Z`;
    return { points: pts, polyline, areaPath };
  });

  /** 2. Donut SVG real de estado de obras paralizadas / destrabadas / reactivadas */
  readonly paralizadasDonut = computed(() => {
    const m = this.metrics();
    const total = m.paralizadas + m.destrabadas + m.reactivadas;
    const r = 42;
    const circ = 2 * Math.PI * r;
    if (total === 0) {
      return { total: 0, circ, segments: [] as Array<{ label: string; count: number; pct: number; color: string; dash: string; offset: number }> };
    }
    const raw = [
      { label: 'Paralizadas', count: m.paralizadas, color: 'var(--color-rojo-nacional)' },
      { label: 'Destrabadas', count: m.destrabadas, color: 'var(--color-azul-institucional)' },
      { label: 'Reactivadas', count: m.reactivadas, color: 'var(--color-verde-eficiencia-dark)' },
    ];
    let acc = 0;
    const segments = raw
      .filter((s) => s.count > 0)
      .map((s) => {
        const len = (s.count / total) * circ;
        const offset = -acc;
        acc += len;
        return {
          ...s,
          pct: Math.round((s.count / total) * 100),
          dash: `${len.toFixed(2)} ${(circ - len).toFixed(2)}`,
          offset: Math.round(offset * 100) / 100,
        };
      });
    return { total, circ, segments };
  });

  /** 3. Dispersión SVG real Físico vs. Financiero (Tablero C - Desfase) */
  readonly scatterChart = computed(() => {
    const uo = this.selectedUo();
    const thr = this.v25.dfPctThreshold();
    const padL = 38;
    const padR = 16;
    const padT = 14;
    const padB = 28;
    const w = 480 - padL - padR;
    const h = 210 - padT - padB;
    const toX = (finPct: number) => Math.round((padL + (Math.min(100, Math.max(0, finPct)) / 100) * w) * 10) / 10;
    const toY = (fisPct: number) => Math.round((padT + h - (Math.min(100, Math.max(0, fisPct)) / 100) * h) * 10) / 10;

    const points = this.v25
      .projectsEnriched()
      .filter((p) => p.uo === uo && p.fis != null)
      .map((p) => {
        const finPct = this.getCumulativeFinancialPct(p);
        if (finPct === null) return null;
        const fisPct = Math.min(100, Math.max(0, Math.round(p.fis ?? 0)));
        const diff = fisPct - finPct;
        const isAlert = Math.abs(diff) >= thr;
        return {
          cui: p.cui,
          corto: p.nombre || p.corto || p.cui,
          finPct,
          fisPct,
          diff,
          isAlert,
          cx: toX(finPct),
          cy: toY(fisPct),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    // Banda de tolerancia ±thr alrededor de la diagonal Y = X
    const bandPoints = [
      `${toX(0)},${toY(Math.min(100, thr))}`,
      `${toX(Math.max(0, 100 - thr))},${toY(100)}`,
      `${toX(100)},${toY(100)}`,
      `${toX(100)},${toY(Math.max(0, 100 - thr))}`,
      `${toX(Math.min(100, thr))},${toY(0)}`,
      `${toX(0)},${toY(0)}`,
    ].join(' ');

    return {
      points,
      bandPoints,
      diag: { x1: toX(0), y1: toY(0), x2: toX(100), y2: toY(100) },
      thr,
    };
  });

  readonly regComplianceRows = computed(() => {
    const uo = this.selectedUo();
    const projs = this.v25.projectsEnriched().filter((p) => p.uo === uo);
    const segs = this.store.seguimientos();
    const userById = new Map(this.v25.teamUsers().map((u) => [u.id, u.nombre]));
    const map = new Map<string, { nombre: string; total: number; alDia: number }>();

    for (const p of projs) {
      const key = p.asig || '__unassigned__';
      const nombre = p.asig ? userById.get(p.asig) || `Usuario #${p.asig}` : 'Sin asignar';
      const cur = map.get(key) ?? { nombre, total: 0, alDia: 0 };
      cur.total++;
      if (isSegOk(p, segs)) cur.alDia++;
      map.set(key, cur);
    }

    return Array.from(map.values())
      .map((r) => ({ ...r, pct: r.total > 0 ? Math.round((r.alDia / r.total) * 100) : 0 }))
      .sort((a, b) => b.total - a.total);
  });

  /** S-51: 8 tarjetas resumen de la unidad seleccionada en Tablero C */
  readonly unitMetricsC = computed(() => {
    const uo = this.selectedUo();
    const projs = this.v25.projectsEnriched().filter((p) => p.uo === uo);
    const segs = this.store.seguimientos();
    const risks = this.store.riesgos();
    const params = this.store.parametros();
    const cuiSet = new Set(projs.map((p) => p.cui));
    const pim = projs.reduce((a, p) => a + (p.pim || 0), 0);
    const dev = projs.reduce((a, p) => a + (p.dev || 0), 0);
    const enEjec = projs.filter((p) => p.etapa === 'Ejecución de obra').length;
    const par = projs.filter((p) => p.par).length;
    const atrasadas = projs.filter((p) => p.fis != null && p.prog != null && p.prog - p.fis > 10).length;
    const sinSeg = projs.filter((p) => !isSegOk(p, segs)).length;
    const altosCrit = risks.filter((r) => isActiveRisk(r) && cuiSet.has(r.cui) && (isCritRisk(r, params) || nivelFromScore(scoreRisk(r, params), params) === 'ALTA')).length;
    const vmcs = projs.filter((p) => Boolean(p.pri)).length;
    return [
      { label: 'Inversiones', value: String(projs.length), sub: `${enEjec} en ejecución`, cls: 'text-gris-estructura' },
      { label: 'Avance financiero', value: `${pim > 0 ? Math.round((dev / pim) * 100) : 0} %`, sub: `${formatMillions(dev)} de ${formatMillions(pim)}`, cls: 'text-azul-institucional' },
      { label: 'Paralizadas', value: String(par), sub: 'Requieren destrabe', cls: par > 0 ? 'text-rojo-nacional' : 'text-risk-low-text' },
      { label: 'Atrasadas (>10 pts)', value: String(atrasadas), sub: 'Brecha físico vs prog.', cls: atrasadas > 0 ? 'text-risk-mid-text' : 'text-risk-low-text' },
      { label: 'Riesgos alto/crítico', value: String(altosCrit), sub: 'Activos en la unidad', cls: altosCrit > 0 ? 'text-rojo-nacional' : 'text-risk-low-text' },
      { label: 'Sin registro semanal', value: String(sinSeg), sub: `de ${projs.length} proyectos`, cls: sinSeg > 0 ? 'text-risk-mid-text' : 'text-risk-low-text' },
      { label: 'Compromisos VMCS', value: String(vmcs), sub: 'Cartera priorizada', cls: 'text-gris-estructura' },
      { label: 'Desfase ≥ umbral', value: String(this.desfaseRows().length), sub: `Umbral ${this.v25.dfPctThreshold()} pts`, cls: 'text-gris-estructura' },
    ];
  });

  /** S-52: Top 5 proyectos de alerta temprana con señal y fuente */
  readonly unitAlertTop5 = computed(() => {
    const uo = this.selectedUo();
    const segs = this.store.seguimientos();
    const risks = this.store.riesgos();
    const params = this.store.parametros();
    return this.v25
      .projectsEnriched()
      .filter((p) => p.uo === uo)
      .map((p) => {
        const pRisks = risks.filter((r) => r.cui === p.cui && isActiveRisk(r));
        const hasCrit = pRisks.some((r) => isCritRisk(r, params));
        const atraso = p.prog != null && p.fis != null ? Math.max(0, p.prog - p.fis) : 0;
        const sinSeg = !isSegOk(p, segs);
        let senal = 'En seguimiento regular';
        let fuente = 'SSP';
        let peso = 0;
        if (hasCrit) { senal = 'Riesgo crítico activo'; fuente = 'SIGEPIR'; peso = 100; }
        else if (p.par) { senal = 'Obra paralizada'; fuente = 'SSP / Destrabe'; peso = 80; }
        else if (atraso > 10) { senal = `Atraso físico (-${atraso.toFixed(0)} pts)`; fuente = 'SSP'; peso = 50 + atraso; }
        else if (sinSeg) { senal = 'Sin registro semanal'; fuente = 'SIGEPIR'; peso = 20; }
        return { p, senal, fuente, peso };
      })
      .filter((x) => x.peso > 0)
      .sort((a, b) => b.peso - a.peso)
      .slice(0, 5);
  });

  copyResumenCorte(): void {
    const text = this.resumenCorteText();
    if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
      navigator.clipboard
        .writeText(text)
        .then(() => this.layout.showToast('Resumen del corte copiado', 'success'))
        .catch(() => this.fallbackCopyText(text));
      return;
    }
    this.fallbackCopyText(text);
  }

  private fallbackCopyText(text: string): void {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      this.layout.showToast('Resumen del corte copiado', 'success');
    } catch {
      this.layout.showToast('No se pudo copiar el resumen', 'warning');
    }
  }

  setUoScope(uo: '' | UnidadOperativa): void {
    if (this.auth.isJefe()) return;
    this.store.uoFilter.set(uo);
    if (uo) this.selectedUo.set(uo);
  }

  drillTo(route: string, filter?: TableroDrillFilter): void {
    if (filter) {
      this.v25.pendingDrillFilter.set(filter);
    }
    this.router.navigate([route]);
  }

  openProject(cui: string, tab = 'res'): void {
    this.layout.openDrawer({ kind: 'proj', key: cui, label: `Proyecto ${cui}`, cui, tab });
  }
}
