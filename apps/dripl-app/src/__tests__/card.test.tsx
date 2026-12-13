import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

afterEach(() => {
  cleanup();
});

describe('card root', () => {
  it('declares the base surface, border, colour and shadow classes', () => {
    render(<Card data-testid="card">panel</Card>);

    const card = screen.getByTestId('card');
    expect(card.tagName).toBe('DIV');
    expect(card).toHaveClass(
      'rounded-lg',
      'border',
      'bg-card',
      'text-card-foreground',
      'shadow-sm'
    );
    expect(card).toHaveTextContent('panel');
  });

  it('resolves a conflicting border and rounding class in the caller favour', () => {
    render(
      <Card className="rounded-none border-2" data-testid="card">
        panel
      </Card>
    );

    const card = screen.getByTestId('card');
    expect(card).toHaveClass('rounded-none', 'border-2');
    expect(card.className).not.toContain('rounded-lg');
    expect(card.className).not.toMatch(/(^|\s)border(\s|$)/);
    expect(card).toHaveClass('bg-card', 'text-card-foreground', 'shadow-sm');
    expect(card.className.indexOf('rounded-none')).toBeGreaterThan(
      card.className.indexOf('shadow-sm')
    );
  });

  it('forwards its ref and spreads arbitrary props onto the div', () => {
    const nodes: HTMLElement[] = [];

    render(
      <Card
        id="usage-card"
        data-testid="card"
        aria-label="Usage"
        ref={node => {
          if (node) nodes.push(node);
        }}
      />
    );

    const card = screen.getByTestId('card');
    expect(nodes).toEqual([card]);
    expect(card).toHaveAttribute('id', 'usage-card');
    expect(card).toHaveAttribute('aria-label', 'Usage');
  });

  it('names every wrapper for DevTools', () => {
    expect(Card.displayName).toBe('Card');
    expect(CardHeader.displayName).toBe('CardHeader');
    expect(CardFooter.displayName).toBe('CardFooter');
    expect(CardTitle.displayName).toBe('CardTitle');
    expect(CardDescription.displayName).toBe('CardDescription');
    expect(CardContent.displayName).toBe('CardContent');
  });
});

describe('card header', () => {
  it('declares the base flex column and rhythm when no className is given', () => {
    render(<CardHeader data-testid="header">head</CardHeader>);

    const header = screen.getByTestId('header');
    expect(header.tagName).toBe('DIV');
    expect(header).toHaveClass('flex', 'flex-col', 'space-y-1.5', 'p-6');
    expect(header).toHaveTextContent('head');
  });

  it('resolves a conflicting padding class in the caller favour', () => {
    render(
      <CardHeader className="p-2 space-y-4" data-testid="header">
        head
      </CardHeader>
    );

    const header = screen.getByTestId('header');
    expect(header).toHaveClass('p-2', 'space-y-4');
    expect(header.className).not.toContain('p-6');
    expect(header.className).not.toContain('space-y-1.5');
    expect(header).toHaveClass('flex', 'flex-col');
  });

  it('forwards its ref and spreads arbitrary props', () => {
    const nodes: HTMLElement[] = [];

    render(
      <CardHeader
        data-testid="header"
        title="Usage header"
        ref={node => {
          if (node) nodes.push(node);
        }}
      />
    );

    const header = screen.getByTestId('header');
    expect(nodes).toEqual([header]);
    expect(header).toHaveAttribute('title', 'Usage header');
  });
});

describe('card title', () => {
  it('renders an h3 with the base type scale', () => {
    render(<CardTitle data-testid="title">Usage</CardTitle>);

    const title = screen.getByTestId('title');
    expect(title.tagName).toBe('H3');
    expect(screen.getByRole('heading', { level: 3, name: 'Usage' })).toBe(title);
    expect(title).toHaveClass('text-2xl', 'font-semibold', 'leading-none', 'tracking-tight');
  });

  it('resolves a conflicting text size class in the caller favour', () => {
    render(
      <CardTitle className="text-base" data-testid="title">
        Usage
      </CardTitle>
    );

    const title = screen.getByTestId('title');
    expect(title).toHaveClass('text-base');
    expect(title.className).not.toContain('text-2xl');
    expect(title.className).not.toContain('leading-none');
    expect(title).toHaveClass('font-semibold', 'tracking-tight');
  });

  it('forwards its ref to the rendered heading', () => {
    const nodes: HTMLElement[] = [];

    render(
      <CardTitle
        data-testid="title"
        ref={node => {
          if (node) nodes.push(node);
        }}
      >
        Usage
      </CardTitle>
    );

    expect(nodes).toEqual([screen.getByTestId('title')]);
    expect(nodes[0]?.tagName).toBe('H3');
  });
});

describe('card description', () => {
  it('renders a paragraph with the muted body type scale', () => {
    render(<CardDescription data-testid="description">Resets monthly</CardDescription>);

    const description = screen.getByTestId('description');
    expect(description.tagName).toBe('P');
    expect(description).toHaveClass('text-sm', 'text-muted-foreground');
    expect(description).toHaveTextContent('Resets monthly');
  });

  it('resolves a conflicting text size class in the caller favour', () => {
    render(
      <CardDescription className="text-base" data-testid="description">
        Resets monthly
      </CardDescription>
    );

    const description = screen.getByTestId('description');
    expect(description).toHaveClass('text-base');
    expect(description.className).not.toContain('text-sm');
    expect(description).toHaveClass('text-muted-foreground');
  });

  it('forwards its ref and spreads arbitrary props', () => {
    const nodes: HTMLElement[] = [];

    render(
      <CardDescription
        id="usage-blurb"
        data-testid="description"
        ref={node => {
          if (node) nodes.push(node);
        }}
      />
    );

    expect(nodes).toEqual([screen.getByTestId('description')]);
    expect(screen.getByTestId('description')).toHaveAttribute('id', 'usage-blurb');
  });
});

describe('card content and footer', () => {
  it('declares the content padding that cancels the header gap', () => {
    render(<CardContent data-testid="content">body</CardContent>);

    const content = screen.getByTestId('content');
    expect(content.tagName).toBe('DIV');
    expect(content).toHaveClass('p-6', 'pt-0');
    expect(content).toHaveTextContent('body');
  });

  it('resolves a conflicting padding class on the content in the caller favour', () => {
    render(
      <CardContent className="pt-4" data-testid="content">
        body
      </CardContent>
    );

    const content = screen.getByTestId('content');
    expect(content).toHaveClass('pt-4');
    expect(content.className).not.toContain('pt-0');
    expect(content).toHaveClass('p-6');
  });

  it('declares the footer as a vertically centred row', () => {
    render(<CardFooter data-testid="footer">actions</CardFooter>);

    const footer = screen.getByTestId('footer');
    expect(footer.tagName).toBe('DIV');
    expect(footer).toHaveClass('flex', 'items-center', 'p-6', 'pt-0');
    expect(footer.className).not.toContain('flex-col');
  });

  it('resolves a conflicting padding class on the footer in the caller favour', () => {
    render(
      <CardFooter className="p-2" data-testid="footer">
        actions
      </CardFooter>
    );

    const footer = screen.getByTestId('footer');
    expect(footer).toHaveClass('p-2');
    expect(footer.className).not.toContain('p-6');
    expect(footer.className).not.toContain('pt-0');
    expect(footer).toHaveClass('flex', 'items-center');
  });

  it('forwards refs and spreads arbitrary props on the content and footer', () => {
    const contentNodes: HTMLElement[] = [];
    const footerNodes: HTMLElement[] = [];

    render(
      <>
        <CardContent
          data-testid="content"
          lang="en"
          ref={node => {
            if (node) contentNodes.push(node);
          }}
        />
        <CardFooter
          data-testid="footer"
          slot="footer"
          ref={node => {
            if (node) footerNodes.push(node);
          }}
        />
      </>
    );

    expect(contentNodes).toEqual([screen.getByTestId('content')]);
    expect(footerNodes).toEqual([screen.getByTestId('footer')]);
    expect(screen.getByTestId('content')).toHaveAttribute('lang', 'en');
    expect(screen.getByTestId('footer')).toHaveAttribute('slot', 'footer');
  });
});

describe('card composition', () => {
  it('nests the six wrappers into a complete card', () => {
    render(
      <Card data-testid="card">
        <CardHeader data-testid="header">
          <CardTitle data-testid="title">Pro plan</CardTitle>
          <CardDescription data-testid="description">Everything, unlocked</CardDescription>
        </CardHeader>
        <CardContent data-testid="content">Body</CardContent>
        <CardFooter data-testid="footer">Upgrade</CardFooter>
      </Card>
    );

    const card = screen.getByTestId('card');
    for (const id of ['header', 'content', 'footer']) {
      expect(card).toContainElement(screen.getByTestId(id));
    }
    expect(screen.getByTestId('header')).toContainElement(screen.getByTestId('title'));
    expect(screen.getByTestId('header')).toContainElement(screen.getByTestId('description'));
    expect(screen.getByTestId('title').tagName).toBe('H3');
    expect(screen.getByTestId('description').tagName).toBe('P');
  });
});
