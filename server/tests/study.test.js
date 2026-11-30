import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { User } from '../src/models/User.js';
import { Session } from '../src/models/Session.js';
import { Subject } from '../src/models/Subject.js';
import { Document } from '../src/models/Document.js';
import { PageBookmark } from '../src/models/PageBookmark.js';
import { ReadingProgress } from '../src/models/ReadingProgress.js';
import { StudyList } from '../src/models/StudyList.js';
import { StudyReminder } from '../src/models/StudyReminder.js';
import { hashPassword } from '../src/services/password.js';
import { createMemoryStorage } from '../src/storage/memoryAdapter.js';

const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'correct-horse-battery';
const env = { NODE_ENV: 'test', CLIENT_ORIGINS: ORIGIN, LOGIN_MAX_PER_15MIN: '1000' };
const models = [User, Session, Subject, Document, PageBookmark, ReadingProgress, StudyList, StudyReminder];
let mongod; let app; let student; let subject; let studentSession; let secondSession; let pdfDoc; let imageDoc;

const login = async (email) => {
  const agent = request.agent(app);
  const response = await agent.post('/api/auth/login').set('Origin', ORIGIN).send({ email, password: PASSWORD });
  return { agent, csrf: response.body.csrfToken };
};
const send = (session, method, url) => session.agent[method](url).set('Origin', ORIGIN).set('X-CSRF-Token', session.csrf);

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all(models.map((model) => model.syncIndexes()));
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await Promise.all(models.map((model) => model.deleteMany({})));
  app = createApp(loadConfig(env), { storage: createMemoryStorage() });
  const passwordHash = await hashPassword(PASSWORD);
  [student] = await User.create([{ name: 'Student', email: 'student@example.edu', passwordHash }]);
  await User.create({ name: 'Other Student', email: 'other@example.edu', passwordHash });
  subject = await Subject.create({ name: 'Operating Systems', slug: 'operating-systems' });
  pdfDoc = await Document.create({
    title: 'OS Notes', subject: subject._id, fileType: 'pdf', mimeType: 'application/pdf', objectKey: 'private/os.pdf',
    fileSize: 1024, pageCount: 3, processingStatus: 'ready', publicationStatus: 'published', uploader: student._id,
  });
  imageDoc = await Document.create({
    title: 'Diagram', subject: subject._id, fileType: 'image', mimeType: 'image/png', objectKey: 'private/diagram.png',
    fileSize: 1024, width: 40, height: 30, processingStatus: 'ready', publicationStatus: 'published', uploader: student._id,
  });
  studentSession = await login('student@example.edu');
  secondSession = await login('other@example.edu');
});

describe('study data access', () => {
  it('requires an authenticated session for study data', async () => {
    const response = await request(app).get('/api/study/progress');
    expect(response.status).toBe(401);
  });
});

describe('reading progress and page bookmarks', () => {
  it('stores progress and bookmarks per user and validates PDF page numbers', async () => {
    const url = `/api/study/documents/${pdfDoc.id}`;
    expect((await studentSession.agent.get(url)).body).toEqual({ page: 1, bookmarks: [] });
    expect((await send(studentSession, 'put', `${url}/progress`).send({ page: 2 })).body).toEqual({ page: 2 });
    const saved = await send(studentSession, 'post', `${url}/bookmarks`).send({ page: 2, label: 'Deadlocks' });
    expect(saved.status).toBe(200);
    expect(saved.body.bookmark).toMatchObject({ page: 2, label: 'Deadlocks' });
    await send(studentSession, 'post', `${url}/bookmarks`).send({ page: 2, label: 'Updated label' });
    expect((await studentSession.agent.get(url)).body).toMatchObject({
      page: 2, bookmarks: [{ page: 2, label: 'Updated label' }],
    });
    expect((await secondSession.agent.get(url)).body).toEqual({ page: 1, bookmarks: [] });
    expect((await send(studentSession, 'put', `${url}/progress`).send({ page: 4 })).status).toBe(400);
    expect((await send(studentSession, 'post', `${url}/bookmarks`).send({ page: 0 })).status).toBe(400);
    expect((await studentSession.agent.get(`/api/study/documents/${imageDoc.id}`)).status).toBe(404);
    expect((await send(studentSession, 'delete', `${url}/bookmarks/2`)).status).toBe(204);
  });
});

describe('personal study lists', () => {
  it('creates lists, prevents duplicate names, and adds/removes only published resources', async () => {
    const created = await send(studentSession, 'post', '/api/study/lists').send({ name: 'Exam revision' });
    expect(created.status).toBe(201);
    const listId = created.body.item.id;
    expect((await send(studentSession, 'post', '/api/study/lists').send({ name: 'exam REVISION' })).status).toBe(409);
    expect((await send(studentSession, 'put', `/api/study/lists/${listId}/documents/${pdfDoc.id}`)).body).toEqual({ added: true });
    expect((await send(studentSession, 'put', `/api/study/lists/${listId}/documents/${pdfDoc.id}`)).body).toEqual({ added: false });
    expect((await studentSession.agent.get('/api/study/lists')).body.items[0].documents).toMatchObject([{ id: String(pdfDoc._id), title: 'OS Notes' }]);
    expect((await secondSession.agent.get('/api/study/lists')).body.items).toEqual([]);
    expect((await send(secondSession, 'delete', `/api/study/lists/${listId}`)).status).toBe(404);
    expect((await send(studentSession, 'patch', `/api/study/lists/${listId}`).send({ name: 'Final review' })).body.item.name).toBe('Final review');
    expect((await send(studentSession, 'delete', `/api/study/lists/${listId}/documents/${pdfDoc.id}`)).status).toBe(204);
    expect((await send(studentSession, 'delete', `/api/study/lists/${listId}`)).status).toBe(204);
  });
});

describe('browser study reminders', () => {
  it('validates schedules, lists reminders, and claims due notifications exactly once', async () => {
    expect((await send(studentSession, 'post', '/api/study/reminders').send({ title: 'Review notes', dueAt: 'invalid' })).status).toBe(400);
    const dueAt = new Date(Date.now() + 60_000).toISOString();
    const created = await send(studentSession, 'post', '/api/study/reminders').send({
      title: 'Review notes', dueAt, documentId: String(pdfDoc._id),
    });
    expect(created.status).toBe(201);
    const reminderId = created.body.item.id;
    expect(created.body.item.document).toMatchObject({ id: String(pdfDoc._id), title: 'OS Notes' });
    expect((await secondSession.agent.get('/api/study/reminders')).body.items).toEqual([]);
    expect((await send(studentSession, 'post', `/api/study/reminders/${reminderId}/delivered`)).body).toEqual({ delivered: false });
    await StudyReminder.updateOne({ _id: reminderId }, { $set: { dueAt: new Date(Date.now() - 1000) } });
    expect((await send(studentSession, 'post', `/api/study/reminders/${reminderId}/delivered`)).body).toEqual({ delivered: true });
    expect((await send(studentSession, 'post', `/api/study/reminders/${reminderId}/delivered`)).body).toEqual({ delivered: false });
    expect((await send(studentSession, 'post', `/api/study/reminders/${reminderId}/complete`)).body).toEqual({ completed: true });
    expect((await studentSession.agent.get('/api/study/reminders')).body.items).toEqual([]);
  });
});
