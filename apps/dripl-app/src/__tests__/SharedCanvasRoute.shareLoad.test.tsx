import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';

import { SharedCanvasRoute } from '@/components/canvas/SharedCanvasRoute';

vi.mock('@/components/canvas/CanvasControls', () => ({ CanvasControls: () => null }));
vi.mock('@/components/canvas/CanvasToolbar', () => ({ CanvasToolbar: () => null }));
vi.mock('@/components/canvas/TopBar', () => ({ TopBar: () => null }));
vi.mock('@/components/button/Spinner', () => ({ Spinner: () => null }));

vi.mock('next/dynamic', () => ({
  default: () => () => null,
}));

vi.mock('@/components/canvas/CanvasBootstrap', () => ({
  CanvasBootstrap: () => null,
}));

vi.mock('@/lib/store', () => ({
  useCanvasStore: Object.assign(
    (selector: (state: Record<string, unknown>) => unknown) => selector(storeState),
    { getState: () => storeState }
  ),
}));

const setElements = vi.fn();
const setFileMetadata = vi.fn();
const setSelectedIds = vi.fn();
const setUserId = vi.fn();
let storeState: Record<string, unknown>;

const ELEMENT = {
  id: 'el-1',
  type: 'rectangle',
  x: 10,
  y: 20,
  width: 100,
  height: 60,
};

beforeEach(() => {
  vi.clearAllMocks();
  storeState = {
    setElements,
    setFileMetadata,
    setSelectedIds,
    setUserId,
    elements: [],
  };
});

type Share = Parameters<typeof SharedCanvasRoute>[0]['share'];

function plaintextShare(elements: unknown[] = [ELEMENT]): Share {
  return {
    file: { id: 'file-1', name: 'Shared board', updatedAt: '2026-01-01T00:00:00.000Z' },
    permission: 'view',
    encryptedPayload: null,
    elements,
  };
}

describe('SharedCanvasRoute: a plaintext share loads without the socket', () => {
  it('applies the share payload to the store', async () => {
    render(<SharedCanvasRoute token="tok" share={plaintextShare()} />);

    await waitFor(() => expect(setElements).toHaveBeenCalled());
    const [applied] = setElements.mock.calls[0]?.[0] as Array<{ id: string }>;
    expect(applied).toMatchObject({ id: 'el-1', type: 'rectangle' });
  });

  it('does not re-apply the same payload on a re-render', async () => {
    const share = plaintextShare();
    const { rerender } = render(<SharedCanvasRoute token="tok" share={share} />);

    await waitFor(() => expect(setElements).toHaveBeenCalledTimes(1));
    rerender(<SharedCanvasRoute token="tok" share={share} />);
    rerender(<SharedCanvasRoute token="tok" share={share} />);

    expect(setElements).toHaveBeenCalledTimes(1);
  });

  it('applies a genuinely different payload', async () => {
    const { rerender } = render(<SharedCanvasRoute token="tok" share={plaintextShare()} />);
    await waitFor(() => expect(setElements).toHaveBeenCalledTimes(1));

    const other = plaintextShare([{ ...ELEMENT, id: 'el-2' }]);
    rerender(<SharedCanvasRoute token="tok" share={other} />);

    await waitFor(() => expect(setElements).toHaveBeenCalledTimes(2));
    const [applied] = setElements.mock.calls[1]?.[0] as Array<{ id: string }>;
    expect(applied).toMatchObject({ id: 'el-2' });
  });
});
