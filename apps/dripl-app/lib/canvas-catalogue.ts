import type { DriplElement, Point } from '@dripl/common';
import { createArrowElement } from '@/utils/tools/arrow';
import { createTextElement } from '@/utils/tools/text';

const INK = '#352f28';
const PAPER = '#f7f2e9';
const PEACH = '#f8decc';
const MINT = '#dfeadf';
const LAVENDER = '#e7e0ef';

export interface CanvasStarter {
  id: string;
  name: string;
  description: string;
  category: string;
  elements: DriplElement[];
}

function text(id: string, value: string, x: number, y: number, fontSize = 24): DriplElement {
  return createTextElement(
    { position: { x, y }, text: value, fontSize, fontFamily: 'Caveat' },
    { id, strokeColor: INK, opacity: 1 }
  );
}

function shape(
  id: string,
  type: 'rectangle' | 'ellipse' | 'diamond',
  x: number,
  y: number,
  width: number,
  height: number,
  backgroundColor: string
): DriplElement {
  return {
    id,
    type,
    x,
    y,
    width,
    height,
    backgroundColor,
    strokeColor: INK,
    strokeWidth: 2,
    opacity: 1,
    fillStyle: 'solid',
    roughness: 1,
  };
}

function labelBox(
  id: string,
  value: string,
  x: number,
  y: number,
  width: number,
  height: number,
  color = PAPER,
  type: 'rectangle' | 'ellipse' | 'diamond' = 'rectangle'
): DriplElement[] {
  // Group the caption with its shape so dragging one also moves the other.
  return [
    { ...shape(id, type, x, y, width, height, color), groupId: id },
    {
      ...text(`${id}-label`, value, x, y, 22),
      width,
      height,
      groupId: id,
      textAlign: 'center',
      verticalAlign: 'middle',
    },
  ];
}

function connector(id: string, start: Point, end: Point): DriplElement {
  return createArrowElement(
    { points: [start, end], isComplete: true, isDragging: false, currentPoint: null },
    { id, strokeColor: INK, opacity: 1, roughness: 1 }
  ).arrow;
}

function columns(labels: ReadonlyArray<string>, examples: ReadonlyArray<string>, top = 106) {
  return labels.flatMap((label, index) => {
    const x = 48 + index * 190;
    const colors = [PEACH, MINT, LAVENDER];
    return [
      ...labelBox(`column-${index}`, label, x, top, 166, 48, colors[index % colors.length]),
      shape(`lane-${index}`, 'rectangle', x, top + 58, 166, 234, PAPER),
      ...labelBox(`card-${index}`, examples[index] ?? '', x + 12, top + 73, 142, 62),
    ];
  });
}

export const CANVAS_TEMPLATES: CanvasStarter[] = [
  {
    id: 'blank',
    name: 'Blank Canvas',
    description: 'Start with a clean slate',
    category: 'Basic',
    elements: [],
  },
  {
    id: 'flowchart',
    name: 'Flowchart',
    description: 'Process flows and decision trees',
    category: 'Diagrams',
    elements: [
      text('title', 'Process flow', 48, 52, 32),
      ...labelBox('start', 'Start', 48, 148, 126, 66, MINT, 'ellipse'),
      connector('next', { x: 174, y: 181 }, { x: 225, y: 181 }),
      ...labelBox('decision', 'Ready?', 225, 125, 144, 112, LAVENDER, 'diamond'),
      connector('yes', { x: 369, y: 181 }, { x: 421, y: 181 }),
      text('yes-label', 'Yes', 382, 148, 17),
      ...labelBox('finish', 'Finish', 421, 148, 126, 66, MINT, 'ellipse'),
      connector('no', { x: 297, y: 237 }, { x: 297, y: 286 }),
      text('no-label', 'No', 306, 245, 17),
      ...labelBox('revisit', 'Revise', 227, 286, 140, 62, PEACH),
    ],
  },
  {
    id: 'wireframe',
    name: 'Wireframe',
    description: 'UI/UX wireframing with common components',
    category: 'Design',
    elements: [
      text('title', 'Page wireframe', 48, 42, 32),
      shape('page', 'rectangle', 48, 96, 488, 322, PAPER),
      ...labelBox('header', 'Site name', 65, 112, 454, 52, LAVENDER),
      ...labelBox('hero', 'Main message', 65, 180, 454, 119, MINT),
      ...labelBox('feature-a', 'Feature', 65, 315, 219, 82, PEACH),
      ...labelBox('feature-b', 'Feature', 302, 315, 217, 82, PEACH),
    ],
  },
  {
    id: 'mindmap',
    name: 'Mind Map',
    description: 'Brainstorming and idea organization',
    category: 'Planning',
    elements: [
      text('title', 'Ideas to explore', 48, 52, 32),
      connector('northwest', { x: 239, y: 219 }, { x: 180, y: 168 }),
      connector('northeast', { x: 368, y: 219 }, { x: 429, y: 166 }),
      connector('southwest', { x: 239, y: 258 }, { x: 180, y: 299 }),
      connector('southeast', { x: 368, y: 258 }, { x: 429, y: 299 }),
      ...labelBox('prompt', 'Main idea', 229, 196, 149, 89, LAVENDER, 'ellipse'),
      ...labelBox('question', 'Questions', 48, 117, 132, 68, PEACH),
      ...labelBox('resource', 'Resources', 429, 117, 130, 68, MINT),
      ...labelBox('example', 'Examples', 48, 286, 132, 68, MINT),
      ...labelBox('next', 'Next steps', 429, 286, 130, 68, PEACH),
    ],
  },
  {
    id: 'kanban',
    name: 'Kanban Board',
    description: 'Task management and workflow',
    category: 'Planning',
    elements: [
      text('title', 'Team board', 48, 50, 32),
      ...columns(
        ['To do', 'In progress', 'Done'],
        ['Write a task', 'Pick up a task', 'Review work']
      ),
    ],
  },
  {
    id: 'retrospective',
    name: 'Retrospective',
    description: 'Team retrospective template',
    category: 'Meetings',
    elements: [
      text('title', 'Team retrospective', 48, 50, 32),
      ...columns(
        ['Went well', 'Could improve', 'Next time'],
        ['Share a win', 'Name a blocker', 'Pick one action']
      ),
    ],
  },
  {
    id: 'user-story',
    name: 'User Story Map',
    description: 'Map out user journeys and stories',
    category: 'Planning',
    elements: [
      text('title', 'User story map', 48, 50, 32),
      ...columns(
        ['Discover', 'Get started', 'Return'],
        ['Find the product', 'Set up a profile', 'Review progress']
      ),
    ],
  },
  {
    id: 'architecture',
    name: 'System Architecture',
    description: 'Technical architecture diagrams',
    category: 'Diagrams',
    elements: [
      text('title', 'System architecture', 48, 50, 32),
      ...labelBox('client', 'Web client', 48, 113, 150, 76, PEACH),
      connector('request', { x: 198, y: 151 }, { x: 268, y: 151 }),
      ...labelBox('service', 'API service', 268, 113, 148, 76, LAVENDER),
      connector('store', { x: 341, y: 189 }, { x: 341, y: 244 }),
      ...labelBox('database', 'Database', 268, 244, 148, 76, MINT, 'ellipse'),
      connector('events', { x: 416, y: 151 }, { x: 481, y: 151 }),
      ...labelBox('worker', 'Worker', 481, 113, 130, 76, PEACH),
    ],
  },
];

export const BUILT_IN_SHAPES: CanvasStarter[] = [
  {
    id: 'flowchart-symbols',
    name: 'Flowchart symbols',
    description: 'Start, process, and decision shapes for drawing a workflow.',
    category: 'Diagrams',
    elements: [
      ...labelBox('start', 'Start', 48, 72, 130, 72, MINT, 'ellipse'),
      ...labelBox('process', 'Process', 204, 72, 134, 72, PEACH),
      ...labelBox('decision', 'Decision', 363, 52, 148, 112, LAVENDER, 'diamond'),
    ],
  },
  {
    id: 'note-cards',
    name: 'Note cards',
    description: 'Three editable cards for grouping ideas and feedback.',
    category: 'Planning',
    elements: [
      ...labelBox('peach', 'Add a note', 48, 72, 144, 112, PEACH),
      ...labelBox('mint', 'Add a note', 212, 72, 144, 112, MINT),
      ...labelBox('lavender', 'Add a note', 376, 72, 144, 112, LAVENDER),
    ],
  },
  {
    id: 'wireframe-parts',
    name: 'Wireframe parts',
    description: 'A navigation bar, a button, and an input for sketching screens.',
    category: 'Design',
    elements: [
      ...labelBox('navigation', 'Navigation', 48, 72, 420, 52, LAVENDER),
      ...labelBox('button', 'Continue', 48, 146, 130, 52, PEACH),
      ...labelBox('input', 'Type here', 198, 146, 270, 52),
    ],
  },
];
