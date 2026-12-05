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
  return {
    model: `models/${model}`,
    systemInstruction: { parts: [{
      text: `The speaker speaks ${sourceLanguage}. Interpret their complete meaning into natural ${language}. Wait for enough context to resolve each clause, then arrange its words and grammar as a native ${language} speaker would. Keep the speaker's sentence order, but do not copy ${sourceLanguage} word order when it is unnatural in ${language}. Preserve names, numbers, dates, units, negation, uncertainty, and intent. Render the translation entirely in ${language}, preserving proper names. Do not repeat the source language or add a second version. Speak each translated clause clearly and smoothly, without restarting or repeating words.`,
    }] },
    inputAudioTranscription: { languageCodes: languages },
    outputAudioTranscription: {},
    realtimeInputConfig: { activityHandling: 'NO_INTERRUPTION' },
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
