export interface Norms { status: 'USED' | 'EMPTY' | 'FAILED' | 'NONE'; text: string }

/** Bajo cada respuesta de la IA: qué normativa se consultó, o que no se consultó ninguna. */
export function NormsNote({ norms }: { norms?: Norms | null }) {
  if (!norms) return null;
  return <p className={`mt-1 text-[11px] ${norms.status === 'USED' ? 'text-gray-500' : 'text-amber-700'}`}>{norms.text}</p>;
}
