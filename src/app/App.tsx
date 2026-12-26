import { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, Hand, Minus, Pen, Plus, ShieldAlert } from 'lucide-react';
import {
  AppSettings,
  createId,
  InputState,
  Notebook,
  Page,
  PaperType,
  ToolId,
} from '../types';
import { CanvasEngine, TextEditRequest } from '../canvas/CanvasEngine';
import { ArmEventSignal, CartoonArmsOverlay } from '../arms/CartoonArmsOverlay';
import {
  compressImageFile,
  createBlankPage,
  createNewNotebookRecord,
  loadSettings,
  NotebookRepository,
  saveSettings,
} from '../storage/NotebookRepository';
import {
  exportNotebookAsPdf,
  exportPageAsPng,
  triggerBlobDownload,
} from '../export/ExportService';
import { FloatingToolbar } from '../components/toolbar/FloatingToolbar';
import { NotebookLibraryModal } from '../components/notebooks/NotebookLibraryModal';
import { SettingsModal } from '../components/SettingsModal';

interface ToastMessage {
  id: number;
  text: string;
  kind: 'info' | 'success' | 'error';
}

declare global {
  interface Window {
    __ALKURRAS_DEBUG__?: () => ReturnType<CanvasEngine['getDebugSnapshot']> | null;
  }
}

export function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [activeNotebook, setActiveNotebook] = useState<Notebook | null>(null);
  const [pages, setPages] = useState<Page[]>([]);
  const [activePageIndex, setActivePageIndex] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [selectedCount, setSelectedCount] = useState(0);
  const [inputState, setInputState] = useState<InputState>('idle');
  const [saveError, setSaveError] = useState(false);

  const [libraryOpen, setLibraryOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [presentationMode, setPresentationMode] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [textEdit, setTextEdit] = useState<TextEditRequest | null>(null);
  const [textDraft, setTextDraft] = useState('');
  const [textDir, setTextDir] = useState<'rtl' | 'ltr'>('rtl');
  const [textFont, setTextFont] = useState<'arabic' | 'math'>('arabic');
  const [autoSimplifiedArms, setAutoSimplifiedArms] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const staticCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<CanvasEngine | null>(null);
  const armControllerRef = useRef<ArmEventSignal | null>(null);
  const repoRef = useRef<NotebookRepository>(new NotebookRepository());
  const addingPageRef = useRef(false);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const dirtyPagesRef = useRef<Map<string, Page>>(new Map());
  const toastIdRef = useRef(1);
  const lastPalmToastRef = useRef(0);
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const settingsRef = useRef(settings);
  const activeNotebookRef = useRef(activeNotebook);

  useEffect(() => {
    settingsRef.current = settings;
    saveSettings(settings);
    engineRef.current?.setSettings(settings);
    document.documentElement.setAttribute('data-accent', settings.accentTheme);
  }, [settings]);

  useEffect(() => {
    activeNotebookRef.current = activeNotebook;
  }, [activeNotebook]);

  const pushToast = useCallback((text: string, kind: ToastMessage['kind'] = 'info', durationMs = 2400) => {
    const id = toastIdRef.current++;
    setToasts((prev) => [...prev.slice(-2), { id, text, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, durationMs);
  }, []);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const updateArms = useCallback((patch: Partial<AppSettings['arms']>) => {
    setSettings((prev) => ({ ...prev, arms: { ...prev.arms, ...patch } }));
  }, []);

  const flushDirtyPages = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const items = Array.from(dirtyPagesRef.current.values());
    if (items.length === 0) return;
    dirtyPagesRef.current.clear();

    try {
      for (const page of items) {
        await repoRef.current.savePage(page);
      }
      setSaveError(false);
    } catch (err) {
      console.error('Auto-save failed:', err);
      // Put pages back so next save retries without losing data
      for (const p of items) dirtyPagesRef.current.set(p.id, p);
      setSaveError(true);
      pushToast('تعذر الحفظ المحلي مؤقتًا؛ سيتم الاحتفاظ بنسختك الحالية', 'error', 4000);
    }
  }, [pushToast]);

  const schedulePageSave = useCallback(
    (page: Page) => {
      dirtyPagesRef.current.set(page.id, page);
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        void flushDirtyPages();
      }, 360);
    },
    [flushDirtyPages]
  );

  // Hydrate image bitmaps from IndexedDB for any page containing image elements
  const hydrateImagesForPages = useCallback(async (pageList: Page[]) => {
    const engine = engineRef.current;
    if (!engine) return;
    const seen = new Set<string>();
    for (const pg of pageList) {
      for (const el of pg.elements) {
        if (el.type === 'image' && !seen.has(el.assetId)) {
          seen.add(el.assetId);
          const asset = await repoRef.current.getAsset(el.assetId);
          if (asset) {
            await engine.registerImageBitmap(asset.id, asset.blob);
          }
        }
      }
    }
  }, []);

  const loadNotebookIntoEngine = useCallback(
    async (nb: Notebook, initialPageId?: string | null) => {
      await flushDirtyPages();
      const nbPages = await repoRef.current.getPagesForNotebook(nb);
      let finalPages = nbPages;
      if (finalPages.length === 0) {
        const blank = createBlankPage(
          nb.id,
          settingsRef.current.defaultPaperType,
          settingsRef.current.defaultShowMargin
        );
        const updatedNb = { ...nb, pageIds: [blank.id], updatedAt: Date.now() };
        await repoRef.current.saveNotebookWithPages(updatedNb, [blank]);
        nb = updatedNb;
        finalPages = [blank];
      }

      setActiveNotebook(nb);
      setPages(finalPages);
      const targetIdx = initialPageId
        ? Math.max(0, finalPages.findIndex((p) => p.id === initialPageId))
        : 0;
      setActivePageIndex(targetIdx);

      engineRef.current?.setPages(finalPages, initialPageId ?? finalPages[0].id, true);
      void hydrateImagesForPages(finalPages);
      updateSettings({ lastNotebookId: nb.id, lastPageId: finalPages[targetIdx]?.id ?? null });
    },
    [flushDirtyPages, hydrateImagesForPages, updateSettings]
  );

  // Initialize CanvasEngine & restore last notebook directly (no interstitial screen)
  useEffect(() => {
    const stage = stageRef.current;
    const sCanvas = staticCanvasRef.current;
    const lCanvas = liveCanvasRef.current;
    if (!stage || !sCanvas || !lCanvas) return;

    const engine = new CanvasEngine(
      stage,
      sCanvas,
      lCanvas,
      settingsRef.current,
      {
        onHistoryChange(snap) {
          setCanUndo(snap.canUndo);
          setCanRedo(snap.canRedo);
        },
        onPageIndexChange(idx, pageId) {
          setActivePageIndex(idx);
          setSettings((prev) =>
            prev.lastPageId === pageId ? prev : { ...prev, lastPageId: pageId }
          );
        },
        onZoomChange(nextZoom) {
          setZoom(nextZoom);
        },
        onInputStateChange(st) {
          setInputState(st);
        },
        onPalmRejected() {
          const now = Date.now();
          if (now - lastPalmToastRef.current > 2400) {
            lastPalmToastRef.current = now;
            pushToast('تم تجاهل اللمسة المفردة (وضع القلم نشط)', 'info', 1600);
          }
        },
        onPageDirty(page) {
          schedulePageSave(page);
        },
        onSelectionChange(sel) {
          setSelectedCount(sel.ids.length);
        },
        onRequestTextEdit(req) {
          setTextEdit(req);
          setTextDraft(req.initialText);
          setTextDir(req.direction);
          setTextFont(req.fontFamily);
          window.setTimeout(() => textAreaRef.current?.focus(), 0);
        },
        onPerfFpsSample(fps) {
          if (settingsRef.current.performanceMode === 'auto') {
            setAutoSimplifiedArms(fps < 36);
          }
        },
      },
      armControllerRef
    );

    engineRef.current = engine;
    window.__ALKURRAS_DEBUG__ = () => engine.getDebugSnapshot();

    let cancelled = false;
    (async () => {
      try {
        const list = await repoRef.current.listNotebooks();
        if (cancelled) return;

        if (list.length === 0) {
          const { notebook, firstPage } = createNewNotebookRecord(
            'كراسي الأول',
            settingsRef.current.defaultPaperType,
            settingsRef.current.defaultShowMargin,
            0
          );
          await repoRef.current.saveNotebookWithPages(notebook, [firstPage]);
          if (cancelled) return;
          setNotebooks([notebook]);
          await loadNotebookIntoEngine(notebook, firstPage.id);
        } else {
          setNotebooks(list);
          const lastId = settingsRef.current.lastNotebookId;
          const targetNb = list.find((n) => n.id === lastId) ?? list[0];
          const targetPageId =
            targetNb.id === lastId ? settingsRef.current.lastPageId : targetNb.pageIds[0];
          await loadNotebookIntoEngine(targetNb, targetPageId);
        }
      } catch (err) {
        console.error('Initialization failed:', err);
        setSaveError(true);
        pushToast('تعذر قراءة التخزين المحلي IndexedDB', 'error', 4000);
      }
    })();

    const handleBeforeUnload = () => {
      void flushDirtyPages();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      cancelled = true;
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      void flushDirtyPages();
      delete window.__ALKURRAS_DEBUG__;
      engine.destroy();
      engineRef.current = null;
    };
  }, [flushDirtyPages, loadNotebookIntoEngine, pushToast, schedulePageSave]);

  // Register Service Worker for offline PWA support in production
  useEffect(() => {
    if ('serviceWorker' in navigator && import.meta.env.PROD) {
      navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
        // Ignore SW failure in restricted environments
      });
    }
  }, []);

  // Keyboard shortcuts (strictly ignored while editing text or inside form controls)
  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;

      if (e.code === 'Space') {
        engineRef.current?.setSpacePan(true);
        return;
      }

      if (e.key === 'Escape') {
        if (textEdit) {
          setTextEdit(null);
        } else if (libraryOpen) {
          setLibraryOpen(false);
        } else if (settingsOpen) {
          setSettingsOpen(false);
        } else if (presentationMode) {
          setPresentationMode(false);
        } else {
          engineRef.current?.clearSelection();
        }
        return;
      }

      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          engineRef.current?.redo();
        } else {
          engineRef.current?.undo();
        }
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        engineRef.current?.redo();
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedCount > 0) {
        e.preventDefault();
        engineRef.current?.deleteSelection();
        return;
      }

      if (!mod && !e.altKey) {
        const key = e.key.toLowerCase();
        const map: Record<string, ToolId> = {
          p: 'pen',
          c: 'pencil',
          h: 'highlighter',
          e: 'eraser',
          v: 'select',
          s: 'shape',
          t: 'text',
        };
        if (map[key]) {
          updateSettings({ activeTool: map[key] });
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        engineRef.current?.setSpacePan(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [libraryOpen, presentationMode, selectedCount, settingsOpen, textEdit, updateSettings]);

  // ---- Notebook & Page Actions ----

  const handleCreateNotebook = async (title: string) => {
    const { notebook, firstPage } = createNewNotebookRecord(
      title,
      settings.defaultPaperType,
      settings.defaultShowMargin,
      notebooks.length
    );
    await repoRef.current.saveNotebookWithPages(notebook, [firstPage]);
    const list = await repoRef.current.listNotebooks();
    setNotebooks(list);
    await loadNotebookIntoEngine(notebook, firstPage.id);
    setLibraryOpen(false);
    pushToast(`تم إنشاء "${notebook.title}"`, 'success');
  };

  const handleSelectNotebook = async (id: string) => {
    const target = notebooks.find((n) => n.id === id);
    if (!target) return;
    await loadNotebookIntoEngine(target, target.pageIds[0]);
    setLibraryOpen(false);
  };

  const handleRenameNotebook = async (id: string, title: string) => {
    const target = notebooks.find((n) => n.id === id);
    if (!target) return;
    const updated = { ...target, title, updatedAt: Date.now() };
    await repoRef.current.saveNotebook(updated);
    setNotebooks(await repoRef.current.listNotebooks());
    if (activeNotebook?.id === id) setActiveNotebook(updated);
  };

  const handleDuplicateNotebook = async (id: string) => {
    const target = notebooks.find((n) => n.id === id);
    if (!target) return;
    await flushDirtyPages();
    await repoRef.current.duplicateNotebook(target);
    setNotebooks(await repoRef.current.listNotebooks());
    pushToast('تم نسخ الكراس', 'success');
  };

  const handleDeleteNotebook = async (id: string) => {
    if (notebooks.length <= 1) return;
    const target = notebooks.find((n) => n.id === id);
    if (!target) return;
    await repoRef.current.deleteNotebook(target);
    const list = await repoRef.current.listNotebooks();
    setNotebooks(list);
    if (activeNotebook?.id === id && list[0]) {
      await loadNotebookIntoEngine(list[0], list[0].pageIds[0]);
    }
    pushToast('تم حذف الكراس', 'info');
  };

  const handleAddPage = async () => {
    const nb = activeNotebookRef.current;
    if (!nb || addingPageRef.current) return;
    addingPageRef.current = true;
    try {
      await flushDirtyPages();
      const curPage = pages[activePageIndex];
      const newPage = createBlankPage(
        nb.id,
        curPage?.paperType ?? settings.defaultPaperType,
        curPage?.showMargin ?? settings.defaultShowMargin
      );
      const nextPages = [...pages, newPage];
      const nextNb: Notebook = {
        ...nb,
        pageIds: nextPages.map((p) => p.id),
        updatedAt: Date.now(),
      };
      await repoRef.current.saveNotebookWithPages(nextNb, [newPage]);
      setActiveNotebook(nextNb);
      setNotebooks((prev) => prev.map((n) => (n.id === nextNb.id ? nextNb : n)));
      setPages(nextPages);
      engineRef.current?.setPages(nextPages, newPage.id, false);
      engineRef.current?.scrollToPage(nextPages.length - 1);
      setActivePageIndex(nextPages.length - 1);
      pushToast(`أُضيفت صفحة جديدة (${nextPages.length})`, 'success', 1500);
    } catch {
      pushToast('تعذرت إضافة الصفحة. حاول مرة أخرى.', 'error');
    } finally {
      addingPageRef.current = false;
    }
  };

  const handleDeletePage = async (pageId: string) => {
    if (!activeNotebook || pages.length <= 1) return;
    await flushDirtyPages();
    const nextNb = await repoRef.current.deletePage(activeNotebook, pageId);
    const nextPages = pages.filter((p) => p.id !== pageId);
    setActiveNotebook(nextNb);
    setNotebooks((prev) => prev.map((n) => (n.id === nextNb.id ? nextNb : n)));
    setPages(nextPages);
    const nextIdx = Math.min(activePageIndex, nextPages.length - 1);
    setActivePageIndex(nextIdx);
    engineRef.current?.setPages(nextPages, nextPages[nextIdx]?.id, false);
    pushToast('تم حذف الصفحة', 'info', 1500);
  };

  const handleReorderPage = async (pageIndex: number, dir: -1 | 1) => {
    if (!activeNotebook) return;
    const targetIdx = pageIndex + dir;
    if (targetIdx < 0 || targetIdx >= pages.length) return;
    const nextPages = [...pages];
    const [moved] = nextPages.splice(pageIndex, 1);
    nextPages.splice(targetIdx, 0, moved);
    const nextNb: Notebook = {
      ...activeNotebook,
      pageIds: nextPages.map((p) => p.id),
      updatedAt: Date.now(),
    };
    await repoRef.current.saveNotebook(nextNb);
    setActiveNotebook(nextNb);
    setPages(nextPages);
    engineRef.current?.setPages(nextPages, moved.id, false);
    engineRef.current?.scrollToPage(targetIdx);
  };

  const activePage = pages[activePageIndex] ?? pages[0];

  const handlePaperChange = (paperType: PaperType) => {
    if (!activePage) return;
    engineRef.current?.updatePageMeta(activePage.id, { paperType });
    setPages((prev) => prev.map((p) => (p.id === activePage.id ? { ...p, paperType } : p)));
    updateSettings({ defaultPaperType: paperType });
  };

  const handleMarginToggle = () => {
    if (!activePage) return;
    const nextShow = !activePage.showMargin;
    engineRef.current?.updatePageMeta(activePage.id, { showMargin: nextShow });
    setPages((prev) => prev.map((p) => (p.id === activePage.id ? { ...p, showMargin: nextShow } : p)));
    updateSettings({ defaultShowMargin: nextShow });
  };

  // ---- Image Insertion ----

  const handleImageFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !engineRef.current) return;
    try {
      const compressed = await compressImageFile(file);
      const assetId = createId('as');
      await repoRef.current.saveAsset({
        id: assetId,
        blob: compressed.blob,
        mimeType: compressed.mimeType,
        width: compressed.width,
        height: compressed.height,
        createdAt: Date.now(),
      });
      await engineRef.current.registerImageBitmap(assetId, compressed.blob);
      engineRef.current.insertImageOnCurrentPage(assetId, compressed.width, compressed.height);
      updateSettings({ activeTool: 'select' });
      pushToast('تم إدراج الصورة', 'success', 1500);
    } catch {
      pushToast('تعذر إدراج الصورة المختارة', 'error');
    }
  };

  // ---- Text Commit ----

  const commitTextEdit = () => {
    if (!textEdit || !engineRef.current) return;
    const lines = textDraft.split('\n');
    const estWidth = Math.max(
      textEdit.width,
      Math.min(540, Math.max(...lines.map((l) => l.length * textEdit.fontSize * 0.62), 140))
    );
    const estHeight = Math.max(textEdit.fontSize * 1.6, lines.length * textEdit.fontSize * 1.48);

    engineRef.current.commitTextElement(textEdit.pageId, textEdit.elementId, {
      text: textDraft,
      x: textEdit.pageX,
      y: textEdit.pageY,
      width: estWidth,
      height: estHeight,
      fontSize: textEdit.fontSize,
      color: textEdit.color,
      direction: textDir,
      fontFamily: textFont,
    });
    setTextEdit(null);
    setTextDraft('');
  };

  // ---- Backup & Export ----

  const handleExportBackup = async () => {
    try {
      await flushDirtyPages();
      const bundle = await repoRef.current.exportBackup(settings);
      const blob = new Blob([JSON.stringify(bundle)], { type: 'application/json' });
      triggerBlobDownload(blob, `alkurras-backup-${new Date().toISOString().slice(0, 10)}.json`);
      pushToast('تم تصدير النسخة الاحتياطية كاملة', 'success');
    } catch {
      pushToast('فشل تصدير النسخة الاحتياطية', 'error');
    }
  };

  const handleImportBackup = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const { notebooks: imported } = await repoRef.current.importBackup(parsed);
      const list = await repoRef.current.listNotebooks();
      setNotebooks(list);
      if (imported[0]) {
        await loadNotebookIntoEngine(imported[0], imported[0].pageIds[0]);
      }
      pushToast(`تم استيراد ${imported.length} كراس بنجاح`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'ملف النسخة الاحتياطية غير صالح', 'error', 4000);
    }
  };

  const handleExportPng = async (includeBackground = true) => {
    if (!engineRef.current || !activePage) return;
    try {
      const title = activeNotebook?.title ?? 'alkurras';
      await exportPageAsPng(
        activePage,
        `${title}-p${activePageIndex + 1}.png`,
        engineRef.current.getImageBitmap,
        { includeBackground, scale: 2 }
      );
      pushToast('تم تصدير الصفحة كصورة PNG', 'success');
    } catch {
      pushToast('تعذر تصدير PNG', 'error');
    }
  };

  const handleExportPdf = async (includeBackground = true) => {
    if (!engineRef.current || pages.length === 0) return;
    try {
      await flushDirtyPages();
      await exportNotebookAsPdf(
        activeNotebook?.title ?? 'alkurras',
        pages,
        engineRef.current.getImageBitmap,
        { includeBackground, scale: 1.75 }
      );
      pushToast('تم تصدير الكراس بصيغة PDF', 'success');
    } catch {
      pushToast('تعذر تصدير PDF', 'error');
    }
  };

  const inputModeLabel =
    settings.inputMode === 'pen'
      ? 'وضع القلم (رفض راحة اليد)'
      : settings.inputMode === 'touch-draw'
        ? 'رسم بالإصبع'
        : 'يد للتمرير';

  return (
    <div className="app-shell" data-accent={settings.accentTheme}>
      {/* Hidden Image Picker */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleImageFileSelected}
      />

      {/* Main Canvas Workspace (two separated 2D layers) */}
      <main
        ref={stageRef}
        className="canvas-stage"
        data-tool={settings.activeTool}
        data-input-state={inputState}
        data-testid="canvas-stage"
        aria-label="سطح الكتابة"
      >
        <canvas ref={staticCanvasRef} data-testid="static-canvas" />
        <canvas ref={liveCanvasRef} data-testid="live-canvas" />
      </main>

      {/* Inline Arabic/Math Text Editor (sibling of canvas-stage so native pointer events never leak) */}
      {textEdit && (
        <div
          style={{
            position: 'fixed',
            left: Math.max(8, Math.min(window.innerWidth - 260, textEdit.clientX)),
            top: Math.max(68, Math.min(window.innerHeight - 160, textEdit.clientY)),
            zIndex: 60,
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            background: '#1a2130',
            padding: 6,
            borderRadius: 10,
            boxShadow: '0 8px 22px rgba(0,0,0,0.28)',
          }}
        >
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            <button
              type="button"
              className={`preset-btn ${textDir === 'rtl' ? 'active' : ''}`}
              onClick={() => {
                setTextDir('rtl');
                setTextFont('arabic');
              }}
            >
              عربي RTL
            </button>
            <button
              type="button"
              className={`preset-btn ${textDir === 'ltr' ? 'active' : ''}`}
              onClick={() => {
                setTextDir('ltr');
                setTextFont('math');
              }}
            >
              رياضيات LTR
            </button>
            <button
              type="button"
              className="primary-btn"
              style={{ padding: '4px 10px', fontSize: 11, marginRight: 'auto' }}
              onClick={commitTextEdit}
              data-testid="btn-commit-text"
            >
              إدراج
            </button>
            <button
              type="button"
              className="secondary-btn"
              style={{ padding: '4px 8px', fontSize: 11 }}
              onClick={() => setTextEdit(null)}
            >
              إلغاء
            </button>
          </div>
          <textarea
            ref={textAreaRef}
            dir={textDir}
            value={textDraft}
            onChange={(e) => setTextDraft(e.target.value)}
            placeholder={textDir === 'rtl' ? 'اكتب النص هنا...' : 'f(x) = ax² + bx + c'}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                commitTextEdit();
              }
            }}
            style={{
              width: Math.max(220, textEdit.width),
              minHeight: 74,
              padding: '6px 8px',
              borderRadius: 6,
              border: '1px solid rgba(255,255,255,0.2)',
              background: '#fcfaf4',
              color: textEdit.color,
              fontSize: textEdit.fontSize,
              fontFamily: textFont === 'math' ? 'var(--font-math)' : 'var(--font-arabic)',
              outline: 'none',
              resize: 'both',
            }}
            data-testid="inline-text-input"
          />
        </div>
      )}

      {/* Cartoon Interactive Arms SVG Overlay (above paper, below toolbar, pointer-events: none) */}
      <CartoonArmsOverlay
        settings={settings.arms}
        activeTool={settings.activeTool}
        activeColor={settings.color}
        controllerRef={armControllerRef}
        simplified={autoSimplifiedArms || settings.performanceMode === 'fast'}
      />

      {/* Recording / Presentation Frame Guide (visual only, never crops notebook) */}
      {settings.presentationFrame !== 'none' && (
        <div className="recording-frame-overlay" aria-hidden="true" data-testid="recording-frame">
          <div
            className={`recording-frame-box ${
              settings.presentationFrame === '9:16' ? 'ratio-9-16' : 'ratio-16-9'
            }`}
          >
            <span className="recording-frame-badge">{settings.presentationFrame}</span>
          </div>
        </div>
      )}

      {/* Floating Toolbar (hidden in Presentation Mode) */}
      {!presentationMode ? (
        <FloatingToolbar
          settings={settings}
          activePageIndex={activePageIndex}
          pageCount={pages.length}
          activePaperType={activePage?.paperType ?? settings.defaultPaperType}
          activeShowMargin={activePage?.showMargin ?? settings.defaultShowMargin}
          canUndo={canUndo}
          canRedo={canRedo}
          selectedCount={selectedCount}
          onUpdateSettings={updateSettings}
          onSelectTool={(tool) => updateSettings({ activeTool: tool })}
          onUndo={() => engineRef.current?.undo()}
          onRedo={() => engineRef.current?.redo()}
          onPrevPage={() => engineRef.current?.scrollToPage(activePageIndex - 1)}
          onNextPage={() => engineRef.current?.scrollToPage(activePageIndex + 1)}
          onAddPage={() => void handleAddPage()}
          onPaperChange={handlePaperChange}
          onMarginToggle={handleMarginToggle}
          onInsertImageClick={() => imageInputRef.current?.click()}
          onDuplicateSelection={() => engineRef.current?.duplicateSelection()}
          onDeleteSelection={() => engineRef.current?.deleteSelection()}
          onClearSelection={() => engineRef.current?.clearSelection()}
          onOpenLibrary={() => setLibraryOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          onTogglePresentation={() => setPresentationMode(true)}
          onQuickExportPng={() => void handleExportPng(true)}
          onQuickExportPdf={() => void handleExportPdf(true)}
        />
      ) : (
        <button
          type="button"
          className="presentation-restore"
          onClick={() => setPresentationMode(false)}
          data-testid="btn-restore-toolbar"
          aria-label="إظهار الأدوات"
        >
          <Eye size={15} /> إظهار الأدوات
        </button>
      )}

      {/* Bottom Corner Input Mode Chip & Zoom Pill (hidden in Presentation Mode) */}
      {!presentationMode && (
        <>
          <div className="status-chip-bar">
            <div className="status-chip" data-testid="input-mode-chip">
              <button
                type="button"
                onClick={() => {
                  const next =
                    settings.inputMode === 'pen'
                      ? 'touch-draw'
                      : settings.inputMode === 'touch-draw'
                        ? 'hand'
                        : 'pen';
                  updateSettings({ inputMode: next });
                }}
                title="تبديل وضع الإدخال"
              >
                {settings.inputMode === 'pen' ? <Pen size={12} /> : <Hand size={12} />}
                <span>{inputModeLabel}</span>
              </button>
            </div>
            {saveError && (
              <div className="status-chip" style={{ borderColor: 'var(--danger)', color: '#ffb3b3' }}>
                <ShieldAlert size={12} /> خطأ في الحفظ
              </div>
            )}
          </div>

          <div className="zoom-pill" aria-label="مستوى التكبير">
            <button
              type="button"
              onClick={() => engineRef.current?.setZoom(zoom / 1.15)}
              title="تصغير"
              aria-label="تصغير"
            >
              <Minus size={13} />
            </button>
            <button
              type="button"
              style={{ width: 'auto', padding: '0 6px', fontSize: 11, fontWeight: 700 }}
              onClick={() => engineRef.current?.fitToWidth()}
              title="ملاءمة عرض الصفحة"
              data-testid="zoom-readout"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => engineRef.current?.setZoom(zoom * 1.15)}
              title="تكبير"
              aria-label="تكبير"
            >
              <Plus size={13} />
            </button>
          </div>
        </>
      )}

      {/* Notebook Library Modal */}
      <NotebookLibraryModal
        open={libraryOpen}
        notebooks={notebooks}
        activeNotebookId={activeNotebook?.id ?? null}
        activePages={pages}
        activePageIndex={activePageIndex}
        onClose={() => setLibraryOpen(false)}
        onSelectNotebook={(id) => void handleSelectNotebook(id)}
        onCreateNotebook={(title) => void handleCreateNotebook(title)}
        onRenameNotebook={(id, title) => void handleRenameNotebook(id, title)}
        onDuplicateNotebook={(id) => void handleDuplicateNotebook(id)}
        onDeleteNotebook={(id) => void handleDeleteNotebook(id)}
        onAddPage={() => void handleAddPage()}
        onDeletePage={(pid) => void handleDeletePage(pid)}
        onReorderPage={(idx, dir) => void handleReorderPage(idx, dir)}
        onJumpToPage={(idx) => engineRef.current?.scrollToPage(idx)}
        onExportBackup={() => void handleExportBackup()}
        onImportBackup={(f) => void handleImportBackup(f)}
      />

      {/* Settings & Export Drawer */}
      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={updateSettings}
        onUpdateArms={updateArms}
        onExportPng={(bg) => void handleExportPng(bg)}
        onExportPdf={(bg) => void handleExportPdf(bg)}
      />

      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div className="toast-container" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.kind}`}>
              {t.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
