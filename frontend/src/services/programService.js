import api from './api';

export const programService = {
  getAll: (params) => api.get('/programs', { params }),
  getById: (id) => api.get(`/programs/${id}`),
  // Multipart, so a programme can be created with its attachments (December 2026).
  create: (data) => api.post('/programs', data, { headers: { 'Content-Type': 'multipart/form-data' } }),
  update: (id, data) => api.put(`/programs/${id}`, data),
  updateStatus: (id, status) => api.patch(`/programs/${id}/status`, { status }),
  delete: (id) => api.delete(`/programs/${id}`),
  addMilestone: (id, data) => api.post(`/programs/${id}/milestones`, data),
  updateMilestone: (id, milestoneId, data) => api.put(`/programs/${id}/milestones/${milestoneId}`, data),
  submit: (id) => api.patch(`/programs/${id}/submit`),
  approve: (id) => api.patch(`/programs/${id}/approve`),
  reject: (id, reason) => api.patch(`/programs/${id}/reject`, { reason }),
  // Participation. join/withdraw are the youth side; participants/decide are the staff side.
  join: (id) => api.post(`/programs/${id}/join`),
  withdraw: (id) => api.delete(`/programs/${id}/join`),
  getParticipants: (id) => api.get(`/programs/${id}/participants`),
  decideParticipant: (id, youthId, decision, reason) =>
    api.patch(`/programs/${id}/participants/${youthId}`, { decision, reason }),
  getStats: (params) => api.get('/programs/stats', { params }),
  // Attachments: added and removed by the programme's editors, opened through the authorised route.
  addAttachments: (id, data) => api.post(`/programs/${id}/attachments`, data, { headers: { 'Content-Type': 'multipart/form-data' } }),
  removeAttachment: (id, attachmentId) => api.delete(`/programs/${id}/attachments/${attachmentId}`),
  attachment: (id, attachmentId, { inline = false } = {}) =>
    api.get(`/programs/${id}/attachments/${attachmentId}`, { params: inline ? { inline: 1 } : {}, responseType: 'blob' }),
  // Programme counts per barangay (plus municipality-wide), for the grouped view.
  getBarangaySummary: (params) => api.get('/programs/barangay-summary', { params }),
};
