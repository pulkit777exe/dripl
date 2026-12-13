import { createHash } from 'node:crypto';
import { DriplElementSchema, MAX_SCENE_ELEMENTS } from '@dripl/common';

export function isValidSceneContent(content: unknown): boolean {
  const candidate = Array.isArray(content)
    ? content
    : content && typeof content === 'object' && 'elements' in content
      ? (content as { elements?: unknown }).elements
      : null;
  if (!Array.isArray(candidate) || candidate.length > MAX_SCENE_ELEMENTS) return false;
  return candidate.every(element => DriplElementSchema.safeParse(element).success);
}

const SCENE_VALIDATION_MEMO_LIMIT = 50;

const sceneValidationMemo = new Map<string, boolean>();

export function isValidSceneString(content: string): boolean {
  const key = createHash('sha256').update(content, 'utf8').digest('hex');
  const cached = sceneValidationMemo.get(key);
  if (cached !== undefined) {
    sceneValidationMemo.delete(key);
    sceneValidationMemo.set(key, cached);
    return cached;
  }
  let valid: boolean;
  try {
    valid = isValidSceneContent(JSON.parse(content));
  } catch {
    valid = false;
  }
  sceneValidationMemo.set(key, valid);
  if (sceneValidationMemo.size > SCENE_VALIDATION_MEMO_LIMIT) {
    const oldest = sceneValidationMemo.keys().next().value;
    if (oldest !== undefined) sceneValidationMemo.delete(oldest);
  }
  return valid;
}
