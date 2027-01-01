import { tareasProgramadasActivas } from './scheduled-tasks';

describe('tareasProgramadasActivas', () => {
  it.each([
    // NODE_ENV,      SCHEDULED_TASKS_ENABLED, esperado
    ['production',    undefined,               true],
    ['production',    '',                      true],
    ['production',    'true',                  true],
    ['production',    'false',                 false],
    ['production',    ' FALSE ',               false],
    ['development',   undefined,               false],
    ['development',   '',                      false],
    ['development',   'true',                  true],
    ['development',   'false',                 false],
    [undefined,       undefined,               false],
    [undefined,       'true',                  true],
  ])('NODE_ENV=%s y SCHEDULED_TASKS_ENABLED=%s → %s', (nodeEnv, interruptor, esperado) => {
    expect(tareasProgramadasActivas({ NODE_ENV: nodeEnv, SCHEDULED_TASKS_ENABLED: interruptor })).toBe(esperado);
  });
});
