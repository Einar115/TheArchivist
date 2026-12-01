import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse, HttpEventType } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Subscription, catchError, of } from 'rxjs';
import { AuthService } from '../../core/services/auth-service';
import { ChatService } from '../../core/services/chat-service';
import { DocumentService } from '../../core/services/document-service';
import { FilenameMetadata, parseDocumentFilename } from '../../core/utils/document-filename';
import {
  Canonicity,
  DocumentMetadata,
  DocumentStatus,
  DocumentSummary,
  DocumentType,
} from '../../core/models/documents.model';

type StatusFilter = 'ALL' | DocumentStatus;

interface UploadItem {
  key: number;
  name: string;
  loaded: number;
  total: number;
  state: 'uploading' | 'done' | 'error';
  error?: string;
  subscription?: Subscription;
}

interface Notice {
  kind: 'success' | 'danger';
  text: string;
}

interface Dialog {
  kind: 'preview' | 'reject' | 'delete';
  doc: DocumentSummary;
}

// A file waiting in the metadata dialog, with what its name says about it when it follows the pattern.
interface PendingFile {
  file: File;
  named: FilenameMetadata | null;
}

// The fields a name following the pattern fills; the rest (work, author, origin URL) always come from the form.
const NAMED_FIELDS = ['universe', 'title', 'documentType', 'canonicity', 'lang'] as const;

type MetadataField = 'universe' | 'work' | 'lang' | 'title' | 'canonicity' | 'documentType' | 'author' | 'originUrl';

const PAGE_SIZE = 10;

// The formats TikaDocumentReader handles in the backend's submit flow.
const ACCEPTED_EXTENSIONS = ['pdf', 'doc', 'docx', 'txt', 'md'];

@Component({
  imports: [NgTemplateOutlet, ReactiveFormsModule],
  selector: 'app-documents',
  styleUrl: './documents.css',
  templateUrl: './documents.html',
  host: { '(document:keydown.escape)': 'closeDialog()' },
})
export class Documents {
  private readonly auth = inject(AuthService);
  private readonly documentService = inject(DocumentService);

  readonly accept = ACCEPTED_EXTENSIONS.map(extension => `.${extension}`).join(',');
  readonly statusLabel: Record<DocumentStatus, string> = {
    PENDING: 'Pendiente',
    APPROVED: 'Aprobado',
    REJECTED: 'Rechazado',
  };
  readonly tabs: { value: StatusFilter; label: string }[] = [
    { value: 'ALL', label: 'Todos' },
    { value: 'PENDING', label: 'Pendientes' },
    { value: 'APPROVED', label: 'Aprobados' },
    { value: 'REJECTED', label: 'Rechazados' },
  ];
  readonly canonicityOptions: { value: Canonicity; label: string; hint: string }[] = [
    { value: 'CANON', label: 'Canon', hint: 'Contenido oficial de la obra.' },
    { value: 'SEMI_CANON', label: 'Semicanon', hint: 'Material oficial secundario o de canonicidad discutida.' },
    { value: 'NON_CANON', label: 'No canon', hint: 'Oficial, pero fuera de la continuidad.' },
    { value: 'SPECULATION', label: 'Especulación', hint: 'Teorías o interpretaciones de fans.' },
  ];
  readonly documentTypeOptions: { value: DocumentType; label: string }[] = [
    { value: 'OFFICIAL_GUIDE', label: 'Guía oficial' },
    { value: 'WIKI', label: 'Wiki' },
    { value: 'TRANSCRIPT', label: 'Transcripción' },
    { value: 'ARTBOOK', label: 'Artbook' },
    { value: 'ANALYSIS', label: 'Análisis' },
    { value: 'OTHER', label: 'Otro' },
  ];
  // ISO 639-1 codes, as DocumentMetadataRequest.lang expects.
  readonly languageOptions: { value: string; label: string }[] = [
    { value: 'es', label: 'Español' },
    { value: 'en', label: 'Inglés' },
    { value: 'ja', label: 'Japonés' },
    { value: 'fr', label: 'Francés' },
    { value: 'de', label: 'Alemán' },
    { value: 'it', label: 'Italiano' },
    { value: 'pt', label: 'Portugués' },
    { value: 'zh', label: 'Chino' },
    { value: 'ko', label: 'Coreano' },
    { value: 'ru', label: 'Ruso' },
  ];

  readonly isAdmin = computed(() => this.auth.user()?.roles.includes('ADMIN_DOCUMENTS') ?? false);

  // The approved universes, from the chat. Without them the suggestions still offer those in the list below.
  private readonly approvedUniverses = toSignal(
    inject(ChatService).universes().pipe(catchError(() => of<string[]>([]))),
    { initialValue: [] }
  );

  readonly documents = signal<DocumentSummary[]>([]);

  // Suggested in the universe field: reusing an existing name exactly is what lets the chat filter find every document.
  readonly knownUniverses = computed(() =>
    [...new Set([...this.approvedUniverses(), ...this.documents().map(doc => doc.universe)])].sort((a, b) => a.localeCompare(b))
  );
  readonly loading = signal(true);
  readonly loadError = signal(false);
  readonly filter = signal<StatusFilter>('ALL');
  readonly search = signal('');
  readonly page = signal(1);
  readonly uploads = signal<UploadItem[]>([]);
  readonly dragging = signal(false);
  readonly notice = signal<Notice | null>(null);
  readonly busyId = signal<string | null>(null);
  readonly dialog = signal<Dialog | null>(null);
  readonly previewText = signal<string | null>(null);
  readonly rejectReason = signal('');
  // Files waiting for their metadata; the submit dialog is open while this is set.
  readonly pendingFiles = signal<PendingFile[] | null>(null);
  readonly metadataSubmitted = signal(false);
  // A single file whose name filled the form: the dialog asks to review what was read.
  readonly filledFromName = signal(false);
  // A batch in which every name follows the pattern needs no shared universe, language or canonicity.
  readonly allNamed = computed(() => this.pendingFiles()?.every(pending => pending.named) ?? false);
  // Briefly true after a click outside the metadata dialog, to nudge it with Bootstrap's .modal-static.
  readonly metadataNudge = signal(false);

  // Limits mirror the @Size constraints on DocumentMetadataRequest.
  readonly metadataForm = inject(FormBuilder).nonNullable.group({
    // @NotBlank on the backend rejects whitespace-only values, which Validators.required lets through.
    universe: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(100)]],
    work: ['', Validators.maxLength(150)],
    lang: ['es', Validators.required],
    title: ['', Validators.maxLength(200)],
    // No default on purpose: a wrong canonicity misleads the chat, so it must be a conscious choice.
    canonicity: ['' as Canonicity | '', Validators.required],
    documentType: ['' as DocumentType | ''],
    author: ['', Validators.maxLength(150)],
    originUrl: ['', [Validators.maxLength(500), Validators.pattern(/^https?:\/\/\S+$/)]],
  });

  readonly counts = computed<Record<StatusFilter, number>>(() => {
    const docs = this.documents();
    const countOf = (status: DocumentStatus) => docs.filter(doc => doc.status === status).length;
    return { ALL: docs.length, PENDING: countOf('PENDING'), APPROVED: countOf('APPROVED'), REJECTED: countOf('REJECTED') };
  });

  readonly filtered = computed(() => {
    const status = this.filter();
    const term = this.search().trim().toLowerCase();
    return this.documents().filter(
      doc =>
        (status === 'ALL' || doc.status === status) &&
        (!term || [doc.filename, doc.title, doc.universe, doc.uploadedBy].some(value => value?.toLowerCase().includes(term)))
    );
  });

  readonly pageCount = computed(() => Math.max(1, Math.ceil(this.filtered().length / PAGE_SIZE)));
  readonly currentPage = computed(() => Math.min(this.page(), this.pageCount()));
  readonly pages = computed(() => Array.from({ length: this.pageCount() }, (_, index) => index + 1));
  readonly visible = computed(() => {
    const start = (this.currentPage() - 1) * PAGE_SIZE;
    return this.filtered().slice(start, start + PAGE_SIZE);
  });
  readonly rangeText = computed(() => `Mostrando ${this.visible().length} de ${this.filtered().length} documentos`);

  readonly emptyText = computed(() => {
    if (this.search().trim()) return 'Ningún documento coincide con la búsqueda.';
    if (!this.isAdmin()) return 'Aún no has subido documentos.';
    return this.filter() === 'PENDING' ? 'No hay documentos pendientes de revisión.' : 'No hay documentos en esta vista.';
  });

  private readonly dateFormat = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
  private readonly timeFormat = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' });
  private readonly numberFormat = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 });
  private nextUploadKey = 0;

  constructor() {
    this.load();
    // Leaving the page aborts uploads still in flight rather than letting them finish where nobody sees them.
    inject(DestroyRef).onDestroy(() => this.uploads().forEach(item => item.subscription?.unsubscribe()));
  }

  load(silent = false): void {
    if (!silent) this.loading.set(true);
    this.loadError.set(false);

    this.documentService.list().subscribe({
      next: docs => {
        this.documents.set(docs);
        this.loading.set(false);
      },
      error: () => {
        this.loadError.set(true);
        this.loading.set(false);
      },
    });
  }

  setFilter(value: StatusFilter): void {
    this.filter.set(value);
    this.page.set(1);
  }

  onSearch(event: Event): void {
    this.search.set((event.target as HTMLInputElement).value);
    this.page.set(1);
  }

  goTo(page: number): void {
    if (page >= 1 && page <= this.pageCount()) this.page.set(page);
  }

  // Uploads

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files) this.uploadFiles(input.files);
    // Clearing the input lets the same file be picked again after a failure.
    input.value = '';
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(true);
  }

  onDragLeave(event: DragEvent): void {
    // dragleave also fires when moving onto a child of the drop zone; only react when really leaving it.
    if (!(event.currentTarget as Node).contains(event.relatedTarget as Node | null)) {
      this.dragging.set(false);
    }
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(false);
    if (event.dataTransfer?.files) this.uploadFiles(event.dataTransfer.files);
  }

  // Unsupported files fail straight away; the rest wait in the metadata dialog until it is submitted.
  uploadFiles(files: FileList | File[]): void {
    const accepted: PendingFile[] = [];
    const context = { universes: this.knownUniverses(), languages: this.languageOptions.map(option => option.value) };

    for (const file of Array.from(files)) {
      const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
      if (ACCEPTED_EXTENSIONS.includes(extension)) {
        accepted.push({ file, named: parseDocumentFilename(file.name, context) });
      } else {
        const item: UploadItem = { key: this.nextUploadKey++, name: file.name, loaded: 0, total: file.size, state: 'error', error: 'Formato no admitido' };
        this.uploads.update(items => [item, ...items]);
      }
    }

    if (!accepted.length) return;
    this.metadataSubmitted.set(false);
    this.pendingFiles.set(accepted);

    // A single file: its name fills the form, which the user can still correct before uploading.
    const named = accepted.length === 1 ? accepted[0].named : null;
    if (named) this.metadataForm.patchValue(named);
    this.filledFromName.set(!!named);

    // A batch where every name says it all: the shared fields would be ignored, so they must not block the submit.
    for (const field of NAMED_FIELDS) {
      const control = this.metadataForm.controls[field];
      if (this.allNamed() && accepted.length > 1) control.disable();
      else control.enable();
    }
  }

  submitMetadata(): void {
    const files = this.pendingFiles();
    if (!files) return;

    this.metadataSubmitted.set(true);
    if (this.metadataForm.invalid) {
      this.metadataForm.markAllAsTouched();
      return;
    }

    const value = this.metadataForm.getRawValue();
    const shared: DocumentMetadata = {
      universe: value.universe.trim(),
      work: value.work.trim(),
      lang: value.lang,
      // A shared title makes no sense for several files, so it is only sent for a single one.
      title: files.length === 1 ? value.title.trim() : '',
      canonicity: value.canonicity as Canonicity,
      documentType: value.documentType || undefined,
      author: value.author.trim(),
      originUrl: value.originUrl.trim(),
    };

    // In a batch, each name following the pattern brings its own metadata. A single file already put it in the
    // form, where the user may have corrected it, so the form wins there.
    files.forEach(({ file, named }) => this.startUpload(file, files.length > 1 && named ? { ...shared, ...named } : shared));
    this.pendingFiles.set(null);
    // The rest is kept: the next batch usually comes from the same universe and language.
    this.metadataForm.controls.title.reset();
  }

  // The summary of what a name following the pattern says, shown next to it in a batch.
  namedSummary(named: FilenameMetadata): string {
    return [named.universe, named.title, this.documentTypeLabel(named.documentType), this.canonicityLabel(named.canonicity), this.languageLabel(named.lang)].join(' · ');
  }

  cancelMetadata(): void {
    this.pendingFiles.set(null);
  }

  isMetadataInvalid(field: MetadataField): boolean {
    const control = this.metadataForm.controls[field];
    return (control.touched || this.metadataSubmitted()) && control.invalid;
  }

  removeUpload(item: UploadItem): void {
    item.subscription?.unsubscribe();
    this.uploads.update(items => items.filter(other => other.key !== item.key));
  }

  progress(item: UploadItem): number {
    if (item.state === 'done') return 100;
    return item.total ? Math.round((item.loaded / item.total) * 100) : 0;
  }

  uploadStatus(item: UploadItem): string {
    if (item.state === 'done') return 'Enviado para revisión';
    if (item.state === 'error') return item.error ?? 'No se pudo subir';
    return `${this.formatSize(item.loaded)} de ${this.formatSize(item.total)} · ${this.progress(item)} %`;
  }

  // Review actions

  openPreview(doc: DocumentSummary): void {
    this.dialog.set({ kind: 'preview', doc });
    this.previewText.set(null);
    this.documentService.preview(doc.id).subscribe({
      // Ignore answers for a dialog the user has already closed or switched away from.
      next: text => this.dialog()?.doc.id === doc.id && this.previewText.set(text),
      error: () => this.dialog()?.doc.id === doc.id && this.previewText.set('No se pudo cargar la vista previa.'),
    });
  }

  openReject(doc: DocumentSummary): void {
    this.rejectReason.set('');
    this.dialog.set({ kind: 'reject', doc });
  }

  openDelete(doc: DocumentSummary): void {
    this.dialog.set({ kind: 'delete', doc });
  }

  closeDialog(): void {
    if (this.busyId()) return;
    this.dialog.set(null);
    this.pendingFiles.set(null);
  }

  onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) this.closeDialog();
  }

  // A stray click outside would throw away the metadata typed so far, so it does not close the dialog: like
  // Bootstrap's data-bs-backdrop="static", the dialog only nudges to show it is still waiting. Cancel and Esc close it.
  onMetadataBackdropClick(event: MouseEvent): void {
    if (event.target !== event.currentTarget) return;
    this.metadataNudge.set(true);
    setTimeout(() => this.metadataNudge.set(false), 200);
  }

  onReasonInput(event: Event): void {
    this.rejectReason.set((event.target as HTMLTextAreaElement).value);
  }

  // The backend answers approve, reject and delete without a body, so the list is reloaded to pick up
  // what only the server knows: the chunk count, the reviewer and the review date.
  approve(doc: DocumentSummary): void {
    this.busyId.set(doc.id);
    this.documentService.approve(doc.id).subscribe({
      next: () => this.succeed(`«${doc.filename}» aprobado. El chat ya puede usarlo.`),
      error: (error: HttpErrorResponse) => this.fail(error, `No se pudo aprobar «${doc.filename}».`),
    });
  }

  confirmReject(): void {
    const doc = this.dialog()?.doc;
    if (!doc) return;

    this.busyId.set(doc.id);
    this.documentService.reject(doc.id, this.rejectReason().trim() || undefined).subscribe({
      next: () => this.succeed(`«${doc.filename}» rechazado. No se añadirá al archivo.`),
      error: (error: HttpErrorResponse) => this.fail(error, `No se pudo rechazar «${doc.filename}».`),
    });
  }

  confirmDelete(): void {
    const doc = this.dialog()?.doc;
    if (!doc) return;

    this.busyId.set(doc.id);
    this.documentService.delete(doc.id).subscribe({
      next: () => {
        this.documents.update(docs => docs.filter(other => other.id !== doc.id));
        this.finish({ kind: 'success', text: `«${doc.filename}» eliminado del archivo.` });
      },
      error: (error: HttpErrorResponse) => this.fail(error, `No se pudo eliminar «${doc.filename}».`),
    });
  }

  // Formatting

  formatDate(iso: string): string {
    return this.dateFormat.format(new Date(iso));
  }

  formatTime(iso: string): string {
    return this.timeFormat.format(new Date(iso));
  }

  formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${this.numberFormat.format(bytes / 1024)} KB`;
    return `${this.numberFormat.format(bytes / (1024 * 1024))} MB`;
  }

  meta(doc: DocumentSummary): string {
    return `${doc.universe} · ${this.fileMeta(doc)}`;
  }

  // Without the universe: the preview already lists it with the rest of the metadata.
  fileMeta(doc: DocumentSummary): string {
    const extension = doc.filename.split('.').pop()?.toUpperCase() ?? '';
    const chunks = doc.chunkCount ? ` · ${doc.chunkCount} fragmentos` : '';
    return `${extension} · ${this.formatSize(doc.fileSize)}${chunks}`;
  }

  fileIcon(filename: string): string {
    const extension = filename.split('.').pop()?.toLowerCase();
    if (extension === 'pdf') return 'bi-file-earmark-pdf';
    if (extension === 'doc' || extension === 'docx') return 'bi-file-earmark-word';
    if (extension === 'md') return 'bi-filetype-md';
    return 'bi-file-earmark-text';
  }

  uploaderName(doc: DocumentSummary): string {
    return doc.uploadedBy ?? 'Usuario eliminado';
  }

  initials(username: string | null): string {
    return username ? username.slice(0, 2).toUpperCase() : '?';
  }

  canonicityLabel(value: Canonicity): string {
    return this.canonicityOptions.find(option => option.value === value)?.label ?? value;
  }

  languageLabel(code: string): string {
    return this.languageOptions.find(option => option.value === code)?.label ?? code.toUpperCase();
  }

  documentTypeLabel(value: DocumentType): string {
    return this.documentTypeOptions.find(option => option.value === value)?.label ?? value;
  }

  statusDetail(doc: DocumentSummary): string {
    if (doc.status === 'PENDING') return 'En espera de revisión';
    if (doc.status === 'APPROVED') return `Disponible en el chat · ${doc.chunkCount ?? 0} fragmentos`;
    return doc.rejectionReason ? `Rechazado: ${doc.rejectionReason}` : 'Un administrador lo rechazó';
  }

  detailIcon(doc: DocumentSummary): string {
    return { PENDING: 'bi-hourglass-split', APPROVED: 'bi-chat-dots', REJECTED: 'bi-slash-circle' }[doc.status];
  }

  private startUpload(file: File, metadata: DocumentMetadata): void {
    const item: UploadItem = { key: this.nextUploadKey++, name: file.name, loaded: 0, total: file.size, state: 'uploading' };
    this.uploads.update(items => [item, ...items]);

    const subscription = this.documentService.submit(file, metadata).subscribe({
      next: event => {
        if (event.type === HttpEventType.UploadProgress) {
          this.patchUpload(item.key, { loaded: event.loaded, total: event.total ?? file.size });
        } else if (event.type === HttpEventType.Response) {
          this.patchUpload(item.key, { state: 'done' });
          this.load(true);
        }
      },
      error: (error: HttpErrorResponse) => this.patchUpload(item.key, { state: 'error', error: this.uploadErrorFor(error) }),
    });
    this.patchUpload(item.key, { subscription });
  }

  private patchUpload(key: number, patch: Partial<UploadItem>): void {
    this.uploads.update(items => items.map(item => (item.key === key ? { ...item, ...patch } : item)));
  }

  private uploadErrorFor(error: HttpErrorResponse): string {
    switch (error.status) {
      case 0:
        return 'Sin conexión con el servidor';
      case 400:
        // A metadata validation failure lists its fields; otherwise the file itself was refused.
        return error.error?.validationErrors ? 'Datos del documento no válidos' : 'El archivo está vacío o su nombre no es válido';
      case 401:
        return 'Tu sesión ha caducado';
      case 403:
        return 'Tu cuenta no puede subir documentos';
      case 409:
        return 'Este documento ya está en el archivo';
      case 413:
        return 'El archivo supera el tamaño máximo';
      case 415:
        return 'Formato no admitido';
      case 422:
        return 'No se pudo extraer texto del archivo';
      default:
        return 'No se pudo subir el archivo';
    }
  }

  private succeed(text: string): void {
    this.finish({ kind: 'success', text });
    this.load(true);
  }

  private fail(error: HttpErrorResponse, fallback: string): void {
    // 404 and 409 mean another admin got there first: the list is stale, so refresh it.
    if (error.status === 404) {
      this.finish({ kind: 'danger', text: `${fallback} Ya no existe en el archivo.` });
      this.load(true);
    } else if (error.status === 409) {
      this.finish({ kind: 'danger', text: `${fallback} Otro administrador ya lo ha revisado.` });
      this.load(true);
    } else {
      this.finish({ kind: 'danger', text: fallback });
    }
  }

  private finish(notice: Notice): void {
    this.busyId.set(null);
    this.dialog.set(null);
    this.notice.set(notice);
  }
}
