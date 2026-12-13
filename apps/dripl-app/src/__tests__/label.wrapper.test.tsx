import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import * as LabelPrimitive from '@radix-ui/react-label';

import { Label } from '@/components/ui/label';

afterEach(() => {
  cleanup();
});

type LabelProps = React.ComponentProps<typeof Label>;

const BASE_CLASSES = [
  'text-sm',
  'font-medium',
  'leading-none',
  'peer-disabled:cursor-not-allowed',
  'peer-disabled:opacity-70',
];

function tokens(classList: string): string[] {
  return [...new Set(classList.split(/\s+/).filter(Boolean))];
}

describe('Label', () => {
  it('declares its base type scale and disabled-pairing classes', () => {
    render(<Label data-testid="label">Name</Label>);

    const label = screen.getByTestId('label');
    expect(tokens(label.className)).toEqual(BASE_CLASSES);
    expect(tokens(label.className).filter(c => c.startsWith('text-') && c !== 'text-sm')).toEqual(
      []
    );
  });

  it('renders a real label element', () => {
    render(<Label data-testid="label">Name</Label>);

    expect(screen.getByTestId('label').tagName).toBe('LABEL');
  });

  it('resolves conflicting size and weight classes in the caller favour', () => {
    render(
      <Label className="text-base font-normal" data-testid="label">
        Name
      </Label>
    );

    const out = tokens(screen.getByTestId('label').className);
    expect(out).toContain('text-base');
    expect(out).toContain('font-normal');
    expect(out).not.toContain('text-sm');
    expect(out).not.toContain('font-medium');
    expect(out).toContain('peer-disabled:cursor-not-allowed');
    expect(out).toContain('peer-disabled:opacity-70');
  });

  it('associates with its control through htmlFor', () => {
    render(
      <>
        <Label htmlFor="email" data-testid="label">
          Email
        </Label>
        <input id="email" type="email" />
      </>
    );

    const label = screen.getByTestId('label');
    const input = screen.getByLabelText('Email');
    expect(label).toHaveAttribute('for', 'email');
    expect(input).toHaveAttribute('id', 'email');
  });

  it('forwards its ref and extra props to the label element', () => {
    const nodes: HTMLLabelElement[] = [];

    render(
      <Label
        id="name-label"
        data-testid="label"
        ref={node => {
          if (node) nodes.push(node);
        }}
      >
        Name
      </Label>
    );

    const label = screen.getByTestId('label');
    expect(label).toHaveAttribute('id', 'name-label');
    expect(nodes).toEqual([label]);
    expect(label).toHaveTextContent('Name');
  });

  it('takes its displayName from the Radix primitive', () => {
    expect(Label.displayName).toBe((LabelPrimitive.Root as { displayName?: string }).displayName);
  });

  it('renders without a variant prop being accepted or needed', () => {
    const props: LabelProps = { children: 'Name' };
    render(<Label {...props} data-testid="label" />);

    expect(screen.getByTestId('label')).toHaveTextContent('Name');
  });
});
