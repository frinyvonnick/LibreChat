import { Model } from 'mongoose';
import conversationGoalSchema, { IConversationGoal } from '~/schema/conversationGoal';
import { applyTenantIsolation } from '~/models/plugins/tenantIsolation';

export function createConversationGoalModel(
  mongoose: typeof import('mongoose'),
): Model<IConversationGoal> {
  applyTenantIsolation(conversationGoalSchema);
  return (
    mongoose.models.ConversationGoal ||
    mongoose.model<IConversationGoal>('ConversationGoal', conversationGoalSchema)
  );
}
