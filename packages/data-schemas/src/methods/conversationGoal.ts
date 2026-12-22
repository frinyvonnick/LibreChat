import type { Model } from 'mongoose';
import type {
  IConversationGoal,
  IConversationGoalBudget,
  ConversationGoalStatus,
} from '~/schema/conversationGoal';

export interface StartConversationGoalInput {
  user: string;
  conversationId: string;
  agentId?: string;
  condition: string;
  budget: IConversationGoalBudget;
  startedAt?: Date;
}

export type ConversationGoalPatch = Partial<
  Pick<
    IConversationGoal,
    'status' | 'relaunches' | 'pendingRelaunch' | 'turnsWithoutTool' | 'lastVerdict' | 'agentId'
  >
>;

/** State the caller read before deciding; the write applies only if it still holds. */
export interface ConversationGoalExpectation {
  status?: ConversationGoalStatus | ConversationGoalStatus[];
  relaunches?: number;
  pendingRelaunch?: number | null;
}

export interface ConversationGoalMethods {
  getConversationGoal(user: string, conversationId: string): Promise<IConversationGoal | null>;
  /** Sets the conversation's goal, replacing any earlier one with fresh counters. */
  startConversationGoal(input: StartConversationGoalInput): Promise<IConversationGoal | null>;
  updateConversationGoal(
    user: string,
    conversationId: string,
    patch: ConversationGoalPatch,
    expected?: ConversationGoalExpectation,
  ): Promise<IConversationGoal | null>;
}

/** One `/goal` per conversation, owned by the person who set it. */
export function createConversationGoalMethods(
  mongoose: typeof import('mongoose'),
): ConversationGoalMethods {
  const model = (): Model<IConversationGoal> =>
    mongoose.models.ConversationGoal as Model<IConversationGoal>;

  async function getConversationGoal(
    user: string,
    conversationId: string,
  ): Promise<IConversationGoal | null> {
    return model().findOne({ user, conversationId }).lean<IConversationGoal>();
  }

  async function startConversationGoal(
    input: StartConversationGoalInput,
  ): Promise<IConversationGoal | null> {
    return model()
      .findOneAndUpdate(
        { user: input.user, conversationId: input.conversationId },
        {
          $set: {
            condition: input.condition,
            status: 'active',
            startedAt: input.startedAt ?? new Date(),
            relaunches: 0,
            pendingRelaunch: null,
            turnsWithoutTool: 0,
            budget: input.budget,
            ...(input.agentId != null && { agentId: input.agentId }),
          },
          $unset: { lastVerdict: 1 },
        },
        { upsert: true, returnDocument: 'after', runValidators: true },
      )
      .lean<IConversationGoal>();
  }

  async function updateConversationGoal(
    user: string,
    conversationId: string,
    patch: ConversationGoalPatch,
    expected: ConversationGoalExpectation = {},
  ): Promise<IConversationGoal | null> {
    const filter: Record<string, unknown> = { user, conversationId };
    if (expected.status != null) {
      filter.status = Array.isArray(expected.status) ? { $in: expected.status } : expected.status;
    }
    if (expected.relaunches != null) {
      filter.relaunches = expected.relaunches;
    }
    if (expected.pendingRelaunch !== undefined) {
      filter.pendingRelaunch = expected.pendingRelaunch;
    }
    return model()
      .findOneAndUpdate(filter, { $set: patch }, { returnDocument: 'after', runValidators: true })
      .lean<IConversationGoal>();
  }

  return { getConversationGoal, startConversationGoal, updateConversationGoal };
}
