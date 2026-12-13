import { describe, expect, it } from 'vitest';
import {
  AiResponseError,
  extractBalancedArray,
  parseModelElements,
  responseText,
} from '@/lib/ai/parse';
import { MAX_MODEL_RESPONSE_LENGTH } from '@/lib/ai/constants';

function captureAiError(run: () => unknown): AiResponseError {
  try {
    run();
  } catch (error) {
    if (error instanceof AiResponseError) return error;
    throw error;
  }
  throw new Error('expected an AiResponseError, but the call returned normally');
}

describe('extractBalancedArray — escape handling inside strings', () => {
  it('does not let an escaped quote close the string', () => {
    const text = '["a\\"b"] trailing prose [99]';

    expect(extractBalancedArray(text)).toBe('["a\\"b"]');
  });

  it('does not let a `]` inside a quoted label close the array', () => {
    const text = '["step ] three"] tail [7]';

    expect(extractBalancedArray(text)).toBe('["step ] three"]');
    expect(extractBalancedArray(text)).not.toBe('[7]');
  });

  it('treats an escaped backslash as a literal, not as escaping the next quote', () => {
    const text = '["back\\\\"] trailing [7]';

    expect(extractBalancedArray(text)).toBe('["back\\\\"]');
  });

  it('returns null for an array that never closes, escaped or not', () => {
    expect(extractBalancedArray('["unterminated\\" still open')).toBeNull();
  });

  it('tracks depth across nested arrays rather than returning at the first close', () => {
    const text = '[[1,2],[3,4]] then [5]';

    expect(extractBalancedArray(text)).toBe('[[1,2],[3,4]]');
  });
});

describe('parseModelElements — response size boundary', () => {
  function validJsonOfLength(length: number): string {
    const padding = length - 9;
    return `[{"a":1}${' '.repeat(padding)}]`;
  }

  it('accepts a response at exactly the cap', () => {
    const text = validJsonOfLength(MAX_MODEL_RESPONSE_LENGTH);
    expect(text).toHaveLength(MAX_MODEL_RESPONSE_LENGTH);

    expect(parseModelElements(text)).toEqual([{ a: 1 }]);
  });

  it('refuses a response one character over the cap, with the too-large code', () => {
    const text = validJsonOfLength(MAX_MODEL_RESPONSE_LENGTH + 1);
    expect(text).toHaveLength(MAX_MODEL_RESPONSE_LENGTH + 1);

    const error = captureAiError(() => parseModelElements(text));
    expect(error.code).toBe('AI_RESPONSE_ERROR');
    expect(error.message).toBe('The AI response was too large to process.');
  });

  it('reports the unusable-output failure distinctly from the size failure', () => {
    const unusable = captureAiError(() => parseModelElements('the model apologised instead'));
    expect(unusable.code).toBe('AI_RESPONSE_ERROR');
    expect(unusable.message).toBe('The AI returned an unusable diagram.');
    expect(unusable.status).toBe(502);
  });
});

function withText(response: Record<string, unknown>): unknown {
  return { response };
}

describe('responseText — malformed envelopes', () => {
  it.each([
    { label: 'null', value: null },
    { label: 'undefined', value: undefined },
    { label: 'a bare string', value: 'text' },
    { label: 'an array', value: ['text'] },
    { label: 'an object with no response', value: { text: 'text' } },
    { label: 'a response that is an array', value: { response: [] } },
    { label: 'a response that is a string', value: { response: 'text' } },
  ])('raises the empty-response error for $label', ({ value }) => {
    const error = captureAiError(() => responseText(value));

    expect(error.code).toBe('AI_RESPONSE_ERROR');
    expect(error.message).toBe('The AI returned an empty response.');
    expect(error.status).toBe(502);
  });

  it('raises the empty-response error when reading the text throws', () => {
    const error = captureAiError(() =>
      responseText(
        withText({
          text: () => {
            throw new Error('stream already closed');
          },
        })
      )
    );

    expect(error.code).toBe('AI_RESPONSE_ERROR');
    expect(error.message).toBe('The AI returned an empty response.');
  });

  it('calls a text thunk with `response` as its receiver', () => {
    const response = {
      marker: 'the-response-object',
      text(this: { marker: string }) {
        return this.marker;
      },
    };

    expect(responseText({ response })).toBe('the-response-object');
  });

  it('refuses a blocked prompt as CONTENT_BLOCKED at 422, not the generic error', () => {
    const error = captureAiError(() =>
      responseText({ response: { promptFeedback: { blockReason: 'SAFETY' } } })
    );

    expect(error.code).toBe('CONTENT_BLOCKED');
    expect(error.status).toBe(422);
  });

  it('does not treat an unspecified block reason as a block', () => {
    expect(
      responseText(
        withText({
          promptFeedback: { blockReason: 'BLOCKED_REASON_UNSPECIFIED' },
          text: 'rendered',
        })
      )
    ).toBe('rendered');
  });
});
