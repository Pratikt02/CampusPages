import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../api/study.js', () => ({
  studyApi: {
    lists: vi.fn(),
    createList: vi.fn(),
    addToList: vi.fn(),
    reminders: vi.fn(),
    createReminder: vi.fn(),
  },
}));
vi.mock('../../api/documents.js', () => ({ docsApi: { list: vi.fn() } }));
const { studyApi } = await import('../../api/study.js');
const { docsApi } = await import('../../api/documents.js');
const { default: StudyListsPage } = await import('./StudyListsPage.jsx');
const { default: RemindersPage } = await import('./RemindersPage.jsx');

const resource = { id: 'doc-1', title: 'Operating Systems', fileType: 'pdf', subject: { name: 'Computer Science' } };
let lists;
let reminders;

beforeEach(() => {
  lists = [];
  reminders = [];
  studyApi.lists.mockImplementation(async () => ({ items: lists }));
  studyApi.createList.mockImplementation(async (name) => {
    const item = { id: 'list-1', name, documents: [] };
    lists = [item];
    return { item };
  });
  studyApi.addToList.mockImplementation(async () => {
    lists = lists.map((list) => ({ ...list, documents: [resource] }));
    return { added: true };
  });
  studyApi.reminders.mockImplementation(async () => ({ items: reminders }));
  studyApi.createReminder.mockImplementation(async (reminder) => {
    const item = { ...reminder, id: 'reminder-1', dueAt: reminder.dueAt };
    reminders = [item];
    return { item };
  });
  docsApi.list.mockResolvedValue({ items: [resource] });
});

const renderPage = (Page) => render(<MemoryRouter><Page /></MemoryRouter>);

describe('study tools pages', () => {
  it('creates a personal list and adds a published resource to it', async () => {
    renderPage(StudyListsPage);
    await userEvent.type(screen.getByLabelText('List name'), 'Exam revision');
    await userEvent.click(screen.getByRole('button', { name: 'Create list' }));
    await screen.findByRole('heading', { name: 'Exam revision' });

    await userEvent.type(screen.getByLabelText('Search published resources'), 'Operating');
    await userEvent.click(await screen.findByRole('button', { name: 'Add' }));
    expect(studyApi.createList).toHaveBeenCalledWith('Exam revision');
    expect(studyApi.addToList).toHaveBeenCalledWith('list-1', 'doc-1');
    expect(await screen.findByText('Saved resources (1)')).toBeInTheDocument();
  });

  it('schedules a future browser reminder and displays it', async () => {
    const due = new Date(Date.now() + 60 * 60 * 1000);
    const localDate = new Date(due.getTime() - due.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    renderPage(RemindersPage);

    await userEvent.type(screen.getByLabelText('What should you study?'), 'Review process scheduling');
    fireEvent.change(screen.getByLabelText('Date and time'), { target: { value: localDate } });
    await userEvent.click(screen.getByRole('button', { name: 'Set reminder' }));

    await waitFor(() => expect(studyApi.createReminder).toHaveBeenCalledWith({
      title: 'Review process scheduling',
      dueAt: expect.any(String),
    }));
    expect(new Date(studyApi.createReminder.mock.calls[0][0].dueAt).getTime()).toBeGreaterThan(Date.now());
    expect(await screen.findByText('Review process scheduling')).toBeInTheDocument();
  });
});
