import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  nameKey: { type: String, required: true, select: false },
  documents: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Document' }], default: [], validate: (v) => v.length <= 100 },
}, { timestamps: true });

schema.index({ user: 1, nameKey: 1 }, { unique: true });
schema.index({ user: 1, updatedAt: -1 });

export const StudyList = mongoose.models.StudyList || mongoose.model('StudyList', schema);
