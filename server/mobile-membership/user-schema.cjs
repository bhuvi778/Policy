module.exports = (schema, mongoose) => schema.add({
  profileCompletedAt: Date,
  dob: { type: String, default: '' }, pinCode: { type: String, default: '' },
  // Optional legacy value remains readable/editable; never required for signup.
  licBranch: { type: String, default: '' },
  lastPaidMembershipAt: Date,
  downloadUsageDate: String,
  autopayTrialUsedAt: Date,
  autopaySetupLocked: { type: Boolean, default: false },
  autopaySubscriptionId: String,
  membershipWhatsAppConsent: { type: Boolean, default: false },
  membershipWhatsAppConsentAt: Date,
  trial: { type: new mongoose.Schema({
    granted: Boolean, status: { type: String, enum: ['active', 'converted', 'revoked'] },
    startsAt: Date, endsAt: Date, dailyDownloadLimit: Number,
  }, { _id: false }), default: undefined },
});
