import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';

import { useCanvasStore } from '@/lib/store';
import { CollaboratorsList } from '@/components/canvas/CollaboratorsList';

vi.mock('@/utils/username', () => ({
  getOrCreateCollaboratorName: () => 'Local Person',
}));

function peer(userId: string, userName: string, color = '#ff0000', lastSeenAt = 1_000_000) {
  return { userId, userName, color, lastSeenAt };
}

function seed(opts: {
  roomSlug?: string | null;
  isConnected?: boolean;
  peers?: ReturnType<typeof peer>[];
  userId?: string | null;
}) {
  const remoteUsers = new Map((opts.peers ?? []).map(p => [p.userId, p]));
  useCanvasStore.setState({
    remoteUsers,
    isConnected: opts.isConnected ?? true,
    userId: opts.userId === undefined ? 'me' : opts.userId,
  });
}

function avatarTitles(): string[] {
  return Array.from(document.querySelectorAll('.t-avatar')).map(
    el => el.getAttribute('title') ?? ''
  );
}

describe('CollaboratorsList', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '';
    seed({ roomSlug: 'r1' });
  });

  it('renders nothing outside a room', () => {
    seed({ roomSlug: null, peers: [peer('p1', 'Peer One')] });
    const { container } = render(<CollaboratorsList roomSlug={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing when disconnected with no peers', () => {
    seed({ roomSlug: 'r1', isConnected: false, peers: [] });
    const { container } = render(<CollaboratorsList roomSlug="r1" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the local avatar once connected even with no peers', () => {
    seed({ roomSlug: 'r1', isConnected: true, peers: [] });
    render(<CollaboratorsList roomSlug="r1" />);
    expect(screen.getByTitle('You (Local Person)')).toBeInTheDocument();
    expect(document.querySelectorAll('.t-avatar')).toHaveLength(0);
  });

  it('shows disconnected peers rather than hiding the panel', () => {
    seed({ roomSlug: 'r1', isConnected: false, peers: [peer('p1', 'Peer One')] });
    render(<CollaboratorsList roomSlug="r1" />);
    expect(avatarTitles()).toEqual(['Peer One']);
  });

  it('gives a peer with no name a placeholder rather than rendering undefined', () => {
    seed({ roomSlug: 'r1', peers: [peer('p1', '')] });
    render(<CollaboratorsList roomSlug="r1" />);
    const span = document.querySelector('.t-avatar span');
    expect(span?.textContent).toBe('??');
    expect(span?.textContent).not.toContain('undefined');
  });

  it('takes initials from the first two words, or the first two letters', () => {
    seed({
      roomSlug: 'r1',
      peers: [
        peer('a', 'ada lovelace', '#111111'),
        peer('b', 'bob', '#222222'),
        peer('c', '  ', '#333333'),
      ],
    });
    render(<CollaboratorsList roomSlug="r1" />);
    const initials = Array.from(document.querySelectorAll('.t-avatar span')).map(
      el => el.textContent
    );
    expect(initials).toEqual(['AL', 'BO', '??']);
  });

  it('does not treat a trailing space as a second word', () => {
    seed({ roomSlug: 'r1', peers: [peer('a', 'bob ')] });
    render(<CollaboratorsList roomSlug="r1" />);
    expect(document.querySelector('.t-avatar span')?.textContent).toBe('BO');
  });

  it('offers "Stop Session" only when there are peers and a handler', () => {
    const onLeaveRoom = vi.fn();
    seed({ roomSlug: 'r1', peers: [] });
    const { rerender } = render(<CollaboratorsList roomSlug="r1" onLeaveRoom={onLeaveRoom} />);
    expect(screen.queryByTitle('Stop Session')).toBeNull();

    act(() => seed({ roomSlug: 'r1', peers: [peer('p1', 'Peer One')] }));
    rerender(<CollaboratorsList roomSlug="r1" />);
    expect(screen.queryByTitle('Stop Session')).toBeNull();

    act(() => seed({ roomSlug: 'r1', peers: [peer('p1', 'Peer One')] }));
    rerender(<CollaboratorsList roomSlug="r1" onLeaveRoom={onLeaveRoom} />);
    fireEvent.click(screen.getByTitle('Stop Session'));
    expect(onLeaveRoom).toHaveBeenCalledTimes(1);
  });

  it('drops a peer who leaves mid-session', () => {
    seed({ roomSlug: 'r1', peers: [peer('p1', 'Peer One'), peer('p2', 'Peer Two')] });
    render(<CollaboratorsList roomSlug="r1" />);
    expect(avatarTitles()).toEqual(['Peer One', 'Peer Two']);

    act(() => {
      useCanvasStore.getState().removeRemoteUser('p2');
    });
    expect(avatarTitles()).toEqual(['Peer One']);
  });

  it('collapses and expands the peer stack', () => {
    seed({ roomSlug: 'r1', peers: [peer('p1', 'Peer One')] });
    const { container } = render(<CollaboratorsList roomSlug="r1" />);
    const panel = container.querySelector('[data-open]');
    expect(panel?.getAttribute('data-open')).toBe('true');
    expect(screen.getByTitle('Collapse')).toBeInTheDocument();

    fireEvent.click(screen.getByTitle('Collapse'));
    expect(container.querySelector('[data-open]')?.getAttribute('data-open')).toBe('false');
    expect(screen.getByTitle('Expand')).toBeInTheDocument();
  });

  describe('avatar hover lift', () => {
    const LIFT = -4;
    const FALLOFF = 0.45;

    it('lifts the hovered avatar most and falls off with distance', () => {
      seed({
        roomSlug: 'r1',
        peers: [peer('a', 'Alpha'), peer('b', 'Bravo'), peer('c', 'Charlie'), peer('d', 'Delta')],
      });
      render(<CollaboratorsList roomSlug="r1" />);
      const avatars = Array.from(document.querySelectorAll('.t-avatar')) as HTMLElement[];

      fireEvent.mouseEnter(avatars[0]!);

      const shift = (el: HTMLElement) => el.style.getPropertyValue('--shift');
      const scale = (el: HTMLElement) => el.style.getPropertyValue('--scale-active');

      expect(shift(avatars[0]!)).toBe(`${LIFT.toFixed(3)}px`);
      expect(shift(avatars[1]!)).toBe(`${(LIFT * FALLOFF).toFixed(3)}px`);
      expect(shift(avatars[2]!)).toBe(`${(LIFT * FALLOFF ** 2).toFixed(3)}px`);
      expect(shift(avatars[3]!)).toBe(`${(LIFT * FALLOFF ** 3).toFixed(3)}px`);

      const px = (el: HTMLElement) => Math.abs(parseFloat(shift(el)));
      expect(px(avatars[1]!)).toBeLessThan(px(avatars[0]!));
      expect(px(avatars[3]!)).toBeLessThan(px(avatars[2]!));

      expect(scale(avatars[0]!)).toBe('1.05');
      expect(scale(avatars[1]!)).toBe('1');
      expect(scale(avatars[3]!)).toBe('1');
    });

    it('resets every avatar when the pointer leaves the group', () => {
      seed({ roomSlug: 'r1', peers: [peer('a', 'Alpha'), peer('b', 'Bravo')] });
      const { container } = render(<CollaboratorsList roomSlug="r1" />);
      const avatars = Array.from(document.querySelectorAll('.t-avatar')) as HTMLElement[];

      fireEvent.mouseEnter(avatars[0]!);
      expect(avatars[0]!.style.getPropertyValue('--shift')).not.toBe('0px');

      const group = container.querySelector('[data-open]')!;
      fireEvent.mouseLeave(group);

      for (const avatar of avatars) {
        expect(avatar.style.getPropertyValue('--shift')).toBe('0px');
        expect(avatar.style.getPropertyValue('--scale-active')).toBe('1');
      }
    });

    it('uses a different easing curve entering and leaving', () => {
      seed({ roomSlug: 'r1', peers: [peer('a', 'Alpha')] });
      const { container } = render(<CollaboratorsList roomSlug="r1" />);
      const avatar = document.querySelector('.t-avatar') as HTMLElement;
      const group = container.querySelector('[data-open]')!;

      fireEvent.mouseEnter(avatar);
      const enterEase = avatar.style.transitionTimingFunction;

      fireEvent.mouseLeave(group);
      const leaveEase = avatar.style.transitionTimingFunction;

      expect(enterEase).not.toBe('');
      expect(leaveEase).not.toBe('');
      expect(enterEase).not.toBe(leaveEase);
    });
  });

  it('colours the local avatar from the user id, and from a fallback when absent', () => {
    const borderOf = () => screen.getByTitle('You (Local Person)').style.border;

    seed({ roomSlug: 'r1', peers: [], userId: null });
    const { unmount } = render(<CollaboratorsList roomSlug="r1" />);
    const anonymous = borderOf();
    expect(anonymous).toMatch(/^2px solid rgb\(\d+, \d+, \d+\)$/);
    unmount();

    render(<CollaboratorsList roomSlug="r1" />);
    expect(borderOf()).toBe(anonymous);
  });
});
