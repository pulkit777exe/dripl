import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { FaqAccordion, type Faq } from '@/components/landing/FaqAccordion';

afterEach(() => {
  cleanup();
});

const FAQS: Faq[] = [
  { q: 'Is there a free tier?', a: 'Yes, three canvases forever.' },
  { q: 'Can I collaborate in real time?', a: 'Share a room and edit together.' },
  { q: 'Where is my data stored?', a: 'In a Postgres row you own.' },
];

function questionButtons(): HTMLElement[] {
  return screen.queryAllByRole('button');
}

function chevronOf(button: HTMLElement): SVGSVGElement {
  const icon = button.querySelector('svg');
  if (!icon) throw new Error('no chevron rendered');
  return icon;
}

function classesOf(svg: SVGSVGElement): string {
  return svg.getAttribute('class') ?? '';
}

function answer(text: string) {
  return screen.queryByText(text);
}

describe('FaqAccordion', () => {
  it('renders every question closed on arrival', () => {
    render(<FaqAccordion faqs={FAQS} />);

    expect(questionButtons()).toHaveLength(FAQS.length);
    for (const faq of FAQS) {
      expect(answer(faq.a)).toBeNull();
      expect(screen.getByText(faq.q)).toBeInTheDocument();
    }
  });

  it('opens the answer for the question that was clicked', async () => {
    const user = userEvent.setup();
    render(<FaqAccordion faqs={FAQS} />);

    await user.click(questionButtons()[1]!);

    expect(answer(FAQS[1]!.a)).not.toBeNull();
    expect(answer(FAQS[1]!.a)).toBeInTheDocument();
  });

  it('closes an open answer when the same question is clicked again', async () => {
    const user = userEvent.setup();
    render(<FaqAccordion faqs={FAQS} />);

    const second = questionButtons()[1]!;
    await user.click(second);
    expect(answer(FAQS[1]!.a)).not.toBeNull();

    await user.click(second);
    expect(answer(FAQS[1]!.a)).toBeNull();
  });

  it('moves the open answer rather than accumulating them', async () => {
    const user = userEvent.setup();
    render(<FaqAccordion faqs={FAQS} />);

    await user.click(questionButtons()[0]!);
    expect(answer(FAQS[0]!.a)).not.toBeNull();

    await user.click(questionButtons()[2]!);
    expect(answer(FAQS[2]!.a)).not.toBeNull();
    expect(answer(FAQS[0]!.a)).toBeNull();
    expect(answer(FAQS[1]!.a)).toBeNull();
  });

  it('rotates only the open question chevron', async () => {
    const user = userEvent.setup();
    render(<FaqAccordion faqs={FAQS} />);

    await user.click(questionButtons()[1]!);

    const chevrons = questionButtons().map(chevronOf);
    const rotated = chevrons.filter(c => classesOf(c).includes('rotate-180'));
    expect(rotated).toHaveLength(1);
    expect(rotated[0]).toBe(chevrons[1]);
    expect(classesOf(chevrons[1]!).split(' ')).toEqual(
      expect.arrayContaining([
        'h-4',
        'w-4',
        'text-muted-foreground',
        'transition-transform',
        'rotate-180',
      ])
    );
    for (const unrotated of [chevrons[0]!, chevrons[2]!]) {
      expect(classesOf(unrotated)).not.toContain('rotate-180');
      expect(classesOf(unrotated).split(' ')).toEqual(expect.arrayContaining(['h-4', 'w-4']));
    }
  });

  it('un-rotates the chevron when the answer closes', async () => {
    const user = userEvent.setup();
    render(<FaqAccordion faqs={FAQS} />);

    const first = questionButtons()[0]!;
    await user.click(first);
    expect(classesOf(chevronOf(first))).toContain('rotate-180');

    await user.click(first);
    expect(classesOf(chevronOf(first))).not.toContain('rotate-180');
  });

  it('renders each answer inside the card of its own question', async () => {
    const user = userEvent.setup();
    render(<FaqAccordion faqs={FAQS} />);

    await user.click(questionButtons()[2]!);

    const cards = [...document.querySelectorAll('.border.rounded-lg')] as HTMLElement[];
    expect(cards).toHaveLength(FAQS.length);
    for (const [index, faq] of FAQS.entries()) {
      expect(cards[index]!.textContent).toContain(faq.q);
      if (index === 2) {
        expect(cards[index]!.textContent).toContain(faq.a);
      } else {
        expect(cards[index]!.textContent).not.toContain(faq.a);
      }
    }
  });

  it('renders an empty list without a question or an answer', () => {
    render(<FaqAccordion faqs={[]} />);

    expect(questionButtons()).toHaveLength(0);
  });
});
