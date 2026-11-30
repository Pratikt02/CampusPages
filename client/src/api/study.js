import { api } from './client.js';

const encode = (value) => encodeURIComponent(value);
const root = '/study';

export const studyApi = {
  progress: (signal) => api(`${root}/progress`, { signal }),
  reading: (documentId, signal) => api(`${root}/documents/${encode(documentId)}`, { signal }),
  saveProgress: (documentId, page) => api(`${root}/documents/${encode(documentId)}/progress`, { method: 'PUT', body: { page } }),
  addBookmark: (documentId, page, label = '') => api(`${root}/documents/${encode(documentId)}/bookmarks`, { method: 'POST', body: { page, label } }),
  removeBookmark: (documentId, page) => api(`${root}/documents/${encode(documentId)}/bookmarks/${page}`, { method: 'DELETE' }),
  lists: (signal) => api(`${root}/lists`, { signal }),
  createList: (name) => api(`${root}/lists`, { method: 'POST', body: { name } }),
  renameList: (listId, name) => api(`${root}/lists/${encode(listId)}`, { method: 'PATCH', body: { name } }),
  deleteList: (listId) => api(`${root}/lists/${encode(listId)}`, { method: 'DELETE' }),
  addToList: (listId, documentId) => api(`${root}/lists/${encode(listId)}/documents/${encode(documentId)}`, { method: 'PUT' }),
  removeFromList: (listId, documentId) => api(`${root}/lists/${encode(listId)}/documents/${encode(documentId)}`, { method: 'DELETE' }),
  reminders: (signal) => api(`${root}/reminders`, { signal }),
  createReminder: (reminder) => api(`${root}/reminders`, { method: 'POST', body: reminder }),
  markReminderDelivered: (reminderId) => api(`${root}/reminders/${encode(reminderId)}/delivered`, { method: 'POST' }),
  completeReminder: (reminderId) => api(`${root}/reminders/${encode(reminderId)}/complete`, { method: 'POST' }),
  deleteReminder: (reminderId) => api(`${root}/reminders/${encode(reminderId)}`, { method: 'DELETE' }),
};
