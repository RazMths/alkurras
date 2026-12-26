import { beforeEach, describe, expect, it } from 'vitest';
import {
  createBlankPage,
  createNewNotebookRecord,
  NotebookRepository,
} from '../../src/storage/NotebookRepository';
import { validateBackupBundle } from '../../src/storage/schema';
import { StrokeElement } from '../../src/types';

function sampleStroke(pageId: string, label: number): StrokeElement {
  return {
    id: `st_${label}`,
    pageId,
    type: 'stroke',
    tool: 'pen',
    color: '#2555a8',
    width: 3.5,
    opacity: 1,
    smoothing: 0.55,
    points: [
      [20 + label, 40, 0.5, 10],
      [80 + label, 90, 0.7, 25],
    ],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

describe('NotebookRepository (IndexedDB persistence & backups)', () => {
  let repo: NotebookRepository;

  beforeEach(async () => {
    repo = new NotebookRepository();
    const existing = await repo.listNotebooks();
    for (const nb of existing) {
      await repo.deleteNotebook(nb);
    }
  });

  it('persists 3 independent notebooks with multiple pages each and restores them accurately', async () => {
    const titles = ['الجبر والهندسة', 'التفاضل والتكامل', 'الفيزياء الحديثة'];
    const ids: string[] = [];

    for (let i = 0; i < 3; i++) {
      const { notebook, firstPage } = createNewNotebookRecord(titles[i], 'lined', true, i);
      const p2 = createBlankPage(notebook.id, 'grid', false);
      const p3 = createBlankPage(notebook.id, 'dot', true);

      firstPage.elements.push(sampleStroke(firstPage.id, i * 10 + 1));
      p2.elements.push(sampleStroke(p2.id, i * 10 + 2));
      p3.elements.push(sampleStroke(p3.id, i * 10 + 3));

      notebook.pageIds = [firstPage.id, p2.id, p3.id];
      await repo.saveNotebookWithPages(notebook, [firstPage, p2, p3]);
      ids.push(notebook.id);
    }

    // Simulate reload with a fresh repository instance
    await repo.close();
    const reopened = new NotebookRepository();
    const loaded = await reopened.listNotebooks();
    expect(loaded.length).toBe(3);

    for (let i = 0; i < 3; i++) {
      const nb = await reopened.getNotebook(ids[i]);
      expect(nb).not.toBeNull();
      expect(nb!.title).toBe(titles[i]);
      expect(nb!.pageIds.length).toBe(3);

      const pages = await reopened.getPagesForNotebook(nb!);
      expect(pages.length).toBe(3);
      expect(pages[0].paperType).toBe('lined');
      expect(pages[1].paperType).toBe('grid');
      expect(pages[2].paperType).toBe('dot');
      expect(pages[0].elements[0].id).toBe(`st_${i * 10 + 1}`);
      expect(pages[2].elements[0].id).toBe(`st_${i * 10 + 3}`);
    }
    await reopened.close();
  });

  it('exports and imports a validated full backup bundle and rejects invalid payloads', async () => {
    const { notebook, firstPage } = createNewNotebookRecord('نسخة اختبارية', 'grid', true, 1);
    firstPage.elements.push(sampleStroke(firstPage.id, 99));
    await repo.saveNotebookWithPages(notebook, [firstPage]);

    const backup = await repo.exportBackup();
    expect(validateBackupBundle(backup).valid).toBe(true);
    expect(validateBackupBundle({ foo: 'bar' }).valid).toBe(false);
    expect(validateBackupBundle({ format: 'alkurras-backup', notebooks: [], pages: [] }).valid).toBe(false);

    await repo.deleteNotebook(notebook);
    expect((await repo.listNotebooks()).length).toBe(0);

    const restored = await repo.importBackup(backup);
    expect(restored.notebooks.length).toBe(1);
    const pages = await repo.getPagesForNotebook(restored.notebooks[0]);
    expect(pages[0].elements[0].id).toBe('st_99');
  });
});
