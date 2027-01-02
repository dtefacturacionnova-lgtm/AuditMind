/** «Solo los míos»: filtro de un toque para las listas largas. */
export function MineToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      className={`rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${on ? 'border-nc-text bg-nc-text text-white' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'}`}
    >
      Solo los míos
    </button>
  );
}
