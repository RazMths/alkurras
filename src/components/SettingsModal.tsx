import { useState } from 'react';
import { Download, Hand, Pen, Sliders, X } from 'lucide-react';
import {
  AccentTheme,
  AppSettings,
  InputMode,
  PerformanceMode,
  PresentationFrame,
  ToolbarPosition,
} from '../types';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  onClose(): void;
  onUpdateSettings(patch: Partial<AppSettings>): void;
  onUpdateArms(patch: Partial<AppSettings['arms']>): void;
  onExportPng(includeBackground: boolean): void;
  onExportPdf(includeBackground: boolean): void;
}

export function SettingsModal({
  open,
  settings,
  onClose,
  onUpdateSettings,
  onUpdateArms,
  onExportPng,
  onExportPdf,
}: SettingsModalProps) {
  const [exportWithBg, setExportWithBg] = useState(true);

  if (!open) return null;

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="الإعدادات والتصدير"
      data-testid="settings-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="drawer-panel">
        <div className="panel-header">
          <h2 className="panel-title">
            <Sliders size={18} /> الإعدادات والتصدير
          </h2>
          <button type="button" className="tb-btn" onClick={onClose} aria-label="إغلاق">
            <X size={18} />
          </button>
        </div>

        <div className="panel-body">
          {/* Input & Palm Rejection */}
          <section>
            <h3 className="section-title">الإدخال وحظر راحة اليد</h3>
            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">وضع الإدخال</span>
                <span className="setting-desc">
                  وضع القلم يرفض اللمسة المفردة كـ Palm Rejection (قد يختلف الأداء حسب الجهاز والمتصفح).
                </span>
              </div>
            </div>
            <div className="segmented" style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', marginBottom: 8 }}>
              {(
                [
                  { id: 'pen', label: 'قلم', icon: Pen },
                  { id: 'touch-draw', label: 'إصبع للرسم', icon: Hand },
                  { id: 'hand', label: 'يد للتمرير', icon: Hand },
                ] as Array<{ id: InputMode; label: string; icon: typeof Pen }>
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={settings.inputMode === m.id ? 'active' : ''}
                  onClick={() => onUpdateSettings({ inputMode: m.id })}
                  data-testid={`input-mode-${m.id}`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">تراجع بنقر إصبعين</span>
                <span className="setting-desc">معطّل افتراضيًا؛ لا يؤثر التمرير أو التكبير عليه.</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.twoFingerTapUndo}
                className="switch-btn"
                onClick={() => onUpdateSettings({ twoFingerTapUndo: !settings.twoFingerTapUndo })}
              />
            </div>
          </section>

          {/* Cartoon Arms Settings */}
          <section>
            <h3 className="section-title">الذراعان الكرتونيتان</h3>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">إظهار الذراعين</span>
                <span className="setting-desc">ذراع القلم المثبتة على السن + ذراع التمرير.</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.arms.enabled}
                className="switch-btn"
                data-testid="toggle-arms"
                onClick={() => onUpdateArms({ enabled: !settings.arms.enabled })}
              />
            </div>

            <div className="setting-row">
              <span className="setting-label">اليد المستخدمة</span>
              <div className="segmented">
                <button
                  type="button"
                  className={settings.arms.handedness === 'right' ? 'active' : ''}
                  onClick={() => onUpdateArms({ handedness: 'right' })}
                >
                  يمنى
                </button>
                <button
                  type="button"
                  className={settings.arms.handedness === 'left' ? 'active' : ''}
                  onClick={() => onUpdateArms({ handedness: 'left' })}
                >
                  يسرى
                </button>
              </div>
            </div>

            <div className="setting-row">
              <span className="setting-label">حجم الذراعين</span>
              <div className="prop-group">
                <input
                  type="range"
                  className="tb-slider"
                  min={0.65}
                  max={1.3}
                  step={0.05}
                  value={settings.arms.scale}
                  onChange={(e) => onUpdateArms({ scale: Number(e.target.value) })}
                />
                <span className="prop-value">{Math.round(settings.arms.scale * 100)}%</span>
              </div>
            </div>

            <div className="setting-row">
              <span className="setting-label">الشفافية</span>
              <div className="prop-group">
                <input
                  type="range"
                  className="tb-slider"
                  min={0.25}
                  max={1}
                  step={0.05}
                  value={settings.arms.opacity}
                  onChange={(e) => onUpdateArms({ opacity: Number(e.target.value) })}
                />
                <span className="prop-value">{Math.round(settings.arms.opacity * 100)}%</span>
              </div>
            </div>

            <div className="setting-row">
              <span className="setting-label">مدة الخمول قبل الانسحاب</span>
              <div className="prop-group">
                <input
                  type="range"
                  className="tb-slider"
                  min={300}
                  max={2500}
                  step={100}
                  value={settings.arms.idleTimeoutMs}
                  onChange={(e) => onUpdateArms({ idleTimeoutMs: Number(e.target.value) })}
                />
                <span className="prop-value">{(settings.arms.idleTimeoutMs / 1000).toFixed(1)}s</span>
              </div>
            </div>

            <div className="setting-row">
              <span className="setting-label">تبديل شكل الأداة (ممحاة/تظليل)</span>
              <button
                type="button"
                role="switch"
                aria-checked={settings.arms.showAccessory}
                className="switch-btn"
                onClick={() => onUpdateArms({ showAccessory: !settings.arms.showAccessory })}
              />
            </div>

            <div className="setting-row">
              <span className="setting-label">تقليل الحركة</span>
              <button
                type="button"
                role="switch"
                aria-checked={settings.arms.reducedMotion}
                className="switch-btn"
                onClick={() => onUpdateArms({ reducedMotion: !settings.arms.reducedMotion })}
              />
            </div>
          </section>

          {/* Appearance & Recording Frame */}
          <section>
            <h3 className="section-title">الواجهة والتصوير</h3>
            <div className="setting-row">
              <span className="setting-label">لون الإبراز</span>
              <div className="segmented">
                {(
                  [
                    { id: 'terracotta', label: 'قرمزي' },
                    { id: 'purple', label: 'أرجواني' },
                  ] as Array<{ id: AccentTheme; label: string }>
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={settings.accentTheme === t.id ? 'active' : ''}
                    onClick={() => onUpdateSettings({ accentTheme: t.id })}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <span className="setting-label">موقع الشريط</span>
              <div className="segmented">
                {(
                  [
                    { id: 'top', label: 'أعلى' },
                    { id: 'bottom', label: 'أسفل' },
                  ] as Array<{ id: ToolbarPosition; label: string }>
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={settings.toolbarPosition === p.id ? 'active' : ''}
                    onClick={() => onUpdateSettings({ toolbarPosition: p.id })}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">إطار معاينة التسجيل</span>
                <span className="setting-desc">دليل بصري دون قص محتوى الدفتر.</span>
              </div>
              <div className="segmented">
                {(
                  [
                    { id: 'none', label: 'بدون' },
                    { id: '9:16', label: '9:16' },
                    { id: '16:9', label: '16:9' },
                  ] as Array<{ id: PresentationFrame; label: string }>
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={settings.presentationFrame === f.id ? 'active' : ''}
                    onClick={() => onUpdateSettings({ presentationFrame: f.id })}
                    data-testid={`frame-${f.id}`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <span className="setting-label">وضع الأداء والدقة</span>
              <div className="segmented">
                {(
                  [
                    { id: 'auto', label: 'تلقائي' },
                    { id: 'quality', label: 'عالي' },
                    { id: 'fast', label: 'سريع' },
                  ] as Array<{ id: PerformanceMode; label: string }>
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={settings.performanceMode === m.id ? 'active' : ''}
                    onClick={() => onUpdateSettings({ performanceMode: m.id })}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Export */}
          <section>
            <h3 className="section-title">التصدير (الورقة والمحتوى فقط، دون واجهة أو ذراعين)</h3>
            <div className="setting-row">
              <span className="setting-label">تضمين خلفية الورقة</span>
              <button
                type="button"
                role="switch"
                aria-checked={exportWithBg}
                className="switch-btn"
                onClick={() => setExportWithBg((v) => !v)}
              />
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button
                type="button"
                className="primary-btn"
                style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => onExportPng(exportWithBg)}
                data-testid="btn-export-png"
              >
                <Download size={15} /> تصدير الصفحة PNG
              </button>
              <button
                type="button"
                className="secondary-btn"
                style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => onExportPdf(exportWithBg)}
                data-testid="btn-export-pdf"
              >
                <Download size={15} /> تصدير الكراس PDF
              </button>
            </div>
          </section>

          <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: '8px 0 0', lineHeight: 1.6 }}>
            الكُرّاس | AlKurras — Infinite Maze Studios. التطبيق يعمل محليًا وصامتًا تمامًا دون صوتيات أو حسابات خارجية.
          </p>
        </div>
      </div>
    </div>
  );
}
