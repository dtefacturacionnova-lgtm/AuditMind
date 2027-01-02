import { reviewStep, type ReviewPaper } from './review-queue';

const paper = (id: string, auditId = 'a'): ReviewPaper => ({ id, code: id, title: id, auditId, auditTitle: auditId });
const queue = [paper('1'), paper('2'), paper('3', 'b')];

describe('siguiente por revisar', () => {
  it('dice la posición y el que sigue', () => {
    expect(reviewStep(queue, '1')).toEqual({ position: 1, total: 3, next: queue[1] });
  });
  it('del último se pasa al primero', () => {
    expect(reviewStep(queue, '3').next).toBe(queue[0]);
  });
  it('si el papel ya salió de la lista, sigue uno de su mismo encargo', () => {
    expect(reviewStep(queue, 'x', 'b')).toEqual({ position: null, total: 3, next: queue[2] });
    expect(reviewStep(queue, 'x', 'z').next).toBe(queue[0]);
  });
  it('cuando solo queda el que está abierto, o nada, no hay siguiente', () => {
    expect(reviewStep([queue[0]], '1')).toEqual({ position: 1, total: 1, next: null });
    expect(reviewStep([], 'x')).toEqual({ position: null, total: 0, next: null });
  });
});
