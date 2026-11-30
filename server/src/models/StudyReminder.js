import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  dueAt: { type: Date, required: true },
  document: { type: mongoose.Schema.Types.ObjectId, ref: 'Document', default: null },
  notifiedAt: { type: Date, default: null },
  completedAt: { type: Date, default: null },
}, { timestamps: true });

schema.index({ user: 1, completedAt: 1, dueAt: 1 });

export const StudyReminder = mongoose.models.StudyReminder || mongoose.model('StudyReminder', schema);
