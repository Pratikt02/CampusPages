import { Router } from 'express';
import { Document } from '../models/Document.js';
import { PageBookmark } from '../models/PageBookmark.js';
import { ReadingProgress } from '../models/ReadingProgress.js';
import { StudyList } from '../models/StudyList.js';
import { StudyReminder } from '../models/StudyReminder.js';
import { requireAuth, httpError } from '../middleware/auth.js';
import { isObjectId } from '../documents/validation.js';
import { VISIBLE } from './public.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const MAX_LISTS = 30;
const MAX_LIST_DOCUMENTS = 100;
const MAX_REMINDER_DAYS = 365;
const PAGE_FIELDS = 'title subject fileType pageCount academicCategory academicYear branch standard course semester materialType';
const validBody = (body, allowed) => body && typeof body === 'object' && !Array.isArray(body)
  && Object.keys(body).every((key) => allowed.includes(key));
const idOr404 = (value) => {
  if (!isObjectId(value)) throw httpError(404, 'NOT_FOUND', 'Study item not found.');
  return value;
};
const pageNumber = (value, max) => {
  const page = Number(value);
  if (!Number.isSafeInteger(page) || page < 1 || page > max) throw httpError(400, 'VALIDATION', 'Invalid page number.');
  return page;
};
const docDto = (doc) => ({
  id: String(doc._id),
  title: doc.title,
  fileType: doc.fileType,
  pageCount: doc.pageCount ?? null,
  subject: doc.subject?.name ? { id: String(doc.subject._id), name: doc.subject.name } : null,
  academicCategory: doc.academicCategory ?? 'legacy',
  academicYear: doc.academicYear ?? null,
  branch: doc.branch ?? null,
  standard: doc.standard ?? null,
  course: doc.course ?? null,
  semester: doc.semester ?? null,
  materialType: doc.materialType ?? 'study-notes',
});
const listDto = (list) => ({
  id: String(list._id),
  name: list.name,
  documents: (list.documents ?? []).filter(Boolean).map(docDto),
  createdAt: list.createdAt,
  updatedAt: list.updatedAt,
});
const reminderDto = (reminder) => ({
  id: String(reminder._id),
  title: reminder.title,
  dueAt: reminder.dueAt,
  document: reminder.document ? docDto(reminder.document) : null,
  notifiedAt: reminder.notifiedAt,
  completedAt: reminder.completedAt,
});

export function studyRouter(config) {
  const r = Router();
  r.use(requireAuth(config));
  r.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

  const visiblePdf = async (id) => {
    const doc = isObjectId(id)
      ? await Document.findOne({ _id: id, ...VISIBLE }).select('_id fileType pageCount').lean() : null;
    if (!doc || doc.fileType !== 'pdf') throw httpError(404, 'NOT_FOUND', 'PDF not found.');
    return doc;
  };
  const visibleDocument = async (id) => {
    const doc = isObjectId(id)
      ? await Document.findOne({ _id: id, ...VISIBLE }).select('_id').lean() : null;
    if (!doc) throw httpError(404, 'NOT_FOUND', 'Document not found.');
    return doc;
  };

  r.get('/progress', wrap(async (req, res) => {
    const items = await ReadingProgress.find({ user: req.auth.user._id })
      .sort({ updatedAt: -1 }).limit(12)
      .populate({ path: 'document', match: VISIBLE, select: PAGE_FIELDS, populate: { path: 'subject', select: 'name' } }).lean();
    res.json({ items: items.filter((item) => item.document).map((item) => ({
      document: docDto(item.document), page: item.page, updatedAt: item.updatedAt,
    })) });
  }));

  r.get('/documents/:id', wrap(async (req, res) => {
    const doc = await visiblePdf(req.params.id);
    const filter = { user: req.auth.user._id, document: doc._id };
    const [progress, bookmarks] = await Promise.all([
      ReadingProgress.findOne(filter).select('page updatedAt').lean(),
      PageBookmark.find(filter).select('page label createdAt updatedAt').sort({ page: 1 }).lean(),
    ]);
    res.json({
      page: progress?.page ?? 1,
      bookmarks: bookmarks.map(({ page, label, createdAt }) => ({ page, label, createdAt })),
    });
  }));

  r.put('/documents/:id/progress', wrap(async (req, res) => {
    const doc = await visiblePdf(req.params.id);
    if (!validBody(req.body, ['page'])) throw httpError(400, 'VALIDATION', 'Invalid reading progress.');
    const page = pageNumber(req.body.page, doc.pageCount ?? 1);
    const filter = { user: req.auth.user._id, document: doc._id };
    await ReadingProgress.findOneAndUpdate(filter, {
      $set: { page },
      $setOnInsert: filter,
    }, { upsert: true, new: true, runValidators: true });
    res.json({ page });
  }));

  r.post('/documents/:id/bookmarks', wrap(async (req, res) => {
    const doc = await visiblePdf(req.params.id);
    if (!validBody(req.body, ['page', 'label'])) throw httpError(400, 'VALIDATION', 'Invalid bookmark.');
    const page = pageNumber(req.body.page, doc.pageCount ?? 1);
    const label = req.body.label === undefined ? '' : typeof req.body.label === 'string' ? req.body.label.trim() : null;
    if (label === null || label.length > 80) throw httpError(400, 'VALIDATION', 'Bookmark labels must be at most 80 characters.');
    const filter = { user: req.auth.user._id, document: doc._id, page };
    const bookmark = await PageBookmark.findOneAndUpdate(filter, {
      $set: { label },
      $setOnInsert: filter,
    }, { upsert: true, new: true, runValidators: true }).select('page label createdAt').lean();
    res.json({ bookmark: { page: bookmark.page, label: bookmark.label, createdAt: bookmark.createdAt } });
  }));

  r.delete('/documents/:id/bookmarks/:page', wrap(async (req, res) => {
    const doc = await visiblePdf(req.params.id);
    const page = pageNumber(req.params.page, doc.pageCount ?? 1);
    await PageBookmark.deleteOne({ user: req.auth.user._id, document: doc._id, page });
    res.status(204).end();
  }));

  r.get('/lists', wrap(async (req, res) => {
    const lists = await StudyList.find({ user: req.auth.user._id }).sort({ updatedAt: -1 })
      .populate({ path: 'documents', match: VISIBLE, select: PAGE_FIELDS, populate: { path: 'subject', select: 'name' } }).lean();
    res.json({ items: lists.map(listDto) });
  }));

  r.post('/lists', wrap(async (req, res) => {
    if (!validBody(req.body, ['name']) || typeof req.body.name !== 'string') throw httpError(400, 'VALIDATION', 'Enter a study list name.');
    const name = req.body.name.trim();
    if (!name || name.length > 60) throw httpError(400, 'VALIDATION', 'Study list names must be 1–60 characters.');
    const user = req.auth.user._id;
    if (await StudyList.countDocuments({ user }) >= MAX_LISTS) throw httpError(409, 'LIMIT_REACHED', 'You can create up to 30 study lists.');
    try {
      const list = await StudyList.create({ user, name, nameKey: name.toLocaleLowerCase() });
      res.status(201).json({ item: listDto(list) });
    } catch (error) {
      if (error.code === 11000) throw httpError(409, 'CONFLICT', 'A study list with that name already exists.');
      throw error;
    }
  }));

  r.patch('/lists/:listId', wrap(async (req, res) => {
    if (!validBody(req.body, ['name']) || typeof req.body.name !== 'string') throw httpError(400, 'VALIDATION', 'Enter a study list name.');
    const name = req.body.name.trim();
    if (!name || name.length > 60) throw httpError(400, 'VALIDATION', 'Study list names must be 1–60 characters.');
    const filter = { _id: idOr404(req.params.listId), user: req.auth.user._id };
    try {
      const list = await StudyList.findOneAndUpdate(filter, { $set: { name, nameKey: name.toLocaleLowerCase() } }, { new: true, runValidators: true })
        .populate({ path: 'documents', match: VISIBLE, select: PAGE_FIELDS, populate: { path: 'subject', select: 'name' } }).lean();
      if (!list) throw httpError(404, 'NOT_FOUND', 'Study list not found.');
      res.json({ item: listDto(list) });
    } catch (error) {
      if (error.code === 11000) throw httpError(409, 'CONFLICT', 'A study list with that name already exists.');
      throw error;
    }
  }));

  r.delete('/lists/:listId', wrap(async (req, res) => {
    const result = await StudyList.deleteOne({ _id: idOr404(req.params.listId), user: req.auth.user._id });
    if (!result.deletedCount) throw httpError(404, 'NOT_FOUND', 'Study list not found.');
    res.status(204).end();
  }));

  r.put('/lists/:listId/documents/:documentId', wrap(async (req, res) => {
    const listId = idOr404(req.params.listId);
    const doc = await visibleDocument(req.params.documentId);
    const filter = { _id: listId, user: req.auth.user._id };
    const list = await StudyList.findOne(filter).select('documents').lean();
    if (!list) throw httpError(404, 'NOT_FOUND', 'Study list not found.');
    if (list.documents.some((id) => String(id) === String(doc._id))) return res.json({ added: false });
    if (list.documents.length >= MAX_LIST_DOCUMENTS) throw httpError(409, 'LIMIT_REACHED', 'A study list can contain up to 100 resources.');
    await StudyList.updateOne(filter, { $addToSet: { documents: doc._id } });
    res.json({ added: true });
  }));

  r.delete('/lists/:listId/documents/:documentId', wrap(async (req, res) => {
    const filter = { _id: idOr404(req.params.listId), user: req.auth.user._id };
    const result = await StudyList.updateOne(filter, { $pull: { documents: idOr404(req.params.documentId) } });
    if (!result.matchedCount) throw httpError(404, 'NOT_FOUND', 'Study list not found.');
    res.status(204).end();
  }));

  r.get('/reminders', wrap(async (req, res) => {
    const reminders = await StudyReminder.find({ user: req.auth.user._id, completedAt: null })
      .sort({ dueAt: 1 }).limit(100)
      .populate({ path: 'document', match: VISIBLE, select: PAGE_FIELDS, populate: { path: 'subject', select: 'name' } }).lean();
    res.json({ items: reminders.map((reminder) => ({
      ...reminderDto(reminder),
      document: reminder.document ? docDto(reminder.document) : null,
    })) });
  }));

  r.post('/reminders', wrap(async (req, res) => {
    if (!validBody(req.body, ['title', 'dueAt', 'documentId']) || typeof req.body.title !== 'string' || typeof req.body.dueAt !== 'string') {
      throw httpError(400, 'VALIDATION', 'Enter a reminder title and date.');
    }
    const title = req.body.title.trim();
    const dueAt = new Date(req.body.dueAt);
    const now = Date.now();
    if (!title || title.length > 120 || !Number.isFinite(+dueAt) || +dueAt <= now || +dueAt > now + MAX_REMINDER_DAYS * 24 * 60 * 60 * 1000) {
      throw httpError(400, 'VALIDATION', 'Choose a title and a future date within the next year.');
    }
    let document = null;
    if (req.body.documentId !== undefined && req.body.documentId !== null && req.body.documentId !== '') {
      document = (await visibleDocument(req.body.documentId))._id;
    }
    const reminder = await StudyReminder.create({ user: req.auth.user._id, title, dueAt, document });
    const populated = await StudyReminder.findById(reminder._id)
      .populate({ path: 'document', match: VISIBLE, select: PAGE_FIELDS, populate: { path: 'subject', select: 'name' } }).lean();
    res.status(201).json({ item: reminderDto(populated) });
  }));

  r.post('/reminders/:id/delivered', wrap(async (req, res) => {
    const id = idOr404(req.params.id);
    const now = new Date();
    const reminder = await StudyReminder.findOneAndUpdate({
      _id: id, user: req.auth.user._id, completedAt: null, notifiedAt: null, dueAt: { $lte: now },
    }, { $set: { notifiedAt: now } }, { new: true }).lean();
    if (reminder) return res.json({ delivered: true });
    const exists = await StudyReminder.exists({ _id: id, user: req.auth.user._id });
    if (!exists) throw httpError(404, 'NOT_FOUND', 'Reminder not found.');
    res.json({ delivered: false });
  }));

  r.post('/reminders/:id/complete', wrap(async (req, res) => {
    const id = idOr404(req.params.id);
    const reminder = await StudyReminder.findOneAndUpdate(
      { _id: id, user: req.auth.user._id, completedAt: null },
      { $set: { completedAt: new Date() } },
      { new: true },
    ).lean();
    if (reminder) return res.json({ completed: true });
    const exists = await StudyReminder.exists({ _id: id, user: req.auth.user._id });
    if (!exists) throw httpError(404, 'NOT_FOUND', 'Reminder not found.');
    res.json({ completed: true });
  }));

  r.delete('/reminders/:id', wrap(async (req, res) => {
    const result = await StudyReminder.deleteOne({ _id: idOr404(req.params.id), user: req.auth.user._id });
    if (!result.deletedCount) throw httpError(404, 'NOT_FOUND', 'Reminder not found.');
    res.status(204).end();
  }));

  return r;
}
