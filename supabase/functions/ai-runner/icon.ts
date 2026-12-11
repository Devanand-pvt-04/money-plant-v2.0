// Icon jobs (CAT-1, decisions 0012 and 0047), from v1's PC worker. The phone
// sends a new category's name; the model answers with plain English words
// that the phone matches against the icon font's names.

import type { JsonRequest, Model } from './model.ts';

export interface IconPayload {
  /** The name the user gave a new category, such as "Badminton" or "Kid's tuition". */
  name: string;
}

export interface IconResult {
  /** Plain English words, best first. */
  words: string[];
}

const MAX_WORDS = 5;

const SYSTEM = `You help pick an icon for a spending category in a personal finance app.
Icons come from Material Design Icons, whose names are plain English words such as "food", "car", "school", "shield", "baby-carriage", "dumbbell" or "flower".
Given a category name, which may be in Hinglish or use Indian terms, give up to ${MAX_WORDS} single English words for objects that would make a good icon, best first.
Use common nouns, not brand names.`;

export function parseIconPayload(payload: unknown): IconPayload {
  const name = (payload as Partial<IconPayload> | null)?.name;
  if (typeof name !== 'string' || name.trim().length === 0 || name.length > 60) throw new Error('bad payload');
  // A name with a long digit run is no category name; it is never sent.
  if (/\d{6,}/.test(name)) throw new Error('bad payload');
  return { name: name.trim() };
}

export function iconRequest(payload: IconPayload): JsonRequest {
  return {
    name: 'icon',
    messages: [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: `Category: ${payload.name}` },
    ],
    schema: {
      type: 'object',
      properties: { words: { type: 'array', items: { type: 'string' } } },
      required: ['words'],
    },
    maxTokens: 600,
  };
}

/** Keeps lower-case single words of letters only, so the phone can match them against icon names safely. */
export function checkIconAnswer(answer: unknown): IconResult {
  const raw = (answer as { words?: unknown } | null)?.words;
  if (!Array.isArray(raw)) throw new Error('The model answer had no words');
  const words = [
    ...new Set(
      raw
        .filter((w): w is string => typeof w === 'string')
        .map((w) => w.trim().toLowerCase())
        .filter((w) => /^[a-z]{3,20}$/.test(w)),
    ),
  ].slice(0, MAX_WORDS);
  if (words.length === 0) throw new Error('The model answer had no usable words');
  return { words };
}

export async function runIcon(model: Model, payload: unknown): Promise<IconResult> {
  return checkIconAnswer(await model.json(iconRequest(parseIconPayload(payload))));
}
