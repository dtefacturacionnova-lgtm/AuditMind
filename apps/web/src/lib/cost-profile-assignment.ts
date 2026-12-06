/**
 * Cargo y centro de costo al guardar un perfil de costeo: solo se mandan al servidor los que la persona realmente cambió en el formulario.
 * Mandar siempre `null` con el formulario sin tocar hacía que el servidor creyera que se quitó el valor y borrara el cargo/centro que el Administrador
 * había asignado a la persona en Usuarios. '' = sin asignar.
 */
export function changedAssignment(
  current: { jobPositionId: string; costCenterId: string },
  loaded: { jobPositionId: string; costCenterId: string },
): { jobPositionId?: string | null; costCenterId?: string | null } {
  const out: { jobPositionId?: string | null; costCenterId?: string | null } = {};
  if (current.jobPositionId !== loaded.jobPositionId) out.jobPositionId = current.jobPositionId || null;
  if (current.costCenterId !== loaded.costCenterId) out.costCenterId = current.costCenterId || null;
  return out;
}
