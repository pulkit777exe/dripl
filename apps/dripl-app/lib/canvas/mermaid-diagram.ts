import type { ArrowStyle, DriplElement } from '@dripl/common';
import { getSceneBounds } from '@/utils/export/bounds';
import { createTextElement } from '@/utils/tools/text';
import { sequenceElements } from './mermaid-sequence';
import { mermaidModelElements } from './mermaid-model';
import { MAX_MERMAID_LENGTH, mermaidFlowchartElements } from './mermaid-flowchart';

export function mermaidDiagramElements(source: string): DriplElement[] {
  if (source.length > MAX_MERMAID_LENGTH) throw new Error('This diagram is too long.');
  let body = source.trim();
  let title: string | undefined;
  let arrowStyle: ArrowStyle | undefined;
  const frontMatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(body);
  if (frontMatter) {
    for (const line of frontMatter[1]!.split(/\r?\n/).filter(value => value.trim())) {
      const match = /^title:\s*(.+)$/.exec(line);
      if (!match || title) throw new Error('Only title is supported in Mermaid front matter.');
      title = match[1]!.replace(/^["']|["']$/g, '');
      if (title.length > 100) throw new Error('Use a diagram title of up to 100 characters.');
    }
    body = body.slice(frontMatter[0].length).trim();
  }
  const directive = /^%%\{\s*init\s*:\s*([\s\S]*?)\}%%/.exec(body);
  if (directive) {
    const raw = directive[1]!.replace(/'([^'\\]*)'/g, (_, value: string) => JSON.stringify(value));
    let config: unknown;
    try {
      config = JSON.parse(raw);
    } catch {
      throw new Error('Invalid Mermaid init directive. Use JSON configuration.');
    }
    if (
      !config ||
      typeof config !== 'object' ||
      Array.isArray(config) ||
      Object.keys(config).some(key => key !== 'flowchart')
    )
      throw new Error('Only flowchart curve configuration is supported in init.');
    const flow = (config as { flowchart?: unknown }).flowchart;
    if (
      !flow ||
      typeof flow !== 'object' ||
      Array.isArray(flow) ||
      Object.keys(flow).some(key => key !== 'curve')
    )
      throw new Error('Use flowchart.curve in the init directive.');
    const curve = (flow as { curve?: unknown }).curve;
    if (curve === 'linear') arrowStyle = 'straight';
    else if (curve === 'step' || curve === 'stepBefore' || curve === 'stepAfter')
      arrowStyle = 'elbow';
    else if (curve === 'basis' || curve === 'cardinal') arrowStyle = 'curved';
    else throw new Error('Supported curves are linear, step, basis and cardinal.');
    body = body.slice(directive[0].length).trim();
    if (!/^(?:flowchart|graph)\b/.test(body))
      throw new Error('Flowchart curve configuration requires a flowchart.');
  }
  if (/^%%\{/.test(body)) throw new Error('Unsupported Mermaid directive.');
  const elements = convertDiagram(body).map(element =>
    arrowStyle && element.type === 'arrow' ? { ...element, arrowStyle } : element
  );
  if (title) {
    const bounds = getSceneBounds(elements);
    elements.unshift({
      ...createTextElement(
        {
          position: { x: bounds.minX, y: bounds.minY - 55 },
          text: title,
          fontSize: 24,
          fontFamily: 'sans-serif',
        },
        { id: crypto.randomUUID(), strokeColor: '#352f28', opacity: 1 }
      ),
      width: Math.max(240, bounds.width),
      height: 40,
    });
  }
  return elements;
}

function convertDiagram(source: string): DriplElement[] {
  const lines = source
    .trim()
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('%%'));
  if (/^classDiagram(?:-v2)?$/.test(lines[0] ?? ''))
    return mermaidModelElements(lines.slice(1), 'class');
  if (lines[0] === 'erDiagram') return mermaidModelElements(lines.slice(1), 'er');
  if (lines[0] === 'sequenceDiagram') return sequenceElements(lines.slice(1));
  if (/^stateDiagram(?:-v2)?$/.test(lines[0] ?? '')) {
    const statements: string[] = [];
    let orientation = 'TD';
    const knownNames = new Set(lines.join(' ').match(/[A-Za-z_][\w-]*/g) ?? []);
    const sentinel = (prefix: string) => {
      let name = prefix;
      while (knownNames.has(name)) name += '_';
      knownNames.add(name);
      return name;
    };
    const startName = sentinel('__dripl_start');
    const endName = sentinel('__dripl_end');
    for (const line of lines.slice(1)) {
      const direction = /^direction\s+(TD|TB|LR|RL|BT)$/.exec(line);
      if (direction) {
        orientation = direction[1]!;
        continue;
      }
      const alias = /^state\s+"([^"]+)"\s+as\s+([\w-]+)$/.exec(line);
      if (alias) {
        statements.push(`${alias[2]}["${alias[1]}"]`);
        continue;
      }
      const choice = /^state\s+([\w-]+)\s+<<(choice|fork|join)>>$/.exec(line);
      if (choice) {
        statements.push(
          choice[2] === 'choice'
            ? `${choice[1]}{${choice[1]}}`
            : `${choice[1]}["${choice[1]} · ${choice[2]}"]`
        );
        continue;
      }
      const transition = /^([\w-]+|\[\*\])\s*-->\s*([\w-]+|\[\*\])(?:\s*:\s*(.+))?$/.exec(line);
      if (transition) {
        const start = transition[1] === '[*]' ? `${startName}((Start))` : transition[1];
        const end = transition[2] === '[*]' ? `${endName}((End))` : transition[2];
        statements.push(`${start} -->${transition[3] ? `|${transition[3]}|` : ''} ${end}`);
        continue;
      }
      const description = /^([\w-]+)\s*:\s*([^"]+)$/.exec(line);
      if (description) {
        statements.push(`${description[1]}["${description[1]}: ${description[2]}"]`);
        continue;
      }
      if (/^state\s+[\w-]+$/.test(line)) {
        statements.push(line.slice(6));
        continue;
      }
      throw new Error(
        'Unsupported state statement. Use transitions, aliases, descriptions, choice, fork or join.'
      );
    }
    return mermaidFlowchartElements([`flowchart ${orientation}`, ...statements].join('\n'));
  }
  return mermaidFlowchartElements(source);
}
