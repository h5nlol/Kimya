import { Dialog } from './Dialog';

const GROUPS: { title: string; rows: [string, string][] }[] = [
  { title: 'ChemSketch shortcuts', rows: [
    ['Ctrl+Z', 'Undo'],
    ['Ctrl+Y', 'Redo (also Ctrl+Shift+Z)'],
    ['Ctrl+X / Ctrl+C / Ctrl+V', 'Cut / Copy / Paste'],
    ['Ctrl+V', 'Paste SMILES text to insert a structure'],
    ['Ctrl+A', 'Select All'],
    ['Del', 'Delete selection (or the hovered atom or bond)'],
    ['Ctrl+Del', 'Clear'],
    ['Esc', 'Close the 3D Viewer; otherwise back to Select/Move (also finishes editing a text box)'],
    ['Tab', 'Rotate the template 30° (while placing a template)'],
    ['F5', 'Template Window'],
    ['F6', 'Table of Radicals'],
    ['F9', 'Clean Structure'],
    ['Ctrl+Shift+3', '3D Optimization (opens the 3D Viewer)'],
    ['Ctrl+S', 'Save (Save As the first time)'],
    ['Ctrl+O', 'Open a saved document'],
    ['Ctrl+Shift+I', 'Import Structure (SMILES, InChI, name or PubChem CID, one per line)'],
    ['Ctrl+Alt+N', 'New document'],
    ['Ctrl+Alt+0', 'Fit to Window (show the whole drawing)'],
    ['T', 'Text tool (while the pointer is over the canvas)'],
    ['Shift+P / Shift+E', 'Pen / Eraser (freehand drawing layer)'],
    ['Space+drag', 'Pan the view (from any tool)'],
  ] },
  { title: 'On the hovered atom', rows: [
    ['C N O S P F H I', 'Set the element'],
    ['L / B', 'Set Cl / Br'],
    ['+ / –', 'Increase / decrease charge'],
  ] },
  { title: 'On the hovered bond', rows: [
    ['1 / 2 / 3', 'Set bond order'],
  ] },
];

export function ShortcutsDialog({ onClose, phone }: { onClose: () => void; phone?: boolean }) {
  return (
    <Dialog title="Keyboard shortcuts" onClose={onClose} phone={phone}>
      <table className="kbd-table">
        {GROUPS.map((g) => (
          <tbody key={g.title}>
            <tr><th colSpan={2}>{g.title}</th></tr>
            {g.rows.map(([k, v]) => (
              <tr key={k}><td>{k}</td><td>{v}</td></tr>
            ))}
          </tbody>
        ))}
      </table>
    </Dialog>
  );
}
