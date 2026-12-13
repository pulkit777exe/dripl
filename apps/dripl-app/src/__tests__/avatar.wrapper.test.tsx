import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import * as AvatarPrimitive from '@radix-ui/react-avatar';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';

function stubLoadedImages() {
  Object.defineProperty(HTMLImageElement.prototype, 'complete', {
    configurable: true,
    get: () => true,
  });
  Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', {
    configurable: true,
    get: () => 100,
  });
}

function restoreImageStubs() {
  delete (HTMLImageElement.prototype as unknown as Record<string, unknown>).complete;
  delete (HTMLImageElement.prototype as unknown as Record<string, unknown>).naturalWidth;
}

afterEach(() => {
  cleanup();
  restoreImageStubs();
});

function renderAvatar(
  rootProps: React.ComponentProps<typeof Avatar> = {},
  imageProps: React.ComponentProps<typeof AvatarImage> = {}
) {
  stubLoadedImages();
  return render(
    <Avatar data-testid="root" {...rootProps}>
      <AvatarImage src="/avatar.png" alt="Ada" data-testid="image" {...imageProps} />
      <AvatarFallback data-testid="fallback">AD</AvatarFallback>
    </Avatar>
  );
}

function renderAvatarWithoutImage(
  rootProps: React.ComponentProps<typeof Avatar> = {},
  fallbackProps: React.ComponentProps<typeof AvatarFallback> = {}
) {
  return render(
    <Avatar data-testid="root" {...rootProps}>
      <AvatarFallback data-testid="fallback" {...fallbackProps}>
        AD
      </AvatarFallback>
    </Avatar>
  );
}

describe('Avatar', () => {
  it('declares its base size, shape and clipping when no className is given', () => {
    renderAvatar();

    const root = screen.getByTestId('root');
    expect(root).toHaveClass(
      'relative',
      'flex',
      'h-10',
      'w-10',
      'shrink-0',
      'overflow-hidden',
      'rounded-full'
    );
  });

  it('resolves conflicting size and shape classes in the caller favour', () => {
    renderAvatar({ className: 'h-16 w-16 rounded-md' });

    const root = screen.getByTestId('root');
    expect(root).toHaveClass('h-16', 'w-16', 'rounded-md');
    expect(root.className).not.toContain('h-10');
    expect(root.className).not.toContain('w-10');
    expect(root.className).not.toContain('rounded-full');
    expect(root).toHaveClass('relative', 'flex', 'shrink-0', 'overflow-hidden');
  });

  it('appends the caller classes after the base ones', () => {
    renderAvatar({ className: 'ring-2' });

    const root = screen.getByTestId('root');
    expect(root.className.indexOf('ring-2')).toBeGreaterThan(root.className.indexOf('relative'));
  });

  it('forwards its ref and extra props to the root element', () => {
    const nodes: HTMLSpanElement[] = [];

    renderAvatar({
      id: 'collaborator-avatar',
      ref: node => {
        if (node) nodes.push(node);
      },
    });

    const root = screen.getByTestId('root');
    expect(root).toHaveAttribute('id', 'collaborator-avatar');
    expect(nodes).toEqual([root]);
    expect(nodes[0]).toBeInstanceOf(HTMLElement);
  });

  it('takes its displayName from the Radix primitive', () => {
    expect(Avatar.displayName).toBe(AvatarPrimitive.Root.displayName);
  });
});

describe('AvatarImage', () => {
  it('declares its base fill geometry when no className is given', () => {
    renderAvatar();

    expect(screen.getByTestId('image')).toHaveClass('aspect-square', 'h-full', 'w-full');
  });

  it('resolves conflicting size classes in the caller favour', () => {
    renderAvatar({}, { className: 'h-8 w-8' });

    const image = screen.getByTestId('image');
    expect(image).toHaveClass('h-8', 'w-8');
    expect(image.className).not.toContain('h-full');
    expect(image.className).not.toContain('w-full');
    expect(image).toHaveClass('aspect-square');
  });

  it('forwards its ref and extra props to the image', () => {
    const nodes: HTMLImageElement[] = [];

    renderAvatar(
      {},
      {
        alt: 'Grace Hopper',
        id: 'avatar-img',
        ref: (node: HTMLImageElement | null) => {
          if (node) nodes.push(node);
        },
      }
    );

    const image = screen.getByTestId('image');
    expect(image.tagName).toBe('IMG');
    expect(image).toHaveAttribute('id', 'avatar-img');
    expect(image).toHaveAttribute('alt', 'Grace Hopper');
    expect(nodes).toEqual([image]);
  });

  it('takes its displayName from the Radix primitive', () => {
    expect(AvatarImage.displayName).toBe(AvatarPrimitive.Image.displayName);
  });
});

describe('AvatarFallback', () => {
  it('declares its base fill, centring and colour when no className is given', () => {
    renderAvatarWithoutImage();

    expect(screen.getByTestId('fallback')).toHaveClass(
      'flex',
      'h-full',
      'w-full',
      'items-center',
      'justify-center',
      'rounded-full',
      'bg-muted'
    );
  });

  it('resolves conflicting colour and size classes in the caller favour', () => {
    renderAvatarWithoutImage({}, { className: 'bg-red-500 h-6 w-6' });

    const fallback = screen.getByTestId('fallback');
    expect(fallback).toHaveClass('bg-red-500', 'h-6', 'w-6');
    expect(fallback.className).not.toContain('bg-muted');
    expect(fallback.className).not.toContain('h-full');
    expect(fallback.className).not.toContain('w-full');
    expect(fallback).toHaveClass('items-center', 'justify-center', 'rounded-full');
  });

  it('forwards its ref and extra props, and renders its children', () => {
    const nodes: HTMLSpanElement[] = [];

    renderAvatarWithoutImage(
      {},
      {
        id: 'avatar-fallback',
        ref: (node: HTMLSpanElement | null) => {
          if (node) nodes.push(node);
        },
      }
    );

    const fallback = screen.getByTestId('fallback');
    expect(fallback).toHaveAttribute('id', 'avatar-fallback');
    expect(fallback).toHaveTextContent('AD');
    expect(nodes).toEqual([fallback]);
  });

  it('takes its displayName from the Radix primitive', () => {
    expect(AvatarFallback.displayName).toBe(AvatarPrimitive.Fallback.displayName);
  });
});

describe('Avatar composition', () => {
  it('nests the image inside the clipped root', () => {
    renderAvatar();

    const root = screen.getByTestId('root');
    expect(root).toContainElement(screen.getByTestId('image'));
    expect(root).toHaveClass('overflow-hidden', 'rounded-full');
  });

  it('nests the fallback inside the clipped root', () => {
    renderAvatarWithoutImage();

    const root = screen.getByTestId('root');
    expect(root).toContainElement(screen.getByTestId('fallback'));
    expect(screen.getByTestId('fallback')).toHaveClass('h-full', 'w-full');
  });
});
