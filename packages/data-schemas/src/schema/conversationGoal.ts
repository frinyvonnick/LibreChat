import { Schema } from 'mongoose';

/** Where a `/goal` stands. `active` relaunches the agent after each turn; the
 * others wait: `paused` and `waiting_for_human` resume on the person's next
 * turn, the rest are final until a new `/goal`. */
export const CONVERSATION_GOAL_STATUSES = [
  'active',
  'paused',
  'waiting_for_human',
  'met',
  'impossible',
  'budget_exhausted',
  'cleared',
] as const;

export type ConversationGoalStatus = (typeof CONVERSATION_GOAL_STATUSES)[number];

export const CONVERSATION_GOAL_VERDICTS = [
  'met',
  'not_yet',
  'impossible',
  'waiting_for_human',
  'paused',
  'budget_exhausted',
] as const;

export type ConversationGoalVerdict = (typeof CONVERSATION_GOAL_VERDICTS)[number];

export interface IConversationGoalBudget {
  maxRelaunches: number;
  maxDurationMs: number;
  maxTurnsWithoutTool: number;
}

export interface IConversationGoalVerdict {
  verdict: ConversationGoalVerdict;
  reason: string;
  at: Date;
}

export interface IConversationGoal {
  user: string;
  conversationId: string;
  agentId?: string;
  condition: string;
  status: ConversationGoalStatus;
  startedAt: Date;
  relaunches: number;
  /** Relaunch number whose continuation is queued and not yet dispatched. */
  pendingRelaunch?: number | null;
  turnsWithoutTool: number;
  budget: IConversationGoalBudget;
  lastVerdict?: IConversationGoalVerdict;
  tenantId?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const conversationGoalSchema: Schema<IConversationGoal> = new Schema<IConversationGoal>(
  {
    user: { type: String, required: true },
    conversationId: { type: String, required: true },
    agentId: { type: String },
    condition: { type: String, required: true },
    status: { type: String, enum: CONVERSATION_GOAL_STATUSES, required: true },
    startedAt: { type: Date, required: true },
    relaunches: { type: Number, default: 0 },
    pendingRelaunch: { type: Number, default: null },
    turnsWithoutTool: { type: Number, default: 0 },
    budget: {
      type: new Schema(
        {
          maxRelaunches: { type: Number, required: true },
          maxDurationMs: { type: Number, required: true },
          maxTurnsWithoutTool: { type: Number, required: true },
        },
        { _id: false },
      ),
      required: true,
    },
    lastVerdict: {
      type: new Schema(
        {
          verdict: { type: String, enum: CONVERSATION_GOAL_VERDICTS, required: true },
          reason: { type: String, required: true },
          at: { type: Date, required: true },
        },
        { _id: false },
      ),
      default: undefined,
    },
    tenantId: { type: String, index: true },
  },
  { timestamps: true },
);

conversationGoalSchema.index({ user: 1, conversationId: 1, tenantId: 1 }, { unique: true });

export default conversationGoalSchema;
