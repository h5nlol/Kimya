import type { ComponentType } from 'react';
import { Atom, Eraser, Hand, MousePointer2, PenLine, Plus, Minus, Type } from 'lucide-react';
import { ChainIcon, UpStereo, DownStereo, UndefinedStereo } from './StereoIcons';
import type { Tool } from '../types';

export type ToolDef = { id: Tool; name: string; icon: ComponentType<{ size?: number; 'aria-hidden'?: boolean }>; hint: string; shortcut?: string };

/** ChemSketch tool names, in toolbar order. */
export const TOOLS: ToolDef[] = [
  { id: 'select', name: 'Select/Move', icon: MousePointer2, shortcut: 'Esc',
    hint: 'Drag to select, drag a selection to move it. Shift+click adds. Right-click empty canvas toggles tools.' },
  { id: 'pan', name: 'Pan', icon: Hand,
    hint: 'Drag to move the view. Two fingers or the wheel zoom; Space+drag pans from any tool.' },
  { id: 'draw', name: 'Draw Normal', icon: Atom,
    hint: 'Click to place an atom, drag from an atom to draw a bond, click a bond to change its order.' },
  { id: 'chain', name: 'Draw Chains', icon: ChainIcon,
    hint: 'Drag to draw a chain; the count shows atoms' },
  { id: 'text', name: 'Text', icon: Type, shortcut: 'T',
    hint: 'Click to add a text box, or click an existing text box to edit it. Esc finishes.' },
  { id: 'pen', name: 'Pen', icon: PenLine, shortcut: 'Shift+P',
    hint: 'Draw freehand on top of everything. Not part of the chemistry; the eraser removes whole strokes.' },
  { id: 'eraser', name: 'Eraser', icon: Eraser, shortcut: 'Shift+E',
    hint: 'Drag across pen strokes to delete them. Only strokes, never atoms.' },
  { id: 'stereoUp', name: 'Up Stereo Bonds', icon: UpStereo,
    hint: 'Click a bond to make it a wedge. Click again to flip direction.' },
  { id: 'stereoDown', name: 'Down Stereo Bonds', icon: DownStereo,
    hint: 'Click a bond to make it hashed. Click again to flip direction.' },
  { id: 'stereoEither', name: 'Undefined Stereo Bond', icon: UndefinedStereo,
    hint: 'Click a bond to mark its stereo as undefined.' },
  { id: 'chargePlus', name: 'Increment (+) Charge', icon: Plus, hint: 'Click an atom to add +1 charge.' },
  { id: 'chargeMinus', name: 'Decrement (–) Charge', icon: Minus, hint: 'Click an atom to add −1 charge.' },
];

export const toolDef = (id: Tool): ToolDef => TOOLS.find((t) => t.id === id) ?? TOOLS[0];

/** Tools before / after the first divider on the desktop toolbar. */
export const MODE_TOOLS = TOOLS.slice(0, 5);   // select, pan, draw, chain, text
export const PEN_TOOLS = TOOLS.slice(5, 7);    // pen, eraser
export const EDIT_TOOLS = TOOLS.slice(7);

export const ATOM_BAR = ['C', 'H', 'N', 'O', 'S', 'P', 'F', 'Cl', 'Br', 'I'];

const COLORED = new Set(['N', 'O', 'S', 'P', 'F', 'Cl', 'Br', 'I']);
export const elColor = (el: string) => (COLORED.has(el) ? `var(--el-${el})` : 'var(--el-other)');

export const tip = (name: string, shortcut?: string) => (shortcut ? `${name} (${shortcut})` : name);
