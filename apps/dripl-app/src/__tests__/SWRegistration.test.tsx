import { render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logError } from '@dripl/common';

const logErrorMock = vi.mocked(logError);

vi.mock('@dripl/common', async importOriginal => ({
  ...(await importOriginal<typeof import('@dripl/common')>()),
  logError: vi.fn(),
}));

import { SWRegistration } from '@/components/SWRegistration';

function serviceWorkerStub(register: (script: string) => Promise<unknown>) {
  return { register } as unknown as ServiceWorkerContainer;
}

type Register = (script: string) => Promise<unknown>;

const register = vi.fn<Register>();

function withServiceWorker(container: ServiceWorkerContainer) {
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: container,
  });
}

function withoutServiceWorker() {
  delete (navigator as unknown as Record<string, unknown>).serviceWorker;
}

beforeEach(() => {
  register.mockReset().mockResolvedValue({});
  register.mockClear();
  logErrorMock.mockClear();
  withoutServiceWorker();
});

afterEach(() => {
  withoutServiceWorker();
  vi.unstubAllEnvs();
});

describe('SWRegistration with a service worker available', () => {
  beforeEach(() => {
    withServiceWorker(serviceWorkerStub((script: string) => register(script)));
  });

  it('registers the service worker script at the origin root', async () => {
    render(<SWRegistration />);

    await waitFor(() => expect(register).toHaveBeenCalledTimes(1));
    expect(register.mock.calls[0]).toEqual(['/sw.js']);
  });

  it('registers only once per mount', async () => {
    render(<SWRegistration />);

    await waitFor(() => expect(register).toHaveBeenCalledTimes(1));
  });

  it('renders nothing at all', () => {
    const { container } = render(<SWRegistration />);

    expect(container.innerHTML).toBe('');
  });

  it('reports a failed registration through the logging boundary', async () => {
    const failure = new Error('scope is not covered by this document');
    register.mockRejectedValueOnce(failure);

    render(<SWRegistration />);

    await waitFor(() => expect(logErrorMock).toHaveBeenCalledTimes(1));
    expect(logErrorMock).toHaveBeenCalledWith(failure);
    expect(register).toHaveBeenCalledTimes(1);
  });

  it('logs nothing when the registration succeeds', async () => {
    render(<SWRegistration />);

    await waitFor(() => expect(register).toHaveBeenCalledTimes(1));
    expect(logErrorMock).not.toHaveBeenCalled();
  });

  it('does not register again when the shell re-renders', async () => {
    const view = render(<SWRegistration />);
    await waitFor(() => expect(register).toHaveBeenCalledTimes(1));

    view.rerender(<SWRegistration />);
    view.rerender(<SWRegistration />);

    expect(register).toHaveBeenCalledTimes(1);
  });

  it('survives an unmount while the registration is still pending', async () => {
    let release: () => void = () => {};
    register.mockReturnValueOnce(
      new Promise<void>(resolve => {
        release = resolve;
      })
    );

    const view = render(<SWRegistration />);
    view.unmount();
    release();

    await waitFor(() => expect(register).toHaveBeenCalledTimes(1));
    expect(logErrorMock).not.toHaveBeenCalled();
  });
});

describe('SWRegistration without a service worker', () => {
  it('does nothing when the browser has no service worker', () => {
    expect('serviceWorker' in navigator).toBe(false);

    const { container } = render(<SWRegistration />);

    expect(container.innerHTML).toBe('');
    expect(register).not.toHaveBeenCalled();
    expect(logErrorMock).not.toHaveBeenCalled();
  });
});

describe('SWRegistration in development', () => {
  beforeEach(() => {
    withServiceWorker(serviceWorkerStub((script: string) => register(script)));
  });

  it('does not register in development even when a service worker is available', () => {
    vi.stubEnv('NODE_ENV', 'development');

    const { container } = render(<SWRegistration />);

    expect(container.innerHTML).toBe('');
    expect(register).not.toHaveBeenCalled();
    expect(logErrorMock).not.toHaveBeenCalled();
  });

  it('registers outside development', () => {
    vi.stubEnv('NODE_ENV', 'production');

    render(<SWRegistration />);

    return waitFor(() => expect(register).toHaveBeenCalledTimes(1));
  });
});
