import { InterpreterSession } from '../models/InterpreterSession.js';
import { ApiError } from '../utils/api-error.js';
import { INTERPRETER_LANGUAGES } from '../utils/interpreter-languages.js';
import { createGeminiLiveToken } from '../utils/speaking-live.js';
import { conversationHistory } from './conversation-history.js';

const DEFAULT_TRANSLATE_MODEL = 'gemini-4-live-translate';
const SEGMENT_LIMIT = 300;
const serialize = (session) => ({
  id: session._id.toString(), title: session.title || '', languages: session.languages, updatedAt: session.updatedAt,
});

const owner = (request) => ({ user: request.user._id });
const ownedSession = (request) => ({ ...owner(request), _id: request.params.id });

export const interpreterHistory = conversationHistory(InterpreterSession, serialize);

export function listInterpreterLanguages(_request, response) {
  response.json({ data: INTERPRETER_LANGUAGES });
}

export async function listInterpreterSessions(request, response) {
  const sessions = await InterpreterSession.find(owner(request))
    .sort({ updatedAt: -1 }).select('_id title languages updatedAt').lean();
  response.json({ data: sessions.map(serialize) });
}

export async function createInterpreterSession(request, response) {
  const session = await InterpreterSession.create({ ...owner(request), languages: request.body.languages });
  response.status(201).json({ data: { ...serialize(session), segments: [] } });
}

async function findSession(request, fields) {
  const session = await InterpreterSession.findOne(ownedSession(request)).select(fields).lean();
  if (!session) throw new ApiError(404, 'Interpretation session could not be found.');
  return session;
}

export async function getInterpreterSession(request, response) {
  const session = await findSession(request, '_id title languages updatedAt segments');
  response.json({ data: { ...serialize(session), segments: session.segments } });
}

function translationSetup(targetLanguageCode, languages) {
  const model = process.env.GEMINI_LIVE_TRANSLATE_MODEL?.trim() || DEFAULT_TRANSLATE_MODEL;
  const language = INTERPRETER_LANGUAGES.find(({ code }) => code === targetLanguageCode)?.label || targetLanguageCode;
  const sourceLanguageCode = languages.find((code) => code !== targetLanguageCode);
  const sourceLanguage = INTERPRETER_LANGUAGES.find(({ code }) => code === sourceLanguageCode)?.label || sourceLanguageCode;
  const questionGrammar = targetLanguageCode.startsWith('en')
    ? 'For English questions, use natural subject-auxiliary inversion; for example, translate “Chúng ta làm điều đó như thế nào?” as “How do we do that?”, never “We do that how?”.'
    : '';
  return {
    model: `models/${model}`,
    systemInstruction: { parts: [{
      text: `The speaker speaks ${sourceLanguage}. Listen to the entire source utterance until its activity ends before translating or speaking. First resolve the full meaning and context, then compose one complete, grammatical, natural ${language} translation. Reorder words and clauses as needed for native ${language} grammar while preserving the speaker's meaning, sentence sequence, names, numbers, dates, units, negation, uncertainty, and intent. ${questionGrammar} Speak exactly that final ${language} translation, without partial drafts, source-language words, commentary, additions, restarts, or repeated words.`,
    }] },
    inputAudioTranscription: { languageCodes: languages },
    outputAudioTranscription: {},
    realtimeInputConfig: { activityHandling: 'NO_INTERRUPTION', automaticActivityDetection: { disabled: true } },
    generationConfig: {
      responseModalities: ['AUDIO'],
      translationConfig: { targetLanguageCode, echoTargetLanguage: false },
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } },
    },
  };
}

export async function getInterpreterTokens(request, response) {
  const session = await findSession(request, 'languages');
  const channels = await Promise.all(session.languages.map(async (targetLanguage) => {
    const setup = translationSetup(targetLanguage, session.languages);
    const { token } = await createGeminiLiveToken(setup, 'Live Interpreter');
    return { targetLanguage, token, setup };
  }));
  response.set('Cache-Control', 'no-store');
  response.json({ data: { channels } });
}

export async function saveInterpreterSegment(request, response) {
  const segment = request.body;
  const filter = ownedSession(request);
  const saved = await InterpreterSession.findOneAndUpdate({
    ...filter,
    languages: { $all: [segment.sourceLanguage, segment.targetLanguage] },
    'segments.eventId': { $ne: segment.eventId },
  }, {
    $push: { segments: { $each: [segment], $slice: -SEGMENT_LIMIT } },
  }, {
    returnDocument: 'after', runValidators: true,
    projection: { segments: { $slice: -1 } },
  }).lean();

  if (!saved) {
    const existing = await InterpreterSession.findOne(filter, {
      languages: 1, segments: { $elemMatch: { eventId: segment.eventId } },
    }).lean();
    if (!existing) throw new ApiError(404, 'Interpretation session could not be found.');
    if (!existing.segments?.length || ![segment.sourceLanguage, segment.targetLanguage].every((code) => existing.languages.includes(code))) {
      throw new ApiError(400, 'The interpretation direction does not match this session.');
    }
    response.json({ data: existing.segments[0] });
    return;
  }
  response.json({ data: saved.segments[0] });
}
