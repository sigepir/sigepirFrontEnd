import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { VerificacionDocumentoApiDto } from '../../../core/api/sscpi-api.models';
import { SspAuthService } from '../../../core/auth/auth.service';
import { LayoutStore } from '../../../core/layout/layout.store';
import { IconComponent } from '../../shared/icons/icon.component';
import { ProjectPickerComponent } from '../../shared/ui/project-picker/project-picker.component';
import { HttpProyectosRepository } from '../../cartera/data-access/http-proyectos.repository';
import { SspDomainStore } from '../../cartera/data-access/ssp-domain.store';
import { ExportKindCode, ExportTraceItem } from '../../cartera/models/ssp.models';
import {
  buildAmEjecutiva,
  buildAmPlainText,
  buildAmRiesgos,
  buildExcelReportSpec,
} from '../domain/ayuda-memoria.builder';

const EXPORT_KIND_LABELS: Record<ExportKindCode, string> = {
  AME: 'Ayuda memoria ejecutiva',
  AMR: 'Ayuda memoria de riesgos',
  CAR: 'Reporte en Excel',
  MRZ: 'Matriz de riesgos en Excel',
  MIR: 'Cifras MIRA en Excel',
};

@Component({
  selector: 'app-reportes-page',
  standalone: true,
  imports: [RouterLink, IconComponent, ProjectPickerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-4.5 w-full min-w-0' },
  templateUrl: './reportes-page.component.html',
  styleUrl: './reportes-page.component.css',
})
export class ReportesPageComponent {
  readonly store = inject(SspDomainStore);
  readonly auth = inject(SspAuthService);
  readonly layout = inject(LayoutStore);
  private readonly httpRepo = inject(HttpProyectosRepository, { optional: true });

  readonly selectedCui = signal<string>('');
  readonly amType = signal<'ej' | 'rg'>('ej');
  readonly verifyCode = signal<string>('');
  readonly verifyResult = signal<ExportTraceItem | false | null>(null);
  readonly verifyMeta = signal<VerificacionDocumentoApiDto | null>(null);
  readonly exportingKey = signal<string | null>(null);
  readonly verifying = signal<boolean>(false);

  readonly scopeLabel = computed(() =>
    this.auth.isRegistrador()
      ? 'de ' + this.auth.formatAreaLabel(this.auth.currentUser().area)
      : 'de todo el PNSR'
  );

  readonly effectiveSelectedCui = computed(() => {
    const ps = this.store.roleScopedProyectos();
    const cur = this.selectedCui();
    if (ps.some((p) => p.cui === cur)) return cur;
    return ps[0]?.cui || '';
  });

  readonly nonRejectedRisksCount = computed(
    () => this.store.roleScopedRiesgos().filter((r) => r.estado !== 'Rechazado').length
  );

  readonly visibleTraces = computed(() => {
    const me = this.auth.currentUser();
    const all = this.store.exportTraces();
    if (me.rol === 'admin' || me.rol === 'upp' || me.rol === 'dir') return all;
    return all.filter((x) => x.u === me.id || x.u === me.nombre);
  });

  getKindLabel(kind: ExportKindCode): string {
    return EXPORT_KIND_LABELS[kind] || kind;
  }

  previewAyudaMemoria(): void {
    const cui = this.effectiveSelectedCui();
    const p = this.store.getProject(cui);
    if (!p) return;
    this.layout.openDrawer({
      kind: 'proj',
      key: cui,
      cui,
      tab: 'am',
      label: `Volver a ${p.corto}`,
    });
  }

  async downloadAmPdf(): Promise<void> {
    if (this.exportingKey()) return;
    const cui = this.effectiveSelectedCui();
    const p = this.store.getProject(cui);
    if (!p) return;
    if (!this.auth.canExportProject(p.uo)) {
      this.layout.showToast(
        `Solo ${this.auth.formatAreaLabel(p.uo)}, UPP y la Dirección Ejecutiva pueden exportar este proyecto`
      );
      return;
    }

    this.exportingKey.set('pdf');
    this.layout.showToast('Generando el PDF oficial de la ayuda memoria…');
    try {
      const corte = this.auth.fechaCorte();
      const doc =
        this.amType() === 'rg'
          ? buildAmRiesgos(
              p,
              this.store.riesgos(),
              this.store.revisiones(),
              this.store.parametros(),
              corte
            )
          : buildAmEjecutiva(
              p,
              this.store.riesgos(),
              this.store.compromisos(),
              this.store.seguimientos(),
              this.store.parametros(),
              corte
            );

      let fileName = doc.file.replace(/\.docx$/i, '.pdf');
      let codigo = '';
      if (this.auth.hasBackendSession() && this.httpRepo) {
        const res = await firstValueFrom(
          this.httpRepo.downloadAyudaMemoria(cui, this.amType(), 'pdf')
        );
        if (res) {
          fileName = res.fileName || fileName;
          codigo = res.codigoVerificacion || '';
          this.store.refreshBitacora();
        }
      } else {
        const kind = this.amType() === 'rg' ? 'AMR' : 'AME';
        const tr = this.store.recordExportTrace(
          kind,
          `${p.nombre} (CUI ${p.cui})`,
          'PDF',
          buildAmPlainText(doc)
        );
        codigo = tr.cod;
      }

      const { downloadPdfOfficial } = await import('../../../core/export/pdf-export.service');
      await downloadPdfOfficial(doc, fileName, codigo || undefined);
      this.layout.showToast(`Descargando ${fileName}`);
    } catch {
      this.layout.showToast('No se pudo generar el PDF de la ayuda memoria');
    } finally {
      this.exportingKey.set(null);
    }
  }

  private buildSpec(kind: 'cart' | 'risk' | 'mira') {
    const me = this.auth.currentUser();
    const roleSuffix =
      me.rol === 'reg' ? ' – ' + this.auth.formatAreaLabel(me.area) : '';
    return buildExcelReportSpec(
      kind,
      this.store.roleScopedProyectos(),
      this.store.roleScopedRiesgos(),
      this.store.riesgos(),
      this.store.projectByCui(),
      this.store.parametros(),
      this.store.revisiones(),
      roleSuffix,
      this.auth.fechaCorte()
    );
  }

  copyExcelTable(kind: 'cart' | 'risk' | 'mira'): void {
    if (this.auth.isLector()) {
      this.layout.showToast('El perfil de solo lectura no puede exportar tablas');
      return;
    }
    const spec = this.buildSpec(kind);
    const rows = [spec.head, ...spec.rows];
    const tsv = rows
      .map((r) => r.map((v) => String(v == null ? '' : v).replace(/\t|\n/g, ' ')).join('\t'))
      .join('\n');

    this.copyTextReliable(tsv).then((ok) =>
      this.layout.showToast(
        ok
          ? 'Tabla copiada al portapapeles (para código oficial verificable, usa Descargar Excel o CSV).'
          : 'No se pudo copiar'
      )
    );
  }

  private async copyTextReliable(text: string): Promise<boolean> {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof window !== 'undefined' && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fallback para HTTP interno
      }
    }
    if (typeof document === 'undefined') return false;
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }

  async downloadCsv(kind: 'cart' | 'risk' | 'mira'): Promise<void> {
    if (this.auth.isLector()) {
      this.layout.showToast('El perfil de solo lectura no puede descargar reportes');
      return;
    }
    if (this.exportingKey()) return;
    this.exportingKey.set(`${kind}-csv`);
    try {
      if (this.auth.hasBackendSession() && this.httpRepo) {
        const apiKind = kind === 'cart' ? 'cartera' : kind === 'risk' ? 'riesgos' : 'mira';
        const res = await firstValueFrom(this.httpRepo.downloadReporteTabular(apiKind, 'csv'));
        if (res) {
          this.triggerBlobDownload(res.blob, res.fileName);
          this.store.refreshBitacora();
          this.layout.showToast(`Descargando ${res.fileName}`, 'success');
          return;
        }
      }
      this.layout.showToast('No se pudo generar el archivo CSV en el servidor.', 'error');
    } finally {
      this.exportingKey.set(null);
    }
  }

  async downloadExcel(kind: 'cart' | 'risk' | 'mira'): Promise<void> {
    if (this.auth.isLector()) {
      this.layout.showToast('El perfil de solo lectura no puede descargar reportes');
      return;
    }
    if (this.exportingKey()) return;
    this.exportingKey.set(kind);
    try {
      if (this.auth.hasBackendSession() && this.httpRepo) {
        const apiKind = kind === 'cart' ? 'cartera' : kind === 'risk' ? 'riesgos' : 'mira';
        const res = await firstValueFrom(this.httpRepo.downloadReporteTabular(apiKind, 'xlsx'));
        if (res) {
          this.triggerBlobDownload(res.blob, res.fileName);
          this.store.refreshBitacora();
          this.layout.showToast(`Descargando ${res.fileName}`, 'success');
          return;
        }
        this.layout.showToast(
          'El servidor no pudo generar el archivo Excel. Inténtalo nuevamente.',
          'error'
        );
        return;
      }

      const spec = this.buildSpec(kind);
      const kindCode: ExportKindCode = kind === 'cart' ? 'CAR' : kind === 'risk' ? 'MRZ' : 'MIR';
      const me = this.auth.currentUser();
      const tr = this.store.recordExportTrace(
        kindCode,
        spec.title,
        'Excel',
        `${spec.title}|${spec.rows.length}`
      );
      const { downloadXlsxReport } = await import('../../../core/export/xlsx-export.service');
      downloadXlsxReport(spec, me.nombre, this.auth.formatAreaLabel(me.area), tr);
      this.layout.showToast(`Descargando ${spec.file}`);
    } finally {
      this.exportingKey.set(null);
    }
  }

  onVerifyInput(event: Event): void {
    this.verifyCode.set((event.target as HTMLInputElement).value);
  }

  async verifyDocument(): Promise<void> {
    const code = this.verifyCode().trim().toUpperCase();
    this.verifyMeta.set(null);
    if (!code) {
      this.verifyResult.set(false);
      return;
    }

    if (this.auth.hasBackendSession() && this.httpRepo) {
      this.verifying.set(true);
      try {
        const dto = await firstValueFrom(this.httpRepo.verificarCodigoReporte(code));
        if (dto) {
          this.verifyMeta.set(dto);
          const dt = new Date(dto.generadoEn);
          const validDate = !Number.isNaN(dt.getTime());
          const pad = (n: number): string => String(n).padStart(2, '0');
          const fecha = validDate
            ? `${pad(dt.getDate())}/${pad(dt.getMonth() + 1)}/${dt.getFullYear()}`
            : dto.fechaCorte;
          const hora = validDate ? `${pad(dt.getHours())}:${pad(dt.getMinutes())}` : '';
          this.verifyResult.set({
            cod: dto.codigoVerificacion,
            kind: (dto.tipoExportacion as ExportKindCode) || 'CAR',
            label: dto.etiqueta || dto.tipoExportacion,
            fmt: dto.formato,
            u: dto.usuario,
            fecha,
            hora,
            corte: dto.fechaCorte,
          });
          return;
        }
        this.verifyResult.set(false);
        return;
      } finally {
        this.verifying.set(false);
      }
    }

    this.verifyResult.set(this.store.verifyExportCode(code));
  }

  private triggerBlobDownload(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
