import { createPortal } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  Copy,
  Download,
  Eraser,
  FilePlus2,
  Hand,
  Highlighter,
  ImagePlus,
  Lasso,
  Minus,
  MoreHorizontal,
  MousePointer2,
  Pen,
  Pencil,
  Presentation,
  Redo2,
  Settings,
  Shapes,
  Square,
  Trash2,
  Triangle,
  Type,
  Undo2,
} from 'lucide-react';
import {
  AppSettings,
  PaperType,
  PRESET_COLORS,
  ShapeKind,
  STROKE_WIDTH_PRESETS,
  ToolId,
} from '../../types';

interface FloatingToolbarProps {
  settings: AppSettings;
  activePageIndex: number;
  pageCount: number;
  activePaperType: PaperType;
  activeShowMargin: boolean;
  canUndo: boolean;
  canRedo: boolean;
  selectedCount: number;
  onUpdateSettings(patch: Partial<AppSettings>): void;
  onSelectTool(tool: ToolId): void;
  onUndo(): void;
  onRedo(): void;
  onPrevPage(): void;
  onNextPage(): void;
  onAddPage(): void;
  onPaperChange(paperType: PaperType): void;
  onMarginToggle(): void;
  onInsertImageClick(): void;
  onDuplicateSelection(): void;
  onDeleteSelection(): void;
  onClearSelection(): void;
  onOpenLibrary(): void;
  onOpenSettings(): void;
  onTogglePresentation(): void;
  onQuickExportPng(): void;
  onQuickExportPdf(): void;
}

const SHAPE_OPTIONS: Array<{ id: ShapeKind; label: string; icon: typeof Minus }> = [
  { id: 'line', label: 'خط', icon: Minus },
  { id: 'arrow', label: 'سهم', icon: ArrowRight },
  { id: 'rect', label: 'مستطيل', icon: Square },
  { id: 'circle', label: 'دائرة', icon: Circle },
  { id: 'triangle', label: 'مثلث', icon: Triangle },
];

const PAPER_OPTIONS: Array<{ id: PaperType; label: string }> = [
  { id: 'lined', label: 'مسطّر' },
  { id: 'grid', label: 'مربعات' },
  { id: 'dot', label: 'نقاط' },
  { id: 'blank', label: 'فارغ' },
];

export function FloatingToolbar({
  settings,
  activePageIndex,
  pageCount,
  activePaperType,
  activeShowMargin,
  canUndo,
  canRedo,
  selectedCount,
  onUpdateSettings,
  onSelectTool,
  onUndo,
  onRedo,
  onPrevPage,
  onNextPage,
  onAddPage,
  onPaperChange,
  onMarginToggle,
  onInsertImageClick,
  onDuplicateSelection,
  onDeleteSelection,
  onClearSelection,
  onOpenLibrary,
  onOpenSettings,
  onTogglePresentation,
  onQuickExportPng,
  onQuickExportPdf,
}: FloatingToolbarProps) {
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [paperMenuOpen, setPaperMenuOpen] = useState(false);
  const dockRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (!dockRef.current?.contains(e.target as Node)) {
        setOverflowOpen(false);
        setPaperMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onDocClick);
    return () => document.removeEventListener('pointerdown', onDocClick);
  }, []);

  const isInkTool =
    settings.activeTool === 'pen' ||
    settings.activeTool === 'pencil' ||
    settings.activeTool === 'highlighter';

  const currentWidth =
    settings.activeTool === 'highlighter'
      ? settings.highlighterWidth
      : settings.activeTool === 'eraser'
        ? settings.eraserWidth
        : settings.width;

  const setCurrentWidth = (val: number) => {
    if (settings.activeTool === 'highlighter') {
      onUpdateSettings({ highlighterWidth: val });
    } else if (settings.activeTool === 'eraser') {
      onUpdateSettings({ eraserWidth: val });
    } else {
      onUpdateSettings({ width: val });
    }
  };

  const handleColorPick = (hex: string) => {
    onUpdateSettings({ color: hex });
  };

  const handleCustomColor = (hex: string) => {
    const exists =
      PRESET_COLORS.some((c) => c.hex.toLowerCase() === hex.toLowerCase()) ||
      settings.customColors.some((c) => c.toLowerCase() === hex.toLowerCase());
    const customColors = exists
      ? settings.customColors
      : [hex, ...settings.customColors].slice(0, 6);
    onUpdateSettings({ color: hex, customColors });
  };

  return (
    <div
      ref={dockRef}
      className={`toolbar-dock ${settings.toolbarPosition}`}
      role="toolbar"
      aria-label="شريط أدوات الكُرّاس"
      data-testid="floating-toolbar"
    >
      {/* Primary Compact Bar */}
      <div className="toolbar-main">
        {/* Library & Subtle Brand */}
        <div className="toolbar-group">
          <button
            type="button"
            className="tb-btn"
            onClick={onOpenLibrary}
            title="الكراريس والصفحات"
            aria-label="الكراريس"
            data-testid="btn-library"
          >
            <img className="studio-logo" src={`${import.meta.env.BASE_URL}icons/infinite-maze-spiral.svg`} alt="" width="22" height="22" />
            <span className="tb-btn-label hide-tablet">الكراريس</span>
          </button>
          <span className="brand-mark">
            الكُرّاس
            <small lang="en" dir="ltr">Infinite Maze Studios</small>
          </span>
        </div>

        <div className="toolbar-divider" />

        {/* Core Drawing Tools */}
        <div className="toolbar-group">
          <button
            type="button"
            className={`tb-btn ${settings.activeTool === 'pen' ? 'active' : ''}`}
            onClick={() => onSelectTool('pen')}
            title="قلم حبر (P)"
            aria-label="قلم"
            aria-pressed={settings.activeTool === 'pen'}
            data-testid="tool-pen"
          >
            <Pen size={17} />
          </button>

          <button
            type="button"
            className={`tb-btn ${settings.activeTool === 'pencil' ? 'active' : ''}`}
            onClick={() => onSelectTool('pencil')}
            title="قلم رصاص (C)"
            aria-label="رصاص"
            aria-pressed={settings.activeTool === 'pencil'}
            data-testid="tool-pencil"
          >
            <Pencil size={17} />
          </button>

          <button
            type="button"
            className={`tb-btn ${settings.activeTool === 'highlighter' ? 'active' : ''}`}
            onClick={() => onSelectTool('highlighter')}
            title="تظليل (H)"
            aria-label="تظليل"
            aria-pressed={settings.activeTool === 'highlighter'}
            data-testid="tool-highlighter"
          >
            <Highlighter size={17} />
          </button>

          <button
            type="button"
            className={`tb-btn ${settings.activeTool === 'eraser' ? 'active' : ''}`}
            onClick={() => onSelectTool('eraser')}
            title="ممحاة (E)"
            aria-label="ممحاة"
            aria-pressed={settings.activeTool === 'eraser'}
            data-testid="tool-eraser"
          >
            <Eraser size={17} />
          </button>

          {/* Tools visible on tablet & desktop */}
          <button
            type="button"
            className={`tb-btn tablet-up ${settings.activeTool === 'select' ? 'active' : ''}`}
            onClick={() => onSelectTool('select')}
            title="تحديد (V)"
            aria-label="تحديد"
            aria-pressed={settings.activeTool === 'select'}
            data-testid="tool-select"
          >
            <MousePointer2 size={17} />
          </button>

          <button
            type="button"
            className={`tb-btn tablet-up ${settings.activeTool === 'shape' ? 'active' : ''}`}
            onClick={() => onSelectTool('shape')}
            title="أشكال هندسية (S)"
            aria-label="أشكال"
            aria-pressed={settings.activeTool === 'shape'}
            data-testid="tool-shape"
          >
            <Shapes size={17} />
          </button>

          <button
            type="button"
            className={`tb-btn desktop-only ${settings.activeTool === 'text' ? 'active' : ''}`}
            onClick={() => onSelectTool('text')}
            title="نص (T)"
            aria-label="نص"
            aria-pressed={settings.activeTool === 'text'}
            data-testid="tool-text"
          >
            <Type size={17} />
          </button>

          <button
            type="button"
            className="tb-btn desktop-only"
            onClick={onInsertImageClick}
            title="إدراج صورة"
            aria-label="إدراج صورة"
            data-testid="tool-image"
          >
            <ImagePlus size={17} />
          </button>

          <button
            type="button"
            className={`tb-btn desktop-only ${settings.activeTool === 'hand' ? 'active' : ''}`}
            onClick={() => onSelectTool('hand')}
            title="تحريك الورقة (Space)"
            aria-label="يد تحريك"
            aria-pressed={settings.activeTool === 'hand'}
            data-testid="tool-hand"
          >
            <Hand size={17} />
          </button>
        </div>

        <div className="toolbar-divider" />

        {/* Undo / Redo */}
        <div className="toolbar-group">
          <button
            type="button"
            className="tb-btn"
            onClick={onUndo}
            disabled={!canUndo}
            title="تراجع (Ctrl/Cmd+Z)"
            aria-label="تراجع"
            data-testid="btn-undo"
          >
            <Undo2 size={17} />
          </button>
          <button
            type="button"
            className="tb-btn"
            onClick={onRedo}
            disabled={!canRedo}
            title="إعادة (Ctrl/Cmd+Shift+Z)"
            aria-label="إعادة"
            data-testid="btn-redo"
          >
            <Redo2 size={17} />
          </button>
        </div>

        <div className="toolbar-divider" />

        {/* Collapse Properties Toggle + Presentation + Settings + Overflow */}
        <div className="toolbar-group">
          <button
            type="button"
            className={`tb-btn ${!settings.propertiesCollapsed ? 'active-soft' : ''}`}
            onClick={() => onUpdateSettings({ propertiesCollapsed: !settings.propertiesCollapsed })}
            title={settings.propertiesCollapsed ? 'إظهار الخصائص' : 'طي الخصائص'}
            aria-label="الخصائص"
            data-testid="btn-toggle-props"
          >
            {settings.propertiesCollapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
          </button>

          <button
            type="button"
            className="tb-btn desktop-only"
            onClick={onTogglePresentation}
            title="وضع العرض والتسجيل"
            aria-label="وضع العرض"
            data-testid="btn-presentation"
          >
            <Presentation size={17} />
          </button>

          <button
            type="button"
            className="tb-btn desktop-only"
            onClick={onOpenSettings}
            title="الإعدادات والتصدير"
            aria-label="الإعدادات"
            data-testid="btn-settings"
          >
            <Settings size={17} />
          </button>

          {/* Overflow Menu for mobile & tablet compact tools */}
          <div className="overflow-anchor">
            <button
              type="button"
              className="tb-btn"
              onClick={() => {
                setOverflowOpen((o) => !o);
                setPaperMenuOpen(false);
              }}
              title="المزيد من الأدوات والخيارات"
              aria-label="المزيد"
              aria-expanded={overflowOpen}
              data-testid="btn-overflow"
            >
              <MoreHorizontal size={17} />
            </button>

            {overflowOpen && (
              <div className="popover-menu" role="menu">
                <button
                  type="button"
                  className={`popover-item ${settings.activeTool === 'select' ? 'active' : ''}`}
                  onClick={() => {
                    onSelectTool('select');
                    setOverflowOpen(false);
                  }}
                >
                  <span className="popover-item-left"><MousePointer2 size={16} /> تحديد وتحريك</span>
                  <span className="kbd-hint">V</span>
                </button>
                <button
                  type="button"
                  className={`popover-item ${settings.activeTool === 'shape' ? 'active' : ''}`}
                  onClick={() => {
                    onSelectTool('shape');
                    setOverflowOpen(false);
                  }}
                >
                  <span className="popover-item-left"><Shapes size={16} /> أشكال هندسية</span>
                  <span className="kbd-hint">S</span>
                </button>
                <button
                  type="button"
                  className={`popover-item ${settings.activeTool === 'text' ? 'active' : ''}`}
                  onClick={() => {
                    onSelectTool('text');
                    setOverflowOpen(false);
                  }}
                >
                  <span className="popover-item-left"><Type size={16} /> إضافة نص</span>
                  <span className="kbd-hint">T</span>
                </button>
                <button
                  type="button"
                  className="popover-item"
                  onClick={() => {
                    setOverflowOpen(false);
                    onInsertImageClick();
                  }}
                >
                  <span className="popover-item-left"><ImagePlus size={16} /> إدراج صورة</span>
                </button>
                <button
                  type="button"
                  className={`popover-item ${settings.activeTool === 'hand' ? 'active' : ''}`}
                  onClick={() => {
                    onSelectTool('hand');
                    setOverflowOpen(false);
                  }}
                >
                  <span className="popover-item-left"><Hand size={16} /> وضع يد للتحريك</span>
                </button>

                <div style={{ height: 1, background: 'rgba(255,255,255,0.08)', margin: '4px 0' }} />

                <button
                  type="button"
                  className="popover-item"
                  onClick={() => {
                    setOverflowOpen(false);
                    onTogglePresentation();
                  }}
                >
                  <span className="popover-item-left"><Presentation size={16} /> وضع العرض والتسجيل</span>
                </button>
                <button
                  type="button"
                  className="popover-item"
                  onClick={() => {
                    setOverflowOpen(false);
                    onQuickExportPng();
                  }}
                >
                  <span className="popover-item-left"><Download size={16} /> تصدير الصفحة PNG</span>
                </button>
                <button
                  type="button"
                  className="popover-item"
                  onClick={() => {
                    setOverflowOpen(false);
                    onQuickExportPdf();
                  }}
                >
                  <span className="popover-item-left"><Download size={16} /> تصدير الكراس PDF</span>
                </button>
                <button
                  type="button"
                  className="popover-item"
                  onClick={() => {
                    setOverflowOpen(false);
                    onOpenSettings();
                  }}
                >
                  <span className="popover-item-left"><Settings size={16} /> الإعدادات والذراعان</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Collapsible Contextual Properties Bar */}
      {!settings.propertiesCollapsed && (
        <div className="toolbar-props" data-testid="contextual-props-bar">
          {/* Colors (Ink, Shapes, Text) */}
          {(isInkTool || settings.activeTool === 'shape' || settings.activeTool === 'text') && (
            <div className="prop-group" role="group" aria-label="الألوان">
              {PRESET_COLORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`color-swatch ${settings.color.toLowerCase() === c.hex.toLowerCase() ? 'active' : ''}`}
                  style={{ backgroundColor: c.hex }}
                  onClick={() => handleColorPick(c.hex)}
                  title={c.label}
                  aria-label={`لون ${c.label}`}
                  data-testid={`color-${c.id}`}
                />
              ))}
              {settings.customColors.slice(0, 3).map((hex) => (
                <button
                  key={hex}
                  type="button"
                  className={`color-swatch ${settings.color.toLowerCase() === hex.toLowerCase() ? 'active' : ''}`}
                  style={{ backgroundColor: hex }}
                  onClick={() => handleColorPick(hex)}
                  title={hex}
                  aria-label={`لون مخصص ${hex}`}
                />
              ))}
              <label className="color-picker-wrap" title="اختيار لون مخصص">
                <span style={{ fontSize: 13, lineHeight: 1, color: '#fff' }}>+</span>
                <input
                  type="color"
                  value={settings.color}
                  onChange={(e) => handleCustomColor(e.target.value)}
                  aria-label="منتقي لون مخصص"
                  data-testid="custom-color-picker"
                />
              </label>
            </div>
          )}

          {/* Stroke Width Slider & Presets */}
          {(isInkTool || settings.activeTool === 'eraser' || settings.activeTool === 'shape') && (
            <div className="prop-group" role="group" aria-label="السُمك">
              <span className="prop-label">
                {settings.activeTool === 'eraser' ? 'حجم الممحاة' : 'السُمك'}
              </span>
              <input
                type="range"
                className="tb-slider"
                min={settings.activeTool === 'highlighter' ? 10 : settings.activeTool === 'eraser' ? 10 : 1}
                max={settings.activeTool === 'highlighter' ? 42 : settings.activeTool === 'eraser' ? 58 : 22}
                step={0.5}
                value={currentWidth}
                onChange={(e) => setCurrentWidth(Number(e.target.value))}
                aria-label="منزلق السُمك"
                data-testid="width-slider"
              />
              <span className="prop-value">{Math.round(currentWidth)}</span>
              {isInkTool && settings.activeTool !== 'highlighter' && (
                <div className="prop-group tablet-up">
                  {STROKE_WIDTH_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`preset-btn ${Math.abs(settings.width - p.value) < 0.75 ? 'active' : ''}`}
                      onClick={() => onUpdateSettings({ width: p.value })}
                      title={`سُمك ${p.label} (${p.value})`}
                    >
                      <span
                        className="width-dot"
                        style={{ width: Math.min(12, p.value + 2), height: Math.min(12, p.value + 2) }}
                      />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Smoothing Slider for Pen/Pencil */}
          {(settings.activeTool === 'pen' || settings.activeTool === 'pencil') && (
            <div className="prop-group desktop-only">
              <span className="prop-label">التنعيم</span>
              <input
                type="range"
                className="tb-slider"
                style={{ width: 60 }}
                min={0}
                max={1}
                step={0.05}
                value={settings.smoothing}
                onChange={(e) => onUpdateSettings({ smoothing: Number(e.target.value) })}
                aria-label="تنعيم الخط"
              />
            </div>
          )}

          {/* Eraser Mode */}
          {settings.activeTool === 'eraser' && (
            <div className="prop-group">
              <button
                type="button"
                className={`preset-btn ${settings.eraserMode === 'stroke' ? 'active' : ''}`}
                onClick={() => onUpdateSettings({ eraserMode: 'stroke' })}
                data-testid="eraser-mode-stroke"
              >
                مسار كامل
              </button>
              <button
                type="button"
                className={`preset-btn ${settings.eraserMode === 'partial' ? 'active' : ''}`}
                onClick={() => onUpdateSettings({ eraserMode: 'partial' })}
                data-testid="eraser-mode-partial"
              >
                جزئية
              </button>
            </div>
          )}

          {/* Shape Options */}
          {settings.activeTool === 'shape' && (
            <div className="prop-group">
              {SHAPE_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={`preset-btn ${settings.shapeKind === opt.id ? 'active' : ''}`}
                    onClick={() => onUpdateSettings({ shapeKind: opt.id })}
                    title={opt.label}
                    aria-label={opt.label}
                  >
                    <Icon size={14} />
                  </button>
                );
              })}
              <button
                type="button"
                className={`preset-btn ${settings.shapeFilled ? 'active' : ''}`}
                onClick={() => onUpdateSettings({ shapeFilled: !settings.shapeFilled })}
              >
                تعبئة
              </button>
            </div>
          )}

          {/* Selection Options & Actions */}
          {settings.activeTool === 'select' && (
            <div className="prop-group">
              <button
                type="button"
                className={`preset-btn ${settings.selectionMode === 'rect' ? 'active' : ''}`}
                onClick={() => onUpdateSettings({ selectionMode: 'rect' })}
              >
                <Square size={13} /> مستطيل
              </button>
              <button
                type="button"
                className={`preset-btn ${settings.selectionMode === 'lasso' ? 'active' : ''}`}
                onClick={() => onUpdateSettings({ selectionMode: 'lasso' })}
              >
                <Lasso size={13} /> حر
              </button>
              {selectedCount > 0 && (
                <>
                  <button type="button" className="preset-btn" onClick={onDuplicateSelection} title="نسخ المحدد">
                    <Copy size={13} /> نسخ ({selectedCount})
                  </button>
                  <button
                    type="button"
                    className="preset-btn"
                    style={{ color: '#ff9c9c', borderColor: 'rgba(217,76,76,0.4)' }}
                    onClick={onDeleteSelection}
                    title="حذف المحدد"
                  >
                    <Trash2 size={13} /> حذف
                  </button>
                  <button type="button" className="preset-btn" onClick={onClearSelection}>
                    إلغاء
                  </button>
                </>
              )}
            </div>
          )}

          {/* Paper Pattern Quick Selector */}
          <div className="overflow-anchor">
            <button
              type="button"
              className="preset-btn"
              onClick={() => {
                setPaperMenuOpen((v) => !v);
                setOverflowOpen(false);
              }}
              data-testid="btn-paper-type"
            >
              الورقة: {PAPER_OPTIONS.find((p) => p.id === activePaperType)?.label}
            </button>
            {paperMenuOpen && (
              <div className="popover-menu" style={{ minWidth: 160 }}>
                {PAPER_OPTIONS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`popover-item ${activePaperType === p.id ? 'active' : ''}`}
                    onClick={() => {
                      onPaperChange(p.id);
                      setPaperMenuOpen(false);
                    }}
                  >
                    {p.label}
                  </button>
                ))}
                <div style={{ height: 1, background: 'rgba(255,255,255,0.08)', margin: '4px 0' }} />
                <button
                  type="button"
                  className={`popover-item ${activeShowMargin ? 'active' : ''}`}
                  onClick={() => {
                    onMarginToggle();
                    setPaperMenuOpen(false);
                  }}
                >
                  هامش يساري: {activeShowMargin ? 'ظاهر' : 'مخفي'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      {createPortal(
        <div className={`page-nav page-dock ${settings.toolbarPosition}`} role="group" aria-label="التنقل بين الصفحات">
          <button
            type="button"
            className="tb-btn"
            style={{ minWidth: 26, height: 28, padding: 0 }}
            onClick={onPrevPage}
            disabled={activePageIndex <= 0}
            title="الصفحة السابقة"
            aria-label="الصفحة السابقة"
            data-testid="btn-prev-page"
          >
            <ChevronRight size={15} />
          </button>
          <span className="page-counter" data-testid="page-counter">
            {activePageIndex + 1} / {Math.max(1, pageCount)}
          </span>
          <button
            type="button"
            className="tb-btn"
            style={{ minWidth: 26, height: 28, padding: 0 }}
            onClick={onNextPage}
            disabled={activePageIndex >= pageCount - 1}
            title="الصفحة التالية"
            aria-label="الصفحة التالية"
            data-testid="btn-next-page"
          >
            <ChevronLeft size={15} />
          </button>
          <button
            type="button"
            className="tb-btn add-page-btn"
            onClick={onAddPage}
            title="إضافة صفحة جديدة"
            aria-label="إضافة صفحة"
            data-testid="btn-add-page"
          >
            <FilePlus2 size={17} />
            إضافة صفحة
          </button>
        </div>,
        document.body
      )}

    </div>
  );
}
