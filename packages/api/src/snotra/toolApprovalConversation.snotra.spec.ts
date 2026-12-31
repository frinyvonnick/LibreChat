/**
 * Fork (snotra) tool-approval-auto-mode: the judge reads the person's answers to
 * `ask_user_question` and the turns they typed earlier on the branch, bounded, and nothing that
 * a trigger, an import or a copy of someone else's conversation wrote.
 */
import { ContentTypes } from 'librechat-data-provider';
import {
  stampTypedByPerson,
  loadToolApprovalConversation,
  TOOL_APPROVAL_CONVERSATION_CUT_MARK,
} from './toolApprovalConversation';
import { setTurn } from '~/agents/chat/turn.helper';

const PERSON = 'user-1';
const CONVERSATION = 'conversation-1';
const typedBy = { user: PERSON, conversationId: CONVERSATION };

function typed(messageId: string, parentMessageId: string, text: string, extra = {}) {
  return {
    messageId,
    parentMessageId,
    conversationId: CONVERSATION,
    isCreatedByUser: true,
    text,
    typedBy,
    ...extra,
  };
}

/** An assistant row whose `ask_user_question` call the person answered. */
function answered(messageId: string, parentMessageId: string, question: string, answer: string) {
  return {
    messageId,
    parentMessageId,
    conversationId: CONVERSATION,
    isCreatedByUser: false,
    content: [
      {
        type: ContentTypes.TOOL_CALL,
        tool_call: {
          id: `ask-${messageId}`,
          name: 'ask_user_question',
          args: JSON.stringify({ question }),
          output: answer,
        },
      },
    ],
    userSubmittedPaths: ['/content/0/tool_call/output'],
    userSubmittedMessageFieldPaths: [{ path: '/content/0/tool_call/output', field: 'answer' }],
  };
}

const rows = (stored: object[]) => async () => stored;

describe('the auto mode judge reads the conversation (fork snotra)', () => {
  it('gives the answers on the branch and the turns the person typed before this one', async () => {
    const stored = [
      typed('u1', '00000000-0000-0000-0000-000000000000', 'Supprime mes vieilles pages d’essai.'),
      answered(
        'a1',
        'u1',
        'Lesquelles : essai-meteo, essai-carte, essai-quiz ?',
        'essai-meteo et essai-quiz',
      ),
      typed('u2', 'a1', 'Vas-y.'),
    ];

    const conversation = await loadToolApprovalConversation({
      getMessages: rows(stored),
      conversationId: CONVERSATION,
      userId: PERSON,
      branchTipId: 'u2',
      requestMessageId: 'u2',
      typedThisTurn: true,
    });

    expect(conversation).toEqual({
      answers: [
        {
          question: 'Lesquelles : essai-meteo, essai-carte, essai-quiz ?',
          answer: 'essai-meteo et essai-quiz',
        },
      ],
      earlierUserMessages: ['Supprime mes vieilles pages d’essai.'],
    });
  });

  it('adds the answers the paused turn received, single and batched, on a resume', async () => {
    const stored = [typed('u1', '00000000-0000-0000-0000-000000000000', 'Crée le compte d’Inès.')];

    const conversation = await loadToolApprovalConversation({
      getMessages: rows(stored),
      conversationId: CONVERSATION,
      userId: PERSON,
      branchTipId: 'u1',
      resolvedAskUserQuestions: [
        { request: 'Je crée ines@exemple.fr avec le rôle utilisateur ?', output: 'non' },
        {
          request: {
            questions: [
              { id: 'role', question: 'Quel rôle ?' },
              { id: 'x', question: 'Sans réponse' },
            ],
          },
          output: JSON.stringify({ answers: { role: 'utilisateur' } }),
        },
        { request: { questions: [{ id: 'y', question: 'Cassé' }] }, output: '{not json' },
      ],
    });

    expect(conversation).toEqual({
      answers: [
        { question: 'Je crée ines@exemple.fr avec le rôle utilisateur ?', answer: 'non' },
        { question: 'Quel rôle ?', answer: 'utilisateur' },
      ],
      earlierUserMessages: ['Crée le compte d’Inès.'],
    });
  });

  it('never counts a row a trigger, an import, a copy or someone else wrote', async () => {
    const stored = [
      typed('u1', '00000000-0000-0000-0000-000000000000', 'tapé ici'),
      typed('t1', 'u1', 'événement du déclencheur', { trigger: { event: { type: 'x' } } }),
      typed('i1', 't1', 'importé', { isUserSubmitted: true }),
      typed('c1', 'i1', 'copié d’un partage', {
        typedBy: { user: PERSON, conversationId: 'source-conversation' },
      }),
      typed('o1', 'c1', 'écrit par un autre', {
        typedBy: { user: 'someone-else', conversationId: CONVERSATION },
      }),
      typed('n1', 'o1', 'ligne d’avant le tampon', { typedBy: undefined }),
      typed('f1', 'n1', 'tampon forgé', { typedBy: 'user-1' }),
      typed('u2', 'f1', 'requête du tour'),
    ];

    const conversation = await loadToolApprovalConversation({
      getMessages: rows(stored),
      conversationId: CONVERSATION,
      userId: PERSON,
      branchTipId: 'u2',
      requestMessageId: 'u2',
      typedThisTurn: true,
    });

    expect(conversation.earlierUserMessages).toEqual(['tapé ici']);
  });

  it('keeps the latest entries within the named bounds, each cut at its start', async () => {
    const long = 'x'.repeat(30) + 'fin';
    const stored = [
      typed('u1', '00000000-0000-0000-0000-000000000000', 'premier'),
      answered('a1', 'u1', 'Q1', 'r1'),
      typed('u2', 'a1', 'deuxième'),
      answered('a2', 'u2', 'Q2', long),
      typed('u3', 'a2', long),
    ];

    const conversation = await loadToolApprovalConversation({
      getMessages: rows(stored),
      conversationId: CONVERSATION,
      userId: PERSON,
      branchTipId: 'u3',
      config: { answersMax: 1, earlierUserMessagesMax: 2, messageCharactersMax: 10 },
    });

    const cut = `${TOOL_APPROVAL_CONVERSATION_CUT_MARK}${'x'.repeat(7)}fin`;
    expect(conversation).toEqual({
      answers: [{ question: 'Q2', answer: cut }],
      earlierUserMessages: ['deuxième', cut],
    });
  });

  it('reads this turn’s request from memory when it is not saved yet, and gives nothing on a failed read', async () => {
    const stored = [typed('u1', '00000000-0000-0000-0000-000000000000', 'avant')];
    const conversation = await loadToolApprovalConversation({
      getMessages: rows(stored),
      conversationId: CONVERSATION,
      userId: PERSON,
      branchTipId: 'u2',
      pendingRows: [typed('u2', 'u1', 'maintenant')],
      requestMessageId: 'u2',
      typedThisTurn: true,
    });
    expect(conversation.earlierUserMessages).toEqual(['avant']);

    const failed = await loadToolApprovalConversation({
      getMessages: async () => {
        throw new Error('database down');
      },
      conversationId: CONVERSATION,
      userId: PERSON,
      branchTipId: 'u1',
    });
    expect(failed).toEqual({ answers: [], earlierUserMessages: [] });
  });

  it('never sends this turn’s request again as an earlier turn, the edited head included', async () => {
    const stored = [
      typed('u1', '00000000-0000-0000-0000-000000000000', 'avant'),
      {
        messageId: 'r1',
        parentMessageId: 'u1',
        conversationId: CONVERSATION,
        isCreatedByUser: false,
      },
      typed('u2', 'r1', 'requête éditée'),
      {
        messageId: 'r2',
        parentMessageId: 'u2',
        conversationId: CONVERSATION,
        isCreatedByUser: false,
      },
    ];
    const conversation = await loadToolApprovalConversation({
      getMessages: rows(stored),
      conversationId: CONVERSATION,
      userId: PERSON,
      branchTipId: 'r2',
      requestMessageId: 'u2',
      typedThisTurn: true,
    });
    expect(conversation.earlierUserMessages).toEqual(['avant']);
  });

  it('stamps only a message a signed-in person sent', () => {
    const message = { conversationId: CONVERSATION, text: 'bonjour' };
    const person = setTurn({ user: { id: PERSON } }, { triggered: false, body: {} });
    const trigger = setTurn({ user: { id: PERSON } }, { triggered: true, body: {} });

    expect(stampTypedByPerson(person, message)).toEqual({ ...message, typedBy });
    expect(stampTypedByPerson(trigger, message)).toEqual(message);
    expect(stampTypedByPerson({ user: { id: PERSON } }, message)).toEqual(message);
  });
});
