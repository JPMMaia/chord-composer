import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const library = vi.hoisted(() => ({
  listLibrary: vi.fn(),
  removeFromLibrary: vi.fn(async () => {}),
  renameInLibrary: vi.fn(async () => {}),
  duplicateInLibrary: vi.fn(async () => {}),
  addToLibrary: vi.fn(),
}));
vi.mock('@/engine/projectLibrary', async importOriginal => ({
  ...(await importOriginal<typeof import('@/engine/projectLibrary')>()),
  ...library,
}));

import { ProjectList } from '@/components/mobile/ProjectList';
import { FileIOProvider } from '@/context/fileIOContext';
import type { UseFileIOResult } from '@/hooks/useFileIO';
import type { LibraryEntry } from '@/engine/projectLibrary';
import { projectStore } from '@/store/projectStore';
import { projectFileStore } from '@/store/projectFileStore';

function entry(path: string, name: string): LibraryEntry {
  return { ref: { kind: 'path', path }, name, summary: 'C major · 120 BPM', modifiedAt: new Date(2026, 11, 8), unreadable: false };
}

function setup(entries: LibraryEntry[]) {
  library.listLibrary.mockResolvedValue(entries);
  const fileIO = {
    handleNew: vi.fn(() => {
      projectStore.getState().resetProject();
      projectFileStore.getState().clear();
    }),
    openRef: vi.fn(async () => true),
  } as unknown as UseFileIOResult;
  const flush = vi.fn(async () => {});
  const onClose = vi.fn();
  render(
    <FileIOProvider value={fileIO}>
      <ProjectList flush={flush} onClose={onClose} />
    </FileIOProvider>
  );
  return { fileIO, flush, onClose };
}

beforeEach(() => {
  vi.clearAllMocks();
  projectStore.getState().createProject();
  projectFileStore.getState().clear();
});

describe('My projects', () => {
  it('saves the open project before listing, so its card is current', async () => {
    const { flush } = setup([entry('/p/a.json', 'Rain')]);
    expect(await screen.findByText('Rain')).toBeInTheDocument();
    expect(flush).toHaveBeenCalled();
    expect(flush.mock.invocationCallOrder[0]).toBeLessThan(library.listLibrary.mock.invocationCallOrder[0]);
  });

  it('opens a project from its card', async () => {
    const { fileIO, onClose } = setup([entry('/p/a.json', 'Rain')]);
    fireEvent.click(await screen.findByText('Rain'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(fileIO.openRef).toHaveBeenCalledWith({ kind: 'path', path: '/p/a.json' });
  });

  it('starts a new project under the next free name', async () => {
    const { onClose } = setup([entry('/p/a.json', 'Song 1')]);
    await screen.findByText('Song 1');
    fireEvent.click(screen.getByRole('button', { name: /New project/ }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(projectStore.getState().project?.name).toBe('Song 2');
    expect(projectStore.getState().project?.bars.length).toBe(4);
  });

  it('renames the open project in the store, and another one in its file', async () => {
    projectFileStore.getState().markSaved(projectStore.getState().project!, { kind: 'path', path: '/p/a.json' });
    setup([entry('/p/a.json', 'Rain'), entry('/p/b.json', 'Snow')]);
    expect(await screen.findByText('Open now')).toBeInTheDocument();

    const rename = async (name: string, to: string) => {
      fireEvent.click(screen.getByRole('button', { name: `Actions for ${name}` }));
      fireEvent.click(screen.getByRole('menuitem', { name: /Rename/ }));
      fireEvent.change(screen.getByLabelText('Project name'), { target: { value: to } });
      fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
      await waitFor(() => expect(screen.queryByLabelText('Project name')).toBeNull());
    };

    await rename('Rain', 'Storm');
    expect(projectStore.getState().project?.name).toBe('Storm');
    expect(library.renameInLibrary).not.toHaveBeenCalled();

    await rename('Snow', 'Sleet');
    expect(library.renameInLibrary).toHaveBeenCalledWith({ kind: 'path', path: '/p/b.json' }, 'Sleet');
  });

  it('asks before deleting, and moves to the next project when the open one goes', async () => {
    projectFileStore.getState().markSaved(projectStore.getState().project!, { kind: 'path', path: '/p/a.json' });
    const { fileIO } = setup([entry('/p/a.json', 'Rain'), entry('/p/b.json', 'Snow')]);
    await screen.findByText('Rain');

    fireEvent.click(screen.getByRole('button', { name: 'Actions for Rain' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Delete/ }));
    expect(library.removeFromLibrary).not.toHaveBeenCalled();

    const card = screen.getByText(/This cannot be undone/).closest('li')!;
    fireEvent.click(within(card).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(library.removeFromLibrary).toHaveBeenCalledWith({ kind: 'path', path: '/p/a.json' }));
    await waitFor(() => expect(fileIO.openRef).toHaveBeenCalledWith({ kind: 'path', path: '/p/b.json' }));
  });

  it('says so when there is nothing yet', async () => {
    setup([]);
    expect(await screen.findByText('No projects yet')).toBeInTheDocument();
  });
});
