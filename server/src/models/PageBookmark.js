import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  document: { type: mongoose.Schema.Types.ObjectId, ref: 'Document', required: true },
  page: { type: Number, required: true, min: 1 },
  label: { type: String, trim: true, maxlength: 80, default: '' },
}, { timestamps: true });

schema.index({ user: 1, document: 1, page: 1 }, { unique: true });
schema.index({ user: 1, updatedAt: -1 });

export const PageBookmark = mongoose.models.PageBookmark || mongoose.model('PageBookmark', schema);
