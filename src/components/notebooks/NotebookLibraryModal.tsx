import { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  Copy,
  Download,
  Edit3,
  FilePlus2,
  FolderPlus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Notebook, Page } from '../../types';

interface NotebookLibraryModalProps {
  open: boolean;
  notebooks: Notebook[];
  activeNotebookId: string | null;
  activePages: Page[];
  activePageIndex: number;
  onClose(): void;
  onSelectNotebook(id: string): void;
  onCreateNotebook(title: string): void;
  onRenameNotebook(id: string, title: string): void;
  onDuplicateNotebook(id: string): void;
  onDeleteNotebook(id: string): void;
  onAddPage(): void;
  onDeletePage(pageId: string): void;
  onReorderPage(pageIndex: number, direction: -1 | 1): void;
  onJumpToPage(pageIndex: number): void;
  onExportBackup(): void;
  onImportBackup(file: File): void;
}

export function NotebookLibraryModal({
  open,
  notebooks,
  activeNotebookId,
  activePages,
  activePageIndex,
  onClose,
  onSelectNotebook,
  onCreateNotebook,
  onRenameNotebook,
  onDuplicateNotebook,
  onDeleteNotebook,
  onAddPage,
  onDeletePage,
  onReorderPage,
  onJumpToPage,
  onExportBackup,
  onImportBackup,
}: NotebookLibraryModalProps) {
  const [newTitle, setNewTitle] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTitle.trim();
    onCreateNotebook(trimmed || `كراس ${notebooks.length + 1}`);
    setNewTitle('');
  };

  const startRename = (nb: Notebook) => {
    setEditingId(nb.id);
    setEditTitle(nb.title);
  };

  const commitRename = (id: string) => {
    const trimmed = editTitle.trim();
    if (trimmed) onRenameNotebook(id, trimmed);
    setEditingId(null);
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="مكتبة الكراريس"
      data-testid="notebook-library-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="panel-card">
        <div className="panel-header">
          <h2 className="panel-title">
            <BookOpen size={19} /> مكتبة الكراريس والصفحات
          </h2>
          <button type="button" className="tb-btn" onClick={onClose} aria-label="إغلاق">
            <X size={18} />
          </button>
        </div>

        <div className="panel-body">
          {/* Create new notebook */}
          <form onSubmit={handleCreate} style={{ display: 'flex', gap: 8 }}>
            <input
              type="text"
              className="text-input"
              placeholder="اسم الكراس الجديد (مثال: الجبر - الصف التاسع)"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              data-testid="input-new-notebook-title"
            />
            <button type="submit" className="primary-btn" style={{ flexShrink: 0 }} data-testid="btn-create-notebook">
              <FolderPlus size={16} /> إنشاء كراس
            </button>
          </form>

          {/* Notebooks Grid */}
          <section>
            <h3 className="section-title">الكراريس ({notebooks.length})</h3>
            <div className="notebook-grid">
              {notebooks.map((nb) => {
                const isActive = nb.id === activeNotebookId;
                const isEditing = editingId === nb.id;
                const isConfirming = confirmDeleteId === nb.id;
                return (
                  <div
                    key={nb.id}
                    className={`notebook-card ${isActive ? 'active' : ''}`}
                    data-testid={`notebook-card-${nb.id}`}
                    onClick={() => {
                      if (!isEditing && !isConfirming) onSelectNotebook(nb.id);
                    }}
                  >
                    <div className="notebook-card-top">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
                        <span
                          className="notebook-spine"
                          style={{ backgroundColor: nb.coverColor || '#c95d46' }}
                        />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          {isEditing ? (
                            <div
                              style={{ display: 'flex', gap: 4 }}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="text"
                                className="text-input"
                                style={{ padding: '4px 6px', fontSize: 12 }}
                                value={editTitle}
                                autoFocus
                                onChange={(e) => setEditTitle(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') commitRename(nb.id);
                                  if (e.key === 'Escape') setEditingId(null);
                                }}
                              />
                              <button
                                type="button"
                                className="primary-btn"
                                style={{ padding: '4px 7px' }}
                                onClick={() => commitRename(nb.id)}
                                aria-label="حفظ الاسم"
                              >
                                <Check size={14} />
                              </button>
                            </div>
                          ) : (
                            <div
                              style={{
                                fontWeight: 700,
                                fontSize: 13,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {nb.title}
                            </div>
                          )}
                          <div className="notebook-meta">{nb.pageIds.length} صفحة</div>
                        </div>
                      </div>
                    </div>

                    {isConfirming ? (
                      <div
                        style={{ display: 'flex', gap: 6, marginTop: 4 }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          className="danger-btn"
                          style={{ flex: 1, justifyContent: 'center' }}
                          onClick={() => {
                            onDeleteNotebook(nb.id);
                            setConfirmDeleteId(null);
                          }}
                          data-testid="btn-confirm-delete-notebook"
                        >
                          تأكيد الحذف
                        </button>
                        <button
                          type="button"
                          className="secondary-btn"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          إلغاء
                        </button>
                      </div>
                    ) : (
                      <div className="notebook-actions" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="preset-btn"
                          onClick={() => startRename(nb)}
                          title="إعادة تسمية"
                          aria-label="إعادة تسمية"
                        >
                          <Edit3 size={13} />
                        </button>
                        <button
                          type="button"
                          className="preset-btn"
                          onClick={() => onDuplicateNotebook(nb.id)}
                          title="نسخ الكراس"
                          aria-label="نسخ الكراس"
                        >
                          <Copy size={13} />
                        </button>
                        <button
                          type="button"
                          className="preset-btn"
                          style={{ color: '#ff9c9c', marginRight: 'auto' }}
                          disabled={notebooks.length <= 1}
                          onClick={() => setConfirmDeleteId(nb.id)}
                          title={notebooks.length <= 1 ? 'لا يمكن حذف آخر كراس' : 'حذف الكراس'}
                          aria-label="حذف الكراس"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Active Notebook Pages Management */}
          <section>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <h3 className="section-title" style={{ margin: 0 }}>
                صفحات الكراس الحالي ({activePages.length})
              </h3>
              <button type="button" className="secondary-btn" onClick={onAddPage} data-testid="btn-modal-add-page">
                <FilePlus2 size={14} /> إضافة صفحة
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {activePages.map((pg, idx) => (
                <div
                  key={pg.id}
                  className={`page-strip-item ${idx === activePageIndex ? 'active' : ''}`}
                >
                  <button
                    type="button"
                    className="tb-btn"
                    style={{ justifyContent: 'flex-start', padding: '0 6px', flex: 1 }}
                    onClick={() => {
                      onJumpToPage(idx);
                      onClose();
                    }}
                  >
                    <span style={{ fontWeight: 700 }}>صفحة {idx + 1}</span>
                    <span className="notebook-meta" style={{ marginRight: 8 }}>
                      ({pg.elements.length} عنصر)
                    </span>
                  </button>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      className="preset-btn"
                      disabled={idx === 0}
                      onClick={() => onReorderPage(idx, -1)}
                      title="نقل لأعلى"
                      aria-label="نقل لأعلى"
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      className="preset-btn"
                      disabled={idx === activePages.length - 1}
                      onClick={() => onReorderPage(idx, 1)}
                      title="نقل لأسفل"
                      aria-label="نقل لأسفل"
                    >
                      <ArrowDown size={13} />
                    </button>
                    <button
                      type="button"
                      className="preset-btn"
                      style={{ color: '#ff9c9c' }}
                      disabled={activePages.length <= 1}
                      onClick={() => onDeletePage(pg.id)}
                      title="حذف الصفحة"
                      aria-label="حذف الصفحة"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Backup Export / Import Footer */}
        <div className="panel-footer">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="secondary-btn" onClick={onExportBackup} data-testid="btn-export-backup">
              <Download size={14} /> تصدير نسخة كاملة (JSON)
            </button>
            <button
              type="button"
              className="secondary-btn"
              onClick={() => fileRef.current?.click()}
              data-testid="btn-import-backup"
            >
              <Upload size={14} /> استيراد نسخة احتياطية
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportBackup(file);
                e.target.value = '';
              }}
            />
          </div>
          <button type="button" className="primary-btn" onClick={onClose}>
            تم
          </button>
        </div>
      </div>
    </div>
  );
}
