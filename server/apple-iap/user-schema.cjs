// Add before mongoose.model('User', userSchema), not after the model is compiled.
module.exports = function addAppleMembershipSchema(userSchema, mongoose) {
  userSchema.add({ appleMembership: {
    type: new mongoose.Schema({ active: Boolean, categoryIds: [mongoose.Schema.Types.ObjectId], leaderAccess: Boolean, planId: mongoose.Schema.Types.ObjectId, productId: String, transactionId: String, originalTransactionId: String, environment: String, purchaseDate: Number, signedDate: Number, expiresAt: Date, revokedAt: Date }, { _id: false }),
    default: undefined,
  } });
};
