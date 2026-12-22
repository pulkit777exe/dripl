'use client';

import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';

export type Faq = {
  q: string;
  a: string;
};

export function FaqAccordion({ faqs }: { faqs: Faq[] }) {
  const id = useId();
  const [openFaq, setOpenFaq] = useState<number | null>(null);

  return (
    <div className="space-y-2">
      {faqs.map((faq, i) => (
        <div key={i} className="border border-border rounded-lg bg-card overflow-hidden">
          <button
            type="button"
            id={`${id}-question-${i}`}
            aria-expanded={openFaq === i}
            aria-controls={`${id}-answer-${i}`}
            onClick={() => setOpenFaq(openFaq === i ? null : i)}
            className="flex w-full items-center justify-between px-5 py-4 text-left text-[14px] font-medium hover:bg-secondary transition-colors"
          >
            {faq.q}
            <ChevronDown
              aria-hidden="true"
              className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${openFaq === i ? 'rotate-180' : ''}`}
            />
          </button>
          {openFaq === i && (
            <div
              id={`${id}-answer-${i}`}
              aria-labelledby={`${id}-question-${i}`}
              className="px-5 pb-4 text-sm leading-relaxed text-muted-foreground"
            >
              {faq.a}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
